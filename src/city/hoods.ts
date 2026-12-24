/** Waterfront neighbourhoods laid out along their own lanes: causeway islands, the Nautilus, canal fingers. */
import { CANALS, LANTERNS, LANTERN_RING, NAUTILUS, STARS, capsule, nautilusCurve } from '../world/design';
import type { Pt } from '../world/design';
import { hash01 } from '../world/noise';
import type { WorldShape } from '../world/shape';
import { hyp } from '../core/math';
import { corridor } from './corridor';
import { CAR_ART, CAR_LOC, GRIDS, isArt, toGrid } from './lattice';

/** A lot: front centre at the road edge, `hdg` is the heading of its local x axis (z runs from the road towards the water). */
export interface VLot {
  x: number;
  z: number;
  hdg: number;
  w: number;
  d: number;
  seed: number;
  water: boolean;
  big: boolean;
}
/** Radius of the turning place at the end of a lane. */
export const TURN = 10.5;
/** A lane: a line in metres, its width, and what its first and its last point are. */
export interface Lane {
  p: number[][];
  w: number;
  /** `turn`: middle of a turning place; `street`: edge of a street of the grid; nothing: the lane goes on as another road or in itself */
  ends: ['turn' | '', 'turn' | 'street' | ''];
}
export interface Hood {
  name: string;
  lanes: Lane[];
  lots: VLot[];
}

