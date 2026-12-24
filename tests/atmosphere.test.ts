import { describe, expect, it } from 'vitest';
import { A0, casFromQc, impactPressure, isa, machFromCas } from '../src/sim/isa';

describe('standard atmosphere', () => {
  it('matches published 1976 values', () => {
    const rows = [
      [0, 288.15, 101325, 1.225],
      [5000, 255.68, 54048, 0.7364],
      [11000, 216.77, 22700, 0.3648],
      [15000, 216.65, 12111, 0.1948],
      [20000, 216.65, 5529, 0.0889],
    ];
    for (const [h, T, p, rho] of rows) {
      const a = isa(h);
      expect(a.T).toBeCloseTo(T, 0);
      expect(Math.abs(a.p / p - 1)).toBeLessThan(0.004);
      expect(Math.abs(a.rho / rho - 1)).toBeLessThan(0.004);
    }
    expect(isa(0).a).toBeCloseTo(340.29, 1);
  });
  it('converts between Mach and calibrated airspeed both ways, through Mach 1', () => {
    for (const M of [0.3, 0.8, 0.99, 1.01, 1.4, 2.0])
      for (const h of [0, 6000, 12000, 18000]) {
        const p = isa(h).p,
          cas = casFromQc(impactPressure(M, p));
        expect(machFromCas(cas, p)).toBeCloseTo(M, 2);
      }
    expect(casFromQc(impactPressure(0.5, 101325))).toBeCloseTo(0.5 * A0, 1);
  });
});
