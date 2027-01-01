/** Development page: inspects the aircraft and sky without the world. Not part of the production build. */
import * as THREE from 'three/webgpu';
import { AssetLoader } from '../core/assets';
import { DEG } from '../core/math';
import type { V3 } from '../core/math';
import { RenderEngine } from '../render/engine';
import { makeTarget } from '../render/gpu';
import { AircraftVisual, loadAircraft } from '../aircraft/visual';
import { Visual57, load57 } from '../aircraft/su57/visual';
import { CH, newSnapshot } from '../sim/snapshot';
import type { Channel } from '../sim/snapshot';

const qs = new URLSearchParams(location.search);
const w = window as unknown as Record<string, unknown>;
const state: { errors: string[]; ready: boolean } = { errors: [], ready: false };
w.lab = state;
const oe = console.error.bind(console),
  ow = console.warn.bind(console);
console.error = (...a) => {
  state.errors.push(a.map(String).join(' ').slice(0, 1500));
  oe(...a);
};
console.warn = (...a) => {
  state.errors.push('W ' + a.map(String).join(' ').slice(0, 600));
  ow(...a);
};
addEventListener('unhandledrejection', (e) => state.errors.push('rejection ' + (e.reason?.stack ?? e.reason)));

async function main() {
  const canvas = document.getElementById('c') as HTMLCanvasElement;
  const e = await RenderEngine.create(canvas, {
    shadowAir: 2048,
    shadowWorld: 1024,
    samples: 4,
    force: qs.get('gl') ? 'webgl2' : undefined,
  });
  state.errors.push('I ' + JSON.stringify(e.info));
  const displays = makeTarget(1024, 768, { name: 'displays', type: THREE.UnsignedByteType });
  const ctx = {
      frame: e.frame,
      light: e.light,
      shadows: e.shadows,
      atm: e.atm,
      noise: e.noises.sharp,
      displays: displays.texture,
    },
    ac =
      qs.get('plane') === 'su57'
        ? new Visual57(await load57(new AssetLoader()), ctx)
        : new AircraftVisual(await loadAircraft(new AssetLoader()), ctx);
  e.scene.add(ac.root);
  e.build();
  e.renderer.setRenderTarget(displays);
  e.renderer.clear(true, false, false);
  const v = newSnapshot();
  v[CH.qw] = 1;
  v[CH.y] = 300;
  const set = (o: Partial<Record<Channel, number>>) => {
    for (const [k, x] of Object.entries(o)) v[CH[k as Channel]] = x!;
  };
  set({ main: 1, ess: 1, gearCmd: 1 });
  const q = new THREE.Quaternion(),
    pos = new THREE.Vector3(),
    cam: V3 = [0, 0, 0],
    m = new THREE.Matrix4(),
    tgt = new THREE.Vector3(),
    eye = new THREE.Vector3();
  const o = {
    az: 40,
    el: 12,
    dist: 24,
    fov: 35,
    tx: 0,
    ty: 0,
    tz: 0,
    sunAz: 120,
    sunEl: 25,
    lod: -1,
    scale: 1,
    canopy: 0,
    frames: 4,
    gear: 1,
    eye: 0,
    yaw: 0,
    pitch: 0,
    legs: -1,
    doors: -1,
  };
  /** `cam`: place, right and up vector of a camera in the axes of the aircraft, as solved from a photograph */
  type View = { pos: V3; x: V3; y: V3 };
  async function shot(p: Partial<typeof o> & { snap?: Partial<Record<Channel, number>>; cam?: View }) {
    Object.assign(o, p);
    if (p.snap) set(p.snap);
    const legs = o.legs >= 0 ? o.legs : o.gear,
      dr = o.doors >= 0 ? o.doors : o.gear;
    set({ legN: legs, legL: legs, legR: legs, doorN: dr, doorL: dr, doorR: dr, canopy: o.canopy });
    if (!p.snap || !('doorF' in p.snap)) v[CH.doorF] = legs > 0 && legs < 1 ? 1 : 0;
    if (legs) set({ strutN: 0.1, strutL: 0.1, strutR: 0.1 });
    const a = o.az * DEG,
      el = o.el * DEG,
      se = o.sunEl * DEG,
      sa = o.sunAz * DEG;
    e.sun.set(Math.sin(sa) * Math.cos(se), Math.sin(se), -Math.cos(sa) * Math.cos(se));
    q.set(v[CH.qx], v[CH.qy], v[CH.qz], v[CH.qw]);
    // azimuth measured from the nose, clockwise seen from above
    tgt.set(o.tx, o.ty, o.tz).applyQuaternion(q);
    eye
      .set(Math.sin(a) * Math.cos(el), Math.sin(el), -Math.cos(a) * Math.cos(el))
      .multiplyScalar(o.dist)
      .add(tgt);
    m.lookAt(eye, tgt, new THREE.Vector3(0, Math.abs(o.el) > 88 ? 0 : 1, Math.abs(o.el) > 88 ? 1 : 0));
    const cq = new THREE.Quaternion().setFromRotationMatrix(m);
    if (o.eye) {
      eye.set(...ac.man.eye).applyQuaternion(q);
      cq.copy(q).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(o.pitch * DEG, -o.yaw * DEG, 0, 'YXZ')));
    }
    if (p.cam) {
      const x = new THREE.Vector3(...p.cam.x).applyQuaternion(q),
        y = new THREE.Vector3(...p.cam.y).applyQuaternion(q);
      cq.setFromRotationMatrix(m.makeBasis(x, y, x.clone().cross(y)));
      eye.set(...p.cam.pos).applyQuaternion(q);
    }
    cam[0] = eye.x + v[CH.x];
    cam[1] = eye.y + v[CH.y];
    cam[2] = eye.z + v[CH.z];
    e.resize(innerWidth, innerHeight, devicePixelRatio, o.scale);
    e.setCamera(cam, cq, o.fov);
    e.cut();
    for (let i = 0; i < o.frames; i++) {
      e.rel([v[CH.x], v[CH.y], v[CH.z]], pos);
      ac.update(v, { sw: {}, head: { yaw: 0, pitch: 0, roll: 0 }, press: {} }, 0.016);
      ac.place(pos, q, e.camera.position);
      e.shadowTarget = pos;
      const px = e.height / (2 * Math.tan((o.fov * DEG) / 2) * (p.cam ? Math.hypot(...p.cam.pos) : o.dist));
      ac.showPilotHead = !o.eye;
      ac.selectLod(o.lod >= 0 ? [1000, 40, 10, 1][o.lod] : o.eye ? 1000 : px, !!o.eye);
      e.render(0.016, i * 0.016);
      await new Promise((r) => requestAnimationFrame(r));
    }
    await (e.renderer.backend as unknown as { device?: GPUDevice }).device?.queue.onSubmittedWorkDone();
    const inf = e.renderer.info.render;
    return { calls: inf.drawCalls, tris: inf.triangles, lod: ac.currentLod };
  }
  w.lab = Object.assign(state, { e, ac, v, set, shot, o });
  await shot({});
  state.ready = true;
}
main().catch((x) => {
  state.errors.push('FATAL ' + (x?.stack ?? x));
  state.ready = true;
});
