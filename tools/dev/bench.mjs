/**
 * Flies the showcase of the brief in one piece: golden-hour take-off from the coast, turquoise shallows, suspension bridge,
 * islands and villas, downtown, a vertical climb through the clouds, supersonic at altitude. A closed-loop pilot moves only
 * the controls a player has; pictures are taken on the way and every stage is checked with numbers from the simulation.
 * Usage: node tools/dev/app.mjs <outDir> tools/dev/bench.mjs [--base url] [--size WxH]
 */
const PILOT = () => {
  const { g, s, settle } = raptor,
    ac = s.sim.ac,
    u = s.sim.input,
    D = Math.PI / 180,
    KT = 0.514444,
    clamp = (v, a, b) => Math.min(b, Math.max(a, v)),
    wrap = (a) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
  let legI = 0,
    spI = 0.2;
  const lever = (t) => {
      u.thrL = u.thrR = clamp(t, 0, 1);
      g.controls.throttle = u.thrL;
    },
    stats = { minAgl: 1e9, maxG: 0, maxMach: 0, frames: 0 };
  /** One sixtieth of a second, then a look at the instruments. */
  const step = () => {
    s.frame(1 / 60, false);
    stats.frames++;
    if (ac.pos[1] > 40) stats.minAgl = Math.min(stats.minAgl, ac.agl);
    stats.maxG = Math.max(stats.maxG, ac.nz);
    stats.maxMach = Math.max(stats.maxMach, ac.mach);
    if (ac.crashed) throw new Error('crashed at ' + ac.pos.map((v) => v.toFixed(0)));
  };
  const until = async (f, limit = 60, each = () => {}) => {
    for (let t = 0; t < limit; t += 1 / 60) {
      each(t);
      step();
      if (f()) return +t.toFixed(1);
      if (stats.frames % 60 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    throw new Error('stage not finished after ' + limit + ' s: ' + JSON.stringify(P.state()));
  };
  const P = {
    stats,
    u,
    ac,
    lever,
    until,
    step,
    state: () => ({
      x: +(ac.pos[0] / 1000).toFixed(2),
      z: +(ac.pos[2] / 1000).toFixed(2),
      alt: Math.round(ac.pos[1]),
      agl: Math.round(ac.agl),
      kt: Math.round(ac.cas / KT),
      mach: +ac.mach.toFixed(2),
      g: +ac.nz.toFixed(1),
      track: Math.round(ac.track / D),
      pitch: Math.round(ac.theta / D),
      fuel: Math.round(ac.fuel),
    }),
    /** Bank towards a track, hold a flight path angle (degrees). */
    fly(track, gamma, maxBank = 65) {
      const bank = clamp(wrap(track * D - ac.track) * 2.2, -maxBank * D, maxBank * D);
      u.roll = clamp(wrap(bank - ac.phi) * 1.2 - ac.p * 0.25, -0.8, 0.8);
      u.yaw = 0;
      legI = clamp(legI + (gamma * D - ac.gamma) * 0.004, -0.25, 0.25);
      u.pitch = clamp(
        (gamma * D - ac.gamma) * 2.6 + legI + (1 / Math.max(0.35, Math.cos(ac.phi)) - 1) * 0.13,
        -0.6,
        0.85,
      );
    },
    speed(kt) {
      const e = kt - ac.cas / KT;
      spI = clamp(spI + e * 0.00012, 0, 0.78);
      lever(e * 0.02 + spI);
      u.airbrake = e < -25 ? 1 : 0;
    },
    /** To a point in kilometres, at a height above sea level and an airspeed, until within `near` metres. */
    to: (x, z, alt, kt, near = 450, bank = 65) =>
      until(
        () => Math.hypot(ac.pos[0] - x * 1000, ac.pos[2] - z * 1000) < near,
        90,
        () => {
          P.fly(
            Math.atan2(x * 1000 - ac.pos[0], -(z * 1000 - ac.pos[2])) / D,
            clamp((alt - ac.pos[1]) * 0.07, -12, 14),
            bank,
          );
          P.speed(kt);
        },
      ),
    /** Pictures: camera, orbit in degrees, zoom. The flight stands still meanwhile. */
    async look(cam, yaw = 0, pitch = 0, zoom = 1) {
      s.rig.set(cam, true);
      s.rig.orbitYaw = yaw * D;
      s.rig.orbitPitch = pitch * D;
      s.rig.zoom = zoom;
      s.e.cut();
      for (let i = 0; i < 40; i++) step();
      await settle(3, 14000);
      return P.state();
    },
  };
  window.pilot = P;
};
export default async ({ page, shot, tap, wait, log, open, H }) => {
  await open('dev');
  await page.waitForFunction(() => document.getElementById('boot')?.className.match(/ready|failed/), null, {
    timeout: 170000,
  });
  await tap(200, H / 2);
  await wait(400);
  await page.evaluate(() => {
    raptor.g.manual = true;
    void raptor.start('takeoff');
  });
  await page.waitForFunction(() => raptor.g.state === 'flight', null, { timeout: 170000 });
  await page.evaluate(PILOT);
  const only = process.env.STAGES?.split(','),
    pic = async (name, ...a) => {
      if (only && !only.some((k) => name.startsWith(k))) return;
      const q = await page.evaluate((a) => pilot.look(...a), a);
      await wait(300);
      await shot(name);
      log(name, JSON.stringify(q));
    },
    go = async (name, f) => log(name, await page.evaluate(f));
  await pic('0-runway', 'chase', 25, -2);
  await go('take-off', async () => {
    const { ac, u, lever, until } = pilot;
    ac.sys.sw.pbrake = false;
    lever(1);
    await until(
      () => ac.cas > 72,
      40,
      () => {
        u.pitch = 0;
        u.yaw = Math.max(-0.4, Math.min(0.4, (Math.PI / 2 - ac.psi) * 3));
      },
    );
    const t = await until(
      () => ac.agl > 14,
      20,
      () => {
        u.yaw = 0;
        u.pitch = ac.theta < 0.2 ? 0.5 : 0.05;
      },
    );
    u.gearDown = false;
    return `airborne after ${(ac.pos[0] - 12420) | 0} m`;
  });
  await pic('1-airborne', 'chase', 0, 0);
  await go('coast', async () => {
    const p = pilot;
    await p.until(
      () => p.ac.pos[0] > 16700,
      60,
      () => {
        p.fly(90, Math.max(-4, Math.min(9, (130 - p.ac.pos[1]) * 0.1)));
        p.speed(390);
      },
    );
    return JSON.stringify(p.state());
  });
  await pic('2-ocean', 'chase', 0, 0);
  await go('bridge', async () => {
    const p = pilot;
    await p.to(17.4, -11.6, 120, 390, 900);
    await p.to(12.2, -10.3, 85, 380, 600);
    await p.to(9.6, -9.95, 70, 360, 400);
    return JSON.stringify(p.state());
  });
  await pic('3-bridge', 'chase', 0, 0);
  await go('islands', async () => {
    const p = pilot;
    await p.to(7.0, -9.3, 90, 350, 500);
    await p.to(5.6, -6.6, 110, 340, 450);
    return JSON.stringify(p.state());
  });
  await pic('4-nautilus', 'far', 0, 0);
  await go('villas', async () => {
    const p = pilot;
    await p.to(4.5, -3.5, 85, 330, 350);
    return JSON.stringify(p.state());
  });
  await pic('5-villas', 'chase', 0, 0);
  await go('downtown', async () => {
    const p = pilot;
    await p.to(3.4, -1.9, 120, 330, 400);
    await p.to(2.1, -0.9, 170, 330, 350);
    return JSON.stringify(p.state());
  });
  await pic('6-downtown', 'chase', 0, 0);
  await go('pull-up', async () => {
    const p = pilot,
      { ac, u, lever, until } = p;
    let best = null;
    const from = [ac.pos[0], ac.pos[2]];
    // towards the nearest cloud that stands over the way ahead
    for (let r = 2200; r < 14000 && !best; r += 200)
      for (let a = 0; a < 1.3 && !best; a += 0.1)
        for (const k of [1, -1]) {
          const h = ac.track + a * k,
            x = from[0] + Math.sin(h) * r,
            z = from[1] - Math.cos(h) * r;
          if (raptor.s.cloudAt?.([x, 1500, z]) > 0.4 && raptor.s.cloudAt([x, 1900, z]) > 0.4) {
            best = [x / 1000, z / 1000];
            break;
          }
        }
    if (best) {
      const d = Math.hypot(best[0] * 1000 - ac.pos[0], best[1] * 1000 - ac.pos[2]);
      if (d > 1500) await p.to(best[0], best[1], 420, 500, 900);
    }
    lever(1);
    u.airbrake = 0;
    await until(
      () => ac.gamma > 0.75,
      20,
      () => {
        u.pitch = 0.85;
        u.roll = Math.max(-0.5, Math.min(0.5, -ac.phi * 0.8 - ac.p * 0.2));
      },
    );
    return JSON.stringify({ cloud: best, ...p.state() });
  });
  await pic('7-pull', 'far', 35, -10);
  await go('vertical', async () => {
    const p = pilot,
      { ac, u, until } = p;
    await until(
      () => ac.vel[1] / Math.hypot(...ac.vel) > 0.985,
      20,
      () => {
        u.pitch = 0.5;
        u.roll = 0;
      },
    );
    u.pitch = 0;
    await until(() => ac.pos[1] > 1450, 30);
    return JSON.stringify(p.state());
  });
  await pic('8-cloud', 'chase', 0, 0);
  await go('above the clouds', async () => {
    const p = pilot,
      { ac, u, until } = p;
    u.pitch = u.roll = 0;
    await until(() => ac.pos[1] > 3600, 40);
    return JSON.stringify(p.state());
  });
  await pic('9-above', 'far', 20, 15);
  await go('level', async () => {
    // thrust carries the full weight only in dense air: over the top in a 40 degree climb on the back, upright again, and on
    const p = pilot,
      { ac, u, until } = p;
    await until(
      () => ac.gamma < 0.7,
      30,
      () => {
        u.pitch = 0.4;
        u.roll = 0;
      },
    );
    u.pitch = 0;
    await until(
      () => Math.abs(ac.phi) < 0.2,
      25,
      () => {
        u.roll = Math.max(-0.8, Math.min(0.8, -ac.phi * 0.8 - ac.p * 0.15));
      },
    );
    const track = (ac.track * 180) / Math.PI;
    await until(
      () => ac.pos[1] > 9800,
      150,
      () => {
        p.fly(track, 26, 30);
        p.lever(1);
      },
    );
    await until(
      () => ac.mach > 1.35,
      200,
      () => {
        p.fly(track, Math.max(-6, Math.min(6, (10600 - ac.pos[1]) * 0.012)), 40);
        p.lever(1);
      },
    );
    return JSON.stringify(p.state());
  });
  await pic('10-supersonic', 'chase', 0, 0);
  await pic('11-hud', 'cockpit', 0, 0);
  log('flight', JSON.stringify(await page.evaluate(() => pilot.stats)));
};
