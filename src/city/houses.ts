import { hash01 } from '../world/noise';
import { MAT, MeshBuf } from './mesh';
import { WALLS } from './lots';
import type { House } from './lots';
import { loft } from './parts';

/** Small seeded generator for building details. */
export class Dice {
  private n = 0;
  constructor(
    private readonly a: number,
    private readonly b: number,
  ) {}
  next() {
    return hash01(this.a, this.b, 4000 + this.n++);
  }
  range(lo: number, hi: number) {
    return lo + (hi - lo) * this.next();
  }
  int(n: number) {
    return Math.floor(this.next() * n);
  }
  pick<T>(l: readonly T[]): T {
    return l[this.int(l.length)];
  }
  chance(p: number) {
    return this.next() < p;
  }
}

const CARS = [0, 0, 1, 7, 30, 29, 31, 24, 25, 7, 0, 22];
/** Parked car light enough to be used by the thousand. Front towards local -z. */
export function smallCar(b: MeshBuf, x: number, z: number, back: boolean, seed: number, y = 0) {
  const s = back ? -1 : 1,
    R = (r: number[][]) => r.map(([q, ...o]) => [z + q * s, ...o]).sort((p, q) => p[0] - q[0]);
  const tall = seed % 3 === 0;
  const sh = (rows: number[][]) => {
    for (const r of rows) {
      r[1] += y;
      r[2] += y;
    }
    return rows;
  };
  b.use(MAT.GLOSS, CARS[seed % CARS.length], seed);
  shift(
    b,
    x,
    sh(
      R([
        [-2.2, 0.3, 0.72, 0.84, 0.8],
        [-0.95, 0.25, tall ? 1.08 : 0.92, 0.9, 0.84],
        [2.15, 0.28, tall ? 1.1 : 0.95, 0.88, 0.8],
      ]),
    ),
  );
  b.use(MAT.GLASS, 30, seed);
  shift(
    b,
    x,
    sh(
      R([
        [-1.0, 0.9, 0.95, 0.78, 0.76],
        [-0.3, 0.9, tall ? 1.72 : 1.4, 0.78, 0.62],
        [tall ? 1.7 : 1.0, 0.9, tall ? 1.74 : 1.4, 0.78, 0.62],
        [tall ? 2.05 : 1.75, 0.9, tall ? 1.2 : 0.98, 0.78, 0.7],
      ]),
    ),
  );
}
function shift(b: MeshBuf, x: number, rows: number[][]) {
  const n0 = b.nv;
  loft(b, rows);
  b.nudge(n0, x, 0, 0);
}

