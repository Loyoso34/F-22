/** Heavy transport of the air base: high wing, four engines, T-tail. An original design with the proportions common to its class. */
import { DEG } from '../core/math';
import { MAT } from '../city/mesh';
import type { MeshBuf } from '../city/mesh';
import { fuselage, panel, shiftFuse, wheel, windscreen } from '../city/parts';
import type { Ctx } from './kit';

const LEN = 52.6,
  /** nose in front of the origin, which lies under the wing */
  NOSE = -24,
  GREY = 29;
/** distance from the nose, half width, half height, height of the middle */
const BODY = [
  [0, 0.08, 0.08, 3.9],
  [0.5, 0.95, 0.85, 3.95],
  [1.5, 1.7, 1.55, 4.05],
  [3.2, 2.45, 2.35, 4.25],
  [5.6, 3.1, 3.1, 4.5],
  [8.5, 3.42, 3.42, 4.65],
  [32, 3.42, 3.42, 4.65],
  [37, 3.3, 3.05, 5.0],
  [42, 2.65, 2.35, 5.75],
  [47, 1.65, 1.55, 6.55],
  [51, 0.7, 0.8, 7.15],
  [LEN, 0.15, 0.25, 7.45],
];
/** Wing sections: x, y, leading edge behind the nose, chord, thickness. */
const WING = [
  [2.2, 8.2, 13.9, 10.6, 1.35],
  [9.5, 7.95, 17.7, 7.6, 0.95],
  [24.6, 7.25, 25.5, 3.0, 0.35],
  [25.5, 10.1, 27.4, 1.3, 0.12],
];
/** Engines: x, y and lip behind the nose. */
const ENGINES = [
  [7.2, 5.45, 11.9],
  [13.6, 5.3, 15.2],
];

