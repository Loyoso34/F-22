/**
 * Drives the real application in headless Chromium with an emulated phone and real touch events.
 * Usage: node tools/dev/app.mjs <outDir> <script.mjs> [--gl] [--size WxH] [--dpr n] [--base url]
 * The script default-exports `async ({ page, shot, tap, touch, wait, log }) => {}`.
 */
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
const require = createRequire(import.meta.url);
const pw = require('playwright');
const a = process.argv.slice(2),
  out = a[0],
  opt = (k, d) => {
    const i = a.indexOf(k);
    return i < 0 ? d : a[i + 1];
  },
  [W, H] = opt('--size', '956x440').split('x').map(Number),
  dpr = +opt('--dpr', '1'),
  base = opt('--base', 'http://localhost:5173/');
mkdirSync(out, { recursive: true });
const t0 = Date.now(),
  log = (...x) => console.log(((Date.now() - t0) / 1000).toFixed(1) + 's', ...x);
const b = await pw.chromium.launch({
  args: [
    '--enable-unsafe-webgpu',
    '--use-webgpu-adapter=swiftshader',
    '--enable-features=Vulkan',
    '--use-vulkan=swiftshader',
    '--use-angle=swiftshader',
    '--ignore-gpu-blocklist',
    '--enable-unsafe-swiftshader',
    '--autoplay-policy=no-user-gesture-required',
  ],
});
const cx = await b.newContext({
    viewport: { width: W, height: H },
    deviceScaleFactor: dpr,
    hasTouch: true,
    isMobile: true,
    locale: opt('--lang', 'en-US'),
  }),
  page = await cx.newPage(),
  cdp = await cx.newCDPSession(page);
// a page that is drawing with a software GPU takes its time to go
page.setDefaultNavigationTimeout(180000);
let bad = 0;
const expected = [];
page.on('pageerror', (e) => {
  bad++;
  log('PAGEERROR', e.message, (e.stack ?? '').split('\n').slice(1, 4).join(' | '));
});
page.on('console', (m) => {
  if (expected.some((e) => e.test(m.text()))) return log('as expected:', m.text().split('\n')[0]);
  if (m.type() === 'error' || (m.type() === 'warning' && !/swiftshader|GPU stall|powerPreference/i.test(m.text()))) {
    if (m.type() === 'error') bad++;
    log(m.type().toUpperCase(), m.text().slice(0, 500));
  }
});
page.on('requestfailed', (r) => log('REQFAIL', r.url(), r.failure()?.errorText));
page.on('response', (r) => {
  if (r.status() >= 400) log('HTTP', r.status(), r.url());
});
const active = new Map();
const send = (type) =>
  cdp.send('Input.dispatchTouchEvent', { type, touchPoints: [...active].map(([id, p]) => ({ id, x: p[0], y: p[1] })) });
/** Raw multi-touch: down/move/up any number of fingers independently. */
const touch = {
  down: async (id, x, y) => {
    active.set(id, [x, y]);
    await send('touchStart');
  },
  move: async (id, x, y) => {
    active.set(id, [x, y]);
    await send('touchMove');
  },
  up: async (id) => {
    active.delete(id);
    await send(active.size ? 'touchMove' : 'touchEnd');
  },
  cancel: async () => {
    active.clear();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  },
};
const api = {
  page,
  cx,
  cdp,
  log,
  touch,
  W,
  H,
  wait: (ms) => page.waitForTimeout(ms),
  shot: async (n) => {
    await page.screenshot({ path: `${out}/${n}.png`, timeout: 180000 });
    log('shot', n);
  },
  tap: async (x, y) => {
    await touch.down(9, x, y);
    await page.waitForTimeout(40);
    await touch.up(9);
  },
  /** Messages a script provokes on purpose do not count as errors. */
  expect: (e) => expected.push(e),
  open: async (q = 'dev') => {
    await page.goto(base + (q ? '?' + q + (a.includes('--gl') ? '&gl' : '') : a.includes('--gl') ? '?gl' : ''));
  },
};
const s = await import(resolve(a[1]));
let code = 0;
try {
  await s.default(api);
} catch (e) {
  log('SCRIPT FAILED', e.message);
  code = 1;
  try {
    await page.screenshot({ path: `${out}/failure.png` });
  } catch {
    /* page already gone */
  }
}
log('errors', bad);
await b.close();
process.exit(code || (bad ? 2 : 0));
