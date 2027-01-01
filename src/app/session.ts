import * as THREE from 'three/webgpu';
import { AircraftLamps } from '../aircraft/lamps';
import { AircraftVisual, loadAircraft } from '../aircraft/visual';
import type { CockpitPose } from '../aircraft/parts';
import { Airfields } from '../airfield/fields';
import { CameraRig } from '../camera/rig';
import type { CamWorld } from '../camera/rig';
import { Replay } from '../camera/replay';
import type { City } from '../city/city';
import type { Forest } from '../nature/forest';
import type { Highways } from '../city/highways';
import type { Traffic } from '../city/traffic';
import type { Boats } from '../city/boats';
import { NIT, StructureKit, setSigns } from '../city/material';
import type { AssetLoader } from '../core/assets';
import { DEG, clamp, damp, hyp, lerp } from '../core/math';
import type { V3 } from '../core/math';
import { FlightData } from '../hud/data';
import { statusLamps } from '../hud/status';
import { Hud } from '../hud/hud';
import { Displays } from '../hud/mfd';
import { setFont } from '../hud/vector';
import { RenderEngine } from '../render/engine';
import type { EngineOptions } from '../render/engine';
import { Pass, compile, draw } from '../render/gpu';
import { LightSprites } from '../render/lights';
import { Simulator } from '../sim/simulator';
import type { SimEvent } from '../sim/aircraft';
import { isa, machFromCas } from '../sim/isa';
import type { Effects } from '../fx/effects';
import type { Vision } from '../camera/vision';
import { CH, newSnapshot } from '../sim/snapshot';
import type { Snapshot } from '../sim/snapshot';
import { Clouds } from '../weather/clouds';
import { Environment } from '../weather/environment';
import type { WeatherId } from '../weather/environment';
import { AIRFIELDS } from '../world/design';
import { WORLD_FILES } from '../world/protocol';
import { World } from '../world/world';
import { cameraOf } from './presets';
import type { Preset } from './presets';
import { LEVELS } from '../perf/governor';
import type { Quality } from '../perf/governor';

export interface StartOptions {
  time?: number;
  weather?: WeatherId;
  fuel?: number;
  /** where an interrupted flight goes on */
  at?: Partial<Preset>;
}
/** Modules that follow the aircraft: effects, sound. They read snapshots only, so they work in replays too. */
export interface Follower {
  update(v: Snapshot, s: Session, dt: number, live: boolean): void;
  event?(e: SimEvent, s: Session): void;
  reset?(s: Session): void;
}

/** One continuous world with one aircraft in it: owns the simulation and everything that presents it. */
export class Session {
  readonly data = new FlightData();
  readonly hud = new Hud();
  readonly rig: CameraRig;
  readonly replay = new Replay<SimEvent>();
  readonly followers: Follower[] = [];
  readonly pose: CockpitPose = { sw: {}, head: { yaw: 0, pitch: 0, roll: 0 }, press: {} };
  /** snapshot being shown, live or replayed */
  view: Snapshot;
  private readonly shown = newSnapshot();
  time = 0;
  paused = false;
  preset: Preset | null = null;
  showHud = true;
  outsideHud = true;
  motionBlur = 1;
  quality: Quality = LEVELS[3];
  onEvent?: (e: SimEvent) => void;
  /** hidden while a menu covers the view */
  hudOff = false;
  readonly acPos = new THREE.Vector3();
  readonly acQ = new THREE.Quaternion();
  private sunVis = 1;
  private visT = 0;
  private readonly eyeM = new THREE.Matrix4();
  private constructor(
    readonly e: RenderEngine,
    readonly w: World,
    readonly kit: StructureKit,
    readonly sprites: LightSprites,
    readonly fields: Airfields,
    readonly sim: Simulator,
    readonly env: Environment,
    readonly ac: AircraftVisual,
    readonly displays: Displays,
    readonly lamps: AircraftLamps,
  ) {
    this.view = sim.view;
    const S = w.shape;
    const cw: CamWorld = {
      ground: (x, z) => Math.max(S.at(x, z), S.inland ? S.water : 0),
      blocked: (x, y, z) => w.sim.solid(x, y, z),
      observer: (x, z, o) => this.observer(x, z, o),
    };
    this.rig = new CameraRig(cw);
    this.data.groundAt = cw.ground;
    e.overlay.add(this.hud.mesh);
    e.scene.add(ac.root);
    sim.onEvent = (x) => {
      this.replay.event(x);
      this.emit(x);
    };
    e.extras.push(
      { scene: displays.scene, target: displays.target, camera: displays.cam },
      { scene: e.overlay, target: null, camera: e.camera },
    );
  }
  private emit(x: SimEvent) {
    // there is nothing left to sit in or to hold on to
    if (x.type === 'crash') {
      const { rig } = this;
      if (rig.inside || rig.mode === 'wing' || rig.mode === 'tail') {
        rig.set('far', true);
        this.e.cut();
      }
      if (x.speed > 20) rig.jolt = 1;
    }
    for (const f of this.followers) f.event?.(x, this);
    this.onEvent?.(x);
  }
  /** Jump within the recording. Effects start afresh; an impact that has already happened is shown again. */
  seek(f: number) {
    this.replay.seek(f);
    this.renew();
    this.sought = true;
  }
  /** Forget trails, smoke and everything else that belongs to another moment. */
  renew() {
    for (const f of this.followers) f.reset?.(this);
    this.e.cut();
  }
  private sought = false;

