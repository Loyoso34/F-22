/** Club house of a golf course: long white house under tiled roofs, terrace over the last green, car park towards the street. */
import type { Build } from './buildings';
import { Dice, smallCar } from './houses';
import { MAT } from './mesh';

/** Rectangles in club coordinates, front at local -z: half width, from z, to z. The ground is painted to match. */
export const CLUB = {
  lot: [39, -54, -17],
  drive: [3.6, -140, -53],
  court: [46, -17, 31],
} as const;

export function clubhouse(q: Build, seed: number) {
  const { b, lod } = q,
    r = new Dice(seed, 620),
    s = seed & 255,
    near = lod === 0,
    tile = r.pick([13, 14, 15]),
    wall = r.pick([0, 0, 6, 4]),
    H = 7.2;
  // paving and car park stand a hand above the lawn, with sides that reach below it
  b.use(MAT.SLAB, 39, s);
  b.box(0, (CLUB.court[1] + CLUB.court[2]) / 2, 2 * CLUB.court[0], CLUB.court[2] - CLUB.court[1], -0.7, 0.12);
  b.use(MAT.ROAD, 41, s, 32 + 1);
  b.box(0, (CLUB.lot[1] + CLUB.lot[2]) / 2, 2 * CLUB.lot[0], CLUB.lot[2] - CLUB.lot[1], -0.7, 0.07);
  const roofed = (x: number, z: number, w: number, d: number, h: number, pitch = 0.44) => {
    b.use(MAT.HOUSE, wall, s + Math.round(x));
    b.walls(x, z, w, d, -0.4, h);
    b.use(MAT.TILE, tile, s);
    b.hip(x, z, w, d, h, pitch, 0.9);
    b.use(MAT.CONCRETE, 0, s);
    b.box(x, z, w + 1.7, d + 1.7, h - 0.22, h + 0.02, false, true);
    q.solid(x, z, w / 2, d / 2, 0, h + 3);
  };
  roofed(0, 3, 44, 14, H);
  for (const e of [-1, 1]) roofed(e * 29, 8, 14, 25, 4.1);
  roofed(0, -6.5, 11, 6, H + 1.4, 0.5);
  if (lod > 1) return;
  // tower with a lantern over the entrance
  b.use(MAT.HOUSE, wall, s + 9);
  b.walls(0, 1, 5, 5, H, H + 6.4);
  b.use(MAT.TILE, tile, s);
  b.hip(0, 1, 5, 5, H + 6.4, 0.62, 0.7);
  // porch towards the car park and a deep veranda over the course, both on columns
  b.use(MAT.CONCRETE, 0, s);
  b.box(0, -13.2, 12, 7.6, 4.2, 4.7, true, true);
  for (const x of [-5.4, -1.9, 1.9, 5.4]) b.box(x, -16.4, 0.55, 0.55, 0.12, 4.2, false);
  b.use(MAT.TILE, tile, s);
  b.quad([-22, 4.0, 15.4], [22, 4.0, 15.4], [22, 5.6, 10.05], [-22, 5.6, 10.05]);
  b.use(MAT.CONCRETE, 0, s);
  b.box(0, 15.2, 44, 0.35, 3.75, 4.02, true, true);
  if (!near) return;
  b.more(() => {
    for (let i = 0; i <= 11; i++) b.box(-21.8 + (i * 43.6) / 11, 15.1, 0.4, 0.4, 0.12, 3.75, false);
    b.use(MAT.GLASS, 22, s, 120);
    for (let i = 0; i < 11; i++) {
      const x = -21.8 + ((i + 0.5) * 43.6) / 11;
      b.quad([x - 1.5, 0.3, 10.06], [x + 1.5, 0.3, 10.06], [x + 1.5, 3.2, 10.06], [x - 1.5, 3.2, 10.06]);
    }
    b.quad([4, 0.15, -9.56], [-4, 0.15, -9.56], [-4, 3.6, -9.56], [4, 3.6, -9.56]);
    // tables under white umbrellas, a pool beside the wing
    for (let i = 0; i < 9; i++) {
      const x = -18 + i * 4.5 + r.range(-0.6, 0.6),
        z = 20 + (i % 2) * 5 + r.range(-0.5, 0.5);
      b.use(MAT.WOOD, 36, i);
      b.cyl(x, z, 0.55, 0.55, 0.8, 0.86, 8);
      b.use(MAT.STEEL, 0, i);
      b.cyl(x, z, 0.04, 0.04, 0.12, 2.5, 5, false);
      b.use(MAT.CONCRETE, i % 3 ? 0 : 26, i);
      b.cyl(x, z, 1.5, 0.05, 2.15, 2.65, 8);
    }
    b.use(MAT.POOL, 45, s);
    b.flat(24, 22.4, 38, 28.6, 0.14);
    b.use(MAT.WOOD, 0, s);
    for (let i = 0; i < 6; i++) b.box(25 + i * 2.4, 30, 0.7, 1.9, 0.12, 0.5);
    // hedges along the car park
    b.use(MAT.HEDGE, 33, s);
    for (const e of [-1, 1]) b.box(e * (CLUB.lot[0] + 0.7), -35.5, 1.1, 37, -0.2, 1.1);
    // two double rows and one along the street, with white lines
    const [hw] = CLUB.lot;
    for (const [z, back] of [
      [-20, false],
      [-34, true],
      [-39.2, false],
      [-51.4, true],
    ] as const)
      for (let i = 0; i < 27; i++) {
        const x = -hw + 3.4 + i * 2.67;
        if (Math.abs(x) < 5.4) continue;
        b.use(MAT.CONCRETE, 0, s);
        b.flat(x - 1.39, z - 2.4, x - 1.28, z + 2.4, 0.085);
        if (r.chance(0.62)) {
          const turned = back !== r.chance(0.2);
          b.whole(() => smallCar(b, x, z, turned, seed + i * 7 - Math.round(z), 0.07));
        }
      }
    for (const x of [-26, 0, 26]) {
      b.use(MAT.STEEL, 30, s);
      b.cyl(x, -36.6, 0.09, 0.07, 0, 6.6, 6, false);
      b.box(x, -36.6, 0.5, 1.5, 6.6, 6.75, true, true);
      q.light(x, 6.5, -36.6, 'lamp', 500);
    }
    for (const x of [-12, 0, 12]) q.light(x, 3.4, 13, 'lamp', 160);
  });
}

