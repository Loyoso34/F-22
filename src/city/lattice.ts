/**
 * Street grids of the city, the barrier island and the towns. A grid is a lattice of blocks in its own gently
 * warped coordinates (u, v). Workers, physics and the ground shader all derive streets, lots and buildings from it.
 */
import { TOWNS } from '../world/design';
import type { Rdt } from '../core/rdt';
import { smooth } from '../core/math';

export const K = {
  NONE: 0,
  SUBURB: 1,
  VERGE: 2,
  PARK: 3,
  GOLF: 4,
  CAMPUS: 5,
  VILLAGE: 6,
  RESORT: 7,
  MIXED: 8,
  MIDTOWN: 9,
  CORE: 10,
  FINANCE: 11,
  BEACH: 12,
  DECO: 13,
  STRIP: 14,
  INDUSTRIAL: 15,
  DESERT: 16,
  FARM: 17,
  BAYSIDE: 18,
  PORT: 19,
  LOT: 20,
} as const;
export const FLAG = { N: 1, S: 2, W: 4, E: 8, WATER: 16 } as const;

export interface Grid {
  id: number;
  name: string;
  ox: number;
  oz: number;
  c: number;
  s: number;
  warp: 0 | 1 | 2;
  /** block pitch in metres and arterial period in blocks */
  cu: number;
  cv: number;
  au: number;
  av: number;
  i0: number;
  j0: number;
  ni: number;
  nj: number;
  /** position in the block map */
  tx: number;
  ty: number;
}
export const MAP_W = 288,
  MAP_H = 520;
/** Area of the two metropolitan grids in metres. The ground shader, the generators and the streaming all go by it. */
export const METRO = { x0: -23800, x1: 11700, z0: -26300, z1: 23400 } as const;
const grids: Grid[] = [
  {
    id: 0,
    name: 'metro',
    ox: 0,
    oz: 0,
    c: 1,
    s: 0,
    warp: 1,
    cu: 190,
    cv: 95,
    au: 8,
    av: 8,
    i0: -124,
    j0: -274,
    ni: 186,
    nj: 518,
    tx: 0,
    ty: 0,
  },
  {
    id: 1,
    name: 'meridian',
    ox: 7825,
    oz: 0,
    c: Math.cos(0.1102),
    s: Math.sin(0.1102),
    warp: 2,
    cu: 105,
    cv: 165,
    au: 3,
    av: 6,
    i0: -16,
    j0: -50,
    ni: 24,
    nj: 84,
    tx: 188,
    ty: 0,
  },
];
{
  let x = 188,
    y = 86,
    row = 0;
  TOWNS.forEach((t, i) => {
    const a = (((i * 137.5) % 70) - 35) * (Math.PI / 180),
      cu = t.kind === 'resort' ? 130 : 150,
      cv = 90,
      ni = 2 * Math.ceil((t.r * 1000) / cu),
      nj = 2 * Math.ceil((t.r * 1000) / cv);
    if (x + ni > MAP_W) {
      x = 188;
      y += row;
      row = 0;
    }
    grids.push({
      id: i + 2,
      name: t.name,
      ox: t.x * 1000,
      oz: t.z * 1000,
      c: Math.cos(a),
      s: Math.sin(a),
      warp: 0,
      cu,
      cv,
      au: 4,
      av: 5,
      i0: -ni / 2,
      j0: -nj / 2,
      ni,
      nj,
      tx: x,
      ty: y,
    });
    x += ni + 1;
    row = Math.max(row, nj + 1);
  });
}
export const GRIDS: readonly Grid[] = grids;
/** Half the side of the square in which a town's streets lie. */
export const extent = (g: Grid) => Math.max(g.ni * g.cu, g.nj * g.cv) * 0.72;
/** Fill `out` from its third place on with the towns nearest to a point; the first two are the grids of the city. */
export function nearestTowns(x: number, z: number, out: Grid[]) {
  const far = (g: Grid) => (g.ox - x) ** 2 + (g.oz - z) ** 2;
  for (let n = 2; n < out.length; n++) {
    let best: Grid | null = null;
    for (let i = 2; i < grids.length; i++) {
      const g = grids[i];
      let taken = false;
      for (let k = 2; k < n; k++) taken ||= out[k] === g;
      if (!taken && (!best || far(g) < far(best))) best = g;
    }
    out[n] = best!;
  }
}

