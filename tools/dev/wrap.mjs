/**
 * Looks for things that jump while flying. Shaders know the world only from the origin near the camera, and their pattern
 * coordinates start again every 4096 m. Draws every view as it is, with pattern coordinates one full period further
 * ("period"), with the origin moved to the next grid point ("origin"), and then the first three frames after the origin has
 * moved in mid-flight ("move"), when not everything is drawn anew. "flight" does the same for the map of cloud
 * shadows, which is renewed bit by bit on the way. All have to be the same picture.
 * Usage: node tools/dev/wrap.mjs <outDir> [--gl] [--size WxH] [--base url] [--only name,name] [--kinds period,origin,move,flight]
 */
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
const pw = createRequire(import.meta.url)('playwright'),
  a = process.argv.slice(2),
  opt = (n, d) => (a.includes(n) ? a[a.indexOf(n) + 1] : d),
  out = a[0],
  [W, H] = opt('--size', '640x296').split('x').map(Number),
  base = opt('--base', 'http://localhost:5173/'),
  list = (n) => opt(n, '').split(',').filter(Boolean),
  only = list('--only'),
  kinds = list('--kinds');
const day = { preset: 'free', weather: 'clear', time: 15 },
  VIEWS = {
    desert: { ...day, view: [-174900, 470, 6500, 250, -24, 50] },
    canyon: { ...day, view: [-148300, 1130, -18900, 130, -30, 45] },
    street: { ...day, view: [8480, 5.5, -6150, 165, -9, 50] },
    houses: { ...day, view: [560, 60, -300, 20, -30, 45] },
    wood: { ...day, view: [-25600, 60, -32300, 322, -14, 55] },
    sea: { ...day, view: [34250, 40, 10700, 60, -16, 50] },
    shallows: { ...day, view: [26900, 90, 10000, 62, -28, 55] },
    wet: { ...day, weather: 'rain', view: [11640, 7, -12118, 325, -13, 55] },
    rainStreet: { ...day, weather: 'rain', view: [8480, 5.5, -6150, 165, -16, 50] },
    night: { ...day, time: 22, view: [8480, 60, -6150, 165, -20, 50] },
    suburbs: { ...day, view: [-1500, 1500, -6900, 350, -8.6, 40] },
    traffic: { ...day, time: 22, view: [3800, 900, 2600, 300, -14, 40] },
    base: { ...day, time: 21, view: [9300, 60, -10700, 30, -8, 55] },
    airport: { ...day, view: [-10900, 60, -3200, 230, -9, 50] },
    port: { ...day, view: [1900, 120, 3600, 60, -12, 50] },
    bridge: { ...day, view: [7550, 90, -8300, 30, 0, 50] },
    marina: { ...day, view: [600, 45, -7450, 90, -10, 55] },
    cumulus: { ...day, weather: 'fair', view: [-166400, 1560, 51000, 0, -30, 50] },
    towers: { ...day, view: [1230, 125, -300, 275, 0, 60] },
    towersNight: { ...day, time: 21, view: [1140, 205, -505, 212, -30, 60] },
    hub: { ...day, view: [-4900, 160, -4900, 50, -12, 60] },
    hubNight: { ...day, time: 21, view: [-4450, 24, -5420, 20, -6, 60] },
  };
mkdirSync(out, { recursive: true });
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
});
const p = await b.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
p.on('pageerror', (e) => console.log('PAGEERROR', e.message));
await p.goto(base + 'fly.html?' + (a.includes('--gl') ? 'gl=1' : ''));
await p.waitForFunction(() => window.lab?.ready, null, { timeout: 120000 });
/**
 * Draw the frozen scene again, with the pattern coordinates `far` metres further and the origin `step` grid points further:
 * everything anew, or only the next `frames` frames.
 */
const again = (far, step, frames = 0) =>
  p.evaluate(
    async ([far, step, frames]) => {
      const { s } = window.lab,
        e = s.e,
        v = e.frame.originMod.value,
        set = Object.getPrototypeOf(v).set,
        G = 1024;
      v.set = (x, z) => set.call(v, x + far, z + far);
      const o = [0, 2].map((k) => {
        const near = Math.round(e.camAbs[k] / G) * G,
          d = e.camAbs[k] - near;
        // the engine keeps an origin that is not further away than 768 m
        return near + (step && Math.abs(d) > 256 ? Math.sign(d) * G : 0);
      });
      const moved = o[0] !== e.origin[0] || o[1] !== e.origin[2];
      if (moved || !frames) {
        [e.origin[0], e.origin[2]] = o;
        for (const f of e.onOrigin) f(e.origin);
      }
      // for six frames after a cut everything is drawn anew
      if (frames) e.exposureInstant = 0;
      else e.cut();
      for (let i = 0; i < (frames || 4); i++) {
        s.frame(0, true);
        await new Promise((r) => requestAnimationFrame(r));
      }
      await e.renderer.backend.device?.queue.onSubmittedWorkDone();
      return moved;
    },
    [far, step, frames],
  );
