/**
 * Headless visual check. Usage: node tools/dev/shoot.mjs <outDir> <script.json> [--gl] [--size WxH] [--page lab.html]
 * The script is a list of { name, args } passed to the page's `shot` function.
 */
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const pw = require('playwright');
const a = process.argv.slice(2),
  out = a[0],
  script = JSON.parse(a[1].startsWith('[') ? a[1] : readFileSync(a[1], 'utf8'));
const opt = (k, d) => {
  const i = a.indexOf(k);
  return i < 0 ? d : a[i + 1];
};
const gl = a.includes('--gl'),
  [W, H] = opt('--size', '956x440').split('x').map(Number),
  page0 = opt('--page', 'lab.html'),
  base = opt('--base', 'http://localhost:5173/'),
  q = opt('--query', '');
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
await p.goto(base + page0 + '?' + (gl ? 'gl=1&' : '') + q);
const t0 = Date.now();
await p.waitForFunction(() => window.lab && window.lab.ready, null, { timeout: 60000 });
let errs = await p.evaluate(() => window.lab.errors.splice(0));
console.log('ready', Date.now() - t0, 'ms');
for (const e of errs.slice(0, 12)) console.log(e.slice(0, 1200));
for (const s of script) {
  const t = Date.now();
  if (s.js) await p.evaluate(s.js);
  const r = await p.evaluate((x) => window.lab.shot(x), s.args);
  await p.screenshot({ path: `${out}/${s.name}.png`, timeout: 180000 });
  errs = await p.evaluate(() => window.lab.errors.splice(0));
  console.log(
    s.name,
    JSON.stringify(r),
    Date.now() - t,
    'ms',
    errs.length ? errs.slice(0, 3).join('\n').slice(0, 1500) : '',
  );
}
await b.close();
