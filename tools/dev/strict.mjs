/**
 * Runs the application on an adapter reduced to WebGPU features that phones offer as well, and lists every GPU error.
 * The software adapter of the build machine has optional features (32-bit float filtering, for example) that hide mistakes.
 * Usage: node tools/dev/app.mjs <outDir> tools/dev/strict.mjs [--base url]      (P=landing,night selects the flights)
 */
const KEEP = [
  'core-features-and-limits',
  'depth-clip-control',
  'depth32float-stencil8',
  'indirect-first-instance',
  'rg11b10ufloat-renderable',
  'texture-compression-etc2',
  'texture-compression-astc',
  'bgra8unorm-storage',
];
export default async ({ page, shot, tap, wait, log, open }) => {
  await page.addInitScript((keep) => {
    window.__gpu = [];
    const d = Object.getOwnPropertyDescriptor(GPUAdapter.prototype, 'features'),
      make = GPUAdapter.prototype.requestDevice;
    Object.defineProperty(GPUAdapter.prototype, 'features', {
      get() {
        return new Set([...d.get.call(this)].filter((f) => keep.includes(f)));
      },
    });
    GPUAdapter.prototype.requestDevice = async function (o) {
      const v = await make.call(this, o);
      window.__req = [...(o?.requiredFeatures ?? [])];
      v.addEventListener('uncapturederror', (e) => window.__gpu.push(e.error.message.slice(0, 300)));
      return v;
    };
  }, KEEP);
  await open('dev');
  await page.waitForFunction(() => document.getElementById('boot')?.className.match(/ready|failed/), null, {
    timeout: 170000,
  });
  log('features', await page.evaluate(() => window.__req.join(' ')));
  await tap(400, 300);
  await wait(400);
  let bad = 0;
  for (const id of (process.env.P ?? 'landing,night').split(',')) {
    await page.evaluate((id) => {
      raptor.g.manual = true;
      void raptor.start(id);
    }, id);
    await page.waitForFunction(() => raptor.g.state === 'flight', null, { timeout: 170000 });
    await page.evaluate(async () => {
      raptor.fly(1);
      await raptor.settle(2, 12000);
      for (let i = 0; i < 2; i++) {
        raptor.g.step(0.0001, true);
        await new Promise((r) => requestAnimationFrame(r));
      }
    });
    await wait(500);
    await shot(id);
    const e = await page.evaluate(() => [...new Set(window.__gpu)]);
    bad = e.length;
    log(id, e.length ? e.slice(0, 5).join('\n') : 'no GPU errors');
  }
  if (bad) throw new Error(bad + ' different GPU errors');
};
