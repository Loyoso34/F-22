/** Which tower stands where: heights rise and fall in clusters along the bay, and neighbours never look alike. */
import { smooth } from '../../core/math';
import { hash01 } from '../../world/noise';
import { K } from '../lattice';
import { HOME, WORK } from './families';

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
/** What is built on lot `lot` of block i, j in the high-rise districts of the main grid. */
export function plan(kind: number, i: number, j: number, lot: number, x: number, z: number): Spec {
  const a = 2 * i + lot,
    h = (n: number) => hash01(a, j, 7300 + n),
    top = crest(x, z),
    u = h(0),
    v = h(1),
    // tall ones keep their distance: between them stand lower ones, in a pattern that never gets regular
    rank = (((a * 2 + j * 3 + (hash01(a >> 1, j >> 1, 7311) < 0.5 ? 1 : 0)) % 5) + 5) % 5,
    k = [1.08, 0.5, 0.84, 0.34, 0.66][rank] * (0.86 + 0.28 * u),
    H = Math.max(18, top * k),
    west = smooth(-300, -1000, x),
    home = v < (kind === K.CORE ? 0.36 : kind === K.FINANCE ? 0.58 : 0.8) + 0.3 * smooth(900, 1300, x),
    n = home ? HOME.length : WORK.length,
    family = (((a + (home ? 4 : 5) * j) % n) + n) % n,
    w = h(2);
  let use: Spec['kind'] = 'tower';
  if (w < 0.07 + 0.05 * west) use = 'park';
  else if (H < 34) use = h(3) < 0.62 ? 'mid' : 'shops';
  else if (w > 0.972) use = 'site';
  const b = h(4),
    base = home ? (b < 0.18 ? 0 : b < 0.66 ? 1 : b < 0.82 ? 2 : 3) : b < 0.5 ? 0 : b < 0.72 ? 1 : b < 0.88 ? 2 : 3;
  return { kind: use, H, home, family, base, turn: h(5) < 0.5 };
}
/** The same for lots along the ocean and on the bay side of the island: condominiums and hotels only. `n` counts the lots along the shore, `m` the rows. */
export function shore(kind: number, n: number, m: number, z: number): Spec {
  const h = (k: number) => hash01(n, m, 7400 + k),
    rank = (((n * 2 + m * 3) % 5) + 5) % 5,
    beach = kind === K.BEACH,
    top = beach ? surf(z) : 62 + 0.42 * surf(z),
    H = Math.max(18, top * [1.04, 0.52, 0.86, 0.42, 0.7][rank] * (0.86 + 0.28 * h(0))),
    b = h(4);
  let use: Spec['kind'] = 'tower';
  if (h(2) < 0.05) use = 'park';
  else if (H < (beach ? 38 : 44)) use = 'mid';
  else if (h(2) > 0.985) use = 'site';
  return {
    kind: use,
    H,
    home: true,
    family: (((n + 4 * m) % HOME.length) + HOME.length) % HOME.length,
    base: b < 0.12 ? 0 : b < 0.6 ? 1 : b < 0.76 ? 2 : 3,
    turn: beach ? h(5) < 0.25 : h(5) < 0.7,
  };
}
