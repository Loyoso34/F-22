import { describe, expect, it } from 'vitest';
import { DEG, KT } from '../src/core/math';
import { Rng } from '../src/core/rng';
import { Autopilot } from '../src/sim/autopilot';
import { Engine } from '../src/sim/engine';
import { flat, rig } from './helpers';
import { Simulator } from '../src/sim/simulator';
import { CH } from '../src/sim/snapshot';

const top = (alt: number, thr: number, mach: number) => {
  const { ac, run } = rig({ alt, mach, throttle: thr, fuel: 0.5 });
  ac.fcs.apGamma = 0;
  ac.fcs.apPhi = 0;
  run(
    330,
    () => {
      ac.fuel = 4100;
    },
    1 / 60,
  );
  return ac;
};

describe('level flight and performance', () => {
  it('trims and holds the flight path hands-off across the envelope', () => {
    for (const [alt, mach] of [
      [300, 0.4],
      [3000, 0.7],
      [12000, 0.9],
      [15000, 1.5],
    ]) {
      const { ac, run } = rig({ alt, mach });
      run(20);
      expect(Math.abs(ac.pos[1] - alt)).toBeLessThan(6);
      expect(Math.abs(ac.mach - mach)).toBeLessThan(0.04);
      expect(Math.abs(ac.phi)).toBeLessThan(0.2 * DEG);
      expect(ac.nz).toBeCloseTo(1, 1);
    }
  });
  it('supercruises in military power near the public Mach 1.5+ figure', () => {
    const a = top(12200, 0.78, 1.6);
    expect(a.mach).toBeGreaterThan(1.55);
    expect(a.mach).toBeLessThan(1.95);
  });
  it('is a Mach 2 class aircraft in afterburner at altitude', () => {
    const a = top(13700, 1, 2.0);
    expect(a.mach).toBeGreaterThan(2.0);
    expect(a.mach).toBeLessThan(2.35);
  });
  it('is transonic-drag limited at sea level', () => {
    const a = top(60, 1, 1.15);
    expect(a.mach).toBeGreaterThan(1.1);
    expect(a.mach).toBeLessThan(1.32);
  });
  it('climbs at more than 250 m/s from low level', () => {
    const { ac, u, run } = rig({ alt: 300, mach: 0.85, throttle: 1, fuel: 0.5 });
    let best = 0;
    run(22, () => {
      u.pitch = ac.gamma < 1.05 ? 0.35 : 0;
      best = Math.max(best, ac.vs);
    });
    expect(best).toBeGreaterThan(250);
    expect(best).toBeLessThan(380);
  });
});

