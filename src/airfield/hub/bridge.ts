/**
 * Passenger bridges. A fixed link leads from the lounge to a rotunda on a column; from there a tunnel of two parts that slide into each other
 * runs to a cab with a folding canopy at the door of the aircraft, carried by a pair of wheels under two hydraulic legs.
 */
import { hyp } from '../../core/math';
import { LC } from '../../render/lights';
import { MAT } from '../../city/mesh';
import type { MeshBuf } from '../../city/mesh';
import type { Ctx } from '../kit';
import { LOUNGE } from './piers';
import type { Size } from './room';
import { letters, mix, rail, tyre } from './shapes';

/** Square tunnel along -z whose floor goes from y0 at z0 to y1 at z1: ribbed panels with a band of glass, `w` wide and `h` high. */
function tunnel(b: MeshBuf, z0: number, y0: number, z1: number, y1: number, w: number, h: number, seed: number) {
  const l = z0 - z1,
    x = w / 2,
    P = (s: number, u: number, e: 0 | 1) => [s * x, (e ? y1 : y0) + u, e ? z1 : z0],
    side = (s: number, a: number, c: number) => {
      const v = b.nv;
      for (const [e, u] of [
        [0, a],
        [1, a],
        [1, c],
        [0, c],
      ] as [0 | 1, number][]) {
        const p = P(s, u, e);
        b.v(p[0], p[1], p[2], s, 0, 0, e * l + 1, u + 1);
      }
      if (s > 0) {
        b.tri(v, v + 1, v + 2);
        b.tri(v, v + 2, v + 3);
      } else {
        b.tri(v, v + 2, v + 1);
        b.tri(v, v + 3, v + 2);
      }
    };
  b.whole(() => {
    b.use(MAT.METAL, 0, seed);
    for (const s of [-1, 1]) {
      side(s, 0, 0.85);
      side(s, 2.15, h);
    }
    b.use(MAT.GLASS, 23, seed, 42);
    for (const s of [-1, 1]) side(s, 0.85, 2.15);
    b.use(MAT.METAL, 1, seed);
    b.quad(P(-1, h, 0), P(1, h, 0), P(1, h, 1), P(-1, h, 1), 1, 1);
    b.use(MAT.STEEL, 3, seed);
    b.quad(P(1, 0, 0), P(-1, 0, 0), P(-1, 0, 1), P(1, 0, 1));
    b.use(MAT.STEEL, 31, seed);
    b.quad(P(1, 0, 1), P(-1, 0, 1), P(-1, h, 1), P(1, h, 1));
    b.quad(P(-1, 0, 0), P(1, 0, 0), P(1, h, 0), P(-1, h, 0));
  });
}
type P2 = readonly [x: number, z: number];
/** From the rotunda at `r` to the cab at `door`: where the cab begins, how the tunnel is turned and how long it is. */
const reach = (r: P2, door: P2) => {
  const end: P2 = [door[0] - 2.9, door[1]],
    dx = end[0] - r[0],
    dz = end[1] - r[1];
  return { end, turn: Math.atan2(dx, -dz), L: hyp(dx, dz) + 0.6 };
};
/** Where its wheels are. */
export function wheels(r: P2, door: P2): P2 {
  const { turn, L } = reach(r, door),
    d = L - 3.4;
  return [r[0] + Math.sin(turn) * d, r[1] - Math.cos(turn) * d];
}
/** What a bridge covers on the ground, see `rect`: the foot of the rotunda, and the wheels with the stairs beside them. */
export function feet(r: P2, door: P2, sill: number): [x: number, z: number, turn: number, size: Size][] {
  const { turn, L } = reach(r, door);
  return [
    [r[0], r[1], 0, [1.3, 1.3, 1.3, 1.3]],
    [r[0], r[1], turn, [3, 1.95, L + 0.5, -Math.min(L - 3.9, L - 0.6 - sill * 1.15)]],
  ];
}
/**
 * In the frame that `at` sets: x metres to the right of the nose of an aircraft and z metres behind it. The rotunda stands at `r`, the cab ends
 * at `door`, whose sill is `sill` metres high; `wall` is where the lounge begins.
 */
