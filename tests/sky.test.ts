import { describe, expect, it } from 'vitest';
import { AtmosphereModel } from '../src/render/atmosphere/model';
import type { RGB } from '../src/render/atmosphere/model';

describe('atmosphere model', () => {
  const m = new AtmosphereModel({ mie: 4, fog: 0, fogH: 0.1 });
  const c: RGB = [0, 0, 0];
  it('reddens the sun toward the horizon and hides it below', () => {
    const noon = [...m.sunColor(0, 1, c)],
      low = [...m.sunColor(0, 0.05, c)];
    expect(noon[1]).toBeGreaterThan(0.75);
    expect(low[0] / low[2]).toBeGreaterThan(5 * (noon[0] / noon[2]));
    expect(m.sunColor(0, -0.05, c)[0]).toBe(0);
    expect(m.sunColor(12, -0.03, c)[0]).toBeGreaterThan(0); // still lit at altitude
  });
  it('gives a blue zenith that darkens with altitude', () => {
    const z0 = [...m.sky(0, 1, 0.7, 0.7, 24, c)],
      z1 = [...m.sky(18, 1, 0.7, 0.7, 24, c)];
    expect(z0[2]).toBeGreaterThan(z0[0] * 1.5);
    expect(z1[2]).toBeLessThan(z0[2] * 0.4);
    expect(m.sky(0, 0.02, 0.0, 0.7, 24, c).every((x) => Number.isFinite(x) && x > 0)).toBe(true);
  });
});
