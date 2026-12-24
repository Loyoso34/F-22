import { describe, expect, it } from 'vitest';
import { contrailLimit, humidity, moisture, newMoisture, supersaturation } from '../src/fx/moist';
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
  it('shows vapour over the wing in a hard turn in moist air, not in cruise and not in dry air', () => {
    const turn = { CL: 1.15, alpha: 0.33, nz: 7.5 };
    expect(at(600, 0.65, turn).wing).toBeGreaterThan(0.4);
    expect(at(600, 0.65).wing).toBeLessThan(0.02);
    const dry = { ...WEATHER.clear, land: 0, humid: 0.18 };
    expect(at(100, 0.65, turn, dry).wing).toBeLessThan(at(100, 0.65, turn).wing * 0.4);
  });
  it('has no permanent cone at Mach 1: it needs a narrow speed range, moist air and a moist patch', () => {
    const humid = { ...fair, humid: 0.85 };
    expect(at(80, 0.97, {}, humid, 0.9).shock).toBeGreaterThan(0.3);
    expect(at(80, 0.97, {}, humid, 0.2).shock).toBe(0);
    expect(at(80, 1.1, {}, humid, 0.9).shock).toBe(0);
    expect(at(80, 0.85, {}, humid, 0.9).shock).toBe(0);
    expect(at(9500, 0.97, {}, humid, 0.9).shock).toBeLessThan(0.05);
    expect(at(80, 0.97, {}, { ...fair, humid: 0.35 }, 0.9).shock).toBeLessThan(0.01);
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