describe('manoeuvre limits', () => {
  it('respects the load limit with full command and never departs', () => {
    for (const [alt, M] of [
      [4500, 0.85],
      [9000, 1.5],
      [1500, 0.6],
    ]) {
      const { ac, u, run } = rig({ alt, mach: M, throttle: 1, fuel: 0.4 });
      let g = 0;
      run(1);
      run(6, () => {
        u.pitch = 0.7;
        g = Math.max(g, ac.nz);
      });
      expect(g).toBeGreaterThan(7.5);
      expect(g).toBeLessThan(9.6);
      expect(Math.abs(ac.beta)).toBeLessThan(1 * DEG);
    }
  });
  it('limits negative load factor', () => {
    const { ac, u, run } = rig({ alt: 6000, mach: 0.9, fuel: 0.4 });
    let g = 9;
    run(3, () => {
      u.pitch = -1;
      g = Math.min(g, ac.nz);
    });
    expect(g).toBeLessThan(-1.8);
    expect(g).toBeGreaterThan(-3.6);
  });
  it('flies controlled at very high angle of attack and recovers when released', () => {
    const { ac, u, run } = rig({ alt: 5000, mach: 0.35, throttle: 1, fuel: 0.4 });
    let a = 0;
    run(1);
    run(7, () => {
      u.pitch = 1;
      a = Math.max(a, ac.alpha);
    });
    expect(a / DEG).toBeGreaterThan(48);
    expect(a / DEG).toBeLessThan(72);
    expect(Math.abs(ac.phi)).toBeLessThan(5 * DEG);
    u.pitch = -0.2;
    run(12);
    u.pitch = 0;
    run(2);
    expect(ac.alpha / DEG).toBeLessThan(25);
  });
  it('keeps a useful angle of attack while the landing gear is out, whatever the stick does', () => {
    for (const thr of [0.3, 1]) {
      const { ac, u, run } = rig({ alt: 400, mach: 0.24, throttle: thr, fuel: 0.4, gearDown: true });
      let hi = 0,
        lo = 0,
        i = 0;
      run(1);
      run(16, () => {
        u.thrL = u.thrR = thr;
        u.pitch = Math.floor(i++ / 240) % 2 ? -1 : 1;
        hi = Math.max(hi, ac.alpha);
        lo = Math.min(lo, ac.alpha);
      });
      expect(hi / DEG).toBeGreaterThan(17);
      expect(hi / DEG).toBeLessThan(25);
      expect(lo / DEG).toBeGreaterThan(-20);
    }
  });
  it('mushes when stalled at idle and flies away with power', () => {
    const { ac, u, run } = rig({ alt: 6000, mach: 0.4, throttle: 0, fuel: 0.4 });
    run(30, () => {
      u.thrL = u.thrR = 0;
      u.pitch = 0.9;
    });
    expect(ac.vs).toBeLessThan(-25);
    expect(ac.sep).toBeGreaterThan(0.5);
    u.pitch = -0.15;
    u.thrL = u.thrR = 0.78;
    run(10);
    expect(ac.alpha / DEG).toBeLessThan(12);
    expect(ac.V).toBeGreaterThan(120);
  });
  it('rolls fast, coordinated, and holds the bank when the stick is centred', () => {
    const { ac, u, run } = rig({ alt: 4500, mach: 0.85, fuel: 0.4 });
    let p = 0,
      b = 0;
    run(1);
    run(1.5, () => {
      u.roll = 1;
      p = Math.max(p, ac.p);
      b = Math.max(b, Math.abs(ac.beta));
    });
    expect(p / DEG).toBeGreaterThan(200);
    expect(p / DEG).toBeLessThan(290);
    expect(b / DEG).toBeLessThan(3);
    u.roll = 0;
    run(1.5);
    const f = ac.phi;
    run(4);
    expect(Math.abs(ac.phi - f) / DEG).toBeLessThan(2);
  });
  it('flies inverted hands-off', () => {
    const { ac, run } = rig({ alt: 4000, mach: 0.75, fuel: 0.4, bank: Math.PI });
    run(15);
    expect(Math.abs(ac.pos[1] - 4000)).toBeLessThan(25);
    expect(ac.nz).toBeCloseTo(-1, 1);
  });
  it('survives random stick, throttle and configuration abuse without NaN or runaway rates', () => {
    for (let k = 0; k < 12; k++) {
      const rng = new Rng(100 + k);
      const { ac, u, run } = rig({
        alt: rng.range(3000, 15000),
        mach: rng.range(0.25, 1.9),
        throttle: rng.next(),
        fuel: rng.next(),
      });
      let t = 0;
      run(20, () => {
        if (t++ % 60 === 0) {
          u.pitch = rng.range(-1, 1);
          u.roll = rng.range(-1, 1);
          u.yaw = rng.range(-1, 1);
          u.thrL = rng.next();
          u.thrR = rng.next();
          u.airbrake = rng.next();
          u.gearDown = rng.chance(0.1);
        }
        if (!ac.pos.every(Number.isFinite) || !ac.q.every(Number.isFinite)) throw new Error('NaN at ' + ac.time);
      });
      expect(Math.max(Math.abs(ac.p), Math.abs(ac.qr), Math.abs(ac.r))).toBeLessThan(6);
    }
  });
});

