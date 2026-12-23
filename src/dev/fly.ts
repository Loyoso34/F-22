/** Development page: runs scripted flights headlessly and takes pictures. Not part of the production build. */
import * as THREE from 'three/webgpu';
import { AssetLoader } from '../core/assets';
import { Session } from '../app/session';
import type { StartOptions } from '../app/session';
import { PRESETS } from '../app/presets';
import type { PresetId } from '../app/presets';
import type { CamMode } from '../camera/rig';
import { CH } from '../sim/snapshot';
import type { Channel } from '../sim/snapshot';
import type { PilotInput } from '../sim/aircraft';
import { attachFollowers } from '../app/followers';

const qs = new URLSearchParams(location.search);
const state: { errors: string[]; ready: boolean } = { errors: [], ready: false };
(window as unknown as Record<string, unknown>).lab = state;
const oe = console.error.bind(console),
  ow = console.warn.bind(console);
console.error = (...a) => {
  state.errors.push(a.map(String).join(' ').slice(0, 3000));
  oe(...a);
};
console.warn = (...a) => {
  state.errors.push('W ' + a.map(String).join(' ').slice(0, 600));
  ow(...a);
};
addEventListener('unhandledrejection', (e) => state.errors.push('rejection ' + (e.reason?.stack ?? e.reason)));

