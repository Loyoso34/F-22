import { MenuCamera } from '../camera/menu';
import type { CamMode } from '../camera/rig';
import { SPOTS } from '../world/design';
import { DEG, KT, clamp, damp } from '../core/math';
import { F22 } from '../sim/config';
import { Deck } from '../input/deck';
import { CockpitTouch } from '../input/cockpit';
import { Tilt } from '../input/gyro';
import { PilotControls } from '../input/pilot';
import { FrameStats, Governor } from '../perf/governor';
import { DeviceTest } from '../perf/device';
import { Overlay } from '../perf/overlay';
import type { CrashReason, SimEvent } from '../sim/aircraft';
import { CH } from '../sim/snapshot';
import { MenuUi, clock } from '../ui/menu';
import { Panels } from '../ui/panels';
import { SettingsSheet } from '../ui/settings';
import { show, wait } from '../ui/dom';
import { setLang, t } from './i18n';
import type { Key } from './i18n';
import { PRESETS } from './presets';
import type { Preset, PresetId } from './presets';
import type { Session, StartOptions } from './session';
import type { SettingsStore } from './settings';

export type State = 'menu' | 'travel' | 'flight' | 'paused' | 'replay' | 'lost';
/** What the game asks of the sound system. */
export interface Sound {
  unlock(): void;
  active(on: boolean): void;
  tick(kind: 'tap' | 'switch' | 'detent'): void;
}
const raf = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
export const RESTORE_KEY = 'raptor.restore';

/** Application state machine: menu, flight, pause, replay and loss, plus the display loop and browser lifecycle. */
export class Game {
  state: State = 'menu';
  readonly controls: PilotControls;
  readonly deck: Deck;
  readonly tilt = new Tilt();
  readonly menu: MenuUi;
  readonly panels: Panels;
  readonly settings: SettingsSheet;
  readonly governor = new Governor();
  readonly stats = new FrameStats();
  readonly overlay: Overlay;
  readonly device: DeviceTest;
  sound: Sound | null = null;
  /** while shaders are being compiled the world streams, but nothing is drawn and no render target may change */
  hold = false;
  /** the page is being unloaded: browsers then report it as hidden, which must not look like a flight left in the background */
  private leaving = false;
  /** the page is going to load itself again, and this flight goes on after that */
  goOn = false;
  /** ms the page has spent in the background, where neither drawing nor loading goes on; and since when, while it is there */
  private away = 0;
  private awaySince = 0;
  private onDrawn: (() => void) | null = null;
  /** external clock for automated tests; the display loop stands still while it is set */
  manual = false;
  /** skip drawing while everything else runs, for tests on machines without a GPU */
  blind = false;
  private last = 0;
  private drift = 0;
  private readonly cam = new MenuCamera();
  private readonly upright = matchMedia('(orientation: portrait)');
  private readonly pick: CockpitTouch;
  private preset: Preset = PRESETS[1];
  private options: StartOptions = {};
  /** the camera to go back to after a replay */
  private camera: CamMode = 'orbit';
  private lookHeld = false;
  private lookT = 9;
  private lostT = -1;
  private lock: WakeLockSentinel | null = null;
  private infoT = 0;
  private fade = 0;
  private fadeTo = 1;
  private job = 0;
  private settingsFrom: 'menu' | 'paused' = 'menu';
  private saveT = 0;