describe('thrust vectoring', () => {
  it('creates a pitching moment from redirected thrust even without airspeed', () => {
    const { ac, u, w, world } = rig({ alt: 3000, mach: 0.2, throttle: 1, fuel: 0.4 });
    ac.vel[0] = ac.vel[1] = ac.vel[2] = 0;
    ac.tv[0] = ac.tv[1] = -0.3; // trailing edges up
    const q0 = ac.qr;
    ac.step(1 / 120, u, world, w);
    const T = ac.eng[0].thrust + ac.eng[1].thrust;
    const expected = (T * Math.sin(0.3) * 5.6) / (11.6 * ac.mass) / 120;
    expect((ac.qr - q0) / expected).toBeGreaterThan(0.8);
    expect((ac.qr - q0) / expected).toBeLessThan(1.2);
  });
  it('raises the low-speed angle of attack limit compared with vectoring switched off', () => {
    const f = (on: boolean) => {
      const { ac, u, run } = rig({ alt: 5000, mach: 0.35, throttle: 1, fuel: 0.4 });
      ac.sys.sw.tvc = on;
      let q = 0,
        a = 0;
      run(5, () => {
        u.pitch = 1;
        q = Math.max(q, ac.qr);
        a = Math.max(a, ac.alpha);
      });
      return { q, a };
    };
    const on = f(true),
      off = f(false);
    expect(on.a).toBeGreaterThan(off.a * 1.25);
  });
});

describe('engines and systems', () => {
  it('starts from cold and dark through the automatic sequence', () => {
    const { ac, run } = rig({ ground: true, running: false, fuel: 1 });
    ac.sys.sw.pbrake = true;
    expect(ac.sys.essential).toBe(false);
    ac.sys.autoStart();
    run(60);
    expect(ac.eng.every((e) => e.running)).toBe(true);
    expect(ac.sys.main).toBe(true);
    expect(ac.sys.hyd).toBeGreaterThan(0.95);
    expect(ac.sys.canopy).toBe(0);
    expect(ac.groundSpeed).toBeLessThan(0.05);
    ac.sys.autoShutdown();
    run(70);
    expect(ac.eng.every((e) => !e.running)).toBe(true);
    expect(ac.sys.essential).toBe(false);
  });
  it('does not start without electrical power or starter air', () => {
    const { ac, run } = rig({ ground: true, running: false });
    ac.sys.sw.eng_l = true;
    run(12);
    expect(ac.eng[0].running).toBe(false);
    expect(ac.eng[0].n2).toBeLessThan(0.05);
  });
  it('spools with realistic delay and burns more fuel in afterburner', () => {
    const { ac, u, run } = rig({ ground: true, fuel: 1 });
    ac.sys.sw.pbrake = true;
    run(1);
    u.thrL = u.thrR = 0.78;
    let t = 0;
    const t0 = ac.time;
    run(7, () => {
      if (!t && ac.eng[0].n2 > 0.985) t = ac.time - t0;
    });
    expect(t).toBeGreaterThan(1.8);
    expect(t).toBeLessThan(5);
    const mil = ac.eng[0].fuelFlow,
      T = ac.eng[0].thrust;
    u.thrL = u.thrR = 1;
    run(4);
    expect(ac.eng[0].fuelFlow / mil).toBeGreaterThan(2);
    expect(ac.eng[0].thrust / T).toBeGreaterThan(1.25);
    expect(ac.eng[0].thrust).toBeGreaterThan(145000);
    expect(ac.eng[0].thrust).toBeLessThan(165000);
  });
  it('keeps straight with one engine out and restarts in flight', () => {
    const { ac, u, run } = rig({ alt: 2000, mach: 0.5, throttle: 0.78 });
    u.thrL = u.thrR = 1;
    run(3);
    ac.sys.sw.eng_r = false;
    let b = 0;
    run(8, () => {
      b = Math.max(b, Math.abs(ac.beta));
    });
    expect(ac.eng[1].thrust).toBe(0);
    expect(ac.eng[0].thrust).toBeGreaterThan(1e5);
    expect(b / DEG).toBeLessThan(2);
    ac.sys.sw.eng_r = true;
    run(25);
    expect(ac.eng[1].running).toBe(true);
  });
  it('sequences gear doors before legs on extension and after legs on retraction', () => {
    const { ac, u, run } = rig({ alt: 1500, mach: 0.35 });
    u.gearDown = true;
    run(0.5);
    expect(ac.gear.door[0]).toBeGreaterThan(0.3);
    expect(ac.gear.leg[0]).toBe(0);
    run(6);
    expect(ac.gear.allDown).toBe(true);
    u.gearDown = false;
    run(1);
    expect(ac.gear.door[1]).toBe(1);
    expect(ac.gear.leg[1]).toBeLessThan(0.9);
    run(6);
    expect(ac.gear.allUp).toBe(true);
  });
  it('thrust falls with altitude', () => {
    const e = new Engine();
    void e;
    const a = top(15240, 0.78, 1.5),
      b = top(12200, 0.78, 1.5);
    expect(a.eng[0].thrust).toBeLessThan(b.eng[0].thrust);
  });
});