/** Suburban house in lot coordinates: x along the street, z away from it. Returns the eaves height. */
export function dwelling(
  b: MeshBuf,
  q: House,
  L: number,
  D: number,
  roofCol: number,
  seed: number,
  lod: number,
): number {
  const { h } = q,
    two = (h & 24) === 24,
    H = two ? 6.2 : 3.1,
    cx = L / 2,
    cz = q.setback + q.d / 2,
    col = WALLS[(h * 7 + seed) & 15],
    tile = roofCol >= 13 && roofCol <= 15 ? MAT.TILE : roofCol >= 16 ? MAT.SHINGLE : MAT.FLAT,
    flat = tile === MAT.FLAT && (h & 1) === 1;
  b.use(MAT.HOUSE, col, h);
  const body = () => {
    b.walls(cx, cz, q.w, q.d, -0.4, H);
    b.use(tile, roofCol, h);
    if (!flat) b.hip(cx, cz, q.w, q.d, H, 0.44, 0.6);
    else if (lod) b.flat(cx - q.w / 2 - 0.4, cz - q.d / 2 - 0.4, cx + q.w / 2 + 0.4, cz + q.d / 2 + 0.4, H + 0.3);
    else {
      b.flat(cx - q.w / 2 - 0.45, cz - q.d / 2 - 0.45, cx + q.w / 2 + 0.45, cz + q.d / 2 + 0.45, H + 0.35);
      b.more(() => b.walls(cx, cz, q.w + 0.9, q.d + 0.9, H, H + 0.35));
    }
  };
  if (lod) b.more(() => b.whole(body));
  else {
    body();
    b.more(() => annexes(b, q, L, D, H, roofCol, tile, flat, col, seed));
  }
  return H;
}
/** What a house has besides its main body. */
function annexes(
  b: MeshBuf,
  q: House,
  L: number,
  D: number,
  H: number,
  roofCol: number,
  tile: number,
  flat: boolean,
  col: number,
  seed: number,
) {
  const { h } = q,
    cx = L / 2,
    cz = q.setback + q.d / 2,
    s = q.side ? 1 : -1,
    gx = cx + s * (q.w / 2 - 3.3),
    g1 = q.setback,
    gw = 6.6;
  // a garage wing towards the street and sometimes a rear wing
  b.whole(() => {
    b.use(MAT.HOUSE, col, h + 3);
    b.walls(gx, g1 - 1.4, gw, 3.2, -0.4, 2.9);
    b.use(MAT.METAL, 0, h);
    b.quad(
      [gx - 2.5, 0.05, g1 - 3.03],
      [gx - 2.5, 2.35, g1 - 3.03],
      [gx + 2.5, 2.35, g1 - 3.03],
      [gx + 2.5, 0.05, g1 - 3.03],
    );
    b.use(tile, roofCol, h);
    if (flat) b.box(gx, g1 - 1.5, gw + 0.6, 3.8, 2.9, 3.2);
    else b.hip(gx, g1 - 0.4, gw, 5.8, 2.9, 0.4, 0.5, (h & 2) !== 0);
  });
  if ((h & 4) !== 0 && D - q.setback - q.d > 17)
    b.whole(() => {
      const x = cx - s * (q.w / 2 - 2.8),
        z = cz + q.d / 2;
      b.use(MAT.HOUSE, col, h + 5);
      b.walls(x, z + 2.2, 5.6, 4.6, -0.4, 3.1);
      b.use(tile, roofCol, h);
      if (flat) b.box(x, z + 2.3, 6.2, 5, 3.1, 3.4);
      else b.hip(x, z + 1.6, 5.6, 6.6, 3.1, 0.42, 0.5);
    });
  // eaves in shadow, porch, air conditioner, fences
  b.use(MAT.STEEL, 0, h, 0);
  b.ao = 0.55;
  b.quad(
    [cx - q.w / 2 - 0.6, H - 0.02, cz - q.d / 2 - 0.6],
    [cx + q.w / 2 + 0.6, H - 0.02, cz - q.d / 2 - 0.6],
    [cx + q.w / 2 + 0.6, H - 0.02, cz + q.d / 2 + 0.6],
    [cx - q.w / 2 - 0.6, H - 0.02, cz + q.d / 2 + 0.6],
  );
  b.ao = 1;
  b.whole(() => {
    const px = cx - s * 2.2;
    b.box(px, q.setback - 1.0, 4.6, 2.2, 2.7, 2.92, true, true);
    for (const o of [-2.1, 2.1]) b.box(px + o, q.setback - 1.95, 0.16, 0.16, 0, 2.7, false);
    b.use(MAT.GLASS, 22, h, 10);
    b.quad(
      [px + 0.6, 0.1, q.setback - 0.03],
      [px - 0.6, 0.1, q.setback - 0.03],
      [px - 0.6, 2.2, q.setback - 0.03],
      [px + 0.6, 2.2, q.setback - 0.03],
    );
  });
  b.use(MAT.STEEL, 1, h);
  b.box(cx - s * (q.w / 2 + 0.8), cz, 0.9, 0.9, 0, 1.0);
  const fc = (seed + h) & 3,
    fm = fc === 0 ? MAT.HEDGE : MAT.WOOD;
  if (fc !== 3)
    b.whole(() => {
      b.use(fm, fc === 0 ? 33 : fc === 1 ? 36 : 0, h);
      const t = fc === 0 ? 0.8 : 0.08,
        fh = fc === 0 ? 1.5 : 1.75,
        z0 = q.setback + q.d * 0.6;
      b.box(0.3, (z0 + D) / 2, t, D - z0, 0, fh);
      b.box(L / 2, D - 0.3, L, t, 0, fh);
    });
  if (((h >> 4) & 7) > 2)
    b.whole(() => smallCar(b, (q.side ? L - 4.2 : 4.2) + 1.25, q.setback - 5.4, (h & 1) === 1, h + seed));
}