  constructor(
    readonly s: Session,
    readonly set: SettingsStore,
    readonly ui: HTMLElement,
  ) {
    const v = set.v;
    this.controls = new PilotControls(v);
    this.menu = new MenuUi(set);
    this.settings = new SettingsSheet(set, s.e.info.api === 'webgpu' ? 'WebGPU' : 'WebGL 2');
    this.deck = new Deck(ui, this.controls, v);
    this.overlay = new Overlay(this);
    this.device = new DeviceTest(this);
    this.panels = new Panels(s, {
      resume: () => this.resume(),
      restart: () => void this.start(this.preset.id, this.options),
      replay: () => this.startReplay(),
      settings: () => this.openSettings('paused'),
      menu: () => void this.toMenu(),
      exitReplay: () => this.endReplay(),
      camera: () => this.nextCamera(this.state === 'paused'),
      hud: () => this.cycleHud(),
      gear: () => this.toggleGear(),
    });
    this.panels.attach(ui);
    ui.append(
      this.menu.main,
      this.menu.fly,
      this.menu.about,
      this.settings.root,
      this.device.root,
      this.overlay.el,
      this.device.bar,
      this.panels.curtain,
      this.panels.toastEl,
    );
    this.pick = new CockpitTouch(s);
    this.pick.onGear = () => this.toggleGear();
    this.pick.onHud = () => this.cycleHud();
    this.menu.onStart = (id, o) => void this.start(id, o);
    this.menu.onSettings = () => this.openSettings('menu');
    this.settings.onBack = () => {
      show(this.settings.root, false);
      if (this.settingsFrom === 'menu') this.menu.open('main');
      else show(this.panels.pause, true);
    };
    this.settings.onTilt = async (on) => {
      if (!on) {
        this.tilt.disable();
        return true;
      }
      return this.tilt.enable();
    };
    this.settings.onRecentre = () => this.tilt.recentre();
    this.settings.onDiagnostics = () => {
      show(this.settings.root, false);
      this.device.open();
    };
    this.device.onBack = () => {
      show(this.device.root, false);
      if (this.state === 'menu') this.settingsFrom = 'menu';
      show(this.settings.root, true);
    };
    this.settings.onNotice = (k) => this.panels.toast(t(k));
    const d = this.deck;
    d.onButton = (b) => {
      this.sound?.tick('tap');
      if (b === 'pause') this.pause();
      else if (b === 'camera') this.nextCamera();
      else if (b === 'gear') this.toggleGear();
      else if (b === 'airbrake') this.controls.airbrake = !this.controls.airbrake;
      else if (b === 'systems') this.panels.toggleSide();
      else this.toggleAutopilot();
    };
    d.onLook = (dx, dy) => {
      const k = (this.s.rig.fov / 50) * 0.0052;
      this.s.rig.drag(-dx * k, dy * k);
    };
    d.onLookHeld = (h) => {
      this.lookHeld = h;
      this.lookT = 0;
    };
    d.onPinch = (k) => this.s.rig.pinch(k);
    d.onDetent = () => this.sound?.tick('detent');
    d.onDoubleTap = () => {
      this.lookT = 99;
      this.s.rig.straight();
    };
    d.onTap = (x, y) => {
      if (this.panels.sideOpen) {
        this.panels.toggleSide(false);
        return;
      }
      if (this.state === 'flight' && this.pick.tap(x, y, innerWidth, innerHeight)) this.sound?.tick('switch');
    };
    s.onEvent = (e) => this.event(e);
    this.cam.onFade = (f) => {
      this.fade = f;
    };
    this.cam.onCut = () => s.e.cut();
    set.on((_s, k) => this.applySettings(k));
    this.governor.onChange = () => this.resize();
    addEventListener('resize', () => this.resize());
    visualViewport?.addEventListener('resize', () => this.resize());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.awaySince = performance.now();
        this.pause();
        this.sound?.active(false);
        if (!this.leaving) this.saveState();
      } else {
        if (this.awaySince) this.away += performance.now() - this.awaySince;
        this.awaySince = this.last = 0;
        this.sound?.active(true);
        void this.wake();
      }
    });
    addEventListener('pagehide', () => {
      this.pause();
      this.saveState();
      this.leaving = true;
    });
    addEventListener('pageshow', () => {
      this.leaving = false;
    });
    this.upright.addEventListener('change', (e) => {
      if (e.matches) this.pause();
      this.resize();
    });
  }
  // ---------------------------------------------------------------- preferences and size
  private applySettings(k: string | null) {
    const v = this.set.v,
      all = k === null,
      { s } = this;
    if (all || k === 'lang') {
      setLang(v.lang);
      this.deck.relabel();
      this.panels.refresh();
      this.settings.draw();
    }
    if (all || k === 'quality') this.governor.mode(v.quality);
    if (all || k === 'fov') s.rig.cockpitFov = v.fov;
    if (all || k === 'shake') s.rig.shake = v.shake;
    if (all || k === 'outsideHud') s.outsideHud = v.outsideHud;
    if (all || k === 'hudBright') s.sim.ac.sys.sw.kn_hud = v.hudBright;
    if (all || k === 'overlay') this.overlay.visible = v.overlay;
    if (all || k === 'dynamicWeather') s.env.dynamic = v.dynamicWeather;
    if (all || k === 'timeFlow') s.env.timeScale = v.timeFlow ? 1 : 0;
    if ((all || k === 'strain') && s.vision) s.vision.gain = v.strain ? 1 : 0;
    if (all || k === 'motionBlur') s.motionBlur = v.motionBlur ? 1 : 0;
    if (k === 'size' || k === 'stick') this.deck.layout();
    if (k === 'api') {
      this.goOn = true;
      location.reload();
    }
  }
  resize() {
    const w = innerWidth,
      h = innerHeight;
    if (w < 2 || h < 2 || this.hold) return;
    const q = this.governor.q;
    this.s.quality = q;
    this.s.e.shadows.every = this.s.e.mirror.every = q.every;
    this.s.e.resize(w, h, Math.min(3, devicePixelRatio || 1), q.scale);
    this.deck.layout();
  }

  // ---------------------------------------------------------------- state changes
  async toMenu(first = false) {
    const id = ++this.job,
      { s } = this;
    if (!first) {
      this.fadeTo = 0;
      await wait(420);
      if (id !== this.job) return;
    }
    this.closeAll();
    this.state = 'menu';
    s.replay.playing = false;
    s.paused = true;
    const p = PRESETS[0];
    s.lamps.flood = { at: [-25, 15, -33], cd: 3.2e6 };
    await s.start({ ...p, ...SPOTS.stage, camera: 'chase' }, { time: 16.95, weather: 'fair', fuel: 1 });
    s.env.tune({ cover: 0.36, cirrus: 0.4, mie: 2.6 });
    s.env.soaked = 0.6;
    s.env.holdWet = true;
    if (s.clouds) {
      s.clouds.set(s.env.sky, s.quality.clouds);
      s.clouds.part([SPOTS.stage.x * 1000, 6, SPOTS.stage.z * 1000]);
    }
    const sys = s.sim.ac.sys;
    sys.sw.canopy = false;
    sys.canopy = 0;
    s.sim.sync();
    s.showHud = false;
    s.rig.script = this.cam.run;
    this.cam.reset();
    await this.stream(id, 9000);
    if (id !== this.job) return;
    this.fadeTo = 1;
    this.menu.open('main');
    this.infoT = 0;
    void this.lock?.release().catch(() => {});
    this.lock = null;
  }
  private closeAll() {
    const p = this.panels;
    for (const e of [p.pause, p.lost, p.rep, p.travel, this.settings.root, this.device.root]) show(e, false);
    p.toggleSide(false);
    p.hint('');
    this.menu.open('none');
    this.deck.mode('off');
    this.lostT = -1;
  }
  /** Start a flight. The travel screen stays up until the terrain around the start point has arrived. */
  async start(id: PresetId, o: StartOptions = {}) {
    const job = ++this.job,
      p = { ...PRESETS.find((x) => x.id === id)!, ...o.at },
      { s, panels } = this;
    o = { ...o, at: undefined };
    this.preset = p;
    this.options = o;
    this.closeAll();
    panels.startTravel(p);
    this.state = 'travel';
    await wait(430);
    if (job !== this.job) return;
    this.fadeTo = this.fade = 1;
    s.rig.script = null;
    s.lamps.flood = null;
    s.replay.playing = false;
    s.paused = true;
    s.showHud = true;
    await s.start(p, o);
    if (job !== this.job) return;
    s.paused = true;
    s.sim.ac.sys.sw.kn_hud = this.set.v.hudBright;
    this.controls.sync(s.sim);
    s.e.post.fade.value = 1;
    await this.stream(job, 25000);
    if (job !== this.job) return;
    this.begin();
    const h: Key | null =
      p.id === 'cold' ? 'h.cold' : p.id === 'takeoff' ? 'h.takeoff' : p.id === 'landing' ? 'h.landing' : 'h.look';
    await wait(900);
    if (job === this.job && (this.state as State) === 'flight') panels.hint(t(h), 9);
  }
  private async stream(job: number, limit: number) {
    const { w } = this.s,
      now = () => performance.now() - this.away,
      t0 = now(),
      keep = w.uploadsPerFrame;
    w.uploadsPerFrame = 24;
    let calm = 0,
      best = 0;
    while (job === this.job && calm < 4 && now() - t0 < limit) {
      await raf();
      if (this.manual) await wait(12);
      const f = this.s.ready;
      best = Math.max(best, f);
      this.panels.travelProgress(best, this.s.stage);
      this.onStream?.(best);
      calm = f >= 1 ? calm + 1 : 0;
      // the light of the place is complete only now, with the shadows of its mountains
      if (calm === 1) this.s.e.cut();
    }
    w.uploadsPerFrame = keep;
    this.panels.travelProgress(1, null);
  }
  onStream?: (f: number) => void;
  private begin() {
    this.state = 'flight';
    this.s.paused = false;
    show(this.panels.travel, false);
    this.deck.mode('flight');
    this.lookT = 9;
    // held upright the picture is covered by the request to turn the phone
    if (this.upright.matches) this.pause();
    void this.wake();
  }
  pause() {
    if (this.state !== 'flight') return;
    this.state = 'paused';
    this.s.paused = true;
    this.deck.mode('off');
    this.panels.toggleSide(false);
    this.panels.hint('');
    show(this.panels.pause, true);
  }
  resume() {
    if (this.state !== 'paused') return;
    show(this.panels.pause, false);
    this.state = 'flight';
    this.s.paused = false;
    this.deck.mode('flight');
    this.last = 0;
  }
  startReplay() {
    const { s } = this;
    if (s.replay.length < 1) return;
    this.closeAll();
    this.state = 'replay';
    s.paused = false;
    s.replay.begin(Math.max(0, s.replay.length - 45));
    this.camera = s.rig.mode;
    if (s.rig.inside) s.rig.set('flyby', true);
    show(this.panels.rep, true);
    this.deck.mode('look');
    s.renew();
  }
  endReplay() {
    const { s } = this;
    s.replay.playing = false;
    show(this.panels.rep, false);
    s.rig.set(this.camera, true);
    s.e.cut();
    s.paused = true;
    if (s.sim.ac.crashed) {
      this.state = 'lost';
      this.deck.mode('off');
      show(this.panels.lost, true);
    } else {
      this.state = 'paused';
      this.deck.mode('off');
      show(this.panels.pause, true);
    }
  }
  private openSettings(from: 'menu' | 'paused') {
    this.settingsFrom = from;
    this.menu.open('none');
    show(this.panels.pause, false);
    this.settings.draw();
    show(this.settings.root, true);
  }

  // ---------------------------------------------------------------- flight actions
  private nextCamera(quiet = false) {
    const r = this.s.rig;
    r.next();
    this.lookT = 9;
    this.s.e.cut();
    if (!quiet) this.panels.toast(t(('cam.' + r.mode) as Key));
  }
  private cycleHud() {
    const { s } = this;
    if (!s.showHud) {
      s.showHud = true;
      s.hud.declutter = 0;
    } else if (s.hud.declutter < 2) s.hud.declutter++;
    else s.showHud = false;
  }
  toggleGear() {
    const { s } = this,
      ac = s.sim.ac;
    if (ac.wow && s.sim.input.gearDown) {
      this.panels.toast(t('h.gearweight'));
      return;
    }
    s.sim.input.gearDown = !s.sim.input.gearDown;
  }
  private toggleAutopilot() {
    const { ap, ac } = this.s.sim;
    if (ap.on) ap.off(ac);
    else if (!ap.engage(ac)) this.panels.toast(t('h.noap'));
    else {
      ap.toggleAlt(ac);
      if (Math.abs(ac.phi) < 0.12) ap.toggleHdg(ac);
    }
  }
  private event(e: SimEvent) {
    if (e.type === 'crash' && this.state === 'flight') {
      this.lostT = 0;
      this.reason = e.reason;
      this.deck.mode('off');
      this.panels.toggleSide(false);
    }
  }
  private reason: CrashReason = 'terrain';
  private async wake() {
    try {
      if (!this.lock && this.state === 'flight' && !document.hidden) {
        this.lock = await navigator.wakeLock.request('screen');
        this.lock.addEventListener('release', () => (this.lock = null));
      }
    } catch {
      /* the screen may dim; nothing else depends on it */
    }
  }

  /** Everything needed to rebuild this flight if the browser drops the page or the GPU. */
  saveState() {
    if (this.state === 'menu' || this.state === 'travel') {
      sessionStorage.removeItem(RESTORE_KEY);
      return;
    }
    const a = this.s.sim.ac;
    if (a.crashed) return;
    try {
      sessionStorage.setItem(
        RESTORE_KEY,
        JSON.stringify({
          preset: this.preset.id,
          resume: this.goOn || document.hidden,
          o: {
            time: this.s.env.hours,
            weather: this.s.env.id,
            fuel: a.fuel / F22.fuelMax,
            at: a.wow
              ? undefined
              : {
                  x: a.pos[0] / 1000,
                  z: a.pos[2] / 1000,
                  alt: a.pos[1],
                  agl: false,
                  hdg: a.psi / DEG,
                  speed: Math.max(140, a.cas / KT),
                  gamma: 0,
                  gear: this.s.sim.input.gearDown,
                  camera: this.s.rig.mode,
                },
          },
        }),
      );
    } catch {
      /* storage may be unavailable */
    }
  }

  // ---------------------------------------------------------------- display loop
  /** called when no frame succeeds any more */
  onBroken?: (why: string) => void;
  run() {
    let failed = 0;
    const loop = (now: number) => {
      requestAnimationFrame(loop);
      if (this.manual) return;
      try {
        this.frame(now);
        failed = 0;
      } catch (e) {
        if (!failed++) console.error(e);
        if (failed === 30) this.onBroken?.(e instanceof Error ? e.message : String(e));
      }
    };
    requestAnimationFrame(loop);
  }
  private frame(now: number) {
    if (!this.last) {
      this.last = now;
      return;
    }
    const ms = now - this.last;
    this.last = now;
    if (ms <= 0) return;
    // display intervals are whole refresh periods; removing timer noise keeps motion even, while the drift keeps true time
    let dt = ms / 1000;
    const n = Math.round(dt * 120) / 120;
    this.drift += dt;
    if (Math.abs(dt - n) < 0.0035 && n > 0) dt = n;
    this.drift -= dt;
    if (Math.abs(this.drift) > 0.02) {
      dt += this.drift;
      this.drift = 0;
    }
    dt = clamp(dt, 0.001, 0.1);
    const t0 = performance.now();
    this.step(dt, !this.blind && !this.hold);
    if (!this.hold) {
      this.onDrawn?.();
      this.onDrawn = null;
    }
    const cpu = performance.now() - t0;
    if (ms < 250) this.stats.add(ms, cpu);
    if (!this.hold && (this.state === 'flight' || this.state === 'menu' || this.state === 'replay'))
      this.governor.frame(ms, cpu);
    this.measureGpu();
    this.overlay.update(dt);
  }
  /** Draws a few complete frames one by one and reports each of them when the GPU has finished it. */
  async firstFrames(progress: (f: number) => void) {
    const n = this.blind ? 0 : 3,
      gpu = (this.s.e.renderer.backend as unknown as { device?: GPUDevice }).device;
    for (let i = 1; i <= n; i++) {
      this.hold = false;
      this.resize();
      await new Promise<void>((r) => (this.onDrawn = r));
      this.hold = true;
      await gpu?.queue.onSubmittedWorkDone();
      progress(i / n);
    }
    this.hold = false;
    this.resize();
  }
  private gpuBusy = false;
  private gpuN = 0;
  /** Time from submission to completion of a frame, sampled a few times per second where WebGPU offers it. */
  private measureGpu() {
    if (this.gpuBusy || ++this.gpuN % 6) return;
    const d = (this.s.e.renderer.backend as unknown as { device?: GPUDevice }).device;
    if (!d?.queue) return;
    this.gpuBusy = true;
    const t0 = performance.now();
    d.queue.onSubmittedWorkDone().then(
      () => {
        this.gpuBusy = false;
        this.governor.gpuSample(performance.now() - t0);
      },
      () => {
        this.gpuBusy = false;
      },
    );
  }

  /** One frame of game time. Also called directly by automated tests. */
  step(dt: number, draw = true) {
    const { s, controls: c, set } = this,
      r = s.rig,
      live = this.state === 'flight';
    if (live) {
      const g = set.v.tiltGain;
      if (this.tilt.on && set.v.tilt) {
        c.tiltX = clamp(this.tilt.x * g, -1, 1);
        c.tiltY = clamp(this.tilt.y * g, -1, 1);
      } else c.tiltX = c.tiltY = 0;
      c.apply(s.sim, dt);
      const sys = s.sim.ac.sys;
      if (sys.sw.pbrake && sys.auto < 0 && s.sim.ac.eng[0].n2 > 0.55 && (c.throttle > 0.5 || c.brakeHeld)) {
        sys.sw.pbrake = false;
        this.panels.toast(t('h.parkbrake'));
      }
      this.lookT += dt;
      r.looking =
        this.lookHeld ||
        (r.inside && this.lookT < 60 && (!set.v.lookReturn || s.view[CH.gs] < 25 || this.lookT < 1.1)) ||
        (!r.inside && r.mode !== 'orbit' && this.lookT < 1.6);
      if (this.lookHeld) this.lookT = 0;
      this.deck.update(s.view, s.data.power, s.sim.ap.on);
      if (this.panels.sideOpen && (this.infoT -= dt) < 0) {
        this.infoT = 0.25;
        this.panels.refresh();
      }
      if ((this.saveT += dt) > 5) {
        this.saveT = 0;
        this.saveState();
      }
      if (this.lostT >= 0) {
        this.lostT += dt;
        if (this.lostT > 2.6) {
          this.lostT = -1;
          this.state = 'lost';
          s.paused = false;
          this.panels.crash(this.reason);
        }
      }
    } else if (this.state === 'replay') {
      r.looking = this.lookHeld;
      this.panels.updateReplay();
    } else if (this.state === 'menu') {
      this.infoT -= dt;
      if (this.infoT < 0) {
        this.infoT = 5;
        const w = s.env.now;
        this.menu.setInfo(
          'Cape Halcyon',
          `${clock(s.env.hours)}   ${String(Math.round(w.from / 10) * 10).padStart(3, '0')}\u00b0 / ${Math.round(w.wind / 0.5144)} kt   ${Math.round(15 + w.dT)} \u00b0C`,
        );
      }
    }
    s.hudOff = !live && this.state !== 'replay';
    this.dip = damp(this.dip, this.fadeTo, 9, dt);
    s.e.post.fade.value = clamp(this.dip * (this.state === 'menu' ? this.fade : 1), 0, 1);
    s.e.post.exposureBias.value = this.state === 'menu' ? this.cam.ev : 1;
    s.frame(dt, draw);
  }
  private dip = 0;
}
