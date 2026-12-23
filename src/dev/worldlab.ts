/** Development page: flies a free camera over the streamed world. Not part of the production build. */
import * as THREE from 'three/webgpu';
import { AssetLoader } from '../core/assets';
import { DEG } from '../core/math';
import type { V3 } from '../core/math';
import { RenderEngine } from '../render/engine';
import { World } from '../world/world';
import { WORLD_FILES } from '../world/protocol';
import { StructureKit } from '../city/material';
import { LightSprites } from '../render/lights';
import { Airfields } from '../airfield/fields';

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

async function main() {
  const canvas = document.getElementById('c') as HTMLCanvasElement;
  const e = await RenderEngine.create(canvas, {
    shadowAir: 1024,
    shadowWorld: 1024,
    samples: 4,
    force: qs.get('gl') ? 'webgl2' : undefined,
  });
  state.errors.push('I ' + JSON.stringify(e.info));
  const a = new AssetLoader(),
    files: Record<string, Uint8Array> = {};
  await Promise.all(
    WORLD_FILES.map(async (f) => {
      files[f] = await a.bytes('world/' + f);
    }),
  );
  const w = await World.create(e, files),
    kit = new StructureKit(w.deps),
    sprites = new LightSprites(e.frame),
    fields = new Airfields(w, kit, sprites);
  e.light.build();
  w.build();
  const o = {
    x: 0,
    y: 200,
    z: 0,
    yaw: 0,
    pitch: -10,
    fov: 60,
    sunAz: 250,
    sunEl: 25,
    scale: 1,
    frames: 3,
    t: 20,
    agl: 0,
    wind: 0,
    moon: 0.7,
  };
  let T = 0;
  async function shot(p: Partial<typeof o>) {
    Object.assign(o, p);
    const se = o.sunEl * DEG,
      sa = o.sunAz * DEG;
    e.sun.set(Math.sin(sa) * Math.cos(se), Math.sin(se), -Math.cos(sa) * Math.cos(se));
    e.light.dir.value.copy(e.sun);
    e.moonLight = se < -0.05 ? o.moon : 0;
    e.moon.set(0.45, 0.62, 0.64).normalize();
    if (p.wind) w.waves.setState({ ...w.waves.state, wind: p.wind });
    const cam: V3 = [o.x * 1000, o.agl ? Math.max(0, w.shape.at(o.x * 1000, o.z * 1000)) + o.agl : o.y, o.z * 1000],
      q = new THREE.Quaternion().setFromEuler(new THREE.Euler(o.pitch * DEG, -o.yaw * DEG, 0, 'YXZ'));
    e.resize(innerWidth, innerHeight, devicePixelRatio, o.scale);
    e.setCamera(cam, q, o.fov);
    w.uploadsPerFrame = 1000;
    await fields.load();
    const t0 = performance.now();
    let quiet = 0;
    while (quiet < 3 && performance.now() - t0 < 25000) {
      w.update(0.016, T);
      quiet = w.tree.loading === 0 && w.pool.pending === 0 ? quiet + 1 : 0;
      await new Promise((r) => setTimeout(r, 15));
    }
    const load = performance.now() - t0;
    e.cut();
    for (let i = 0; i < o.frames; i++) {
      T = o.t + i * 0.016;
      w.update(0.016, T);
      e.render(0.016, T);
      await new Promise((r) => requestAnimationFrame(r));
    }
    await (e.renderer.backend as unknown as { device?: GPUDevice }).device?.queue.onSubmittedWorkDone();
    const inf = e.renderer.info.render;
    return {
      calls: inf.drawCalls,
      tris: inf.triangles,
      ...w.tree.stats,
      load: Math.round(load),
      hs: +w.waves.hs.toFixed(2),
    };
  }
  Object.assign(state, { e, w, shot, o, kit, sprites, fields });
  state.ready = true;
}
main().catch((x) => {
  state.errors.push('FATAL ' + (x?.stack ?? x));
  state.ready = true;
});
