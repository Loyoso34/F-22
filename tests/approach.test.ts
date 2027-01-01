import { describe, expect, it } from 'vitest';
import { approachTo } from '../src/hud/data';
import { AIRFIELDS, threshold } from '../src/world/design';
import type { V3 } from '../src/core/math';

describe('instrument landing guidance', () => {
  const ends = AIRFIELDS.flatMap((f) =>
    f.runways.flatMap((r) => [0, 1].map((e) => ({ f, r, e, h: ((r.hdg + e * 180) * Math.PI) / 180 }))),
  );
  /** `d` metres before the threshold, `side` metres right of the centreline, on a glide path of `deg` degrees */
  const at = ({ f, r, e, h }: (typeof ends)[number], d: number, side: number, deg: number): V3 => {
    const ux = Math.sin(h),
      uz = -Math.cos(h),
      s = r.len / 2 - (r.shift?.[e] ?? 0) + d;
    return [
      r.x * 1000 - ux * s - uz * side,
      f.elev + 1.8 + (d + 300) * Math.tan((deg * Math.PI) / 180),
      r.z * 1000 - uz * s + ux * side,
    ];
  };
  it('locks onto the runway ahead, not onto a parallel one with a nearer threshold', () => {
    for (const q of ends)
      for (const d of [1500, 7400, 15000]) {
        const a = approachTo(at(q, d, 0, 3), q.h)!;
        expect(a.name).toBe(q.r.names[q.e]);
        expect(a.loc).toBeCloseTo(0, 3);
        expect(a.gs).toBeCloseTo(0, 3);
        expect(a.dist).toBeCloseTo(d, 0);
      }
  });
  it('gives deviations with the right sign', () => {
    for (const q of ends) {
      const r = approachTo(at(q, 6000, 120, 4), q.h)!,
        l = approachTo(at(q, 6000, -120, 2), q.h)!;
      expect(r.name).toBe(q.r.names[q.e]);
      expect(Math.sign(r.loc)).toBe(-Math.sign(l.loc));
      expect(r.gs).toBeCloseTo(1, 2);
      expect(l.gs).toBeCloseTo(-1, 2);
    }
  });
  it('begins where a displaced threshold lies, not at the end of the pavement', () => {
    const q = ends.find((q) => q.r.shift?.[q.e])!,
      thr = threshold(q.r, q.e as 0 | 1);
    expect(q.r.shift![q.e]).toBeGreaterThan(100);
    expect(Math.hypot(thr[0] - q.r.x * 1000, thr[1] - q.r.z * 1000)).toBeCloseTo(q.r.len / 2 - q.r.shift![q.e], 6);
    const a = approachTo(at(q, 4000, 0, 3), q.h)!;
    expect([a.thr[0], a.thr[2]]).toEqual(thr);
  });
  it('stays with the field whose runway fits the heading where two approaches cross', () => {
    const [far, near] = ['26L', '27L'].map((n) => ends.find((q) => q.r.names[q.e] === n && q.f.id !== 'halcyon')!);
    expect([far.f.id, near.f.id]).toEqual(['solana', 'meridian']);
    for (let d = 1000; d <= 20000; d += 250)
      for (const crab of [-3, 0, 3]) {
        expect(approachTo(at(far, d, 0, 3), far.h + (crab * Math.PI) / 180)!.name, `${d} m`).toBe('26L');
        expect(approachTo(at(near, d, 0, 3), near.h + (crab * Math.PI) / 180)!.name, `${d} m`).toBe('27L');
      }
  });
  it('stays silent away from any approach', () => {
    expect(approachTo([60000, 3000, 60000], 0)).toBeNull();
    const q = ends[0];
    expect(approachTo(at(q, 6000, 0, 3), q.h + Math.PI / 2)).toBeNull();
  });
});
