/** Which tower stands where: heights rise and fall in clusters along the bay, and neighbours never look alike. */
import { smooth } from '../../core/math';
import { hash01 } from '../../world/noise';
import { K } from '../lattice';
import type { Block } from '../lots';

export interface Spec {
  kind: 'tower' | 'mid' | 'shops' | 'site' | 'park';
  /** height in metres */
  H: number;
  home: boolean;
  family: number;
  /** see `base` */
  base: number;
  /** long side towards the bay instead of the street */
  turn: boolean;
}
/** Least height of every family in metres, HOME and WORK: a form that lives by its slenderness looks like a toy below it. */
const SLIM = {
    home: [0, 0, 60, 60, 0, 56, 0, 60, 45, 0, 0, 0, 0, 75, 85],
    work: [130, 80, 70, 0, 56, 0, 0, 45, 95, 64, 56, 0, 90, 90, 45, 0, 0, 40],
  },
  AROUND = [-1, 0, 1]
    .flatMap((q) => [-1, 0, 1].map((p) => [p, q]))
    .concat([
      [-2, 0],
      [2, 0],
    ]),
  mod = (a: number, n: number) => ((a % n) + n) % n;
/**
 * Family of lot a, j. The families follow one another in a pattern in which neighbours differ; a building too low for its own takes the next one
 * that suits it and that nobody around has. `at` tells height and use of a lot so many steps away.
 */
function suit(a: number, j: number, at: (da: number, dj: number) => { H: number; home: boolean }): number {
  const { H, home } = at(0, 0),
    slim = home ? SLIM.home : SLIM.work,
    main = (a: number, j: number) => mod(a + (home ? 4 : 5) * j, slim.length),
    own = main(a, j);
  if (H >= slim[own]) return own;
  const pool = (H: number) => slim.map((_, i) => i).filter((i) => slim[i] <= Math.min(H, 48)),
    next = (H: number, a: number, j: number) => {
      const l = pool(H);
      return l[mod(a + 3 * j, l.length)];
    },
    taken = new Set<number>();
  for (const [p, q] of AROUND) {
    const o = p || q ? at(p, q) : null;
    if (!o || o.home !== home) continue;
    const f = main(a + p, j + q);
    taken.add(o.H >= slim[f] ? f : next(o.H, a + p, j + q));
  }
  const l = pool(H),
    k = l.indexOf(next(H, a, j));
  for (let i = 0; i < l.length; i++) if (!taken.has(l[(k + i) % l.length])) return l[(k + i) % l.length];
  return l[k];
}
const hill = (x: number, z: number, cx: number, cz: number, sx: number, sz: number) =>
  Math.exp(-(((x - cx) / sx) ** 2) - ((z - cz) / sz) ** 2);
/** Height the skyline has around x, z: the centre, the banks south of it, the row along the upper bay and a small one inland. */
export function crest(x: number, z: number): number {
  const l = [
    262 * hill(x, z, 820, -430, 560, 620),
    236 * hill(x, z, 940, 1700, 620, 820),
    176 * hill(x, z, 1250, -2500, 480, 1500),
    150 * hill(x, z, 220, -2650, 420, 420),
    (24 + 46 * smooth(-1100, 300, x)) * smooth(-5600, -3900, z),
  ];
  return Math.cbrt(l.reduce((a, c) => a + c * c * c, 0));
}
/** The same along the ocean front: two groups of tall condominiums with low old hotels between them. */
export const surf = (z: number): number =>
  46 +
  142 * Math.exp(-(((z + 4700) / 1700) ** 2)) +
  62 * Math.exp(-(((z - 700) / 900) ** 2)) +
  40 * Math.exp(-(((z - 4200) / 700) ** 2));
/** Towers around x, z reach about this high, beach and bay islands included. */
export const roofline = (x: number, z: number): number =>
  Math.abs(z) > 8500 || x < -4500 || x > 9500 ? 0 : x < 2600 ? crest(x, z) * 1.1 : x < 6900 ? 110 : surf(z) * 1.1;