  /** Build everything. Progress is reported by the asset loader and by `step` for the rest. */
  static async create(
    canvas: HTMLCanvasElement,
    a: AssetLoader,
    o: EngineOptions & { layers?: number },
    step: (id: string) => void,
  ): Promise<Session> {
    const e = await RenderEngine.create(canvas, o);
    step('gpu');
    const files: Record<string, Uint8Array> = {};
    const [acA, font, names] = await Promise.all([
      loadAircraft(a),
      a.rdt('ui/font.rdt'),
      a.rdt('ui/signs.rdt'),
      ...WORLD_FILES.map(async (f) => {
        files[f] = await a.bytes('world/' + f);
      }),
    ]);
    step('assets');
    setFont(font as never);
    setSigns(names as never);
    const w = await World.create(e, files, { layers: o.layers }),
      kit = new StructureKit(w.deps),
      sprites = new LightSprites(e.frame),
      fields = new Airfields(w, kit, sprites),
      sim = new Simulator(w.sim),
      env = new Environment(e, w, sim.wind),
      displays = new Displays();
    step('world');
    const ac = new AircraftVisual(acA, {
        frame: e.frame,
        light: e.light,
        shadows: e.shadows,
        atm: e.atm,
        noise: e.noises.sharp,
        displays: displays.target.texture,
      }),
      lamps = new AircraftLamps(e, ac, sprites);
    step('aircraft');
    for (const k of [0, 1])
      void w.pool
        .request<{ img: Uint8Array }>({ kind: 'chart', level: k } as never, 1)
        .then((r) => displays.setChart(k, r.img));
    return new Session(e, w, kit, sprites, fields, sim, env, ac, displays, lamps);
  }
  /** Finish materials once every system that affects lighting has been attached. */
  build() {
    this.e.build();
    this.w.build();
  }

