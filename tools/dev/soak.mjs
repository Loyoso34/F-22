/**
 * Endurance: starts every flight in turn for several rounds, flies fast with drawing on, changes cameras and picture quality,
 * watches the replay, goes back to the menu, and writes down after a garbage collection what is still held: script memory, GPU
 * objects and their size, page elements. Memory that only fills caches is there after the first round; growth after that is a
 * leak. Without --gl it runs on WebGPU, which refuses what WebGL forgives, such as drawing with a buffer already given back.
 * It also names every shader that is built in flight, because each of them is a stutter on a phone.
 * Usage: node tools/dev/app.mjs <outDir> tools/dev/soak.mjs [--gl] --size 320x148 [--base url]
 *        (ROUNDS=3, P=canyon,skyline selects the flights, SECONDS=40 is the length of each one)
 */
export default async ({ page, cdp, tap, wait, log, open, H }) => {
  const rounds = +(process.env.ROUNDS ?? 3),
    seconds = +(process.env.SECONDS ?? 40);
  await page.addInitScript(() => {
    window.built = [];
    const watch = (type, name, label) => {
      const f = window[type]?.prototype[name];
      if (f)
        window[type].prototype[name] = function (...a) {
          window.built.push(label(a[0]));
          return f.apply(this, a);
        };
    };
    watch('GPUDevice', 'createRenderPipeline', (d) => d.label);
    watch('GPUDevice', 'createRenderPipelineAsync', (d) => d.label);
    watch('WebGL2RenderingContext', 'linkProgram', () => 'program');
  });
  await open('dev');
  await page.waitForFunction(() => document.getElementById('boot')?.className.match(/ready|failed/), null, {
    timeout: 170000,
  });
  await tap(200, H / 2);
  await wait(400);
  const all = await page.evaluate(() => {
    raptor.g.manual = true;
    return [...document.querySelectorAll('.card')].map((c) => c.dataset.id);
  });
  log(await page.evaluate(() => window.built.splice(0).length), 'shaders built while loading');
  const ids = process.env.P?.split(',') ?? all,
    table = [];
  const measure = async () => {
    for (let i = 0; i < 2; i++) {
      await cdp.send('HeapProfiler.collectGarbage');
      await wait(60);
    }
    const heap = (await cdp.send('Runtime.getHeapUsage')).usedSize / 1e6,
      gpu = await page.evaluate(() => {
        const m = raptor.s.e.renderer.info.memory;
        return {
          late: window.built.splice(0),
          geometries: m.geometries,
          textures: m.textures,
          targets: m.renderTargets,
          programs: m.programs,
          gpu: m.total / 1e6,
          nodes: document.querySelectorAll('*').length,
        };
      });
    if (gpu.late.length) log('FAIL shaders built in flight:', gpu.late.join(', '));
    delete gpu.late;
    return { heap, ...gpu };
  };
  for (let r = 0; r < rounds; r++) {
    for (const id of ids) {
      await page.evaluate((id) => void raptor.g.start(id), id);
      await page.waitForFunction(() => raptor.g.state === 'flight', null, { timeout: 170000 });
      const out = await page.evaluate(async (seconds) => {
        const { g, s } = raptor,
          { ac, ap, input } = s.sim;
        if (ac.agl > 30) {
          // straight ahead with full power, low over the city and the islands, high enough to clear the mountains
          input.gearDown = false;
          input.thrL = input.thrR = g.controls.throttle = 1;
          ap.engage(ac);
          ap.toggleHdg(ac);
          ap.alt = Math.max(ac.pos[1] + 200, Math.abs(ac.pos[0]) > 40000 ? 5200 : 1200);
        }
        const cams = ['chase', 'cockpit', 'far', 'wing', 'tail', 'flyby', 'orbit', 'close', 'runway'];
        let drawn = 0;
        for (let i = 0; i < seconds * 30; i++) {
          const draw = i % 10 === 0;
          if (i % 120 === 60) {
            const k = (i / 120) | 0;
            s.rig.set(cams[k % cams.length]);
            g.governor.to((k * 3) % 7);
          }
          g.step(1 / 30, draw);
          if (draw) {
            drawn++;
            await new Promise((r) => requestAnimationFrame(r));
          }
          if (g.state !== 'flight') break;
        }
        const end = { state: g.state, alt: ac.pos[1], mach: ac.mach };
        if (g.state === 'flight') {
          g.pause();
          g.startReplay();
          for (let i = 0; i < 20; i++) g.step(1 / 10, i % 5 === 0);
          g.endReplay();
        }
        return { ...end, drawn };
      }, seconds);
      const m = await measure();
      table.push({ r, id, ...m });
      log(
        `round ${r + 1} ${id}`,
        JSON.stringify({ ...out, ...m }, (k, v) => (typeof v === 'number' ? +v.toFixed(2) : v)),
      );
    }
    await page.evaluate(() => raptor.g.toMenu());
    await wait(1500);
    const m = await measure();
    table.push({ r, id: 'menu', ...m });
    log(
      `round ${r + 1} menu`,
      JSON.stringify(m, (k, v) => (typeof v === 'number' ? +v.toFixed(2) : v)),
    );
  }
  const last = (k) => {
    const of = (r) => table.filter((t) => t.r === r).reduce((a, t) => a + t[k], 0) / (ids.length + 1);
    return [of(rounds - 2), of(rounds - 1)];
  };
  if (rounds > 2)
    for (const k of ['heap', 'gpu', 'geometries', 'textures', 'targets', 'programs', 'nodes']) {
      const [a, b] = last(k);
      log(`${k}: round ${rounds - 1} ${a.toFixed(1)}, round ${rounds} ${b.toFixed(1)}, change ${(b - a).toFixed(2)}`);
    }
};