/** Height and use of lot a, j of the high-rise districts on the mainland. */
function mass(kind: number, a: number, j: number, x: number, z: number) {
  // tall ones keep their distance: between them stand lower ones, in a pattern that never gets regular
  const rank = mod(a * 2 + j * 3 + (hash01(a >> 1, j >> 1, 7311) < 0.5 ? 1 : 0), 5),
    k = [1.08, 0.5, 0.84, 0.34, 0.66][rank] * (0.86 + 0.28 * hash01(a, j, 7300));
  return {
    H: Math.max(18, crest(x, z) * k),
    home: hash01(a, j, 7301) < (kind === K.CORE ? 0.36 : kind === K.FINANCE ? 0.58 : 0.8) + 0.3 * smooth(900, 1300, x),
  };
}
/** What is built on lot `lot` of block i, j in the high-rise districts of the main grid. */
export function plan(kind: number, i: number, j: number, lot: number, x: number, z: number): Spec {
  const a = 2 * i + lot,
    h = (n: number) => hash01(a, j, 7300 + n),
    { H, home } = mass(kind, a, j, x, z),
    w = h(2);
  let use: Spec['kind'] = 'tower';
  if (w < 0.07 + 0.05 * smooth(-300, -1000, x)) use = 'park';
  else if (H < 34) use = h(3) < 0.62 ? 'mid' : 'shops';
  else if (w > 0.972) use = 'site';
  const b = h(4),
    base = home ? (b < 0.18 ? 0 : b < 0.66 ? 1 : b < 0.82 ? 2 : 3) : b < 0.5 ? 0 : b < 0.72 ? 1 : b < 0.88 ? 2 : 3,
    family = suit(a, j, (p, q) => mass(kind, a + p, j + q, x + p * 95, z + q * 95));
  return { kind: use, H, home, family, base, turn: h(5) < 0.5 };
}
/** Height of a lot along the ocean or on the bay side of the island. */
function front(kind: number, n: number, m: number, z: number) {
  const top = kind === K.BEACH ? surf(z) : 62 + 0.42 * surf(z);
  return Math.max(18, top * [1.04, 0.52, 0.86, 0.42, 0.7][mod(n * 2 + m * 3, 5)] * (0.86 + 0.28 * hash01(n, m, 7400)));
}
/** What stands there: condominiums and hotels only. `n` counts the lots along the shore, `m` the rows. */
export function shore(kind: number, n: number, m: number, z: number): Spec {
  const h = (k: number) => hash01(n, m, 7400 + k),
    beach = kind === K.BEACH,
    H = front(kind, n, m, z),
    b = h(4);
  let use: Spec['kind'] = 'tower';
  if (h(2) < 0.05) use = 'park';
  else if (H < (beach ? 38 : 44)) use = 'mid';
  else if (h(2) > 0.985) use = 'site';
  return {
    kind: use,
    H,
    home: true,
    family: suit(n, m, (p, q) => ({ H: front(kind, n + p, m + q, z), home: true })),
    base: b < 0.12 ? 0 : b < 0.6 ? 1 : b < 0.76 ? 2 : 3,
    turn: beach ? h(5) < 0.25 : h(5) < 0.7,
  };
}
/** A lot of the high-rise districts: what is built there, on how many metres, and how far its middle lies from that of the parcel. */
export interface TowerLot extends Spec {
  W: number;
  D: number;
  p: number;
  r: number;
}
/** `w`, `d`: size of parcel `i` of a block; `x`, `z`: where it lies. */
export function towerLot(k: Block, i: number, w: number, d: number, x: number, z: number): TowerLot {
  if (k.k === K.BEACH)
    return { ...shore(k.k, (k.swap ? k.j : k.i) * 2 + i, k.swap ? k.i : k.j, z), W: w - 9, D: d - 6, p: 0, r: 2 };
  if (k.k === K.BAYSIDE)
    return {
      ...shore(k.k, (k.swap ? k.j : k.i) * 3 + i, k.swap ? k.i : k.j, z),
      W: w - 6,
      D: Math.min(d, 74) - 6,
      p: 0,
      r: 0,
    };
  return { ...plan(k.k, k.i, k.j, i, x, z), W: w - 10.5, D: d - 3, p: (i ? 1 : -1) * 4.25, r: 0 };
}