  /**
   * Compile the pipelines of everything that can appear later, for every pass that draws it, so nothing stalls in flight.
   * Hidden objects are included. The progress moves on with every single one.
   */
  async warmup(progress: (f: number) => void) {
    const { e } = this,
      r = e.renderer,
      all = [...e.scene.children],
      [main, ...rest] = e.views,
      passes = Pass.regular,
      total = all.length * 1.5 + passes.length * 0.5 + e.extras.length;
    let n = 0;
    /** one step of the given weight */
    const step = async (weight: number, job: (done: (f: number) => void) => Promise<void>) => {
      await job((f) => progress((n + weight * f) / total));
      progress((n += weight) / total);
    };
    const reveal = async (
      scene: THREE.Object3D,
      show: THREE.Object3D[],
      target: THREE.RenderTarget | null,
      camera: THREE.Camera,
      done: (f: number) => void,
    ) => {
      const keep: [THREE.Object3D, boolean, boolean][] = [],
        hidden = scene.children.filter((k) => !show.includes(k)).map((k) => [k, k.visible] as const);
      for (const [k] of hidden) k.visible = false;
      for (const k of show)
        k.traverse((o) => {
          keep.push([o, o.visible, o.frustumCulled]);
          o.visible = true;
          o.frustumCulled = false;
        });
      const job = compile(r, target, scene, camera, done);
      for (const [o, vis, cull] of keep) {
        o.visible = vis;
        o.frustumCulled = cull;
      }
      for (const [k, vis] of hidden) k.visible = vis;
      await job;
    };
    // drawing nothing creates the attachments, whose formats the pipelines are built for
    const none = new THREE.Scene();
    for (const { target, camera } of [...e.views, ...e.extras]) if (target) draw(r, target, none, camera);
    r.setRenderTarget(null);
    for (const p of passes) await step(0.5, (done) => p.compile(r, done));
    for (const k of all) await step(1, (done) => reveal(e.scene, [k], main.target, main.camera, done));
    for (const v of rest)
      await step((all.length * 0.5) / rest.length, (done) => reveal(e.scene, all, v.target, v.camera, done));
    for (const x of e.extras) await step(1, (done) => reveal(x.scene, [...x.scene.children], x.target, x.camera, done));
  }
  /** Put the aircraft at the start of a preset. Streaming continues in `frame`; `ready` tells when the surroundings are in. */
  async start(p: Preset, o: StartOptions = {}) {
    const { sim, w, env, e } = this;
    this.preset = p;
    const x = p.x * 1000,
      z = p.z * 1000,
      S = w.shape,
      gh = Math.max(S.at(x, z), S.inland ? S.water : 0),
      flying = p.speed > 0,
      y = p.agl ? gh + (flying ? p.alt : 1.81) : p.alt,
      air = isa(y),
      v = !flying ? 0 : p.speed < 5 ? p.speed * air.a : machFromCas(p.speed * 0.514444, air.p) * air.a;
    // the camera goes there with the next frame, and the weather is that of the place at once
    e.camAbs[0] = x;
    e.camAbs[1] = y;
    e.camAbs[2] = z;
    env.hours = o.time ?? p.time;
    env.set(o.weather ?? p.weather, 0);
    if (p.air) env.tune(p.air);
    sim.ac.tempOffset = env.now.dT;
    sim.ap.off(sim.ac);
    sim.ac.init({
      pos: [x, y, z],
      heading: p.hdg * DEG,
      speed: v,
      gamma: (p.gamma ?? 0) * DEG,
      fuel: o.fuel ?? p.fuel,
      running: !p.cold,
      gearDown: p.gear ?? !flying,
      throttle: p.throttle,
    });
    sim.wind.reset();
    const u = sim.input;
    u.pitch = u.roll = u.yaw = u.brakeL = u.brakeR = u.airbrake = 0;
    u.gearDown = p.gear ?? !flying;
    u.thrL = u.thrR = sim.ac.thr[0];
    if (!flying && !p.cold) sim.ac.sys.sw.pbrake = true;
    sim.sync();
    this.replay.clear();
    this.view = sim.view;
    this.data.route = p.route;
    this.data.leg = 0;
    this.data.reset();
    this.paused = false;
    this.rig.set(cameraOf(p), true);
    this.rig.straight();
    this.rig.zoom = 1;
    this.rig.jolt = 0;
    this.renew();
    if (this.clouds) {
      const h = p.hdg * DEG,
        d = Math.max(v * 14, 1500);
      this.clouds.set(env.sky, this.quality.clouds);
      this.clouds.part([x, y, z], [Math.sin(h) * d, -Math.cos(h) * d], !!p.sunlit);
    }
  }
  /** Streaming state around the camera, 0..1. */
  get ready() {
    const { w, e } = this,
      n =
        (this.city?.loading ?? 0) +
        (this.roads?.loading ?? 0) +
        (this.forest?.loading ?? 0) +
        this.fields.loading +
        this.kit.town.loading;
    if (w.tree.loading) return w.tree.progress;
    return n || w.shade.pending(e.camAbs, e.light.dir.value) ? 0.99 : 1;
  }