export function bridge(
  c: Ctx,
  at: (x: number, z: number, turn?: number) => number[],
  r: P2,
  door: P2,
  sill: number,
  wall: number,
  name: string,
  accent: number,
  seed: number,
) {
  const { b } = c,
    F = LOUNGE - 0.1,
    // the cab turns its front to the aircraft
    { end, turn, L } = reach(r, door),
    y = (t: number) => mix(F, sill, Math.min(1, Math.max(0, t / L)));
  // ---- link and rotunda
  at(r[0], r[1]);
  const w = r[1] - wall;
  if (w > 2.6) tunnel(b, -1.6, F, -w - 0.1, F, 2.6, 3, seed);
  b.whole(() => {
    b.use(MAT.CONCRETE, 1, seed);
    b.cyl(0, 0, 0.62, 0.62, 0, F - 0.5, 8, false);
    b.box(0, 0, 2.6, 2.6, 0, 0.14);
    b.use(MAT.METAL, 0, seed);
    b.cyl(0, 0, 2.05, 2.05, F - 0.5, F + 3.3, 14);
    b.use(MAT.STEEL, accent, seed);
    b.cyl(0, 0, 2.2, 2.2, F + 3.3, F + 3.62, 14);
  });
  // ---- the two parts of the tunnel, the outer one first
  at(r[0], r[1], turn);
  const A = Math.min(L * 0.56, L - 2);
  tunnel(b, -1.5, y(1.5), -A, y(A), 2.5, 2.95, seed + 1);
  tunnel(b, -A + 0.4, y(A - 0.4) + 0.14, -L, y(L) + 0.14, 2.16, 2.62, seed + 2);
  b.more(() => {
    b.use(MAT.STEEL, 31, seed);
    rail(b, [0.7, y(1.5) + 3.05, -1.5], [0.7, y(A) + 3.05, -A], 0.22);
    rail(b, [1.34, y(3) + 0.1, -3], [1.34, y(A) + 0.1, -A + 0.4], 0.16);
  });
  // ---- legs, cylinders, crossbeam and wheels
  const D = L - 3.4,
    yd = y(D);
  b.whole(() => {
    b.use(MAT.STEEL, 28, seed);
    b.box(0, -D, 3.9, 0.62, yd - 0.75, yd - 0.2, true, true);
    b.use(MAT.STEEL, 1, seed);
    for (const s of [-1, 1]) {
      b.box(s * 1.62, -D, 0.46, 0.46, 1.5, yd + 2.4, true, true);
      b.use(MAT.STEEL, 51, seed);
      b.cyl(s * 1.62, -D, 0.13, 0.13, 0.9, 1.5, 6, false);
      b.use(MAT.STEEL, 1, seed);
    }
    b.use(MAT.STEEL, 28, seed);
    b.box(0, -D, 3.7, 0.7, 0.62, 0.98, true, true);
    b.use(MAT.CONCRETE, 30, seed);
    for (const s of [-1, 1]) tyre(b, s * 0.95, 0.52, -D, 0.52, 0.42, 10);
  });
  // ---- service stairs from the cab down to the ground
  b.more(() => {
    const z0 = -L + 0.6,
      run = sill * 1.15,
      // beside the leg
      x = -2.45,
      n = Math.round(sill / 0.3);
    b.use(MAT.STEEL, 31, seed);
    b.box(x, z0 - 0.5, 1.1, 1.2, sill - 0.05, sill + 0.03, true, true);
    for (const o of [-0.45, 0.45]) b.beam([x + o, sill, z0], [x + o, 0.1, z0 + run], 0.07, 0.24);
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n,
        Y = sill * (1 - t),
        Z = z0 + run * t;
      b.quad([x - 0.42, Y, Z + 0.14], [x + 0.42, Y, Z + 0.14], [x + 0.42, Y, Z - 0.14], [x - 0.42, Y, Z - 0.14]);
    }
    b.use(MAT.STEEL, 28, seed);
    for (const o of [-0.5, 0.5]) {
      rail(b, [x + o, sill + 1, z0], [x + o, 1.05, z0 + run], 0.05);
      rail(b, [x + o, 0.05, z0 + run], [x + o, 1.05, z0 + run], 0.05);
      rail(b, [x + o, sill, z0], [x + o, sill + 1, z0], 0.05);
    }
  });
  // ---- cab with its canopy
  at(end[0], end[1], Math.PI / 2);
  b.whole(() => {
    b.use(MAT.CONCRETE, 0, seed);
    b.box(0, -0.4, 3.5, 3.4, sill - 0.25, sill + 0.95, false, true);
    b.box(0, -0.4, 3.6, 3.5, sill + 2.35, sill + 2.95, true, true);
    b.use(MAT.GLASS, 30, seed, 26);
    b.walls(0, -0.4, 3.4, 3.3, sill + 0.95, sill + 2.35);
    b.use(MAT.METAL, 30, seed);
    b.box(0, -2.5, 3.2, 0.85, sill - 0.2, sill + 2.75, true, true);
  });
  b.more(() => {
    b.use(MAT.LAMP, 60, seed, 30);
    b.box(0, -0.4, 1.4, 0.3, sill - 0.36, sill - 0.24, true, true);
    // cooled air for the cabin: a yellow hose in a basket under the cab
    b.use(MAT.CONCRETE, 28, seed);
    b.cyl(1.9, 0.6, 0.55, 0.55, sill - 1.7, sill - 0.9, 8);
  });
  const p = at(end[0], end[1]);
  c.L.add(p[0], c.y + sill + 3.1, p[1], LC.amber, 60);
  c.M.push(p[0], p[1], 5, 0.02);
  // ---- its name
  at(r[0], r[1]);
  b.use(MAT.GLOSS, 28, seed);
  b.box(0, 0, 2.7, 0.3, F + 3.75, F + 5.05, true, true);
  b.more(() => {
    b.use(MAT.STEEL, 30, seed);
    letters(b, name, 1, (x, u) => [x, F + 4.4 + u, 0.2], 0.16);
    letters(b, name, 1, (x, u) => [-x, F + 4.4 + u, -0.2], 0.16);
    b.use(MAT.LAMP, 60, seed, 40);
    b.box(0, 0.6, 2.2, 0.12, F + 5.1, F + 5.18, true, true);
  });
}