/** Flag in the hole on a green. */
export function pin(q: Build, seed: number) {
  const { b } = q;
  b.use(MAT.STEEL, 0, 1);
  b.cyl(0, 0, 0.03, 0.03, 0, 2.3, 5, false);
  b.use(MAT.GLOSS, [24, 28, 0][seed % 3], 1);
  for (const [a, c] of [
    [0, 0.62],
    [0.62, 0],
  ])
    b.quad([a, 1.75, 0], [c, 1.78, 0.06], [c, 2.22, 0.06], [a, 2.28, 0]);
}

/** Cart with a sun roof, nose towards local -z. */
export function cart(q: Build, x: number, z: number, seed: number) {
  const { b } = q;
  b.use(MAT.GLOSS, [0, 0, 26, 25][seed % 4], seed);
  b.box(x, z - 0.75, 1.15, 0.9, 0.32, 0.95);
  b.box(x, z + 0.6, 1.15, 1.0, 0.32, 0.85);
  b.box(x, z, 1.15, 0.9, 0.3, 0.42);
  b.use(MAT.GLOSS, 0, seed);
  b.box(x, z + 0.05, 1.25, 2.0, 1.86, 1.94, true, true);
  b.use(MAT.STEEL, 30, seed);
  for (const u of [-0.52, 0.52])
    for (const v of [-0.75, 0.95]) b.beam([x + u, 0.85, z + v], [x + u, 1.88, z + v], 0.04);
  b.use(MAT.WOOD, 36, seed);
  b.box(x, z + 0.25, 1.05, 0.5, 0.85, 1.0);
  b.use(MAT.STEEL, 30, seed);
  for (const u of [-0.5, 0.5]) for (const v of [-0.8, 0.8]) b.box(x + u, z + v, 0.2, 0.46, 0, 0.46);
}