/** Level 0 to walk around, level 2 a shape of some hundred triangles for distances beyond 2 km. Nose towards local -z. */
export function transport(b: MeshBuf, x: number, y: number, z: number, hdg: number, lod: number) {
  b.frame(x, y, z, hdg);
  const Z = (q: number) => NOSE + q,
    at = (q: number[], s: number) => [s * q[0], q[1], Z(q[2]), q[3], q[4]],
    skin = () => b.use(MAT.STEEL, GREY, 11);
  skin();
  if (lod > 1) {
    fuselage(b, [BODY[0], BODY[3], BODY[5], BODY[6], BODY[8], BODY[11]], NOSE, 6);
    const both = (p: number[][]) => {
      b.quad(p[0], p[1], p[2], p[3]);
      b.quad(p[3], p[2], p[1], p[0]);
    };
    for (const s of [-1, 1]) {
      for (let i = 1; i < 3; i++) {
        const r = at(WING[i - 1], s),
          t = at(WING[i], s);
        both([
          [r[0], r[1], r[2]],
          [r[0], r[1], r[2] + r[3]],
          [t[0], t[1], t[2] + t[3]],
          [t[0], t[1], t[2]],
        ]);
      }
      both([
        [0, 16.7, Z(46.6)],
        [0, 16.7, Z(52.8)],
        [s * 9.9, 16.7, Z(53.9)],
        [s * 9.9, 16.7, Z(51.4)],
      ]);
      for (const [ex, ey, ez] of ENGINES) b.box(s * ex, Z(ez + 3), 2.6, 6, ey - 1.3, ey + 1.3, true, true);
    }
    both([
      [0, 7.4, Z(41.5)],
      [0, 7.4, Z(50.5)],
      [0, 16.7, Z(52.8)],
      [0, 16.7, Z(47.2)],
    ]);
    return;
  }
  fuselage(b, BODY, NOSE, 20);
  windscreen(b, BODY, NOSE, 5.5, 6.25, 2);
  skin();
  // fairing over the wing box, the wings and their tips
  shiftFuse(
    b,
    0,
    7.75,
    [
      [0, 0.3, 0.1, 0],
      [2.2, 2.0, 0.75, 0],
      [5, 2.5, 1.0, 0],
      [10, 2.5, 1.0, 0],
      [13.5, 1.5, 0.6, 0],
      [16, 0.2, 0.1, 0],
    ],
    Z(12),
    14,
  );
  for (const s of [-1, 1]) for (let i = 1; i < WING.length; i++) panel(b, at(WING[i - 1], s), at(WING[i], s));
  // fin, the tailplane on top of it and the fairing where they meet
  for (const s of [-1, 1]) {
    const A = [s * 0.45, 7.2, Z(41.5)],
      M = [s * 0.5, 7.2, Z(44.6)],
      B = [s * 0.06, 7.2, Z(50.6)],
      C = [s * 0.04, 16.6, Z(52.8)],
      N = [s * 0.34, 16.6, Z(49.2)],
      D = [s * 0.05, 16.6, Z(47.2)],
      E = [0, 7.2, Z(41)],
      F = [0, 16.6, Z(46.9)];
    for (const q of [
      [E, A, D, F],
      [A, M, N, D],
      [M, B, C, N],
    ])
      if (s > 0) b.quad(q[1], q[0], q[3], q[2]);
      else b.quad(q[0], q[1], q[2], q[3]);
    panel(b, [s * 0.2, 16.7, Z(46.6), 6.2, 0.62], [s * 9.9, 16.75, Z(51.4), 2.5, 0.2]);
    // housing of the main wheels along the lower side
    shiftFuse(
      b,
      s * 3.25,
      2.4,
      [
        [0, 0.1, 0.1, 0],
        [1.6, 0.85, 0.85, 0],
        [4.2, 1.15, 1.2, 0],
        [11.8, 1.15, 1.2, 0],
        [15, 0.7, 0.8, 0],
        [17.4, 0.1, 0.15, 0],
      ],
      Z(16.5),
      12,
    );
  }
  fuselage(
    b,
    [
      [0, 0.05, 0.05, 16.72],
      [1.3, 0.46, 0.46, 16.72],
      [6, 0.46, 0.46, 16.74],
      [8.8, 0.05, 0.05, 16.8],
    ],
    Z(45.9),
    8,
  );
  for (const s of [-1, 1])
    for (const [ex, ey, ez] of ENGINES) {
      skin();
      shiftFuse(
        b,
        s * ex,
        ey,
        [
          [0, 1.32, 1.32, 0],
          [0.4, 1.5, 1.5, 0],
          [2.4, 1.56, 1.56, 0],
          [4.3, 1.24, 1.24, 0],
          [4.35, 0.95, 0.95, 0],
          [6.3, 0.55, 0.55, 0],
        ],
        Z(ez),
        14,
      );
      b.box(s * ex, Z(ez + 3.4), 0.34, 5.4, ey + 1.1, 7.95);
      // fan in the shade of the lip
      b.use(MAT.GLOSS, 30, 2);
      const f = b.nv,
        n = 14;
      b.v(s * ex, ey, Z(ez + 0.3), 0, 0, -1, 0, 0);
      for (let i = 0; i <= n; i++) {
        const t = (i / n) * 2 * Math.PI;
        b.v(s * ex + Math.cos(t) * 1.3, ey + Math.sin(t) * 1.3, Z(ez + 0.3), 0, 0, -1, 0, 0);
      }
      for (let i = 0; i < n; i++) b.tri(f, f + 2 + i, f + 1 + i);
    }
  // wheels: two at the nose, twelve under the wing
  b.use(MAT.STEEL, 31, 1);
  b.box(0, Z(5.6), 0.26, 0.26, 0.5, 2.2, false);
  b.use(MAT.STEEL, 7, 1);
  for (const o of [-0.42, 0.42]) wheel(b, o, 0.5, Z(5.6), 0.5, 0.34);
  for (const q of [22.4, 24, 26.6, 28.2]) {
    for (const s of [-1, 1]) for (const o of [2.55, 3.3, 4.05]) wheel(b, s * o, 0.62, Z(q), 0.62, 0.42);
  }
  // doors, walkway lines on the wing roots and the seam of the loading ramp
  b.use(MAT.STEEL, 7, 5);
  for (const s of [-1, 1]) {
    for (const e of [6.6, 7.7]) b.beam([s * 3.3, 3.1, Z(e)], [s * 3.42, 5.1, Z(e)], 0.05, 0.04);
    b.beam([s * 3.3, 5.1, Z(6.6)], [s * 3.42, 5.1, Z(7.7)], 0.04, 0.05);
    b.beam([s * 2.05, 1.95, Z(36.5)], [s * 1.35, 4.1, Z(44.8)], 0.06, 0.05);
  }
}

/** A transport standing on the apron, near and far version at once. */
export function heavy(c: Ctx, x: number, z: number, hdg: number) {
  const i = c.b.ni,
    h = hdg * DEG,
    fore = (d: number) => ({ x: x + Math.sin(h) * d, z: z - Math.cos(h) * d });
  transport(c.b, x - c.ox, 0.02, z - c.oz, h, 0);
  c.skip.push([i, c.b.ni]);
  transport(c.far, x - c.ox, 0.02, z - c.oz, h, 2);
  c.S.push(
    { ...fore(-2.3), hw: 3.5, hd: 26.3, hdg: h, y0: c.y, y1: c.y + 9 },
    { ...fore(2), hw: 25, hd: 6, hdg: h, y0: c.y + 6.6, y1: c.y + 9 },
    { ...fore(-24), hw: 0.6, hd: 5, hdg: h, y0: c.y + 7, y1: c.y + 17 },
  );
}
