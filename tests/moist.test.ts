import { describe, expect, it } from 'vitest';
import {
  contrailLimit,
  criticalSuction,
  humidity,
  moisture,
  newMoisture,
  supersaturation,
  vapourDensity,
} from '../src/fx/moist';
import type { Moisture } from '../src/fx/moist';
import { CH, newSnapshot } from '../src/sim/snapshot';
import { isa } from '../src/sim/isa';
import { WEATHER } from '../src/weather/environment';

const sky = (alt: number, mach: number, o: Partial<Record<keyof typeof CH, number>> = {}) => {
  const v = newSnapshot(),
    a = isa(alt),
    s = {
      y: alt,
      mach,
      temp: a.T,
      press: a.p,
      rho: a.rho,
      sos: a.a,
      tas: mach * a.a,
      ffL: 1,
      ffR: 1,
      CL: 0.2,
      alpha: 0.03,
      ...o,
    };
  for (const [k, x] of Object.entries(s)) v[CH[k as keyof typeof CH]] = x;
  return v;
};
const fair = { ...WEATHER.fair, land: 0 };
const at = (alt: number, mach: number, o = {}, w = fair, patch = 0.8) => {
  const m = newMoisture();
  moisture(sky(alt, mach, o), w, 0, patch, m);
  return m;
};