const VW = [0, 0, 6, 0, 4, 1];
/** Waterfront villa. Lot coordinates: x along the road (centred), z from the road towards the water. */
export function villa(
  b: MeshBuf,
  w: number,
  d: number,
  seed: number,
  lod: number,
  o: { water: boolean; big: boolean },
): number {
  const r = new Dice(seed, 71),
    style = r.int(5),
    modern = style < 3,
    hw = Math.min(w - 7, o.big ? 30 : 20),
    hd = Math.min(d * 0.36, o.big ? 20 : 14),
    cz = d * (o.water ? 0.46 : 0.42),
    H = 3.4,
    col = r.pick(VW),
    top = r.chance(0.75) ? 2 : o.big ? 2 : 1,
    far = lod > 0;
  let hi = 0;
  const box = (
    x: number,
    z: number,
    bw: number,
    bd: number,
    f0: number,
    f1: number,
    m: number = MAT.STUCCO,
    c = col,
  ) => {
    b.use(m, c, seed + f0 * 7);
    b.walls(x, z, bw, bd, f0 * H - (f0 ? 0 : 0.4), f1 * H, f0 * H);
    hi = Math.max(hi, f1 * H);
  };
  if (modern) {
    // offset volumes with deep white roof slabs and glass towards the water
    const s = r.chance(0.5) ? 1 : -1,
      vol: [number, number, number, number, number, number][] = [
        [0, cz, hw, hd, 0, 1],
        [s * hw * 0.16, cz + hd * 0.05, hw * 0.66, hd * 0.86, 1, top],
        [-s * (hw * 0.5 - 3.6), cz - hd * 0.5 - 3.2, 7.2, 7.4, 0, 1],
      ];
    if (o.big && r.chance(0.6)) vol.push([s * hw * 0.3, cz, hw * 0.3, hd * 0.5, 2, 3]);
    for (const [x, z, bw, bd, f0, f1] of vol) {
      if (f1 <= f0) continue;
      box(x, z, bw, bd, f0, f1, style === 2 && f0 === 1 ? MAT.WOOD : MAT.STUCCO, style === 2 && f0 === 1 ? 37 : col);
      b.use(MAT.SLAB, 0, seed);
      if (far) b.flat(x - bw / 2 - 0.8, z - bd / 2 - 0.8, x + bw / 2 + 0.8, z + bd / 2 + 1.6, f1 * H + 0.3);
      else {
        b.box(x, z + 0.4, bw + 1.6, bd + 2.4, f1 * H - 0.05, f1 * H + 0.35, true, true);
        const zz = z + bd / 2 + 0.05,
          x0 = x - bw / 2 + 0.7,
          x1 = x + bw / 2 - 0.7;
        b.more(() => {
          b.use(MAT.GLASS, 22, seed + f0, 60);
          b.quad([x0, f0 * H + 0.15, zz], [x1, f0 * H + 0.15, zz], [x1, f1 * H - 0.45, zz], [x0, f1 * H - 0.45, zz]);
          if (f0 !== 1) return;
          b.use(MAT.GLASS, 21, seed);
          b.quad(
            [x0 - 0.6, H + 0.35, zz + 1.4],
            [x1 + 0.6, H + 0.35, zz + 1.4],
            [x1 + 0.6, H + 1.4, zz + 1.4],
            [x0 - 0.6, H + 1.4, zz + 1.4],
          );
        });
      }
    }
    if (!far)
      b.more(() => {
        b.use(MAT.STEEL, 31, seed);
        for (let i = 0; i < 3; i++)
          b.box(r.range(-hw * 0.25, hw * 0.25), cz + r.range(-2, 2), 1.4, 1.1, top * H + 0.35, top * H + 1.3);
        b.use(MAT.WOOD, 37, seed);
        b.quad(
          [-1.4 + 3, 0, cz - hd / 2 - 0.05],
          [-1.4, 0, cz - hd / 2 - 0.05],
          [-1.4, 3.0, cz - hd / 2 - 0.05],
          [-1.4 + 3, 3.0, cz - hd / 2 - 0.05],
        );
      });
  } else {
    // Mediterranean: tiled hips over a tall centre and lower wings
    const roof = r.pick([13, 14, 15, 13]),
      wing = (x: number, z: number, bw: number, bd: number, f: number, p = 0.42) => {
        box(x, z, bw, bd, 0, f, MAT.STUCCO, col);
        b.use(MAT.TILE, roof, seed);
        b.hip(x, z, bw, bd, f * H, p, 0.7);
        hi = Math.max(hi, f * H + Math.min(bw, bd) * p * 0.5);
      };
    wing(0, cz, hw * 0.56, hd, 2);
    wing(-hw * 0.38, cz + 1.2, hw * 0.34, hd * 0.86, top === 2 ? 1.6 : 1);
    wing(hw * 0.38, cz + 0.6, hw * 0.34, hd * 0.8, 1);
    if (!far || o.big) wing(hw * 0.4, cz - hd * 0.62, 7.4, 7.6, 1);
    if (o.big || r.chance(0.35)) {
      box(-hw * 0.18, cz - hd * 0.32, 4.6, 4.6, 0, 3, MAT.STUCCO, col);
      b.use(MAT.TILE, roof, seed);
      b.hip(-hw * 0.18, cz - hd * 0.32, 4.6, 4.6, 3 * H, 0.55, 0.5);
    }
    if (!far)
      b.more(() => {
        b.use(MAT.CONCRETE, 6, seed);
        const n = 5,
          zz = cz + hd / 2 + 2.6;
        for (let i = 0; i <= n; i++) b.cyl(-hw * 0.27 + (i / n) * hw * 0.54, zz, 0.24, 0.22, 0, H - 0.3, 8, false);
        b.box(0, cz + hd / 2 + 1.4, hw * 0.58, 3, H - 0.3, H + 0.1, true, true);
      });
  }
  // ---- garden: driveway, terrace, pool, hedges
  const dx = w * (r.chance(0.5) ? 0.27 : -0.27),
    y = 0.1;
  b.use(MAT.SLAB, r.pick([39, 3, 42, 44]), seed);
  b.flat(dx - 2.6, -1.5, dx + 2.6, cz - hd * 0.5, y);
  if (o.big) {
    b.cap(disc(dx, cz - hd * 0.5 - 7, 7.5, 14), y + 0.02);
    if (!far) {
      b.use(MAT.HEDGE, 33, seed);
      b.more(() => b.cyl(dx, cz - hd * 0.5 - 7, 2.2, 1.9, 0, 0.8, 10));
    }
  }
  const pz = cz + hd / 2 + (modern ? 3 : 5),
    pw = o.big ? 17 : 11,
    pd = o.big ? 6.5 : 4.6,
    dd = Math.min(d - pz - 3, pd + 8);
  b.use(MAT.SLAB, modern ? 0 : 44, seed);
  b.flat(-hw * 0.5, cz + hd / 2, hw * 0.5, pz, y);
  b.flat(-pw / 2 - 3, pz, pw / 2 + 3, pz + dd, y);
  b.use(MAT.POOL, 45, seed);
  b.flat(-pw / 2, pz + 1.6, pw / 2, pz + 1.6 + pd, y + 0.03);
  if (!far)
    b.more(() => {
      if (r.chance(0.6)) {
        b.use(MAT.POOL, 45, seed + 1);
        b.cap(disc(pw / 2 + 1.2, pz + 2.6, 1.3, 10), y + 0.12);
      }
      b.use(MAT.HEDGE, 33, seed);
      for (const s of [-1, 1]) b.box(s * (w / 2 - 0.5), d * 0.5, 0.9, d - 3, 0, r.range(1.6, 2.6));
      b.use(MAT.CONCRETE, col, seed);
      b.box((dx - 3.4 - w / 2) / 2, 0.4, w / 2 + dx - 3.4, 0.3, 0, 1.7);
      b.box((dx + 3.4 + w / 2) / 2, 0.4, w / 2 - dx - 3.4, 0.3, 0, 1.7);
      b.whole(() => smallCar(b, dx - 1.2, cz - hd * 0.5 - 6 - (o.big ? 4 : 0), r.chance(0.5), seed + 5, y));
      if (r.chance(0.4)) b.whole(() => smallCar(b, dx + 1.3, cz - hd * 0.5 - 8.5, r.chance(0.5), seed + 9, y));
      b.use(MAT.WOOD, 0, seed);
      for (let i = 0; i < 4; i++) b.box(-pw / 2 - 2 + i * 2.1 + 0.6, pz + 1.6 + pd + 2.2, 0.7, 1.9, y, y + 0.4);
      if (r.chance(0.5)) {
        b.use(MAT.WOOD, 36, seed);
        const gx = (r.chance(0.5) ? 1 : -1) * (w / 2 - 4.6),
          gz = pz + dd - 2;
        for (const [i, j] of [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ])
          b.box(gx + i * 1.9, gz + j * 1.9, 0.18, 0.18, 0, 2.5, false);
        b.hip(gx, gz, 4.2, 4.2, 2.5, 0.5, 0.4);
      }
    });
  return hi;
}
export const disc = (x: number, z: number, r: number, n: number) =>
  Array.from({ length: n }, (_, i) => {
    const a = (i / n) * 2 * Math.PI;
    return [x + r * Math.cos(a), z + r * Math.sin(a)];
  });

