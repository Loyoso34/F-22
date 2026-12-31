/**
 * Ground support equipment. Everything stands around 0, 0 of the frame of the buffer and faces -z. Colours: `col` is the handler's.
 * What lies on a surface keeps five centimetres away from it: vertices are rounded to 1/64 m, and two sheets in one plane flicker.
 */
import { MAT } from '../../city/mesh';
import type { MeshBuf } from '../../city/mesh';
import { rail, tyre } from './shapes';
import type { Size } from './room';

/** The ground that things cover, without towbars. */
export const SIZE = {
  tug: [0.75, 0.75, 1.55, 1.55],
  cart: [0.82, 0.82, 1.6, 1.6],
  belt: [1, 1, 4.1, 3.85],
  loader: [2.6, 1.75, 3.95, 4.45],
  catering: [1.3, 1.3, 4, 4.25],
  dolly: [1.25, 1.25, 1.7, 1.7],
  power: [0.85, 0.85, 1.35, 1.35],
  pushback: [1.4, 1.4, 4.1, 4.25],
  bus: [1.55, 1.55, 6.95, 6.95],
  dispenser: [1.1, 1.1, 3.2, 3.2],
  cone: [0.22, 0.22, 0.22, 0.22],
} satisfies Record<string, Size>;
/** That of steps up to `h` metres. */
export const stepsSize = (h: number): Size => [0.95, 0.95, 2.35, h * 1.5 + 1.15];

const DARK = 30,
  /** pairs of wheels at distances z along the vehicle, or only their dark shape with `plain` */
  axles = (b: MeshBuf, z: number[], half: number, r: number, plain = false) => {
    b.use(MAT.CONCRETE, DARK, 2);
    for (const q of z)
      if (plain) b.box(0, q, half * 2, r * 1.7, 0.02, r * 1.8);
      else for (const s of [-1, 1]) tyre(b, s * (half - 0.14), r, q, r, 0.28);
  },
  /** cab: painted shell with glass on all sides */
  cab = (b: MeshBuf, x: number, z: number, w: number, d: number, y0: number, y1: number, col: number) => {
    const m = y0 + (y1 - y0) * 0.42;
    b.use(MAT.GLOSS, col, 2);
    b.walls(x, z, w, d, y0, m);
    b.box(x, z, w + 0.06, d + 0.06, y1 - 0.12, y1, true, true);
    b.use(MAT.GLASS, DARK, 2);
    b.walls(x, z, w - 0.08, d - 0.08, m, y1 - 0.12);
  };