  /** What the surroundings still wait for. */
  get stage(): 'terrain' | 'city' | 'woods' | 'shade' | null {
    return this.w.tree.loading
      ? 'terrain'
      : (this.city?.loading ?? 0) + (this.roads?.loading ?? 0) + this.fields.loading + this.kit.town.loading
        ? 'city'
        : this.forest?.loading
          ? 'woods'
          : this.ready < 1
            ? 'shade'
            : null;
  }

  /** Advance and draw one frame. */
  frame(dt: number, draw = true) {
    const { sim, e, w, rig, ac, env, data } = this,
      live = !this.replay.playing,
      run = this.paused && live ? 0 : dt;
    this.time += run;
    if (live) {
      if (run) {
        sim.ac.cloudiness = this.cloudAt?.(sim.ac.pos) ?? 0;
        sim.advance(run);
        this.replay.record(sim.view, run);
      }
      this.view = sim.view;
    } else {
      const ev = this.replay.play(dt, this.shown);
      this.view = this.shown;
      for (const x of ev) this.emit(x);
      if (this.sought) {
        this.sought = false;
        const c = this.replay.events.find((x) => x.e.type === 'crash' && x.t <= this.replay.t);
        if (c && this.fx) {
          // wreckage and smoke as old as they are at this point of the recording
          this.fx.event(c.e, this);
          for (let k = Math.min(this.replay.t - c.t, 12); k > 0; k -= 0.08)
            this.fx.update(this.view, this, Math.min(k, 0.08));
        }
      }
    }
    const v = this.view,
      fdt = live ? run : this.replay.paused ? 0 : dt * this.replay.rate;
    env.update(run);
    this.fields.socks.set(env.now.wind, env.now.from);
    if (this.clouds) {
      this.clouds.set(env.sky, this.quality.clouds);
      this.clouds.move(run, env.now.wind, env.now.from);
    }
    rig.update(v, Math.min(dt, 0.05));
    e.setCamera(rig.pos, rig.q, rig.fov);
    // --- aircraft pose and its light environment
    e.rel([v[CH.x], v[CH.y], v[CH.z]], this.acPos);
    this.acQ.set(v[CH.qx], v[CH.qy], v[CH.qz], v[CH.qw]);
    this.cockpit(v, dt);
    ac.update(v, this.pose, fdt);
    ac.place(this.acPos, this.acQ, e.camera.position);
    ac.root.visible = v[CH.crashed] < 1.5;
    e.shadowTarget = this.acPos;
    const dist = this.acPos.distanceTo(e.camera.position);
    ac.showPilotHead = !rig.inside;
    const scale = e.height / (2 * Math.tan((rig.fov * DEG) / 2));
    ac.selectLod(rig.inside ? 1000 : scale / Math.max(1, dist), rig.inside);
    ac.seal(scale);
    const pool = this.puddles(rig.pos);
    if (this.frames++ % 15 === 0 || e.fresh) this.level = this.w.shape.freshWater(rig.pos[0], rig.pos[2], 3000);
    e.mirror.follow(pool || this.level, dt, e.fresh);
    ac.reflect((v[CH.agl] < 110 && v[CH.surf] === 0) || (pool > 0 && v[CH.agl] < 60));
    this.lights(v, dt);
    this.lamps.update(v, this.acPos, this.acQ, fdt);
    // --- instruments
    const m = sim.wind.mean;
    data.windKt = hyp(m[0], m[2]) / 0.514444;
    data.windDir = ((Math.atan2(-m[0], m[2]) * 180) / Math.PI + 360) % 360;
    const ap = sim.ap;
    data.ap.on = ap.on;
    data.ap.alt = !Number.isNaN(ap.alt);
    data.ap.hdg = !Number.isNaN(ap.hdg);
    data.update(v, fdt, live);
    this.eyeM.copy(ac.root.matrix).invert();
    _eye.copy(e.camera.position).applyMatrix4(this.eyeM);
    const sw = sim.ac.sys.sw;
    this.hud.conformal = rig.inside;
    this.hud.brightness = 0.35 + sw.kn_hud * 0.8;
    this.hud.update(v, data, e.camera, e.outH, _eye, dt, e.frame.night.value as number);
    this.hud.mesh.visible &&=
      this.showHud && !this.hudOff && v[CH.crashed] < 0.5 && (rig.inside || (this.outsideHud && live));
    if (rig.inside || dist < 14)
      this.displays.update(e.renderer, v, data, dt, {
        battery: sim.ac.sys.battery,
        auto: sim.ac.sys.auto,
        tvc: sw.tvc,
      });
    for (const f of this.followers) f.update(v, this, fdt, live);
    w.update(dt, this.time);
    e.mirror.shore = (e.frame.wet.value as number) <= 0.02;
    e.mirror.seen = w.watery || !e.mirror.shore;
    if (draw) e.render(dt, this.time);
  }
  /** Height of the water around the camera, looked up now and then. */
  private level = 0;
  private frames = 0;
  /** Level of the wet airfield the camera is on, 0 when there is none: rain water there mirrors its surroundings. */
  private puddles(c: V3): number {
    if ((this.e.frame.wet.value as number) < 0.04) return 0;
    for (const a of this.w.shape.fields) if (c[1] - a.elev < 70 && a.ground.sd(c[0], c[2]) > -300) return a.elev + 0.02;
    return 0;
  }
  /** cloud density at a point, provided by the cloud system */
  cloudAt?: (p: V3) => number;