const km = (p: Pt[]) => p.map(([x, z]) => [x * 1000, z * 1000]);
/** Resample a polyline at equal distances; returns [x, z, tx, tz, s]. */
export function walk(p: number[][], step: number, closed = false): number[][] {
  const q = closed ? [...p, p[0]] : p,
    L = [0];
  for (let i = 1; i < q.length; i++) L.push(L[i - 1] + hyp(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]));
  const T = L[L.length - 1],
    n = Math.max(1, Math.round(T / step)),
    o: number[][] = [];
  for (let k = 0, i = 1; k <= (closed ? n - 1 : n); k++) {
    const s = (k / n) * T;
    while (i < q.length - 1 && L[i] < s) i++;
    const f = (s - L[i - 1]) / Math.max(1e-6, L[i] - L[i - 1]),
      dx = q[i][0] - q[i - 1][0],
      dz = q[i][1] - q[i - 1][1],
      l = hyp(dx, dz) || 1;
    o.push([q[i - 1][0] + dx * f, q[i - 1][1] + dz * f, dx / l, dz / l, s]);
  }
  return o;
}
/** A closed line that starts and ends in the middle of the straight between its last and its first point. */
function ring(q: number[][]): number[][] {
  const a = q[q.length - 1],
    b = q[0],
    m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  return [m, ...q, m];
}
/** Metres from `a` along the unit vector `u` to the carriageway of a street of the grid. */
function toStreet(a: number[], u: number[], { col, row }: { col?: number; row?: number }): number {
  const g = GRIDS[0],
    o = [0, 0],
    k = col === undefined ? 1 : 0,
    line = k ? row! : col!,
    f = (s: number) => {
      toGrid(g, a[0] + u[0] * s, a[1] + u[1] * s, o);
      return o[k] - line * (k ? g.cv : g.cu);
    };
  // the grid is only slightly warped, so a few steps of the secant method do
  let s0 = 0,
    s1 = 500,
    f0 = f(s0),
    f1 = f(s1);
  for (let i = 0; i < 8 && Math.abs(f1) > 1e-3; i++) {
    const s = s1 - (f1 * (s1 - s0)) / (f1 - f0);
    s0 = s1;
    f0 = f1;
    s1 = s;
    f1 = f(s);
  }
  return s1 - (isArt(line, k ? g.av : g.au) ? CAR_ART : CAR_LOC);
}
let cache: { s: WorldShape; h: Hood[] } | null = null;
export function hoods(S: WorldShape): Hood[] {
  if (cache?.s === S) return cache.h;
  const out: Hood[] = [];
  const dry = (x: number, z: number) => S.at(x, z) > 1.45 && !S.inland;
  /** Lots on one side of a lane. side 1 is to the right of its direction. */
  const row = (
    h: Hood,
    p: number[][],
    closed: boolean,
    side: number,
    off: number,
    w: number,
    depth: (s: number) => number,
    opt: { water: boolean; big: boolean; skip?: (x: number, z: number) => boolean; from?: number; to?: number },
  ) => {
    const pts = walk(p, w, closed),
      n = pts.length,
      len = pts[n - 1][4];
    for (let i = 0; i < n; i++) {
      const [x, z, tx, tz, s] = pts[i];
      if (s < (opt.from ?? 0) || s > len - (opt.to ?? 0)) continue;
      const nx = -tz * side,
        nz = tx * side,
        fx = x + nx * off,
        fz = z + nz * off;
      let d = depth(s);
      if (opt.skip?.(fx + nx * d * 0.5, fz + nz * d * 0.5)) continue;
      while (
        d > 34 &&
        !(
          dry(fx + nx * d - tx * w * 0.42, fz + nz * d - tz * w * 0.42) &&
          dry(fx + nx * d + tx * w * 0.42, fz + nz * d + tz * w * 0.42)
        )
      )
        d -= 3;
      if (d <= 34 && !dry(fx + nx * d, fz + nz * d)) continue;
      if (!dry(fx, fz)) continue;
      // no houses on or right beside the freeway
      let free = corridor(x, z) >= 5;
      for (let a = -1; a <= 1 && free; a++)
        for (let b = 0; b <= 4; b++)
          if (corridor(fx + nx * d * b * 0.25 + tx * w * 0.5 * a, fz + nz * d * b * 0.25 + tz * w * 0.5 * a) < 7) {
            free = false;
            break;
          }
      if (!free) continue;
      // local x axis chosen so that local z points away from the road
      h.lots.push({
        x: fx,
        z: fz,
        hdg: Math.atan2(-nx, nz),
        w: w - 0.6,
        d,
        seed: Math.floor(hash01(Math.round(fx), Math.round(fz), 61) * 65535),
        // a dock only where there is water behind the lot
        water: opt.water && S.at(fx + nx * (d + 12), fz + nz * (d + 12)) < -1,
        big: opt.big,
      });
    }
  };
  LANTERNS.forEach(([x, z], i) => {
    const h: Hood = { name: 'lantern' + i, lanes: [], lots: [] },
      line = km(capsule([x, z - 0.35], [x, z + 0.35], LANTERN_RING, 13)),
      mid = z * 1000,
      skip = (_: number, q: number) => Math.abs(q - mid + (_ - x * 1000) * 0.027) < 27;
    h.lanes.push({ p: ring(line), w: 8, ends: ['', ''] });
    row(h, line, true, -1, 6, 29, () => 56, { water: true, big: false, skip });
    for (const s of [0, 1]) {
      const a = [
        [x * 1000 + (s ? 66 : -66), mid + (s ? 350 : -350)],
        [x * 1000 + (s ? 66 : -66), mid + (s ? -350 : 350)],
      ];
      row(h, a, false, -1, -0.5, 27, () => 48, { water: false, big: false, skip });
    }
    out.push(h);
  });
  STARS.forEach(([a, b], i) => {
    const h: Hood = { name: 'star' + i, lanes: [], lots: [] },
      c = km([a, b]),
      dx = c[1][0] - c[0][0],
      dz = c[1][1] - c[0][1],
      l = hyp(dx, dz),
      e = i ? 60 : 98, // the bridge comes down on the southern tip of the two that point towards the causeway
      p = [
        [c[0][0] - (dx / l) * 98, c[0][1] - (dz / l) * 98],
        [c[1][0] + (dx / l) * e, c[1][1] + (dz / l) * e],
      ];
    h.lanes.push({ p, w: 9, ends: ['turn', i ? '' : 'turn'] });
    for (const s of [-1, 1]) row(h, p, false, s, 7, 47, () => 138, { water: true, big: true, from: 30, to: 30 });
    out.push(h);
  });
  {
    // the shell: lots narrow towards the heart of the spiral, where the lane ends in the forecourt of the largest house
    const h: Hood = { name: 'nautilus', lanes: [], lots: [] },
      [cx, cz] = NAUTILUS.c,
      line = nautilusCurve(180),
      from: Pt = [cx - 0.088, cz + 0.029],
      by: Pt = [cx - 0.1245, cz + 0.029],
      bend = [1, 2, 3, 4, 5].map((k): Pt => {
        const t = k / 6,
          f = (j: 0 | 1) => (1 - t) ** 2 * from[j] + 2 * t * (1 - t) * by[j] + t * t * line[8][j];
        return [f(0), f(1)];
      }),
      // the bridge to the mainland starts at the last but one point
      p = km([[cx + 0.03, cz + 0.029], from, ...bend, ...line.slice(8, -1)]),
      T = walk(p, 10).length * 10;
    h.lanes.push({ p, w: 8, ends: ['turn', ''] });
    const wd = (s: number) => 37 + 58 * Math.min(1, s / T) - 8;
    for (const s of [-1, 1]) row(h, p, false, s, 6, 31, wd, { water: true, big: false, from: 270 });
    h.lots.push({
      x: cx * 1000 - 4,
      z: cz * 1000 + 23,
      hdg: Math.PI,
      w: 60,
      d: 95,
      seed: 4711,
      water: true,
      big: true,
    });
    out.push(h);
  }
  {
    // a private island: its people come by boat
    const h: Hood = { name: 'dorada', lanes: [], lots: [] },
      line = km(capsule([5.53, 5.98], [5.72, 5.95], 0.155, 13));
    h.lanes.push({ p: ring(line), w: 8, ends: ['', ''] });
    row(h, line, true, -1, 6, 46, () => 130, { water: true, big: true });
    row(h, line, true, 1, 6, 52, () => 78, { water: false, big: true, skip: (x, z) => hyp(x - 5625, z - 5965) < 66 });
    out.push(h);
  }
  for (const c of CANALS)
    c.sides.forEach(({ fingers: F, start, street }, n) => {
      const h: Hood = { name: c.name + ' ' + n, lanes: [], lots: [] },
        G = km(F.flat());
      for (let i = -1; i < F.length; i++) {
        // between two canals; the first and the last lane lie half a step outside
        const A = 2 * Math.max(0, i),
          B = 2 * Math.min(F.length - 1, i + 1),
          k = i < 0 ? -0.5 : i === F.length - 1 ? 0.5 : 0,
          at = (e: number, j: number) => (G[A + e][j] + G[B + e][j]) / 2 + (G[2 + e][j] - G[e][j]) * k,
          a = [at(0, 0), at(0, 1)],
          l = hyp(at(1, 0) - a[0], at(1, 1) - a[1]),
          u = [(at(1, 0) - a[0]) / l, (at(1, 1) - a[1]) / l],
          end = toStreet(a, u, street) + 0.3;
        let s = start * 1000;
        while (s < end && !dry(a[0] + u[0] * s, a[1] + u[1] * s)) s += 2;
        s += 12;
        const p = [
          [a[0] + u[0] * s, a[1] + u[1] * s],
          [a[0] + u[0] * end, a[1] + u[1] * end],
        ];
        if (end - s < 90 || walk(p, 10).some(([x, z]) => corridor(x, z) < 6)) continue; // the freeway runs here
        h.lanes.push({ p, w: 8, ends: ['turn', 'street'] });
        for (const e of [-1, 1]) row(h, p, false, e, 6, 27, () => 70, { water: true, big: false, from: 25, to: 22 });
      }
      out.push(h);
    });
  cache = { s: S, h: out };
  return out;
}
