/**
 * WebGPU that lets the game down: a shader it does not take, an empty picture, commands refused or drawing broken in flight, no
 * answer at all. Each time the page has to load itself again with WebGL 2, keep to it, and try WebGPU again after an update.
 * When WebGL 2 breaks as well, the player is told.
 * Usage: node tools/dev/app.mjs <outDir> tools/dev/fallback.mjs --size 320x148 [--base url]
 *        (CASE=shader,empty,refused,broken,setting,silent picks some; `silent` waits a minute)
 */
const KEY = 'raptor.webgpu';
export default async ({ page, tap, wait, log, open, expect, shot, H }) => {
  const cases = (process.env.CASE ?? 'shader,empty,refused,broken,setting,silent').split(','),
    bad = [],
    ok = (name, pass, info = '') => {
      if (!pass) bad.push(name);
      log(pass ? 'ok  ' : 'FAIL', name, info);
    };
  expect(/refused on purpose|given up|EncoderState|debug group|Invalid|invalid|pipeline creation failed/);
  await page.addInitScript(() => {
    const kind = localStorage.getItem('test.fault'),
      D = GPUDevice.prototype,
      build = D.createRenderPipelineAsync;
    if (kind === 'shader' || kind === 'silent')
      D.createRenderPipelineAsync = function (d) {
        if (!/ocean/.test(d.label)) return build.call(this, d);
        return kind === 'silent' ? new Promise(() => {}) : Promise.reject(new Error('refused on purpose'));
      };
    if (kind === 'empty') GPURenderPassEncoder.prototype.draw = GPURenderPassEncoder.prototype.drawIndexed = () => {};
  });
  const loaded = async () => {
      await page.waitForFunction(
        () => window.raptor && document.getElementById('boot')?.className.match(/ready|failed/),
        null,
        { timeout: 200000 },
      );
    },
    now = () =>
      page.evaluate((k) => {
        const r = JSON.parse(localStorage.getItem(k) ?? 'null');
        return { api: raptor.s.e.info.api, why: r?.why ?? null, state: raptor.g.state };
      }, KEY),
    prepare = async (kind) => {
      await page.evaluate(
        ([k, kind]) => {
          localStorage.removeItem(k);
          localStorage.removeItem('raptor.settings.1');
          localStorage.setItem('test.fault', kind);
        },
        [KEY, kind],
      );
    };
  await page.goto(new URL('licenses.txt', process.argv[process.argv.indexOf('--base') + 1]).href);
  for (const c of cases) {
    if (c === 'shader' || c === 'empty' || c === 'silent') {
      await prepare(c);
      const t = Date.now();
      await open('dev');
      await loaded();
      const s = await now();
      ok(
        `${c}: goes on with WebGL 2`,
        s.api === 'webgl2' && !!s.why,
        `${((Date.now() - t) / 1000).toFixed(0)} s, ${s.why}`,
      );
    }
    if (c === 'shader') {
      await page.reload();
      await loaded();
      ok('keeps to WebGL 2', (await now()).api === 'webgl2');
      await page.evaluate((k) => {
        const r = JSON.parse(localStorage.getItem(k));
        localStorage.setItem(k, JSON.stringify({ ...r, here: 'an older browser' }));
        localStorage.setItem('test.fault', '');
      }, KEY);
      await page.reload();
      await loaded();
      const s = await now();
      ok('tries WebGPU again after an update', s.api === 'webgpu', s.api);
    }
    if (c === 'refused' || c === 'broken') {
      await prepare('');
      await open('dev');
      await loaded();
      ok('sound WebGPU is left alone', (await now()).api === 'webgpu');
      await tap(200, H / 2);
      await wait(500);
      await page.evaluate(() => void raptor.g.start('islands'));
      await page.waitForFunction(() => raptor.g.state === 'flight', null, { timeout: 170000 });
      await wait(1500);
      const was = await page.evaluate((c) => {
        const end = GPUCommandEncoder.prototype.finish;
        if (c === 'refused')
          GPUCommandEncoder.prototype.finish = function (d) {
            this.pushDebugGroup('never closed');
            return end.call(this, d);
          };
        else
          GPURenderPassEncoder.prototype.setIndexBuffer = () => {
            throw new Error('refused on purpose');
          };
        return raptor.s.sim.ac.pos.slice();
      }, c);
      await page.waitForNavigation({ timeout: 60000 });
      await loaded();
      const s = await now();
      await tap(200, H / 2);
      await page.waitForFunction(() => raptor.g.state === 'flight', null, { timeout: 170000 });
      const p = await page.evaluate(() => raptor.s.sim.ac.pos.slice()),
        far = Math.hypot(p[0] - was[0], p[2] - was[2]);
      ok(
        `${c} in flight: the flight goes on with WebGL 2`,
        s.api === 'webgl2' && far < 5000,
        `${far.toFixed(0)} m, ${s.why}`,
      );
      if (c === 'broken') {
        await page.evaluate(() => {
          raptor.s.frame = () => {
            throw new Error('refused on purpose');
          };
        });
        await page.waitForSelector('#boot.failed', { timeout: 30000 });
        const text = await page.evaluate(() => document.getElementById('fp').textContent);
        ok('broken with WebGL 2 as well: the player is told', text === 'refused on purpose', text);
        await wait(1500);
        await shot('told');
      }
    }
    if (c === 'setting') {
      await prepare('');
      await open('dev&blind');
      await loaded();
      await tap(200, H / 2);
      await wait(500);
      await page.evaluate(() => void raptor.g.start('islands'));
      await page.waitForFunction(() => raptor.g.state === 'flight', null, { timeout: 170000 });
      await page.evaluate(() => {
        raptor.g.pause();
        raptor.g.openSettings('paused');
        document.querySelector('.tabs [data-k=graphics]').click();
      });
      const first = await page.evaluate(() => document.querySelector('.rows [data-t=api]').parentElement.textContent);
      await Promise.all([
        page.waitForNavigation({ timeout: 30000 }),
        page.evaluate(() => document.querySelector('.rows [data-v=webgl2]').click()),
      ]);
      await loaded();
      await tap(200, H / 2);
      await page.waitForFunction(() => raptor.g.state === 'flight', null, { timeout: 170000 });
      const s = await now();
      ok('chosen in the settings', s.api === 'webgl2' && s.why === null && /WebGPU/.test(first), first);
    }
  }
  await page.evaluate(() => localStorage.clear());
  log(bad.length ? 'FAILED: ' + bad.join(', ') : 'all checks passed');
  if (bad.length) throw new Error(bad.length + ' checks failed');
};
