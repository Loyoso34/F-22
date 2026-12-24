/** Cost of each GPU pass in the software renderer, a stand-in for shader work (not a device measurement). node tools/dev/passes.mjs '<shot args json>' [WxH] */
import { createRequire } from 'node:module';
const pw = createRequire(import.meta.url)('playwright'),
  args = JSON.parse(process.argv[2] ?? '{"preset":"free"}'),
  [W, H] = (process.argv[3] ?? '800x368').split('x').map(Number);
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
await p.goto('http://localhost:5173/fly.html?' + (process.argv[4] ?? ''));
await p.waitForFunction(() => window.lab?.ready, null, { timeout: 60000 });
const r = await p.evaluate(async (a) => {
  const { s, shot } = window.lab;
  await shot({ frames: 2, wait: 9000, ...a });
  const e = s.e,
    R = e.renderer,
    dev = R.backend.device,
    done = () => dev.queue.onSubmittedWorkDone();
  const time = async (f, n = 2) => {
      await done();
      const t = performance.now();
      for (let i = 0; i < n; i++) f();
      await done();
      return +((performance.now() - t) / n).toFixed(1);
    },
    o = {},
    c = s.clouds;
  o.sky = await time(() => e.atm.skyPass.render(R, e.atm.skyRT));
  o.aerial = await time(() => e.atm.apPass.render(R, e.atm.apRT));
  o.env = await time(() => e.light.renderEnv(R));
  if (c) {
    o.cloudTrace = await time(() => c.tracePass.render(R, c.trace));
    o.cloudResolve = await time(() => c.outPass.render(R, c.hist[0]));
    o.cloudPack = await time(() => c.packPass.render(R, c.out));
    o.cloudShadeTile = await time(() => c.shadePass.render(R, c.shade));
  }
  o.main = await time(() => {
    R.setRenderTarget(e.main);
    R.autoClear = true;
    R.render(e.scene, e.camera);
    R.autoClear = false;
  });
  o.post = await time(() => e.post.render(R, 0.016, false));
  const kids = [...e.scene.children],
    vis = kids.map((k) => k.visible),
    per = {};
  for (const k of kids) k.visible = false;
  for (const [i, k] of kids.entries()) {
    if (!vis[i]) continue;
    k.visible = true;
    const t = await time(() => {
      R.setRenderTarget(e.main);
      R.autoClear = true;
      R.render(e.scene, e.camera);
      R.autoClear = false;
    }, 1);
    k.visible = false;
    if (t > 25) per[(k.name || k.type) + i] = t;
  }
  kids.forEach((k, i) => {
    k.visible = vis[i];
  });
  o.frame = await time(() => s.frame(1 / 60, true));
  return { o, per, errs: window.lab.errors.filter((x) => !x.startsWith('I')).slice(0, 3) };
}, args);
console.log(JSON.stringify(r.o));
console.log(JSON.stringify(r.per));
if (r.errs.length) console.log(r.errs.join('\n').slice(0, 1500));
await b.close();