/**
 * Fly 64 frames up to the place where the camera is, as far as cloud shadows are concerned, and compare the fine map that has been
 * renewed bit by bit on the way with one drawn at once: share of points that differ, inside the radius that counts as up to date and
 * between it and the edge of the map, where some have to.
 */
const flight = () =>
  p.evaluate(async () => {
    const { s } = window.lab,
      { e, clouds: q } = s,
      x = e.camAbs[0],
      N = q.shade.width,
      M = 16384,
      read = () => e.renderer.readRenderTargetPixelsAsync(q.shade, 0, 0, N, N);
    for (let i = 63; i >= 0; i--) {
      e.camAbs[0] = x - 10 * i;
      q.shadows(e.renderer);
    }
    const A = await read(),
      R = q.nearR.value,
      c = q.nearC.value;
    q.full = 1;
    q.shadows(e.renderer);
    const B = await read(),
      n = [0, 0],
      bad = [0, 0],
      off = (i, m) => {
        const d = ((i + 0.5) / N) * M - m;
        return Math.abs(d - M * Math.round(d / M));
      };
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const k = Math.max(off(i, c.x), off(j, c.y)) < R ? 0 : 1;
        n[k]++;
        if (Math.abs(A[(j * N + i) * 2 + 1] - B[(j * N + i) * 2 + 1]) > 6) bad[k]++;
      }
    return { R, inside: (100 * bad[0]) / n[0], outside: (100 * bad[1]) / Math.max(1, n[1]) };
  });
const shot = async (name) => {
  const png = await p.screenshot({ timeout: 180000 });
  writeFileSync(`${out}/${name}.png`, png);
  return png.toString('base64');
};
/** Share of pixels that differ clearly, and a picture of the differences. */
const compare = (x, y) =>
  p.evaluate(
    async ([x, y]) => {
      const read = async (s) => {
          const m = await createImageBitmap(await (await fetch('data:image/png;base64,' + s)).blob()),
            c = new OffscreenCanvas(m.width, m.height),
            g = c.getContext('2d');
          g.drawImage(m, 0, 0);
          return { c, g, d: g.getImageData(0, 0, m.width, m.height) };
        },
        A = await read(x),
        B = await read(y);
      let n = 0;
      for (let i = 0; i < A.d.data.length; i += 4) {
        const d = Math.max(...[0, 1, 2].map((k) => Math.abs(A.d.data[i + k] - B.d.data[i + k])));
        if (d > 14) n++;
        for (let k = 0; k < 3; k++) A.d.data[i + k] = Math.min(255, d * 6);
      }
      A.g.putImageData(A.d, 0, 0);
      const f = new Uint8Array(await (await A.c.convertToBlob()).arrayBuffer());
      return { share: (n * 400) / A.d.data.length, png: btoa(Array.from(f, (c) => String.fromCharCode(c)).join('')) };
    },
    [x, y],
  );
let bad = 0;
for (const [name, args] of Object.entries(VIEWS)) {
  if (only.length && !only.includes(name)) continue;
  const t = Date.now();
  await p.evaluate((x) => window.lab.shot(x), { ...args, frames: 3 });
  await again(0, 0);
  const first = await shot(name + '-a');
  await again(0, 0);
  const noise = (await compare(first, await shot(name + '-b'))).share;
  const res = [];
  let away = false;
  for (const [what, far, step, frames] of [
    ['period', 4096, 0],
    ['origin', 0, 1],
    ['move1', 0, 0, 1],
    ['move2', 0, 0, 1],
    ['move3', 0, 0, 1],
  ]) {
    // the moves start from the other origin
    if (kinds.length && what !== 'origin' && !kinds.includes(what.replace(/\d/, ''))) continue;
    const moved = await again(far, step, frames),
      r = await compare(first, await shot(`${name}-${what}`));
    writeFileSync(`${out}/${name}-${what}-diff.png`, Buffer.from(r.png, 'base64'));
    if (what === 'origin') away = moved;
    if (!frames && step && !moved) res.push('origin not moved');
    else if (!frames || away) {
      const fail = r.share > noise * 2 + 0.3;
      bad += +fail;
      res.push(`${what} ${r.share.toFixed(2)} %${fail ? ' CHANGED' : ''}`);
    }
  }
  if (name === 'cumulus' && (!kinds.length || kinds.includes('flight'))) {
    await again(0, 0);
    const f = await flight(),
      fail = f.inside > 0.002 || !(f.outside > 0.1);
    bad += +fail;
    res.push(
      `flight: up to ${f.R.toFixed(0)} m ${f.inside.toFixed(3)} % differ, beyond ${f.outside.toFixed(2)} %${fail ? ' CHANGED' : ''}`,
    );
  }
  console.log(name.padEnd(12), `same again ${noise.toFixed(2)} %,`, res.join(', '), `${Date.now() - t} ms`);
}
const errs = await p.evaluate(() => window.lab.errors.filter((e) => !e.startsWith('I ')));
console.log(errs.length ? errs.slice(0, 4).join('\n') : 'no errors', bad ? `${bad} changed` : 'all the same');
await b.close();
process.exit(bad || errs.length ? 1 : 0);
