import { describe, expect, it } from 'vitest';
import { REFERENCE, selfCheck } from '../src/sim/selfcheck';

describe('flight model self-check used by the device test', () => {
  it('ends where the stored reference says', () => {
    const r = selfCheck();
    expect(
      r.off,
      'copy the new endpoint into REFERENCE after changing the flight model: ' +
        r.end.map((v) => v.toFixed(5)).join(', '),
    ).toBeLessThan(0.01);
    expect(Math.abs(r.end[3] - REFERENCE[3])).toBeLessThan(0.01);
    expect(r.ok).toBe(true);
  });
});
