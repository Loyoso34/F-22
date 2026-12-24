/**
 * Captures the menu scene without the aircraft as linear radiance, plus everything the path tracer needs to rebuild the same moment.
 * usage: node tools/ui/plate.mjs <outDir> [scene] [plate:WxH] [cube:N]      (BASE=url of the running simulator; use a finished build, the dev server reloads on every edit)
 */
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url),
  pw = require('playwright'),
  [out, ...jobs] = process.argv.slice(2);
const b = await pw.chromium.launch({
    args: [
      '--enable-unsafe-webgpu',
      '--use-webgpu-adapter=swiftshader',
      '--enable-features=Vulkan',
      '--use-vulkan=swiftshader',
      '--use-angle=swiftshader',
      '--ignore-gpu-blocklist',
      '--enable-unsafe-swiftshader',
    ],
  }),
  p = await b.newPage({ viewport: { width: 956, height: 440 } });
p.on('pageerror', (e) => console.log('ERR', e.message));
await p.goto((process.env.BASE ?? 'http://localhost:5173/') + '?dev&blind');
await p.waitForFunction(() => document.getElementById('boot')?.className.match(/ready|failed/), null, {
  timeout: 60000,
});
await p.mouse.click(400, 300);
await p.waitForTimeout(900);
const save = (f, d) => writeFileSync(`${out}/${f}`, d);
const shot = async (name, w, h, view, frames) => {
  const t = Date.now(),
    r = await p.evaluate(
      async ({ w, h, view, frames }) => {
        const { g, s } = raptor,
          e = s.e;
        g.manual = true;
        g.cam.i = 0;
        g.cam.t = 0;
        g.step(0.0001, false);
        s.ac.root.visible = false;
        s.lamps.flood = null;
        s.lamps.mesh.visible = false;
        e.post.exposureBias.value = 1;
        if (view)
          s.rig.script = (q) => {
            q.pos[0] = view.pos[0];
            q.pos[1] = view.pos[1];
            q.pos[2] = view.pos[2];
            q.q.set(...view.q);
            q.fov = 90;
          };
        // the ramp, its buildings and its trees are drawn by the path tracer
        const bare = () => {
          s.ac.root.visible = false;
          const l = s.fields.live.find((q) => Math.hypot(q.cx - s.rig.pos[0], q.cz - s.rig.pos[2]) < 6000);
          // (the fence stays: it stands beyond the ramp, where the picture serves as the background)
          for (const o of l.group.children)
            if (o !== l.surface.mesh && o !== l.lights && o.name !== 'wires') o.visible = false;
          s.forest.nearRoot.visible = false;
          for (const c of s.forest.cells.values())
            if (c.o && !c.bare) {
              c.bare = true;
              const q = c.o.geometry.getAttribute('tPos');
              for (let i = 0; i < q.count; i++)
                if (Math.hypot(q.getX(i) + c.x - 10528, q.getZ(i) + c.z + 11195) < 260) q.setW(i, 0);
              q.needsUpdate = true;
            }
        };
        g.resize = () => {};
        e.resize(w, h, 1, 1);
        await raptor.settle(1, 15000);
        bare();
        s.frame(0.0001, true);
        // clouds gather their samples over many frames; everything else is complete after one
        for (let i = 0; i < frames; i++) {
          s.clouds.render(e.renderer, 0);
          if (i % 4 === 3) await e.renderer.backend.device?.queue.onSubmittedWorkDone();
        }
        for (let i = 0; i < 2; i++) {
          bare();
          s.frame(0.0001, true);
          await new Promise((q) => requestAnimationFrame(q));
        }
        const px = await e.renderer.readRenderTargetPixelsAsync(e.main, 0, 0, e.width, e.height),
          u = new Uint8Array(px.buffer, px.byteOffset, px.byteLength);
        let d = '';
        for (let i = 0; i < u.length; i += 32768) d += String.fromCharCode(...u.subarray(i, i + 32768));
        return {
          d: btoa(d),
          pre: e.frame.pre.value,
          w: e.width,
          h: e.height,
          aspect: w / h,
          pos: [...s.rig.pos],
          q: s.rig.q.toArray(),
          fov: s.rig.fov,
        };
      },
      { w, h, view, frames },
    );
  save(name + '.raw', Buffer.from(r.d, 'base64'));
  delete r.d;
  save(name + '.json', JSON.stringify(r));
  console.log(name, JSON.stringify(r), Date.now() - t, 'ms');
  return r;
};
for (const j of jobs) {
  if (j === 'scene') {
    const r = await p.evaluate(() => {
      const { g, s } = raptor,
        e = s.e,
        v = s.view,
        a = s.ac;
      g.manual = true;
      g.cam.i = 0;
      g.cam.t = 0;
      g.step(0.0001, false);
      s.frame(0.0001, true);
      s.frame(0.0001, true);
      const four = (l) => l.map((q) => [q.x, q.y, q.z, q.w]),
        n = e.noise.image;
      let d = '';
      for (let i = 0; i < n.data.length; i += 32768) d += String.fromCharCode(...n.data.subarray(i, i + 32768));
      return {
        noise: btoa(d),
        noiseN: n.width,
        rows: four(a.rowData),
        matA: four(a.matA.array),
        matB: four(a.matB.array),
        materials: a.man.materials,
        scale: a.man.positionScale,
        root: a.root.matrix.toArray(),
        origin: [...e.origin],
        originMod: e.frame.originMod.value.toArray(),
        sun: e.sun.toArray(),
        sunE: e.light.sea.value.toArray(),
        pre: e.frame.pre.value,
        wet: e.frame.wet.value,
        cam: { pos: [...s.rig.pos], q: s.rig.q.toArray(), fov: s.rig.fov },
        hours: s.env.hours,
      };
    });
    save('noise.raw', Buffer.from(r.noise, 'base64'));
    delete r.noise;
    save('scene.json', JSON.stringify(r));
    console.log('scene', JSON.stringify(r).length, 'bytes');
  } else if (j.startsWith('plate:')) {
    const [w, h] = j.slice(6).split('x').map(Number);
    await shot('plate', w, h, null, 64);
  } else if (j.startsWith('cube:')) {
    // faces towards north, east, south, west and up, from a little above the camera
    const c = await p.evaluate(() => {
        const { g, s } = raptor;
        g.manual = true;
        g.cam.i = 0;
        g.cam.t = 0;
        g.step(0.0001, false);
        return [...s.rig.pos];
      }),
      k = Math.SQRT1_2,
      n = +j.slice(5);
    c[1] += 1.4;
    for (const [m, q] of [
      ['c0', [0, 0, 0, 1]],
      ['c1', [0, -k, 0, k]],
      ['c2', [0, 1, 0, 0]],
      ['c3', [0, k, 0, k]],
      ['c4', [k, 0, 0, k]],
    ])
      await shot(m, n, n, { pos: c, q }, 32);
  }
}
await b.close();
