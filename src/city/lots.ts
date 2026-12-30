/** Blocks and lots of the street grids, in block coordinates: p along the lots, q across them. The ground shader mirrors these rules. */
import { FLAG, K, rowW, toWorld } from './lattice';
import type { BlockMap, Grid } from './lattice';
import { fbm2 } from '../world/noise';
import type { WorldShape } from '../world/shape';

export interface Block {
  g: Grid;
  i: number;
  j: number;
  k: number;
  flags: number;
  seed: number;
  /** lots run along the south-pointing axis (blocks that are longer north to south) */
  swap: boolean;
  /** block size and the street reservations at its low and high ends */
  P: number;
  Q: number;
  p0: number;
  p1: number;
  q0: number;
  q1: number;
}
export function blockAt(g: Grid, m: BlockMap, i: number, j: number): Block | null {
  const n = m.index(g, i, j);
  if (n < 0 || !m.d[n]) return null;
  const swap = g.cv > g.cu,
    w = rowW(i, g.au),
    e = rowW(i + 1, g.au),
    a = rowW(j, g.av),
    b = rowW(j + 1, g.av);
  return {
    g,
    i,
    j,
    k: m.d[n],
    flags: m.d[n + 1],
    seed: m.d[n + 2],
    swap,
    P: swap ? g.cv : g.cu,
    Q: swap ? g.cu : g.cv,
    p0: swap ? a : w,
    p1: swap ? b : e,
    q0: swap ? e : a,
    q1: swap ? w : b,
  };
}
/** World position of a point in block coordinates. */
export function place(b: Block, p: number, q: number, o: number[]) {
  const { g } = b;
  return b.swap ? toWorld(g, (b.i + 1) * g.cu - q, b.j * g.cv + p, o) : toWorld(g, b.i * g.cu + p, b.j * g.cv + q, o);
}
/** Heading of the +p axis at a point, for MeshBuf frames. */
export function angle(b: Block, p: number, q: number) {
  place(b, p - 1, q, A);
  const x = A[0],
    z = A[1];
  place(b, p + 1, q, A);
  return Math.atan2(A[1] - z, A[0] - x);
}
const A = [0, 0];

/** Lots at the water only carry buildings where all of the lot is land. `pc`, `qc` centre, `w`, `d` size in block coordinates. */
export function onLand(S: WorldShape, b: Block, pc: number, qc: number, w: number, d: number) {
  if (!(b.flags & FLAG.WATER)) return true;
  for (let i = 0; i < 4; i++) {
    place(b, pc + (i & 1 ? 0.42 : -0.42) * w, qc + (i & 2 ? 0.4 : -0.4) * d, A);
    if (S.at(A[0], A[1]) < 0.95 || S.inland) return false;
  }
  return true;
}

/** Lots along the front and rows for each kind of block. */
export const LOTS: Record<number, [n: number, rows: number]> = {
  [K.SUBURB]: [7, 2],
  [K.VILLAGE]: [7, 2],
  [K.RESORT]: [4, 2],
  [K.DESERT]: [5, 2],
  [K.FARM]: [4, 2],
  [K.MIXED]: [4, 2],
  [K.BAYSIDE]: [3, 1],
  [K.DECO]: [5, 2],
  [K.STRIP]: [1, 1],
  [K.INDUSTRIAL]: [2, 1],
  [K.CAMPUS]: [2, 1],
  [K.BEACH]: [2, 1],
  [K.CORE]: [2, 1],
  [K.FINANCE]: [2, 1],
  [K.MIDTOWN]: [2, 1],
};
/** Districts of towers. */
export const isTall = (k: number): boolean =>
  k === K.CORE || k === K.FINANCE || k === K.MIDTOWN || k === K.BEACH || k === K.BAYSIDE;
export const isHouses = (k: number) =>
  k === K.SUBURB || k === K.VILLAGE || k === K.RESORT || k === K.DESERT || k === K.FARM;
/** Where trees stand close together in parks and on golf courses: small groves within larger woods and clearings. */
export const grove = (x: number, z: number) =>
  fbm2(x / 190, z / 190, 3, 162) * 0.85 + fbm2(x / 820, z / 820, 2, 165) * 0.75 + 0.03;
/** Per-lot random byte. The shader computes the same number. */
export const lotHash = (seed: number, lot: number, row: number) => (seed + lot * 37 + row * 101) & 255;

export interface House {
  h: number;
  w: number;
  d: number;
  setback: number;
  side: number;
  roof: number;
  pool: boolean;
  px: number;
}
/** The house on a lot of width L: everything the ground shader needs to know to draw it from afar. */
export function house(h: number, L: number, o: House): House {
  o.h = h;
  o.w = Math.min(L - 5, 13.5 + (h & 3) * 1.4);
  o.d = 10.5 + ((h >> 2) & 3) * 1.3;
  o.setback = 7 + ((h >> 4) & 1) * 2;
  o.side = (h >> 1) & 1;
  o.roof = (h >> 5) & 7;
  o.pool = (((h * 3) >> 2) & 3) !== 0;
  o.px = L / 2 + ((h >> 3) & 1 ? 2.5 : -2.5);
  return o;
}
/** Is there a street along this side of the block? 0 low q, 1 high q, 2 low p, 3 high p */
export const street = (b: Block, side: number) =>
  (b.flags & (b.swap ? [FLAG.E, FLAG.W, FLAG.N, FLAG.S] : [FLAG.N, FLAG.S, FLAG.W, FLAG.E])[side]) !== 0;

/** Colours of house walls: indices into the shared palette, chosen by `(h * 7 + seed) & 15`. */
export const WALLS = [0, 0, 6, 4, 1, 8, 10, 9, 11, 12, 6, 0, 4, 5, 46, 0];
/** Roof colours: indices into the shared palette, by kind group. */
export const ROOFS = [13, 14, 15, 5, 0, 1, 16, 17],
  ROOFS_WHITE = [0, 0, 6, 1, 4, 13, 0, 1],
  ROOFS_DESERT = [5, 4, 15, 6, 36, 5, 1, 13];