type Step = { t: number } & Partial<PilotInput>;
interface Shot extends StartOptions {
  preset?: PresetId;
  cam?: CamMode;
  run?: number;
  script?: Step[];
  look?: [number, number];
  orbit?: [number, number];
  zoom?: number;
  fov?: number;
  frames?: number;
  /** stop this many seconds after an impact */ after?: number;
  scale?: number;
  sw?: Record<string, boolean | number>;
  act?: string;
  wait?: number;
  /** extra cloud passes before the last frame */ clouds?: number;
  auto?: number;
  /** free camera: x, y, z in metres, yaw and pitch in degrees, field of view */ view?: [
    number,
    number,
    number,
    number,
    number,
    number?,
  ];
  /** camera fixed to the airframe: eye and target in model axes (x right, y up, z aft), field of view */ body?: [
    number,
    number,
    number,
    number,
    number,
    number,
    number?,
  ];
}
async function main() {
  const canvas = document.getElementById('c') as HTMLCanvasElement,
    s = await Session.create(
      canvas,
      new AssetLoader(),
      {
        shadowAir: qs.get('full') ? 2048 : 1024,
        shadowWorld: qs.get('full') ? 1536 : 1024,
        samples: +(qs.get('msaa') ?? 4),
        force: qs.get('gl') ? 'webgl2' : undefined,
      },
      () => {},
    );
  state.errors.push('I ' + JSON.stringify(s.e.info));
  await Promise.all([attachFollowers(s), s.fields.load()]);
  s.build();
  s.displays.range = 2;
  async function shot(o: Shot) {
    const t00 = performance.now();
    s.e.resize(innerWidth, innerHeight, devicePixelRatio, o.scale ?? 1);
    s.w.uploadsPerFrame = 1000;
    if (o.preset) await s.start({ ...PRESETS.find((p) => p.id === o.preset)!, ...o.at }, o);
    if (o.cam) s.rig.set(o.cam, true);
    if (o.sw) Object.assign(s.sim.ac.sys.sw, o.sw);
    if (o.fov) s.rig.cockpitFov = o.fov;
    if (o.view) {
      const [x, y, z, yaw, pitch, fov] = o.view;
      s.rig.script = (r) => {
        r.pos[0] = x;
        r.pos[1] = y;
        r.pos[2] = z;
        r.q.setFromEuler(new THREE.Euler((pitch * Math.PI) / 180, (-yaw * Math.PI) / 180, 0, 'YXZ'));
        r.fov = fov ?? 55;
      };
      s.showHud = false;
    } else if (o.body) {
      const [x, y, z, a, b, c, fov] = o.body,
        e = new THREE.Vector3(x, y, z),
        at = new THREE.Vector3(a, b, c),
        q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(e, at, new THREE.Vector3(0, 1, 0))),
        p = new THREE.Vector3();
      s.rig.script = (r, v) => {
        const k = new THREE.Quaternion(v[CH.qx], v[CH.qy], v[CH.qz], v[CH.qw]);
        p.copy(e).applyQuaternion(k);
        r.pos[0] = v[CH.x] + p.x;
        r.pos[1] = v[CH.y] + p.y;
        r.pos[2] = v[CH.z] + p.z;
        r.q.copy(k).multiply(q);
        r.fov = fov ?? 40;
      };
      s.showHud = false;
    } else {
      s.rig.script = null;
      s.showHud = true;
    }
    if (o.act) new Function('s', o.act)(s);
    const T = o.run ?? 0,
      dt = 1 / 30,
      S = o.script ?? [];
    let hit = 0;
    for (let t = 0; t < T; t += dt) {
      if (o.after !== undefined && s.sim.ac.crashed && (hit += dt) >= o.after) break;
      for (const k of S)
        if (k.t <= t) {
          const { t: _t, ...r } = k;
          Object.assign(s.sim.input, r);
        }
      s.frame(dt, false);
      if (Math.round(t / dt) % 60 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    s.rig.looking = true;
    if (o.look) {
      s.rig.lookYaw = o.look[0];
      s.rig.lookPitch = o.look[1];
    }
    if (o.orbit) {
      s.rig.orbitYaw = o.orbit[0];
      s.rig.orbitPitch = o.orbit[1];
    }
    if (o.zoom) s.rig.zoom = o.zoom;
    // freeze the simulation while tiles arrive, then draw a few frames
    s.paused = true;
    for (let i = 0; i < 60; i++) s.frame(1 / 30, false);
    const t0 = performance.now();
    let q = 0;
    while (q < 3 && performance.now() - t0 < (o.wait ?? 22000)) {
      s.w.update(0.016, s.time);
      q = s.w.tree.loading === 0 && s.w.pool.pending === 0 ? q + 1 : 0;
      await new Promise((r) => setTimeout(r, 15));
    }
    s.paused = false;
    s.e.cut();
    const n = o.frames ?? 4,
      gpu = (s.e.renderer.backend as unknown as { device?: GPUDevice }).device,
      sky = s.clouds as unknown as { render(r: THREE.WebGPURenderer): void };
    for (let i = 0; i < n; i++) {
      s.frame(1 / 60, true);
      await new Promise((r) => requestAnimationFrame(r));
      /* the first picture sets the sun, only then can the shadows of the mountains be worked out */ if (!i)
        for (let k = 0; k < 600 && s.w.shade.pending(s.e.camAbs, s.e.light.dir.value); k++) {
          s.w.update(0.016, s.time);
          await new Promise((r) => setTimeout(r, 15));
        }
      /* clouds need many frames to settle; the rest does not */ if (i === n - 2)
        for (let k = 0; k < (o.clouds ?? 0); k++) {
          sky.render(s.e.renderer);
          if (k % 4 === 3) await gpu?.queue.onSubmittedWorkDone();
        }
    }
    s.paused = true;
    await (s.e.renderer.backend as unknown as { device?: GPUDevice }).device?.queue.onSubmittedWorkDone();
    s.rig.looking = false;
    const v = s.view,
      g = (c: Channel) => +v[CH[c]].toFixed(3),
      i = s.e.renderer.info.render;
    return {
      ms: Math.round(performance.now() - t00),
      calls: i.drawCalls,
      tris: i.triangles,
      kias: Math.round(g('cas') / 0.5144),
      alt: Math.round(g('y')),
      agl: g('agl'),
      mach: g('mach'),
      nz: g('nz'),
      a: +(g('alpha') * 57.3).toFixed(1),
      thr: g('levL'),
      n2: g('n2L'),
      ab: g('abL'),
      crash: g('crashed'),
      al: s.data.alerts.map((a) => a.id).join(),
    };
  }
  Object.assign(state, { s, shot });
  state.ready = true;
}
main().catch((x) => {
  state.errors.push('FATAL ' + (x?.stack ?? x));
  state.ready = true;
});