/** Half width of the street reservation and of the carriageway along grid line n. */
export const isArt = (n: number, period: number) => ((n % period) + period) % period === 0;
export const ROW_ART = 16,
  ROW_LOC = 8.5,
  CAR_ART = 9.5,
  CAR_LOC = 4.6;
export const rowW = (n: number, p: number) => (isArt(n, p) ? ROW_ART : ROW_LOC);
/** Is a point of cell (i, j), at (fu, fv) metres from its corner, in one of the streets around it (or nearer than `m`)? */
export const inStreet = (g: Grid, i: number, j: number, fu: number, fv: number, flags: number, m = 0) =>
  !!(
    (flags & FLAG.W && fu < rowW(i, g.au) + m) ||
    (flags & FLAG.E && g.cu - fu < rowW(i + 1, g.au) + m) ||
    (flags & FLAG.N && fv < rowW(j, g.av) + m) ||
    (flags & FLAG.S && g.cv - fv < rowW(j + 1, g.av) + m)
  );

const A1 = (z: number) =>
  smooth(3000, 9000, Math.abs(z)) * (180 * Math.sin(z / 5200 + 0.6) + 70 * Math.sin(z / 2300 + 2.1));
const B1 = (u: number) =>
  smooth(4500, 11000, Math.abs(u + 1500)) * (160 * Math.sin(u / 6100 + 1.1) + 60 * Math.sin(u / 2700));
const A2 = (b: number) => 95 * smooth(-300, 1500, b) + 140 * smooth(3000, 5000, b);

/** World metres to grid coordinates. */
export function toGrid(g: Grid, x: number, z: number, o: number[]) {
  const dx = x - g.ox,
    dz = z - g.oz,
    a = dx * g.c + dz * g.s,
    b = -dx * g.s + dz * g.c;
  if (g.warp === 1) {
    o[0] = a + A1(b);
    o[1] = b + B1(o[0]);
  } else if (g.warp === 2) {
    o[0] = a + A2(b);
    o[1] = b;
  } else {
    o[0] = a;
    o[1] = b;
  }
  return o;
}
export function toWorld(g: Grid, u: number, v: number, o: number[]) {
  let a = u,
    b = v;
  if (g.warp === 1) {
    b = v - B1(u);
    a = u - A1(b);
  } else if (g.warp === 2) a = u - A2(b);
  o[0] = g.ox + a * g.c - b * g.s;
  o[1] = g.oz + a * g.s + b * g.c;
  return o;
}
/** Which grid governs a point, ignoring whether anything is built there. */
export function gridAt(x: number, z: number): Grid | null {
  if (x > METRO.x0 && x < METRO.x1 && z > METRO.z0 && z < METRO.z1)
    return x > 6180 && z > -8300 && z < 5450 ? grids[1] : grids[0];
  for (let i = 2; i < grids.length; i++) {
    const g = grids[i],
      r = extent(g);
    if (Math.abs(x - g.ox) < r && Math.abs(z - g.oz) < r) return g;
  }
  return null;
}

/** Could anything be built in the square of side `s` around a point? */
export function mayBeBuilt(x: number, z: number, s: number): boolean {
  const h = s / 2;
  if (x + h > METRO.x0 && x - h < METRO.x1 && z + h > METRO.z0 && z - h < METRO.z1) return true;
  for (const t of TOWNS) {
    const r = t.r * 1000 + 700 + h;
    if (Math.abs(x - t.x * 1000) < r && Math.abs(z - t.z * 1000) < r) return true;
  }
  return false;
}

/** Block map: kind, street flags, seed, spare; baked by tools/world/blocks.ts. */
export class BlockMap {
  constructor(readonly d: Uint8Array) {}
  static from(r: Rdt) {
    return new BlockMap(r.data as Uint8Array);
  }
  index(g: Grid, i: number, j: number) {
    const a = i - g.i0,
      b = j - g.j0;
    return a < 0 || b < 0 || a >= g.ni || b >= g.nj ? -1 : ((g.ty + b) * MAP_W + g.tx + a) * 4;
  }
  kind(g: Grid, i: number, j: number) {
    const k = this.index(g, i, j);
    return k < 0 ? 0 : this.d[k];
  }
}
