/**
 * Main-thread cost of a frame: time spent in JavaScript while drawing, by function, with draw calls and triangles.
 * The software renderer works in another process and is waited for between frames, so it does not count. The numbers belong to this computer, not to a phone.
 * With --alloc also the memory allocated per frame, by function: garbage that has to be collected later.
 * usage: node tools/dev/cpu.mjs [preset,preset…] [frames] [--base url] [--top n] [--size WxH] [--gl] [--alloc]
 */
import { createRequire } from 'node:module';
const pw = createRequire(import.meta.url)('playwright'),
  a = process.argv.slice(2),
  opt = (n, d) => {
    const i = a.indexOf(n);
    return i < 0 ? d : a.splice(i, 2)[1];
  },
  flag = (n) => a.includes(n) && a.splice(a.indexOf(n), 1).length > 0,
  gl = flag('--gl'),
  alloc = flag('--alloc');
const base = opt('--base', 'http://localhost:5173/'),
  top = +opt('--top', 24),
  [W, H] = opt('--size', '480x220').split('x').map(Number),
  presets = (a[0] ?? 'skyline').split(','),
  frames = +(a[1] ?? 60);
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
await p.goto(base + '?dev' + (gl ? '&gl' : ''));
await p.waitForFunction(() => document.getElementById('boot')?.className.match(/ready|failed/), null, {
  timeout: 110000,
});
await p.mouse.click(W / 2, H / 2);
await p.waitForTimeout(600);
const cdp = await p.context().newCDPSession(p);
await cdp.send('Profiler.enable');
await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
for (const id of presets) {
  await p.evaluate(async (id) => {
    const { g } = window.raptor;
    g.manual = true;
    await window.raptor.start(id);
    g.manual = true;
    await window.raptor.settle(3, 15000);
  }, id);
  const run = (n) =>
    p.evaluate(async (n) => {
      const { g, s } = window.raptor,
        dev = s.e.renderer.backend.device,
        idle = () => (dev ? dev.queue.onSubmittedWorkDone() : new Promise((r) => setTimeout(r, 30))),
        T = [];
      let calls = 0,
        tris = 0;
      g.governor.level = 4;
      g.resize?.();
      for (let i = 0; i < n; i++) {
        await idle();
        const t = performance.now();
        g.step(1 / 60, true);
        T.push(performance.now() - t);
        calls += s.e.renderer.info.render.drawCalls;
        tris += s.e.renderer.info.render.triangles;
      }
      T.sort((x, y) => x - y);
      return {
        median: +T[n >> 1].toFixed(2),
        p90: +T[Math.floor(n * 0.9)].toFixed(2),
        calls: Math.round(calls / n),
        tris: Math.round(tris / n),
      };
    }, n);
  await run(12);
  await cdp.send('Profiler.start');
  const r = await run(frames),
    { profile } = await cdp.send('Profiler.stop');
  console.log(`\n${id}: median ${r.median} ms, 90 % below ${r.p90} ms, ${r.calls} draw calls, ${r.tris} triangles`);
  const by = new Map(),
    self = new Map(profile.nodes.map((n) => [n.id, 0])),
    dt = profile.timeDeltas;
  profile.samples.forEach((s, i) => self.set(s, self.get(s) + dt[i]));
  for (const n of profile.nodes) {
    const f = n.callFrame,
      k = `${f.functionName || '(anonymous)'} ${f.url.split('/').pop().split('?')[0]}:${f.lineNumber + 1}`;
    by.set(k, (by.get(k) ?? 0) + self.get(n.id));
  }
  if (alloc) {
    await cdp.send('HeapProfiler.enable');
    await cdp.send('HeapProfiler.startSampling', {
      samplingInterval: 4096,
      includeObjectsCollectedByMajorGC: true,
      includeObjectsCollectedByMinorGC: true,
    });
    await run(frames);
    const { profile: h } = await cdp.send('HeapProfiler.stopSampling'),
      m = new Map();
    let sum = 0;
    const walk = (n) => {
      const f = n.callFrame,
        k = `${f.functionName || '(anonymous)'} ${f.url.split('/').pop().split('?')[0]}:${f.lineNumber + 1}`;
      m.set(k, (m.get(k) ?? 0) + n.selfSize);
      sum += n.selfSize;
      n.children.forEach(walk);
    };
    walk(h.head);
    console.log(`allocated ${(sum / 1024 / frames).toFixed(0)} KB per frame`);
    for (const [k, v] of [...m].sort((x, y) => y[1] - x[1]).slice(0, top))
      console.log((v / 1024 / frames).toFixed(1).padStart(8), 'KB ', k);
    console.log('time');
  }
  const idle = /^\((idle|program|root)\)/;
  for (const [k, t] of [...by]
    .filter(([k]) => !idle.test(k))
    .sort((x, y) => y[1] - x[1])
    .slice(0, top))
    console.log((t / 1000 / frames).toFixed(3).padStart(8), 'ms ', k);
}
await b.close();
