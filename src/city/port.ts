import { hyp } from '../core/math';
/** Layout of the port of Solana: two quays on the south side of its island, with every zone behind them measured from the quay line. */
export interface Quay {
  x: number;
  z: number;
  ux: number;
  uz: number;
  l: number;
  a: number;
}
export const QUAYS: readonly Quay[] = [
  [1950, 2520, 3400, 2740],
  [3400, 2740, 4520, 2700],
].map(([x, z, x1, z1]) => {
  const l = hyp(x1 - x, z1 - z);
  return { x, z, ux: (x1 - x) / l, uz: (z1 - z) / l, l, a: Math.atan2(z1 - z, x1 - x) };
});
/** Position `s` along a quay, `o` towards the land. */
export const on = (q: Quay, s: number, o: number) => ({ x: q.x + q.ux * s + q.uz * o, z: q.z + q.uz * s - q.ux * o });
/** Straight shores that carry a belt of trees and the perimeter road: start, unit vector pointing inland, length. */
export const SHORES = [
  [1950, 1700, 4350, 1900],
  [4350, 1900, 4720, 2280],
  [1950, 2520, 1950, 1700],
].map(([x, z, x1, z1]) => {
  const l = hyp(x1 - x, z1 - z);
  return { x, z, tx: (x1 - x) / l, tz: (z1 - z) / l, nx: -(z1 - z) / l, nz: (x1 - x) / l, l };
});
/** The quay for car carriers in the east: midpoint, and the heading of a ship berthed there. */
export const EAST = {
  x: 4720,
  z: 2280,
  nx: -0.9028,
  nz: -0.4299,
  berth: [4639, 2499, Math.atan2(-0.4299, -0.9028)] as const,
};
/** Distance from the east quay to a point given along (s) and behind (o) the second quay: c + s * k + o * m. */
export const EAST_LINE = (() => {
  const q = { x: 3400, z: 2740, ux: 1120 / Math.hypot(1120, 40), uz: -40 / Math.hypot(1120, 40) };
  return {
    c: (q.x - EAST.x) * EAST.nx + (q.z - EAST.z) * EAST.nz,
    k: q.ux * EAST.nx + q.uz * EAST.nz,
    m: q.uz * EAST.nx - q.ux * EAST.nz,
  };
})();
/** Offsets from the quay [m]. */
export const ZONE = {
  rails: [6, 36],
  yard: [58, 284],
  road1: [286, 298],
  court: [298, 684],
  road2: [690, 706],
} as const;
/** First container block along each quay, block pitch and number of blocks. */
export const YARD = { s0: [800, 40], s1: [1420, 1060], pitch: 92 } as const;
export const rowAt = (r: number) => 74 + r * 34 + (r > 2 ? 14 : 0);

/** Distance to the nearest planted shore. */
export const beltAt = (x: number, z: number) => Math.min(...SHORES.map((s) => (x - s.x) * s.nx + (z - s.z) * s.nz));
/** Trees: a double row along the shores and an avenue of royal palms beside the main road: x, z, scale, kind (0 oak, 1 tall, 2 coconut, 3 royal). */
export function portTrees(): [number, number, number, number][] {
  const o: [number, number, number, number][] = [];
  let n = 0;
  const h = () => {
    n = (n * 1103515245 + 12345) & 0x7fffffff;
    return n / 0x7fffffff;
  };
  for (const s of SHORES)
    for (let t = 14; t < s.l - 10; t += 11)
      for (const d of [8, 17]) {
        if (h() < 0.22) continue;
        const a = t + 6 * h(),
          b = d + 4 * h() - 2,
          v = h();
        o.push([
          s.x + s.tx * a + s.nx * b,
          s.z + s.tz * a + s.nz * b,
          0.5 + 0.4 * h(),
          v < 0.3 ? 0 : v < 0.55 ? 1 : v < 0.85 ? 2 : 3,
        ]);
      }
  for (const q of QUAYS)
    for (let s = q === QUAYS[0] ? 0 : 10; s < q.l - 40; s += 17)
      for (const e of [686.5, 709.5]) {
        const p = on(q, s, e);
        if (beltAt(p.x, p.z) > 36) o.push([p.x, p.z, 0.78 + 0.16 * h(), 3]);
      }
  // rows of trees between the blocks of new cars
  for (const s of [552.5, 684.5, 816.5, 948.5, 1080.5, 1212.5])
    for (let e = 322; e < 670; e += 13) {
      const p = on(QUAYS[1], s, e + 4 * h());
      if (beltAt(p.x, p.z) < 40 || EAST_LINE.c + s * EAST_LINE.k + e * EAST_LINE.m < 66) continue;
      o.push([p.x, p.z, 0.42 + 0.2 * h(), h() < 0.5 ? 0 : 3]);
    }
  return o;
}