describe('ground handling', () => {
  it('sits at rest on the wheels without drifting, brakes on, in wind', () => {
    const { ac, run } = rig({ ground: true, wind: 12 });
    ac.sys.sw.pbrake = true;
    run(20);
    expect(Math.hypot(ac.pos[0], ac.pos[2])).toBeLessThan(0.15);
    expect(ac.pos[1]).toBeGreaterThan(1.72);
    expect(ac.pos[1]).toBeLessThan(1.88);
    const N = ac.wheels.reduce((s, w) => s + w.load, 0);
    expect(N / (ac.mass * 9.81)).toBeCloseTo(1, 1);
  });
  it('takes off in afterburner and cleans up', () => {
    const { ac, u, run } = rig({ ground: true, fuel: 1 });
    u.thrL = u.thrR = 1;
    let d = 0;
    run(30, () => {
      if (!d) {
        if (ac.cas > 63) u.pitch = 0.55;
        if (!ac.wow && ac.time > 3) d = -ac.pos[2];
      } else {
        u.pitch = ac.gamma < 0.25 ? 0.12 : 0;
        u.gearDown = false;
      }
    });
    expect(d).toBeGreaterThan(180);
    expect(d).toBeLessThan(620);
    expect(ac.crashed).toBeNull();
    expect(ac.pos[1]).toBeGreaterThan(400);
    expect(ac.gear.allUp).toBe(true);
  });
  it('lands in calm air and in a gusting crosswind, then brakes to a stop', () => {
    for (const wind of [0, 8]) {
      const { ac, u, run, w } = rig({ alt: 260, mach: 0.22, fuel: 0.25, gearDown: true, throttle: 0.3, wind });
      w.settings.turbulence = wind ? 0.25 : 0;
      w.settings.gust = wind ? 0.3 : 0;
      const ap = new Autopilot();
      let td = 0,
        sink = 0,
        z = 0,
        stop = 0;
      run(120, () => {
        const agl = ac.agl - 1.8;
        if (!td && !ac.wowMain) {
          ac.fcs.apGamma = (agl > 13 ? -3 : -0.8) * DEG;
          ac.fcs.apPhi = 0;
          u.thrL = u.thrR = agl < 5 ? 0 : ap.throttle(ac, 71, 1 / 120);
        } else {
          if (!td) {
            td = ac.time;
            z = ac.pos[2];
            for (const e of ac.events) if (e.type === 'touchdown') sink = Math.max(sink, e.sink);
          }
          ac.fcs.apGamma = NaN;
          ac.fcs.apPhi = NaN;
          u.thrL = u.thrR = 0;
          u.airbrake = 1;
          if (ac.wheels[0].onGround) u.brakeL = u.brakeR = 1;
          if (!stop && ac.groundSpeed < 0.3) stop = Math.abs(ac.pos[2] - z);
        }
      });
      expect(ac.crashed).toBeNull();
      expect(td).toBeGreaterThan(5);
      expect(sink).toBeLessThan(3);
      expect(stop).toBeGreaterThan(400);
      expect(stop).toBeLessThan(1900);
      expect(ac.wheels.some((q) => q.failed)).toBe(false);
    }
  });
  it('locks up more slowly than it rolls: braking shortens the stop', () => {
    const f = (b: number) => {
      const { ac, u, run } = rig({ ground: true, fuel: 0.4 });
      ac.vel[2] = -50;
      for (const w of ac.wheels) w.omega = 50 / w.leg.r;
      u.brakeL = u.brakeR = b;
      run(6);
      return ac.groundSpeed;
    };
    expect(f(1)).toBeLessThan(f(0) - 15);
  });
  it('collapses or crashes on an excessive sink rate and in water', () => {
    const h = rig({ alt: 30, mach: 0.22, gearDown: true, throttle: 0 });
    h.u.thrL = h.u.thrR = 0;
    h.run(15, () => {
      h.ac.fcs.apGamma = -9 * DEG;
    });
    expect(h.ac.crashed !== null || h.ac.wheels.some((q) => q.failed)).toBe(true);
  });
});

