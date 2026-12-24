import { describe, expect, it } from 'vitest';
import { Strain } from '../src/sim/strain';

const hold = (s: Strain, g: number, sec: number, dt = 1 / 60) => {
  for (let t = 0; t < sec; t += dt) s.update(g, dt);
  return s;
};
describe('pilot under load', () => {
  it('sees clearly in normal manoeuvres', () => {
    expect(hold(new Strain(), 6, 20).grey).toBeLessThan(0.06);
    expect(hold(new Strain(), 1, 60).grey).toBe(0);
  });
  it('greys out at nine g, more the longer it lasts, and recovers', () => {
    const s = hold(new Strain(), 9, 4),
      early = s.grey;
    hold(s, 9, 14);
    expect(early).toBeGreaterThan(0.1);
    expect(early).toBeLessThan(0.5);
    expect(s.grey).toBeGreaterThan(early + 0.2);
    expect(s.grey).toBeLessThan(0.9);
    hold(s, 1, 5);
    expect(s.grey).toBeLessThan(0.02);
  });
  it('reddens under negative load only', () => {
    const s = hold(new Strain(), -3.2, 5);
    expect(s.red).toBeGreaterThan(0.2);
    expect(s.grey).toBe(0);
    expect(hold(new Strain(), -1, 5).red).toBe(0);
  });
  it('does not depend on the frame rate', () => {
    const a = hold(new Strain(), 8.5, 8, 1 / 30),
      b = hold(new Strain(), 8.5, 8, 1 / 120);
    expect(Math.abs(a.grey - b.grey)).toBeLessThan(0.02);
  });
});
