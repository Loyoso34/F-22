/**
 * GPU memory at the real resolution of the phone: counts every texture and buffer that the game asks WebGPU for, multisampled
 * ones included, less what it gives back. Attachments that the browser lets live in tile memory alone are counted apart.
 * One line per flight and quality level, and the largest single items.
 * Loads with a small picture, since a software renderer needs minutes for a large one, and grows to 956 x 440 at three pixels
 * per point for the measured pictures.
 * Usage: node tools/dev/app.mjs <outDir> tools/dev/memory.mjs --size 320x148 [--base url]
 *        (P=skyline,night selects the flights, LEVELS=0,3,6 the quality levels, 6 is the finest)
 */
const count = () => {
  const live = (window.__gpu = new Map()),
    BITS = {
      r8: 8,
      rg8: 16,
      rgba8: 32,
      bgra8: 32,
      r16: 16,
      rg16: 32,
      rgba16: 64,
      r32: 32,
      rg32: 64,
      rgba32: 128,
      rgb10a2: 32,
      rg11b10: 32,
      rgb9e5: 32,
      depth16: 16,
      depth24: 32,
      depth32: 32,
      stencil8: 8,
    },
    bits = (f) =>
      BITS[
        Object.keys(BITS)
          .sort((a, b) => b.length - a.length)
          .find((k) => f.startsWith(k))
      ] ?? (/^bc[14]|^etc2-rgb8|^eac-r11/.test(f) ? 4 : 8),
    size = (d) => {
      const s = d.size,
        [w, h = 1, n = 1] = Array.isArray(s) ? s : [s.width, s.height, s.depthOrArrayLayers];
      let t = 0;
      for (let i = 0; i < (d.mipLevelCount ?? 1); i++)
        t += Math.max(1, w >> i) * Math.max(1, h >> i) * (d.dimension === '3d' ? Math.max(1, n >> i) : n);
      return (t * bits(d.format) * (d.sampleCount ?? 1)) / 8;
    };
  const tile = GPUTextureUsage.TRANSIENT_ATTACHMENT ?? 0,
    about = (d) => `${JSON.stringify(d.size)} ${d.format}${d.sampleCount > 1 ? ' x' + d.sampleCount : ''}`;
  const watch = (name, bytes, kind) => {
    const make = GPUDevice.prototype[name];
    GPUDevice.prototype[name] = function (d) {
      const o = make.call(this, d),
        drop = o.destroy,
        texture = kind === 'texture';
      live.set(o, {
        kind: texture && d.usage & tile ? 'tile' : kind,
        bytes: bytes(d),
        what: `${d.label ?? ''} ${texture ? about(d) : ''}`,
      });
      o.destroy = function () {
        live.delete(o);
        return drop.call(o);
      };
      return o;
    };
  };
  watch('createTexture', size, 'texture');
  watch('createBuffer', (d) => d.size, 'buffer');
};

export default async ({ page, cdp, tap, wait, log, open, W, H }) => {
  await page.addInitScript(count);
  // a software renderer is silent for longer than the game lets WebGPU be silent
  await page.addInitScript(() => localStorage.setItem('raptor.settings.1', '{"api":"webgpu"}'));
  await open('dev');
  await page.waitForFunction(() => document.getElementById('boot')?.className.match(/ready|failed/), null, {
    timeout: 170000,
  });
  await tap(W / 2, H / 2);
  await wait(400);
  await page.evaluate(() => (raptor.g.manual = true));
  const levels = (process.env.LEVELS ?? '0,1,2,3,4,5,6').split(',').map(Number);
  for (const id of (process.env.P ?? 'skyline').split(',')) {
    await page.evaluate((id) => void raptor.g.start(id), id);
    await page.waitForFunction(() => raptor.g.state === 'flight', null, { timeout: 170000 });
    await page.evaluate(() => raptor.settle(3, 25000));
    const phone = { width: 956, height: 440, deviceScaleFactor: 3, mobile: true };
    await cdp.send('Emulation.setDeviceMetricsOverride', phone);
    await wait(500);
    for (const level of levels) {
      const r = await page.evaluate(async (level) => {
        const { g, s } = raptor,
          e = s.e;
        g.governor.to(level);
        for (let i = 0; i < 2; i++) {
          g.step(1 / 60, true);
          await e.renderer.backend.device.queue.onSubmittedWorkDone();
        }
        const all = [...window.__gpu.values()],
          sum = (k) => Math.round(all.filter((o) => o.kind === k).reduce((a, o) => a + o.bytes, 0) / 1e6);
        const c = e.renderer.domElement;
        return {
          canvas: [c.width, c.height],
          textures: sum('texture'),
          buffers: sum('buffer'),
          total: sum('texture') + sum('buffer'),
          tileOnly: sum('tile'),
          top: all
            .sort((a, b) => b.bytes - a.bytes)
            .slice(0, 14)
            .map((o) => `${(o.bytes / 1e6).toFixed(1)} MB ${o.kind} ${o.what}`),
        };
      }, level);
      const { top, ...rest } = r;
      log(id, `level ${level}`, JSON.stringify(rest));
      if (level === levels.at(-1)) for (const t of top) log('   ', t);
    }
    await cdp.send('Emulation.setDeviceMetricsOverride', { ...phone, width: W, height: H, deviceScaleFactor: 1 });
  }
};