describe('condensation', () => {
  it('expansion cools air past saturation only when suction and humidity are high enough', () => {
    expect(supersaturation(0.5, 288, 0.3, -0.1)).toBeLessThan(0.6);
    expect(supersaturation(0.8, 298, 0.8, -1.2)).toBeGreaterThan(3);
    expect(supersaturation(0.8, 298, 0.8, -1.2)).toBeGreaterThan(supersaturation(0.4, 298, 0.8, -1.2));
  });
  it('needs less suction the moister the air and the faster the aircraft', () => {
    const cp = (rh: number, m: number) => criticalSuction(rh, 296, m);
    expect(cp(0.9, 0.7)).toBeLessThan(cp(0.7, 0.7));
    expect(cp(0.7, 0.9)).toBeLessThan(cp(0.7, 0.6));
    expect(cp(0.75, 0.7)).toBeGreaterThan(0.3);
    expect(cp(0.75, 0.7)).toBeLessThan(0.9);
    // too slow and too dry: far more than any wing can pull
    expect(cp(0.1, 0.15)).toBeGreaterThan(10);
    expect(cp(0.9, 0)).toBe(Infinity);
  });
  it('shows cloud over the wing in a hard turn in moist air, not in cruise and hardly in dry air', () => {
    const turn = { CL: 1.15, alpha: 0.33, nz: 7.5 };
    expect(at(600, 0.65, turn).wing).toBeGreaterThan(1.8);
    expect(at(600, 0.65).wing).toBeLessThan(0.7);
    expect(at(600, 0.85, { CL: 0.12, alpha: 0.02 }).wing).toBeLessThan(0.9);
    const dry = { ...WEATHER.clear, land: 0, humid: 0.18 };
    expect(at(100, 0.65, turn, dry).wing).toBeLessThan(at(100, 0.65, turn).wing * 0.6);
    // the first cloud of a gentler turn stands in the vortices at the roots of the wings
    const mild = at(600, 0.7, { CL: 0.5, alpha: 0.12 });
    expect(mild.core).toBeGreaterThan(1);
    expect(mild.core).toBeGreaterThan(mild.wing);
    // standing still there is no suction at all
    expect(at(0, 0.02, turn).wing).toBe(0);
  });
  it('winds up trails at the ends of the wings only under load, thinner ones at fins and tailplanes', () => {
    const turn = at(600, 0.7, { CL: 0.95, alpha: 0.24 });
    expect(turn.tip).toBeGreaterThan(0.8);
    expect(turn.fin).toBeGreaterThan(0);
    expect(turn.fin).toBeLessThan(turn.tip * 0.5);
    expect(at(600, 0.7).tip).toBe(0);
    // the thin cold air of great heights holds no water that could show them, however hard the wing works
    const high = at(16200, 1.28, { CL: 0.5, alpha: 0.2 });
    expect(high.tip).toBeLessThan(0.02);
    expect(high.fin).toBeLessThan(0.02);
  });
  it('has no permanent cone at Mach 1: it needs a narrow speed range, moist air and a moist patch', () => {
    const humid = { ...fair, humid: 0.85 },
      level = { CL: 0.07, alpha: 0.01 };
    expect(at(80, 0.99, level, humid, 0.9).shock).toBeGreaterThan(1.2);
    expect(at(80, 1.1, level, humid, 0.9).shock).toBe(0);
    expect(at(80, 0.85, level, humid, 0.9).shock).toBe(0);
    // ordinary air: here and there, dry air: never in level flight
    expect(at(80, 0.98, level, fair, 1).shock).toBeGreaterThan(1);
    expect(at(80, 0.96, level, fair, 0).shock).toBeLessThan(1);
    expect(at(80, 0.99, level, { ...fair, humid: 0.35 }, 0.9).shock).toBeLessThan(1);
    // load helps, and high up there is too little water to be seen
    expect(at(80, 0.99, { CL: 0.4, alpha: 0.06 }, fair, 0.5).shock).toBeGreaterThan(
      at(80, 0.99, level, fair, 0.5).shock,
    );
    expect(at(9500, 0.99, {}, humid, 0.9).water).toBeLessThan(0.3);
    expect(vapourDensity(0.7, 300)).toBeGreaterThan(10);
  });
  it('comes and goes without a jump', () => {
    const keys = ['wing', 'edge', 'core', 'shock', 'sonic', 'tip', 'fin'] as (keyof Moisture)[],
      humid = { ...fair, humid: 0.85 };
    const steps = (n: number, f: (t: number) => Moisture) => {
      let last = f(0),
        most = 0;
      for (let i = 1; i <= n; i++) {
        const m = f(i / n);
        for (const k of keys) most = Math.max(most, Math.abs(m[k] - last[k]));
        last = m;
      }
      return most;
    };
    // a second of acceleration through the speed of sound, half a second of pulling
    expect(steps(300, (t) => at(80, 0.8 + 0.4 * t, { CL: 0.1 }, humid))).toBeLessThan(0.06);
    expect(steps(60, (t) => at(600, 0.72, { CL: 0.15 + t, alpha: 0.03 + 0.3 * t }))).toBeLessThan(0.35);
  });
  it('leaves contrails only in cold air at altitude', () => {
    expect(at(11500, 0.9).trail).toBeGreaterThan(0.6);
    expect(at(3000, 0.9).trail).toBe(0);
    expect(at(6000, 0.9).trail).toBe(0);
    const tropopause = isa(11500);
    expect(contrailLimit(tropopause.p, 0.6)).toBeGreaterThan(tropopause.T);
    expect(contrailLimit(isa(2000).p, 0.6)).toBeLessThan(isa(2000).T);
    const off = at(11500, 0.9, { ffL: 0, ffR: 0 });
    expect(off.trail).toBe(0);
  });
  it('is most humid inside cloud and dry above it', () => {
    const w = { ...WEATHER.broken, land: 0 };
    expect(humidity(w, (w.base + w.top) / 2, 0.5)).toBe(1);
    expect(humidity(w, w.top + 4000, 0)).toBeLessThan(0.6);
  });
  it('grows from the ground up to the clouds, over a high plateau as well', () => {
    const w = { ...fair, humid: 0.3, land: 1000, base: fair.base + 1000, top: fair.top + 1000 };
    expect(humidity(w, 1000, 0)).toBeCloseTo(0.3, 5);
    expect(humidity(w, 1000 + fair.base / 2, 0)).toBeCloseTo((0.3 + 0.86) / 2, 5);
    expect(humidity(w, 900, 0)).toBeCloseTo(0.3, 5); // in a valley
  });
});