/** Baggage tractor, 3 m long. */
export function tug(b: MeshBuf, col: number) {
  b.whole(() => {
    axles(b, [-0.95, 0.95], 0.75, 0.36, true);
    b.use(MAT.GLOSS, col, 2);
    b.box(0, 0, 1.4, 3, 0.36, 0.86);
    b.box(0, -0.95, 1.2, 1, 0.86, 1.16);
    b.box(0, 0.72, 1.2, 0.2, 0.86, 1.5);
    b.use(MAT.GLOSS, 60, 2);
    b.box(0, 0.3, 1.36, 1.7, 2, 2.08, true, true);
    b.use(MAT.STEEL, DARK, 2);
    for (const [x, z] of [
      [-0.6, -0.42],
      [0.6, -0.42],
      [-0.6, 1.05],
      [0.6, 1.05],
    ])
      rail(b, [x, 0.86, z], [x, 2, z], 0.06);
  });
}
const BAGS = [30, 25, 24, 7, 51, 33, 52, 29];
/** Baggage cart with its canopy; `n` 0 empty, otherwise loaded with bags that `n` decides. */
export function cart(b: MeshBuf, col: number, n: number) {
  b.whole(() => {
    axles(b, [-1, 1], 0.7, 0.22, true);
    b.use(MAT.STEEL, 31, 2);
    b.box(0, 0, 1.6, 3.1, 0.42, 0.54, true, true);
    rail(b, [0, 0.45, -1.5], [0, 0.4, -2.3], 0.08);
    b.use(MAT.GLOSS, col, 2);
    b.box(0, 0, 1.64, 3.14, 1.86, 1.94, true, true);
    b.box(0, -1.5, 1.6, 0.06, 0.54, 1.86);
    b.box(0, 1.5, 1.6, 0.06, 0.54, 1.86);
  });
  if (n)
    b.more(() => {
      for (let i = 0; i < 3; i++) {
        b.use(MAT.GLOSS, BAGS[(n * 5 + i * 3) % 8], 3);
        b.box(((n + i) % 3) * 0.2 - 0.2, -0.95 + i * 0.95, 1, 0.8, 0.54, 0.95 + ((n * 3 + i * 5) % 4) * 0.18);
      }
    });
}
/** Belt loader whose upper end is `h` metres above the ground. */
export function belt(b: MeshBuf, col: number, h: number) {
  b.whole(() => {
    axles(b, [-1.7, 1.7], 0.95, 0.4);
    b.use(MAT.GLOSS, col, 2);
    b.box(0, 0, 1.8, 5.6, 0.4, 0.9);
    b.box(-0.6, 1.2, 0.7, 1, 0.9, 1.35);
    b.use(MAT.STEEL, 31, 2);
    b.beam([0.3, 0.95, 3.7], [0.3, h, -3.9], 1.15, 0.32);
    b.use(MAT.STEEL, DARK, 2);
    b.beam([0.3, 1.13, 3.65], [0.3, h + 0.18, -3.85], 0.85, 0.05);
    b.use(MAT.STEEL, 28, 2);
    rail(b, [-0.32, 1.75, 2.6], [-0.32, h + 0.95, -3.4], 0.06);
    for (const t of [0.1, 0.5, 0.95])
      rail(b, [-0.32, 1 + (h - 1) * t, 2.6 - 6 * t], [-0.32, 1.75 + (h - 0.8) * t, 2.6 - 6 * t], 0.05);
  });
}
/** Legs crossed like scissors that carry a platform at y1. */
const scissors = (b: MeshBuf, half: number, z0: number, z1: number, y0: number, y1: number) => {
  b.use(MAT.STEEL, 31, 2);
  for (const s of [-1, 1]) {
    rail(b, [s * half, y0, z0], [s * half, y1, z1], 0.18);
    rail(b, [s * (half - 0.2), y0, z1], [s * (half - 0.2), y1, z0], 0.18);
  }
};
/** High loader for containers: a bridge at the door, a platform that goes up and down behind it. */
export function loader(b: MeshBuf, col: number, h: number) {
  b.whole(() => {
    axles(b, [-2.6, 2.6], 1.4, 0.45);
    b.use(MAT.GLOSS, col, 2);
    b.box(0, 0.4, 2.7, 8, 0.45, 1);
    scissors(b, 1.2, -3.2, -0.8, 1, h - 0.3);
    scissors(b, 1.2, 0.8, 3.8, 0.9, 1.5);
    b.use(MAT.GLOSS, col, 2);
    b.box(0, -2.6, 3.4, 2.6, h - 0.35, h, true, true);
    b.box(0, 2.1, 3.2, 4.4, 1.35, 1.65, true, true);
    b.use(MAT.STEEL, 31, 2);
    b.flat(-1.4, -3.8, 1.4, -1.4, h + 0.05);
    b.flat(-1.4, 0, 1.4, 4.2, 1.7);
  });
  b.more(() => {
    cab(b, -2.1, -2.4, 0.9, 1.2, h - 0.3, h + 1.7, col);
    b.use(MAT.STEEL, 28, 2);
    rail(b, [1.66, h + 1, -3.8], [1.66, h + 1, -1.4], 0.06);
    rail(b, [1.66, h, -1.4], [1.66, h + 1, -1.4], 0.06);
    rail(b, [1.66, h, -3.8], [1.66, h + 1, -3.8], 0.06);
  });
}
/** Truck with a body that is lifted to a door `h` metres above the ground; its front end points at the aircraft. */
export function catering(b: MeshBuf, col: number, h: number) {
  b.whole(() => {
    axles(b, [-2.3, 2.3], 1.15, 0.48);
    b.use(MAT.STEEL, DARK, 2);
    b.box(0, 0.4, 1.9, 7.6, 0.55, 0.95);
    cab(b, 0, -3.1, 2.2, 1.7, 0.6, 2.5, 60);
    if (h > 2) scissors(b, 0.9, -1.2, 3.4, 0.95, h - 0.2);
    b.use(MAT.GLOSS, 60, 2);
    b.box(0, 1.3, 2.4, 5.8, h - 0.2, h + 2.2, true, true);
    b.use(MAT.GLOSS, col, 2);
    for (const s of [-1, 1])
      b.quad(
        [s * 1.25, h + 0.4, 1.3 + s * 2.9],
        [s * 1.25, h + 0.4, 1.3 - s * 2.9],
        [s * 1.25, h + 1.3, 1.3 - s * 2.9],
        [s * 1.25, h + 1.3, 1.3 + s * 2.9],
      );
    b.use(MAT.STEEL, 31, 2);
    b.box(0, -2.7, 2.1, 2.3, h - 0.16, h - 0.04, true, true);
  });
  b.more(() => {
    b.use(MAT.STEEL, 28, 2);
    for (const s of [-1, 1]) {
      rail(b, [s * 1.08, h + 1, -3.8], [s * 1.08, h + 1, -1.6], 0.06);
      rail(b, [s * 1.08, h, -3.8], [s * 1.08, h + 1, -3.8], 0.06);
    }
  });
}
/** Steps for passengers on a light truck, up to `h` metres. */
export function steps(b: MeshBuf, col: number, h: number) {
  const z = h * 1.5;
  b.whole(() => {
    axles(b, [-0.2, z - 0.6], 0.9, 0.36);
    b.use(MAT.GLOSS, col, 2);
    b.box(0, z * 0.42, 1.7, z + 0.6, 0.4, 0.75);
    cab(b, 0, z + 0.5, 1.7, 1.2, 0.5, 2, col);
    b.use(MAT.STEEL, 60, 2);
    b.box(0, -1.5, 1.9, 1.7, h - 0.14, h, true, true);
    b.beam([0, h - 0.2, -0.7], [0, 0.85, z - 0.4], 1.5, 0.16);
    rail(b, [0.6, 0.7, -1.4], [0.6, h - 0.1, -1.4], 0.12);
    rail(b, [-0.6, 0.7, -1.4], [-0.6, h - 0.1, -1.4], 0.12);
    b.use(MAT.GLOSS, col, 2);
    for (const s of [-1, 1]) {
      b.beam([s * 0.88, h + 0.5, -0.7], [s * 0.88, 1.5, z - 0.4], 0.06, 0.8);
      b.beam([s * 0.92, h + 0.55, -2.3], [s * 0.92, h + 0.55, -0.7], 0.06, 0.9);
    }
  });
  b.more(() => {
    b.use(MAT.STEEL, 61, 2);
    const n = Math.round(h / 0.36);
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      b.box(0, -0.7 + (z + 0.3) * t, 1.4, 0.26, h - 0.1 - (h - 0.95) * t, h + 0.02 - (h - 0.95) * t);
    }
  });
}
/** Flat trailer; `load` 0 empty, 1 to 3 a container for the hold of a wide aircraft, 4 a pallet under a net. */
export function dolly(b: MeshBuf, col: number, load: number) {
  b.whole(() => {
    axles(b, [-1.2, 1.2], 0.9, 0.2, true);
    b.use(MAT.STEEL, load ? 29 : 28, 2);
    b.box(0, 0, 2.5, 3.4, 0.38, 0.52, true, true);
    rail(b, [0, 0.45, -1.7], [0, 0.4, -2.5], 0.08);
    if (!load) return;
    if (load === 4) {
      b.use(MAT.CONCRETE, 5, 2);
      b.box(0, 0, 2.2, 3, 0.52, 1.75);
      return;
    }
    b.use(MAT.METAL, [31, 51, 60][load - 1], 2);
    b.box(0, 0, 2.1, 2.9, 1.02, 2.14);
    // the lower corners are cut to the shape of the fuselage
    for (const [x, u] of [
      [-1.05, -0.62],
      [1.05, 1.05],
    ]) {
      const s = Math.sign(x);
      b.quad([u, 0.52, s * 1.45], [u, 0.52, -s * 1.45], [x, 1.02, -s * 1.45], [x, 1.02, s * 1.45]);
    }
    for (const f of [-1, 1]) {
      const p = [
        [-0.62, 0.52],
        [1.05, 0.52],
        [1.05, 1.02],
        [-1.05, 1.02],
      ].map(([x, y]) => [x, y, f * 1.45]);
      if (f > 0) b.quad(p[0], p[1], p[2], p[3]);
      else b.quad(p[1], p[0], p[3], p[2]);
    }
    b.use(MAT.GLOSS, col, 2);
    for (const f of [-1, 1])
      b.quad([-0.7 * f, 1.35, f * 1.5], [0.7 * f, 1.35, f * 1.5], [0.7 * f, 1.8, f * 1.5], [-0.7 * f, 1.8, f * 1.5]);
  });
}
/** Generator on wheels. */
export function power(b: MeshBuf, col: number) {
  b.whole(() => {
    axles(b, [-0.8, 0.8], 0.75, 0.25, true);
    b.use(MAT.GLOSS, col, 2);
    b.box(0, 0, 1.6, 2.7, 0.4, 1.65);
    b.use(MAT.STEEL, DARK, 2);
    b.box(0, 0.7, 1.7, 0.9, 0.7, 1.4, false);
    rail(b, [0, 0.42, -1.3], [0, 0.3, -2.3], 0.08);
  });
}
/** Pushback tractor: low, heavy, with a glass cab at one end. `bar`: length of the bar in front of it. */
export function pushback(b: MeshBuf, col: number, bar = 0) {
  b.whole(() => {
    axles(b, [-2.6, 2.5], 1.4, 0.62);
    b.use(MAT.GLOSS, col, 2);
    b.box(0, 0.1, 2.5, 8, 0.42, 1.32, true, true);
    b.box(0, 1.4, 2.7, 2.9, 0.85, 1.5);
    b.use(MAT.STEEL, DARK, 2);
    b.flat(-1, 0.3, 1, 2.6, 1.55);
    b.use(MAT.STEEL, 28, 2);
    for (const s of [-1, 1]) b.box(0, 0.1 + s * 4.06, 2.4, 0.14, 0.5, 0.9);
  });
  cab(b, 0, -2.6, 2.3, 1.7, 1.32, 2.6, col);
  if (bar)
    b.more(() => {
      b.use(MAT.STEEL, 24, 2);
      rail(b, [0, 0.55, -4], [0, 0.45, -4 - bar], 0.16);
    });
}
/** Low bus for passengers on the apron, 14 m long. */
export function bus(b: MeshBuf, col: number) {
  b.whole(() => {
    axles(b, [-4.4, 4.4], 1.55, 0.5);
    b.use(MAT.GLOSS, 60, 2);
    b.walls(0, 0, 3, 13.8, 0.3, 1.05);
    b.box(0, 0, 3, 13.8, 2.65, 3.05, true, false);
    b.use(MAT.GLASS, DARK, 2, 12);
    b.walls(0, 0, 2.94, 13.74, 1.05, 2.65);
    b.use(MAT.GLOSS, col, 2);
    b.box(0, 0, 3.1, 5, 0.32, 1.02, false);
  });
  b.more(() => {
    b.use(MAT.GLOSS, 60, 2);
    for (const z of [-6.85, -3.6, -1.6, 1.6, 3.6, 6.85]) b.box(0, z, 3.04, 0.14, 1.05, 2.65, false);
    b.use(MAT.METAL, 31, 2);
    b.box(0, 3, 2, 3, 3.05, 3.3);
  });
}
/** Truck that pumps fuel from the hydrant in the ground into the wing. */
export function dispenser(b: MeshBuf, col: number) {
  b.whole(() => {
    axles(b, [-1.9, 1.9], 1.1, 0.42);
    b.use(MAT.STEEL, DARK, 2);
    b.box(0, 0.2, 1.8, 6, 0.5, 0.85);
    cab(b, 0, -2.4, 2.1, 1.5, 0.55, 2.3, 60);
    b.use(MAT.GLOSS, col, 2);
    b.box(0, 0.3, 2.1, 3, 0.85, 1.7);
    b.use(MAT.STEEL, 31, 2);
    b.box(0, 2.3, 2, 1.2, 1.9, 2, true, true);
    for (const s of [-1, 1]) rail(b, [s * 0.85, 0.85, 2.7], [s * 0.85, 2, 2.7], 0.08);
    b.beam([0, 1.5, 1.8], [0, 1.5, 0.2], 0.5);
  });
}
export function cone(b: MeshBuf, x: number, z: number) {
  b.more(() => {
    b.use(MAT.GLOSS, 27, 2);
    b.cyl(x, z, 0.22, 0.04, 0, 0.72, 5, false);
  });
}
type Place = readonly [x: number, z: number, turn: number];
/** Where a tractor and the `n` things behind it stand, each turned by `bend` against the one before. */
export function trail(x: number, z: number, turn: number, n: number, bend: number, heavy = false): Place[] {
  const l: Place[] = [[x, z, turn]];
  for (let i = 0; i < n; i++) {
    const step = (heavy ? 4.3 : 3.9) - (i ? 0 : heavy ? 0.4 : 0.3);
    turn += bend;
    x -= Math.sin(turn) * step;
    z += Math.cos(turn) * step;
    l.push([x, z, turn]);
  }
  return l;
}
/** Tractor with a train behind it: carts with bags or dollies with containers. */
export function train(b: MeshBuf, at: (...p: Place) => void, l: Place[], col: number, seed: number, heavy = false) {
  l.forEach((p, i) => {
    at(...p);
    if (!i) tug(b, [28, 60, 27][seed % 3]);
    else if (heavy) dolly(b, col, 1 + ((seed + (i - 1) * 5) % 4));
    else cart(b, col, (seed + i) % 4 === 0 ? 0 : seed + i * 3 - 2);
  });
}
const PAINT = [0, 0, 60, 31, 51, 7, 30, 54, 29, 25, 24, 41, 31, 0];
/** Parked car seen from afar, 4.6 m long: body, slanting windows and roof. `q` between 0 and 1 decides about its kind and colour. */
export function car(b: MeshBuf, q: number) {
  const h = (q * 977) % 1,
    tall = h > 0.55 ? 1.72 : 1.45,
    col = PAINT[Math.floor(((q * 3571) % 1) * PAINT.length)],
    W = 0.92,
    [a, e] = [-2.25, 2.25],
    [f, g] = h > 0.55 ? [-0.75, 1.75] : [-0.35, 1.05],
    y = 0.95,
    P = [
      [-W, y, a + 0.5],
      [W, y, a + 0.5],
      [W, y, e - 0.1],
      [-W, y, e - 0.1],
    ],
    T = [
      [-W + 0.2, tall, f],
      [W - 0.2, tall, f],
      [W - 0.2, tall, g],
      [-W + 0.2, tall, g],
    ];
  b.whole(() => {
    b.use(MAT.GLOSS, col, 3);
    b.box(0, 0, W * 2, e - a, 0.28, y);
    b.quad(T[3], T[2], T[1], T[0]);
    b.use(MAT.GLASS, DARK, 3);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      b.quad(P[j], P[i], T[i], T[j]);
    }
  });
}
