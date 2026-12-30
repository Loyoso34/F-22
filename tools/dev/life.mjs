/**
 * What happens around the flight, in the running application with real touches: cockpit switches and displays, tilt control,
 * going to the background, turning the phone, coming back after the system closed the page, losing the GPU, licence texts.
 * Nothing is drawn (`blind`), so it is quick on a machine without a GPU.
 * Usage: node tools/dev/app.mjs <outDir> tools/dev/life.mjs [--gl] [--base url]      (without --size: the touches need a phone's screen)
 */
export default async ({ page, cx, cdp, shot, tap, wait, log, open, expect, W, H }) => {
  const gl = process.argv.includes('--gl'),
    bad = [],
    ok = (name, pass, info = '') => {
      if (!pass) bad.push(name);
      log(pass ? 'ok  ' : 'FAIL', name, info);
    },
    ev = (f, a) => page.evaluate(f, a);
  const ready = async () => {
      await page.waitForFunction(
        () => window.raptor && document.getElementById('boot')?.className.match(/ready|failed/),
        null,
        { timeout: 170000 },
      );
      await tap(200, H / 2);
      await wait(900);
    },
    state = () => ev(() => raptor.g.state),
    until = (s, ms = 60000) => page.waitForFunction((s) => raptor.g.state === s, s, { timeout: ms });
  const hide = (on) =>
    ev((on) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => on });
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => (on ? 'hidden' : 'visible'),
      });
      document.dispatchEvent(new Event('visibilitychange'));
    }, on);
  await open('dev&blind');
  await ready();
  ok('menu after the tap', (await state()) === 'menu');

  // licence texts
  const lic = await ev(async () => {
    const a = document.querySelector('a[data-t=licenses]'),
      r = await fetch(a.href);
    return { href: a.getAttribute('href'), status: r.status, size: (await r.text()).length };
  });
  ok('licence texts', lic.status === 200 && lic.size > 5000, JSON.stringify(lic));

  // cockpit by touch: every control that can be brought into view must react to a finger
  await ev(() => void raptor.g.start('free'));
  await until('flight');
  await wait(300);
  await ev(() => {
    raptor.s.rig.set('cockpit', true);
    raptor.g.set.v.lookReturn = false;
  });
  const list = await ev(() => raptor.s.ac.man.cockpit.controls.map((c) => [c.id, c.kind]));
  let moved = 0;
  const dead = [];
  for (const [id, kind] of list) {
    const p = await ev(async (id) => {
      const { s, g } = raptor,
        c = s.ac.man.cockpit.controls.find((q) => q.id === id),
        eye = s.ac.man.eye ?? [0, 1.185, -6.35],
        d = c.p.map((v, i) => v - eye[i]);
      s.rig.lookYaw = Math.atan2(d[0], -d[2]);
      s.rig.lookPitch = Math.atan2(d[1], Math.hypot(d[0], d[2]));
      g.lookT = 0;
      await new Promise((r) => setTimeout(r, 380));
      g.lookT = 0;
      const V = s.e.camera.position.clone().set(...c.p);
      V.applyMatrix4(s.ac.root.matrix).project(s.e.camera);
      return { x: (V.x * 0.5 + 0.5) * innerWidth, y: (0.5 - V.y * 0.5) * innerHeight, z: V.z };
    }, id);
    const snap = () =>
        ev(() => {
          const { s, g } = raptor;
          return (
            JSON.stringify([
              s.sim.ac.sys.sw,
              s.sim.input.gearDown,
              s.sim.ap.on,
              s.sim.ap.alt,
              s.sim.ap.hdg,
              s.data.target ?? s.data.wp ?? 0,
              s.displays.range,
              s.hud.declutter,
              s.showHud,
              s.pose.press[0],
            ]) + JSON.stringify(s.pose.press)
          );
        }),
      a = await snap(),
      top = await ev((p) => {
        const e = document.elementFromPoint(p.x, p.y);
        return e ? e.className : '';
      }, p);
    if (p.x < 0 || p.y < 0 || p.x > W || p.y > H) {
      dead.push(`${id} out of view ${p.x.toFixed(0)},${p.y.toFixed(0)}`);
      continue;
    }
    if (!/look|stick-zone/.test(top)) {
      dead.push(`${id} under ${top}`);
      continue;
    }
    await tap(p.x, p.y);
    await wait(60);
    if ((await snap()) !== a) moved++;
    else dead.push(`${id} (${kind})`);
  }
  ok(
    'cockpit controls react to a finger',
    dead.length === 0,
    `${moved} of ${list.length}${dead.length ? ', not: ' + dead.join('; ') : ''}`,
  );

  // tilt control with made-up sensor events: the attitude when switched on is neutral, then roll the phone by 14 degrees and pitch it by 12
  await ev(() => void raptor.g.start('free'));
  await until('flight');
  const tilt = (alpha, beta, gamma) =>
    ev(
      (o) => {
        dispatchEvent(new DeviceOrientationEvent('deviceorientation', o));
      },
      { alpha, beta, gamma },
    );
  const on = await ev(async () => {
    DeviceOrientationEvent.requestPermission = async () => 'granted';
    /* the player's consent */
    raptor.g.set.v.tilt = true;
    const ok = await raptor.g.tilt.enable();
    raptor.g.tilt.recentre();
    return ok;
  });
  ok('tilt switched on', on);
  await tilt(0, 0.1, -45);
  await wait(300);
  for (let i = 0; i < 12; i++) await tilt(0, 0.1 * (i & 1), -45);
  await wait(200);
  const t0 = await ev(() => [raptor.g.tilt.x, raptor.g.tilt.y]);
  for (let i = 0; i < 14; i++) await tilt(0, 14 + 0.1 * (i & 1), -45);
  await wait(300);
  const t1 = await ev(() => [raptor.g.tilt.x, raptor.g.tilt.y, raptor.s.sim.input.roll]);
  for (let i = 0; i < 14; i++) await tilt(0, 0.1 * (i & 1), -33);
  await wait(300);
  const t2 = await ev(() => [raptor.g.tilt.x, raptor.g.tilt.y, raptor.s.sim.input.pitch]);
  ok('tilt neutral', Math.abs(t0[0]) < 0.05 && Math.abs(t0[1]) < 0.05, t0.map((v) => v.toFixed(2)).join(' '));
  ok('tilt roll', Math.abs(t1[0]) > 0.2, t1.map((v) => v.toFixed(2)).join(' '));
  ok('tilt pitch', Math.abs(t2[1]) > 0.2, t2.map((v) => v.toFixed(2)).join(' '));
  await ev(() => {
    raptor.g.set.v.tilt = false;
    raptor.g.tilt.disable();
  });

  // turning the phone pauses the flight and asks to turn it back
  await page.setViewportSize({ width: H, height: W });
  await wait(500);
  const turn = await ev(() => getComputedStyle(document.getElementById('turn')).display);
  ok('upright: paused, asks to turn', (await state()) === 'paused' && turn !== 'none', turn);
  await page.setViewportSize({ width: W, height: H });
  await wait(500);
  ok(
    'landscape again: still paused, notice gone',
    (await state()) === 'paused' &&
      (await ev(() => getComputedStyle(document.getElementById('turn')).display)) === 'none',
  );
  await ev(() => raptor.g.resume());
  ok('goes on', (await state()) === 'flight');

  // a flight that has loaded while the phone was held upright waits for the player
  await ev(() => void raptor.g.start('islands'));
  await wait(200);
  await page.setViewportSize({ width: H, height: W });
  await until('paused');
  const at = await ev(() => raptor.s.sim.ac.pos.slice());
  await wait(600);
  ok(
    'loaded while upright: paused from the start',
    (await ev((p) => Math.hypot(...raptor.s.sim.ac.pos.map((v, i) => v - p[i])), at)) === 0,
  );
  await page.setViewportSize({ width: W, height: H });
  await wait(300);
  await ev(() => raptor.g.resume());

  // to the background with a finger on the stick
  const { down } = await ev(() => {
    const r = document.querySelector('.stick').getBoundingClientRect();
    return { down: [r.left + r.width / 2, r.top + r.height / 2] };
  });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ id: 1, x: down[0], y: down[1] }] });
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [{ id: 1, x: down[0] + 30, y: down[1] + 20 }],
  });
  await wait(120);
  const held = await ev(() => raptor.g.controls.stickHeld);
  await hide(true);
  await wait(300);
  const h1 = await ev(() => ({
    s: raptor.g.state,
    held: raptor.g.controls.stickHeld,
    sx: raptor.g.controls.stickX,
    snd: raptor.g.sound.ctx?.state,
    save: JSON.parse(sessionStorage.getItem('raptor.restore')),
    t: raptor.s.sim.view.time ?? 0,
  }));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await wait(700);
  ok(
    'hidden: paused, stick released, sound off, flight saved',
    held &&
      h1.s === 'paused' &&
      !h1.held &&
      h1.sx === 0 &&
      h1.snd !== 'running' &&
      h1.save?.resume === true &&
      !!h1.save.o.at,
    JSON.stringify({ before: held, ...h1, save: h1.save && { resume: h1.save.resume, at: !!h1.save.o?.at } }),
  );
  await hide(false);
  const away = await ev(() => raptor.g.away);
  ok('time in the background is not loading time', away > 900 && away < 5000, `${away.toFixed(0)} ms`);
  await wait(500);
  ok(
    'back: paused, sound on',
    (await state()) === 'paused' && (await ev(() => raptor.g.sound.ctx?.state)) === 'running',
  );

  // the system closed the page in the background
  await hide(true);
  await wait(100);
  const kept = await ev(() => JSON.parse(sessionStorage.getItem('raptor.restore')));
  await page.reload();
  await ready();
  await until('flight', 90000);
  const b = await ev(() => {
      const a = raptor.s.sim.ac;
      return { x: a.pos[0] / 1000, z: a.pos[2] / 1000, alt: a.pos[1], fuel: a.fuel, h: raptor.s.env.hours };
    }),
    k = kept.o;
  ok(
    'flight restored after the page was closed',
    Math.hypot(b.x - k.at.x, b.z - k.at.z) < 1.5 && Math.abs(b.alt - k.at.alt) < 80 && Math.abs(b.h - k.time) < 0.1,
    JSON.stringify({ kept: k.at, now: b }),
  );
  // a reload by the player goes to the menu
  await page.reload();
  await ready();
  await wait(600);
  ok('reload by the player opens the menu', (await state()) === 'menu', await state());

  // the GPU is lost in flight: with WebGPU its whole process is killed
  await ev(() => void raptor.g.start('islands'));
  await until('flight');
  await wait(1500);
  const was = await ev(() => raptor.s.sim.ac.pos.slice());
  expect(/Device Lost/);
  const whole = await cx.browser().newBrowserCDPSession();
  await Promise.all([
    page.waitForNavigation({ timeout: 30000 }),
    gl
      ? ev(() => raptor.s.e.renderer.getContext().getExtension('WEBGL_lose_context').loseContext())
      : whole.send('Browser.crashGpuProcess'),
  ]);
  await ready();
  await until('flight', 90000);
  const p = await ev(() => raptor.s.sim.ac.pos.slice());
  ok(
    'flight goes on after the GPU was lost',
    Math.hypot(p[0] - was[0], p[2] - was[2]) < 3000,
    `${Math.hypot(p[0] - was[0], p[2] - was[2]).toFixed(0)} m apart`,
  );
  log(bad.length ? 'FAILED: ' + bad.join(', ') : 'all checks passed');
  if (bad.length) throw new Error(bad.length + ' checks failed');
};