/** Private dock with a moored boat. Origin at the seawall, z towards the water; `boat` is its length or 0. */
export function dock(b: MeshBuf, len: number, seed: number, lod: number, boatLen: number, top = 1.1) {
  b.use(MAT.WOOD, 37, seed);
  b.flat(-1.1, -0.5, 1.1, len, top);
  if (!lod)
    b.more(() => {
      b.box(0, len / 2 - 0.25, 2.2, len + 0.5, top - 0.25, top - 0.01, false);
      for (let z = 1; z <= len; z += 4.5) for (const s of [-1, 1]) b.cyl(s * 1.1, z, 0.16, 0.16, -2, top + 0.55, 6);
    });
  if (boatLen) boat(b, 1.3 + boatLen * 0.14 + 0.6, len * 0.5, 0, boatLen, seed, lod);
}
/** Motor yacht or speedboat on the water, bow towards local -z, waterline at y = 0. */
export function boat(b: MeshBuf, x: number, z: number, y: number, L: number, seed: number, lod: number) {
  b.always(() => yacht(b, x, z, y, L, seed, lod));
}
function yacht(b: MeshBuf, x: number, z: number, y: number, L: number, seed: number, lod: number) {
  const B = L * (L > 24 ? 0.115 : 0.145),
    F = 0.45 + L * 0.055,
    n0 = b.nv;
  b.use(MAT.GLOSS, seed % 5 === 0 ? 25 : 0, seed);
  const S = lod
    ? [
        [-0.5, 0.05, 1.25],
        [-0.25, 0.75, 1.1],
        [0.1, 1, 1],
        [0.5, 0.92, 0.95],
      ]
    : [
        [-0.5, 0.03, 1.32],
        [-0.42, 0.36, 1.24],
        [-0.28, 0.72, 1.14],
        [-0.05, 0.97, 1.04],
        [0.2, 1, 1],
        [0.5, 0.92, 0.96],
      ];
  const P = S.map(([t, w, f]) => [t * L, w * B, f * F]);
  for (let i = 1; i < P.length; i++) {
    const [z0, w0, f0] = P[i - 1],
      [z1, w1, f1] = P[i];
    for (const s of [-1, 1]) {
      const A = [s * w0 * 0.72, -0.35, z0 + (i === 1 ? L * 0.05 : 0)],
        C = [s * w1 * 0.78, -0.35, z1],
        D2 = [s * w1, f1, z1],
        E = [s * w0, f0, z0];
      if (s > 0) b.quad(C, A, E, D2);
      else b.quad(A, C, D2, E);
    }
  }
  {
    const [z1, w1, f1] = P[P.length - 1];
    b.quad([-w1 * 0.78, -0.35, z1], [w1 * 0.78, -0.35, z1], [w1, f1, z1], [-w1, f1, z1]);
  }
  b.use(L > 14 ? MAT.WOOD : MAT.GLOSS, L > 14 ? 36 : 0, seed);
  for (let i = 1; i < P.length; i++) {
    const [z0, w0, f0] = P[i - 1],
      [z1, w1, f1] = P[i];
    b.quad([-w1, f1 - 0.02, z1], [w1, f1 - 0.02, z1], [w0, f0 - 0.02, z0], [-w0, f0 - 0.02, z0]);
  }
  const deck = (z0: number, z1: number, w: number, y0: number, h: number, sl: number) => {
    b.use(MAT.GLOSS, 0, seed);
    loft(b, [
      [z0, y0, y0 + h * 0.25, w * 0.86, w * 0.8],
      [z0 + sl, y0, y0 + h, w, w * 0.84],
      [z1, y0, y0 + h, w, w * 0.88],
    ]);
    if (!lod || L > 20) {
      b.use(MAT.GLASS, 30, seed);
      for (const s of [-1, 1]) {
        const g = (q: number, yy: number, k: number) => [s * (w * k + 0.03), yy, q],
          a = z0 + sl * 1.1,
          e = z1 - (z1 - z0) * 0.12;
        const v = [
          g(e, y0 + h * 0.48, 1),
          g(a, y0 + h * 0.48, 0.99),
          g(a, y0 + h * 0.84, 0.9),
          g(e, y0 + h * 0.84, 0.91),
        ];
        if (s < 0) b.quad(v[1], v[0], v[3], v[2]);
        else b.quad(v[0], v[1], v[2], v[3]);
      }
      b.quad(
        [w * 0.8, y0 + h * 0.34, z0 + sl * 0.12 - 0.03],
        [-w * 0.8, y0 + h * 0.34, z0 + sl * 0.12 - 0.03],
        [-w * 0.72, y0 + h * 0.92, z0 + sl * 0.9 - 0.03],
        [w * 0.72, y0 + h * 0.92, z0 + sl * 0.9 - 0.03],
      );
    }
  };
  if (L > 11) {
    deck(-L * 0.24, L * 0.3, B * 0.78, F, 2.1, L * 0.1);
    if (L > 17) deck(-L * 0.13, L * 0.24, B * 0.68, F + 2.1, 1.9, L * 0.08);
    if (L > 34) deck(-L * 0.05, L * 0.16, B * 0.56, F + 4.0, 1.9, L * 0.06);
    if (!lod)
      b.more(() => {
        const t = F + (L > 34 ? 5.9 : L > 17 ? 4.0 : 2.1);
        b.use(MAT.STEEL, 0, seed);
        b.beam([0, t, L * 0.05], [0, t + L * 0.07, L * 0.09], 0.16);
        b.box(0, L * 0.08, B * 0.5, 0.35, t + L * 0.045, t + L * 0.045 + 0.2);
      });
  } else if (!lod)
    b.more(() => {
      b.use(MAT.GLASS, 23, seed);
      b.quad(
        [B * 0.5, F, -L * 0.1],
        [-B * 0.5, F, -L * 0.1],
        [-B * 0.42, F + 0.6, -L * 0.03],
        [B * 0.42, F + 0.6, -L * 0.03],
      );
      b.quad(
        [-B * 0.5, F, -L * 0.1],
        [B * 0.5, F, -L * 0.1],
        [B * 0.42, F + 0.6, -L * 0.03],
        [-B * 0.42, F + 0.6, -L * 0.03],
      );
      b.use(MAT.WOOD, 0, seed);
      b.box(0, L * 0.12, B * 0.9, L * 0.12, F - 0.3, F + 0.25);
      b.use(MAT.STEEL, 7, seed);
      b.box(0, L * 0.49, 0.5, 0.5, 0.1, F + 0.6);
    });
  b.nudge(n0, x, y, z);
}