  private cockpit(v: Snapshot, dt: number) {
    const s = this.sim.ac.sys.sw,
      P = this.pose;
    for (const [k, x] of Object.entries(s)) {
      const t = typeof x === 'number' ? x : x ? 1 : 0;
      P.sw[k] = damp(P.sw[k] ?? t, t, 18, dt);
    }
    for (const k of Object.keys(P.press)) P.press[k] = Math.max(0, P.press[k] - dt * 5);
    // the pilot looks into the turn and checks the instruments
    const lk = clamp(-Math.atan2(-this.data.ub[0], this.data.ub[1]) * -0.35, -0.6, 0.6),
      g = clamp((v[CH.nz] - 1) * 0.05, -0.1, 0.35);
    P.head.yaw = damp(P.head.yaw, lk + Math.sin(this.time * 0.31) * 0.12, 2.2, dt);
    P.head.pitch = damp(
      P.head.pitch,
      clamp((v[CH.nz] - 1) * 0.06, -0.1, 0.35) * 0.5 - g * 0.3 + Math.sin(this.time * 0.23) * 0.04,
      2.4,
      dt,
    );
    P.head.roll = damp(P.head.roll, clamp(v[CH.p] * -0.1, -0.2, 0.2), 4, dt);
  }
  private lights(v: Snapshot, dt: number) {
    const { ac, e } = this,
      night = e.frame.night.value as number,
      main = v[CH.main] > 0.5,
      ess = v[CH.ess] > 0.5,
      sw = this.sim.ac.sys.sw;
    // glow of the turbine end of the duct: luminance of a hot body in cd/m2, about 0.1 at 900 K and 40 at 1140 K, so it only shows in the dark
    const pre = this.e.frame.pre.value as number,
      glow = (T: number) => {
        const x = 3e10 * Math.exp(-23200 / Math.max(300, T)) * NIT * pre;
        return x / (1 + x);
      };
    // behind a burning afterburner the flaps are red-hot and lit by the fire: a few thousand cd/m2, a tenth of the fire itself
    const metal = (egt: number, ab: number) => glow(lerp(egt, 1430, ab)),
      lit = (ab: number) => Math.min(ab * 2600 * NIT * pre, 0.11);
    (ac.heat.value as THREE.Vector4).set(
      metal(v[CH.egtL], v[CH.abL]),
      metal(v[CH.egtR], v[CH.abR]),
      lit(v[CH.abL]),
      lit(v[CH.abR]),
    );
    // displays keep their own brightness: bright enough by day, dimmed for the dark-adapted eye
    ac.displayGain.value = (0.15 + sw.kn_mfd) * (0.34 * (1 - night) + 0.1 * night);
    ac.panelLight.value = ess ? sw.kn_panel * (0.02 + 0.1 * night) : 0;
    ac.flood.value = main ? sw.kn_flood * 0.035 * night : 0;
    ac.key.value = 1 + 3.2 * night;
    const ln = (n: string, leg: number) => {
      const d = leg > 0.99,
        m = leg > 0.01 && !d,
        on = ess ? 1 : 0;
      ac.setLamp(n, m ? 0.9 * on : 0, d ? 0.75 * on : 0, d ? 0.2 * on : 0);
    };
    ln('lamp_gear_n', v[CH.legN]);
    ln('lamp_gear_l', v[CH.legL]);
    ln('lamp_gear_r', v[CH.legR]);
    const m = this.data.master,
      bl = (this.time * 3) % 1 < 0.6 ? 1 : 0;
    ac.setLamp('lamp_warning', m === 'W' ? 1.0 * bl : 0, 0.01, 0.005);
    ac.setLamp('lamp_caution', m === 'C' ? 0.75 : 0, m === 'C' ? 0.27 : 0, 0.004);
    statusLamps(v, { parkBrake: !!sw.pbrake, autopilot: this.sim.ap.on }, bl, (part, c) =>
      ac.setLamp(part, c[0], c[1], c[2]),
    );
    // sun visibility at the aircraft: terrain, buildings and cloud between it and the sun
    this.visT -= dt;
    if (this.visT <= 0 || e.fresh) {
      this.visT = 0.1;
      const d = e.light.dir.value as THREE.Vector3,
        p: V3 = [v[CH.x], v[CH.y], v[CH.z]];
      let s = this.w.shade.lit(p);
      if (s > 0.01 && v[CH.agl] < 500)
        for (let t = 9; t < 420; t *= 1.32)
          if (this.w.sim.solid(p[0] + d.x * t, p[1] + d.y * t, p[2] + d.z * t)) {
            s = 0;
            break;
          }
      this.sunVis = s * (this.cloudShade?.(p) ?? 1);
    }
    ac.sunVis.value = e.fresh ? this.sunVis : damp(ac.sunVis.value as number, this.sunVis, 7, dt);
  }
  cloudShade?: (p: V3) => number;
  city?: City;
  forest?: Forest;
  roads?: Highways;
  traffic?: Traffic;
  boats?: Boats;
  clouds?: Clouds;
  fx?: Effects;
  vision?: Vision;
  /** A good place to watch from: beside the nearest runway, otherwise the closest open ground ahead of the aircraft. */
  private observer(x: number, z: number, o: V3) {
    let b = 1e12;
    for (const a of AIRFIELDS)
      for (const r of a.runways) {
        const t = r.hdg * DEG,
          ux = Math.sin(t),
          uz = -Math.cos(t),
          dx = x - r.x * 1000,
          dz = z - r.z * 1000,
          al = clamp(dx * ux + dz * uz, -r.len * 0.32, r.len * 0.32),
          side = Math.sign(-dx * uz + dz * ux) || 1,
          px = r.x * 1000 + ux * al - uz * (r.wid / 2 + 34) * side,
          pz = r.z * 1000 + uz * al + ux * (r.wid / 2 + 34) * side,
          d = hyp(px - x, pz - z);
        if (d < b) {
          b = d;
          o[0] = px;
          o[1] = a.elev + 1.8;
          o[2] = pz;
        }
      }
    if (b > 24000) {
      const v = this.view,
        V = Math.max(60, v[CH.gs]);
      o[0] = x + (v[CH.vx] / V) * 2600;
      o[2] = z + (v[CH.vz] / V) * 2600;
      o[1] = 0;
    }
  }
}
const _eye = new THREE.Vector3();