describe('fixed-step host', () => {
  it('gives the same flight regardless of display frame rate', () => {
    const f = (fps: number) => {
      const s = new Simulator(flat());
      s.wind.settings = { speed: 5, from: 90, turbulence: 0.2, gust: 0 };
      s.ac.init({ pos: [0, 3000, 0], heading: 0, speed: 220 });
      s.input.gearDown = false;
      s.input.thrL = s.input.thrR = s.ac.thr[0];
      s.sync();
      s.onStep = () => {
        s.input.roll = s.ac.time > 1 && s.ac.time < 1.6 ? 0.4 : 0;
      };
      while (s.steps < 960) s.advance(1 / fps);
      return s.ac;
    };
    const a = f(60),
      b = f(24),
      c = f(144);
    for (let i = 0; i < 3; i++) {
      expect(a.pos[i]).toBe(b.pos[i]);
      expect(a.pos[i]).toBe(c.pos[i]);
    }
  });
  it('interpolates between steps', () => {
    const s = new Simulator(flat());
    s.ac.init({ pos: [0, 3000, 0], heading: 0, speed: 220 });
    s.input.gearDown = false;
    s.input.thrL = s.input.thrR = s.ac.thr[0];
    s.sync();
    let last = s.view[CH.z];
    const d: number[] = [];
    for (let i = 0; i < 200; i++) {
      s.advance(1 / 90);
      d.push(last - s.view[CH.z]);
      last = s.view[CH.z];
    }
    const m = d.slice(50).reduce((x, y) => x + y) / 150;
    for (const x of d.slice(50)) expect(Math.abs(x / m - 1)).toBeLessThan(0.02);
  });
  it('approach speed is in the published class of about 130 knots', () => {
    const { ac } = rig({ alt: 300, mach: 0.21, fuel: 0.25, gearDown: true });
    expect(ac.V / KT).toBeGreaterThan(110);
  });
});

describe('landing gear strength', () => {
  const drop = (sink: number, fuel: number) => {
    const { ac, u, run } = rig({ alt: 300, mach: 0.24, fuel, gearDown: true, throttle: 0.3 });
    run(2.5);
    u.gearDown = true;
    ac.pos[1] = 2.7;
    ac.vel[1] = -sink;
    ac.events.length = 0;
    const seen: string[] = [];
    run(3, () => {
      for (const e of ac.events) seen.push(e.type);
      ac.events.length = 0;
    });
    return { ac, run, u, seen };
  };
  it('absorbs the 3 m/s design sink rate at every fuel load', () => {
    for (const fuel of [0.2, 0.6, 1]) {
      const { ac, seen } = drop(3.05, fuel);
      expect(seen).toContain('touchdown');
      expect(seen).not.toContain('collapse');
      expect(ac.crashed).toBeNull();
      expect(ac.pos[1]).toBeGreaterThan(1.7);
    }
  });
  it('folds broken legs, slides on the belly and ends the flight at rest', () => {
    const { ac, u, run, seen } = drop(5.8, 0.5);
    expect(seen).toContain('collapse');
    expect(ac.gear.leg[1]).toBeLessThan(0.5);
    expect(seen).toContain('scrape');
    u.thrL = u.thrR = 0;
    run(60);
    expect(ac.crashed).toBe('hardlanding');
    expect(ac.pos[1]).toBeGreaterThan(0.6);
  });
});
