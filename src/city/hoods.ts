/** Waterfront neighbourhoods laid out along their own lanes: causeway islands, the Nautilus, canal fingers. */
import { CANALS, LANTERNS, NAUTILUS, STARS, capsule, nautilusCurve } from '../world/design';
import type { Pt } from '../world/design';
import { hash01 } from '../world/noise';
import type { WorldShape } from '../world/shape';

/** A lot: front centre at the road edge, `hdg` is the heading of its local x axis (z runs from the road towards the water). */
export interface VLot { x: number; z: number; hdg: number; w: number; d: number; seed: number; water: boolean; big: boolean; }
/** A lane: metres, open or closed polyline. */
export interface Lane { p: number[][]; w: number; }
export interface Hood { name: string; lanes: Lane[]; lots: VLot[]; }

const km = (p: Pt[]) => p.map(([x, z]) => [x * 1000, z * 1000]);
/** Resample a polyline at equal distances; returns [x, z, tx, tz, s]. */
export function walk(p: number[][], step: number, closed = false): number[][] {
  const q = closed ? [...p, p[0]] : p, L = [0]; for (let i = 1; i < q.length; i++) L.push(L[i - 1] + Math.hypot(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1])); const T = L[L.length - 1], n = Math.max(1, Math.round(T / step)), o: number[][] = [];
  for (let k = 0, i = 1; k <= (closed ? n - 1 : n); k++) { const s = (k / n) * T; while (i < q.length - 1 && L[i] < s) i++; const f = (s - L[i - 1]) / Math.max(1e-6, L[i] - L[i - 1]), dx = q[i][0] - q[i - 1][0], dz = q[i][1] - q[i - 1][1], l = Math.hypot(dx, dz) || 1; o.push([q[i - 1][0] + dx * f, q[i - 1][1] + dz * f, dx / l, dz / l, s]); }
  return o;
}
let cache: { s: WorldShape; h: Hood[] } | null = null;
export function hoods(S: WorldShape): Hood[] {
  if (cache?.s === S) return cache.h; const out: Hood[] = [], o = [0, 0]; void o;
  const dry = (x: number, z: number) => S.at(x, z) > 1.45 && !S.inland;
  /** Lots on one side of a lane. side 1 is to the right of its direction. */
  const row = (h: Hood, p: number[][], closed: boolean, side: number, off: number, w: number, depth: (s: number) => number, opt: { water: boolean; big: boolean; skip?: (x: number, z: number) => boolean; from?: number; to?: number }) => {
    const pts = walk(p, w, closed), n = pts.length, T = n * w; for (let i = 0; i < n; i++) {
      const [x, z, tx, tz, s] = pts[i]; if (s < (opt.from ?? 0) || s > T - (opt.to ?? 0) - w * 0.4) continue; const nx = -tz * side, nz = tx * side, fx = x + nx * off, fz = z + nz * off; let d = depth(s); if (opt.skip?.(fx + nx * d * 0.5, fz + nz * d * 0.5)) continue;
      while (d > 34 && !(dry(fx + nx * d - tx * w * 0.42, fz + nz * d - tz * w * 0.42) && dry(fx + nx * d + tx * w * 0.42, fz + nz * d + tz * w * 0.42))) d -= 3; if (d <= 34 && !dry(fx + nx * d, fz + nz * d)) continue; if (!dry(fx, fz)) continue;
      // local x axis chosen so that local z points away from the road
      h.lots.push({ x: fx, z: fz, hdg: Math.atan2(-nx, nz), w: w - 0.6, d, seed: Math.floor(hash01(Math.round(fx), Math.round(fz), 61) * 65535), water: opt.water, big: opt.big });
    }
  };
  LANTERNS.forEach(([x, z], i) => { const h: Hood = { name: 'lantern' + i, lanes: [], lots: [] }, ring = km(capsule([x, z - 0.35], [x, z + 0.35], 0.072, 13)), mid = z * 1000, skip = (_: number, q: number) => Math.abs(q - mid + (_ - x * 1000) * 0.027) < 27; h.lanes.push({ p: ring, w: 8 }); row(h, ring, true, -1, 6, 29, () => 56, { water: true, big: false, skip }); const inner = km(capsule([x, z - 0.30], [x, z + 0.30], 0.060, 9)); for (const s of [0, 1]) { const a = [[x * 1000 + (s ? 66 : -66), mid + (s ? 350 : -350)], [x * 1000 + (s ? 66 : -66), mid + (s ? -350 : 350)]]; row(h, a, false, 1 - 2 * 0 === 1 ? -1 : 1, -0.5, 27, () => 48, { water: false, big: false, skip }); } void inner; out.push(h); });
  STARS.forEach(([a, b], i) => { const h: Hood = { name: 'star' + i, lanes: [], lots: [] }, c = km([a, b]), dx = c[1][0] - c[0][0], dz = c[1][1] - c[0][1], l = Math.hypot(dx, dz), e = 92, p = [[c[0][0] - (dx / l) * e, c[0][1] - (dz / l) * e], [c[1][0] + (dx / l) * e, c[1][1] + (dz / l) * e]]; h.lanes.push({ p, w: 9 }); for (const s of [-1, 1]) row(h, p, false, s, 7, 47, () => 138, { water: true, big: true, to: 0 }); out.push(h); });
  { // the shell: lots narrow towards the heart of the spiral
    const h: Hood = { name: 'nautilus', lanes: [], lots: [] }, p = km(nautilusCurve(180)), T = walk(p, 10).length * 10; h.lanes.push({ p, w: 8 }); const wd = (s: number) => (37 + 58 * Math.min(1, s / T)) - 8; for (const s of [-1, 1]) row(h, p, false, s, 6, 31, wd, { water: true, big: false, from: 150 }); out.push(h);
    const c = NAUTILUS.c; h.lots.push({ x: c[0] * 1000 - 34, z: c[1] * 1000 - 40, hdg: 0, w: 60, d: 82, seed: 4711, water: true, big: true });
  }
  { const h: Hood = { name: 'dorada', lanes: [], lots: [] }, ring = km(capsule([5.53, 5.98], [5.72, 5.95], 0.155, 13)); h.lanes.push({ p: ring, w: 8 }); row(h, ring, true, -1, 6, 46, () => 130, { water: true, big: true }); row(h, ring, true, 1, 6, 52, () => 78, { water: false, big: true, skip: (x, z) => Math.hypot(x - 5625, z - 5965) < 66 }); out.push(h); }
  CANALS.forEach((c, n) => {
    const h: Hood = { name: 'canal' + n, lanes: [], lots: [] }, F = c.fingers, ew = Math.abs(F[0].a[0] - F[0].b[0]) > Math.abs(F[0].a[1] - F[0].b[1]);
    for (let i = -1; i < F.length; i++) {
      const A = F[Math.max(0, i)], B = F[Math.min(F.length - 1, i + 1)], k = i < 0 ? -1 : i >= F.length - 1 ? 1 : 0, sx = (F[1].a[0] - F[0].a[0]) * 0.5 * k, sz = (F[1].a[1] - F[0].a[1]) * 0.5 * k, a: Pt = [(A.a[0] + B.a[0]) / 2 + sx, (A.a[1] + B.a[1]) / 2 + sz], b: Pt = [(A.b[0] + B.b[0]) / 2 + sx, (A.b[1] + B.b[1]) / 2 + sz], l = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = (b[0] - a[0]) / l, uz = (b[1] - a[1]) / l;
      // the lane leaves the closed end of the canals, where the street grid begins, and ends short of the trunk
      const p = km([[a[0] + ux * 0.055, a[1] + uz * 0.055], [b[0] + ux * 0.12, b[1] + uz * 0.12]]); if (!dry(p[0][0], p[0][1]) && !dry((p[0][0] + p[1][0]) / 2, (p[0][1] + p[1][1]) / 2)) continue; h.lanes.push({ p, w: 8 }); for (const s of [-1, 1]) row(h, p, false, s, 6, 27, () => (ew ? 66 : 70), { water: true, big: false, to: 90 });
    }
    // the road that collects the lanes
    const f0 = F[0], f1 = F[F.length - 1], ext = 0.13, u0 = Math.hypot(f0.b[0] - f0.a[0], f0.b[1] - f0.a[1]), e = (f: { a: Pt; b: Pt }, q: number): Pt => [f.b[0] + ((f.b[0] - f.a[0]) / u0) * ext + (f1.a[0] - f0.a[0]) * q * 0.06, f.b[1] + ((f.b[1] - f.a[1]) / u0) * ext + (f1.a[1] - f0.a[1]) * q * 0.06]; h.lanes.push({ p: km([e(f0, -1), e(f1, 1)]), w: 10 }); out.push(h);
  });
  cache = { s: S, h: out }; return out;
}
