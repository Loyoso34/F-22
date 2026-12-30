/**
 * Holds, drags, crosses the edges, lets go, again and again: the ring of the stick must not move by a hundredth of a pixel,
 * the knob must stay inside it and come back to its centre.
 * Usage: node tools/dev/app.mjs <outDir> tools/dev/stick.mjs [--gl] [--size WxH] [--base url]
 */
const SIZES = [1, 0.8, 1.3];
export default async ({ page, open, touch, wait, shot, tap, log, W, H }) => {
  const ev = (f, x) => page.evaluate(f, x),
    ok = (name, pass, info) => {
      log(pass ? 'ok  ' : 'FAIL', name, JSON.stringify(info));
      if (!pass) process.exitCode = 1;
      if (!pass) throw new Error(name);
    };
  // a phone that still has the old choice "follows thumb" stored
  await page.addInitScript(() => localStorage.setItem('raptor.settings.1', JSON.stringify({ stick: 'float' })));
  await open();
  await page.waitForFunction(() => document.getElementById('boot')?.className.match(/ready|failed/), null, {
    timeout: 170000,
  });
  await tap(W / 2, H / 2);
  await page.waitForFunction(() => raptor.g.state === 'menu', null, { timeout: 60000 });
  // the margins of an iPhone held sideways, which this browser does not have
  await ev(() => {
    for (const [k, v] of [
      ['sl', 62],
      ['sr', 62],
      ['sb', 21],
    ])
      document.documentElement.style.setProperty('--' + k, v + 'px');
  });
  await ev(() => void raptor.g.start('free'));
  await page.waitForFunction(() => raptor.g.state === 'flight', null, { timeout: 170000 });
  await wait(1500);
  // no pictures meanwhile: the software GPU would hold up every touch
  await ev(() => (raptor.g.manual = true));
  const look = () =>
    ev(() => {
      const box = (q) => {
          const r = document.querySelector(q).getBoundingClientRect();
          return { x: r.x + r.width / 2, y: r.y + r.height / 2, r: r.width / 2, w: r.width };
        },
        c = raptor.g.controls;
      return { ring: box('.stick'), knob: box('.knob'), held: c.stickHeld, sx: c.stickX, sy: c.stickY };
    });
  for (const size of SIZES) {
    await ev((k) => raptor.g.set.set('size', k), size);
    await wait(300);
    const { ring, knob } = await look(),
      still = (s) => Math.abs(s.ring.x - ring.x) < 0.01 && Math.abs(s.ring.y - ring.y) < 0.01 && s.ring.w === ring.w,
      off = (s) => Math.hypot(s.knob.x - s.ring.x, s.knob.y - s.ring.y),
      inside = (s) => off(s) + s.knob.r <= s.ring.r + 0.1,
      travel = 74 * size - 14;
    ok(
      `size ${size}: ring on the screen, knob in its centre`,
      ring.x + ring.r <= W && ring.y + ring.r <= H && ring.y > ring.r && off({ ring, knob }) < 0.6,
      ring,
    );
    let worst = 0;
    const seen = [];
    for (const [sx, sy] of [
      [0, 0],
      [ring.r * 0.8, -ring.r * 0.4],
      [-ring.r - 10, 0],
    ]) {
      await touch.down(1, ring.x + sx, ring.y + sy);
      for (const [dx, dy] of [
        [30, 14],
        [-300, -200],
        [-600, 40],
        [40, -400],
        [300, 300],
        [-20, 10],
      ]) {
        await touch.move(1, ring.x + dx, ring.y + dy);
        await wait(40);
        const s = await look(),
          m = Math.max(travel, Math.hypot(dx, dy));
        worst = Math.max(worst, off(s));
        seen.push(still(s) && inside(s) && s.held && Math.abs(s.sx - dx / m) < 0.02 && Math.abs(s.sy - dy / m) < 0.02);
      }
      await touch.up(1);
      const now = await look();
      seen.push(still(now) && !now.held && now.sx === 0 && now.sy === 0);
      await wait(400);
      const s = await look();
      seen.push(still(s) && off(s) < 0.6);
    }
    ok(`size ${size}: ring fixed, knob inside and back to the centre`, seen.every(Boolean), {
      travel,
      worst,
      seen: seen.length,
    });
  }
  await ev(() => raptor.g.set.set('size', 1));
  await wait(300);
  const { ring } = await look();
  await shot('rest');
  // a finger well above the ring turns the view and does not take the stick; throttle and stick work together
  await touch.down(1, ring.x, ring.y - ring.r - 60);
  await touch.move(1, ring.x - 40, ring.y - ring.r - 80);
  ok('above the ring: camera, not stick', !(await look()).held, {});
  await touch.up(1);
  const thr = await ev(() => {
    const r = document.querySelector('.thr').getBoundingClientRect();
    return { x: r.x + 26, y: r.y + r.height / 2, t: raptor.g.controls.throttle };
  });
  await touch.down(1, ring.x, ring.y);
  await touch.move(1, ring.x - 200, ring.y + 120);
  await touch.down(2, thr.x, thr.y);
  await touch.move(2, thr.x, thr.y - 60);
  await wait(200);
  const both = await look(),
    t = await ev(() => raptor.g.controls.throttle);
  ok(
    'stick and throttle at once',
    both.held && both.sx < -0.8 && t !== thr.t && Math.abs(both.ring.x - ring.x) < 0.01,
    [both.sx, thr.t, t],
  );
  await shot('held');
  await touch.up(2);
  await touch.up(1);
};
