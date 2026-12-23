// Open a dev page, wait a few seconds, print its state.  node tools/dev/probe.mjs page.html seconds "expression"
import { createRequire } from 'node:module';
const pw = createRequire(import.meta.url)('playwright'),
  [page, sec, expr] = process.argv.slice(2);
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
const p = await b.newPage({ viewport: { width: 640, height: 300 } });
const t0 = Date.now();
p.on('console', (m) => console.log(((Date.now() - t0) / 1000).toFixed(1), m.type(), m.text().slice(0, 700)));
p.on('pageerror', (e) => console.log('PAGEERROR', e.stack?.slice(0, 900)));
p.on('requestfailed', (r) => console.log('FAILED', r.url(), r.failure()?.errorText));
await p.goto('http://localhost:5173/' + page);
await p.waitForTimeout(+sec * 1000);
const r = await Promise.race([
  p.evaluate(expr ?? 'JSON.stringify(window.lab?.errors)'),
  new Promise((r) => setTimeout(() => r('main thread busy'), 4000)),
]);
console.log(r);
await Promise.race([b.close(), new Promise((r) => setTimeout(r, 2000))]);
process.exit(0);
