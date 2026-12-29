/** Large ships, sailing boats, quay cranes and container stacks. Bow towards local -z, waterline at y = 0. */
import { Dice, boat } from './houses';
import { MAT, MeshBuf } from './mesh';
import { loft } from './parts';

/** Ship hull from sections [z, half beam at deck, half beam at the waterline, deck height]; returns the deck outline. */
function hull(b: MeshBuf, S: number[][], col: number, boot: number, seed: number) {
  for (let i = 1; i < S.length; i++) {
    const [z0, w0, l0, h0] = S[i - 1],
      [z1, w1, l1, h1] = S[i];
    for (const s of [-1, 1])
      for (const [ya, yb, k0, k1, c] of [
        [-1.5, 1.6, 0, 0.22, boot],
        [1.6, 1, 0.22, 1, col],
      ] as const) {
        const W = (w: number, l: number, k: number) => s * (l + (w - l) * k),
          y = (h: number, v: number, top: boolean) => (top && v === 1 ? h : v),
          A = [W(w0, l0, k0), ya, z0],
          B = [W(w1, l1, k0), ya, z1],
          C = [W(w1, l1, k1), y(h1, yb, c === col), z1],
          D = [W(w0, l0, k1), y(h0, yb, c === col), z0];
        b.use(MAT.GLOSS, c, seed);
        if (s > 0) b.quad(B, A, D, C);
        else b.quad(A, B, C, D);
      }
  }
  const e = S[S.length - 1];
  b.use(MAT.GLOSS, col, seed);
  b.quad([-e[2], -1.5, e[0]], [e[2], -1.5, e[0]], [e[1], e[3], e[0]], [-e[1], e[3], e[0]]);
  for (let i = 1; i < S.length; i++) {
    const [z0, w0, , h0] = S[i - 1],
      [z1, w1, , h1] = S[i];
    b.use(MAT.CONCRETE, 13, seed);
    b.quad([-w1, h1 - 0.04, z1], [w1, h1 - 0.04, z1], [w0, h0 - 0.04, z0], [-w0, h0 - 0.04, z0]);
  }
}
const BOX_COL = [24, 25, 13, 27, 44, 47, 0, 45, 46, 15, 11, 14, 29, 5];
/** A block of containers: `n` bays along z, `m` rows across, up to `t` high. Only outer faces are built. */
export function stack(
  b: MeshBuf,
  x: number,
  y: number,
  z: number,
  n: number,
  m: number,
  t: number,
  seed: number,
  lod: number,
  even = 0.25,
) {
  const L = 12.6,
    W = 2.5,
    H = 2.6,
    r = new Dice(seed, 61),
    h = Array.from({ length: n * m }, () => Math.max(1, Math.round(t * (1 - r.next() * even * 2)))),
    at = (i: number, j: number) => (i < 0 || j < 0 || i >= n || j >= m ? 0 : h[j * n + i]),
    x0 = x - (m * W) / 2,
    z0 = z - (n * L) / 2;
  if (lod > 1) {
    // from afar groups of three rows and two bays, in the same mixture of colours: a block in a single one would stand out
    const I = Math.ceil(n / 2),
      J = Math.ceil(m / 3),
      T = y + t * H * 0.85;
    for (let j = 0; j < J; j++)
      for (let i = 0; i < I; i++) {
        const X = x0 + j * 3 * W,
          X1 = Math.min(x0 + m * W, X + 3 * W),
          Z = z0 + i * 2 * L,
          Z1 = Math.min(z0 + n * L, Z + 2 * L);
        b.use(MAT.CONTAINER, BOX_COL[r.int(BOX_COL.length)], i * 5 + j * 11);
        b.flat(X, Z, X1, Z1, T);
        if (!j) b.quad([X, y, Z], [X, y, Z1], [X, T, Z1], [X, T, Z]);
        if (j === J - 1) b.quad([X1, y, Z1], [X1, y, Z], [X1, T, Z], [X1, T, Z1]);
        if (!i) b.quad([X1, y, Z], [X, y, Z], [X, T, Z], [X1, T, Z]);
        if (i === I - 1) b.quad([X, y, Z1], [X1, y, Z1], [X1, T, Z1], [X, T, Z1]);
      }
    return;
  }
  const col = (i: number, j: number, k: number) =>
    b.use(
      MAT.CONTAINER,
      BOX_COL[(Math.imul(i * 7 + j * 131 + k * 17 + seed, 2654435761) >>> 24) % BOX_COL.length],
      i * 5 + j * 11 + k,
    );
  for (let j = 0; j < m; j++)
    for (let i = 0; i < n; i++) {
      const q = at(i, j),
        X = x0 + j * W + 0.04,
        X1 = X + W - 0.08,
        Z = z0 + i * L + 0.15,
        Z1 = Z + L - 0.4;
      col(i, j, q - 1);
      b.flat(X, Z, X1, Z1, y + q * H);
      for (let k = 0; k < q; k++) {
        const Y = y + k * H,
          T = Y + H - 0.06;
        if (k >= at(i, j - 1)) {
          col(i, j, k);
          b.quad([X, Y, Z], [X, Y, Z1], [X, T, Z1], [X, T, Z]);
        }
        if (k >= at(i, j + 1)) {
          col(i, j, k);
          b.quad([X1, Y, Z1], [X1, Y, Z], [X1, T, Z], [X1, T, Z1]);
        }
        if (k >= at(i - 1, j)) {
          col(i, j, k);
          b.quad([X1, Y, Z], [X, Y, Z], [X, T, Z], [X1, T, Z]);
        }
        if (k >= at(i + 1, j)) {
          col(i, j, k);
          b.quad([X, Y, Z1], [X1, Y, Z1], [X1, T, Z1], [X, T, Z1]);
        }
      }
    }
}
const windows = (b: MeshBuf, x0: number, x1: number, y: number, z: number, front: boolean) => {
  b.use(MAT.GLASS, 30, 1, 40);
  if (front) b.quad([x1, y, z], [x0, y, z], [x0, y + 1.3, z], [x1, y + 1.3, z]);
  else b.quad([x0, y, z], [x1, y, z], [x1, y + 1.3, z], [x0, y + 1.3, z]);
};

/** Container ship, 294 m by 40 m. */
export function containerShip(b: MeshBuf, seed: number, lod: number) {
  const c = [25, 24, 26, 30][seed % 4];
  hull(
    b,
    [
      [-147, 0.6, 0.2, 19],
      [-136, 9, 3, 17.5],
      [-118, 17, 10, 15],
      [-92, 20, 18, 14],
      [60, 20, 20, 14],
      [118, 20, 17, 14],
      [147, 17, 9, 14],
    ],
    c,
    13,
    seed,
  );
  for (let k = 0; k < 13; k++) {
    const z = -112 + k * 15.4 + (k > 9 ? 22 : 0),
      w = z < -100 ? 9 : z < -90 ? 12 : 15;
    if (z > 142) continue;
    stack(b, 0, 14, z, 1, w, 4 + ((seed + k * 5) % 3), seed * 13 + k, lod, 0.16);
    if (lod === 0) {
      b.use(MAT.STEEL, 13, 1);
      b.more(() => b.box(0, z + 7.3, w * 2.5, 0.6, 14, 24));
    }
  }
  b.use(MAT.GLOSS, 0, seed);
  b.box(0, 48, 34, 12, 14, 42);
  for (let d = 0; d < 7; d++) {
    windows(b, -15, 15, 18 + d * 3.3, 41.96, true);
    windows(b, -15, 15, 18 + d * 3.3, 54.04, false);
  }
  b.box(0, 46, 40, 7, 42, 45.4, true, true);
  windows(b, -19.5, 19.5, 43.3, 42.46, true);
  b.use(MAT.STEEL, 0, 1);
  b.cyl(0, 48, 0.5, 0.25, 45, 58, 6);
  b.use(MAT.GLOSS, c, seed);
  b.box(0, 62, 9, 8, 14, 46);
  b.use(MAT.STEEL, 7, 1);
  b.cyl(-1.6, 62, 0.8, 0.8, 46, 50, 8);
  b.cyl(1.6, 62, 0.8, 0.8, 46, 50, 8);
  if (lod === 0) {
    b.use(MAT.STEEL, 0, 1);
    b.more(() => b.cyl(0, -134, 0.6, 0.4, 17, 34, 6));
  }
}
/** Cruise ship, 312 m by 40 m, fifteen decks. */
export function cruiseShip(b: MeshBuf, seed: number, lod: number) {
  const n = lod > 1 ? 1 : 2;
  hull(
    b,
    [
      [-156, 0.5, 0.2, 17],
      [-146, 8, 2.5, 15],
      [-126, 15.5, 9, 13.5],
      [-98, 19, 16, 13],
      [110, 19, 19, 13],
      [156, 17, 13, 13],
    ],
    0,
    25,
    seed,
  );
  b.use(MAT.GLOSS, 25, seed);
  for (const s of [-1, 1]) {
    const A = [s * 19.08, 9.5, -98],
      C = [s * 19.08, 9.5, 110],
      D = [s * 19.08, 10.6, 110],
      E = [s * 19.08, 10.6, -98];
    if (s > 0) b.quad(C, A, E, D);
    else b.quad(A, C, D, E);
  }
  const tier = (z0: number, z1: number, w: number, y0: number, y1: number, sl: number) => {
    b.use(MAT.BALCONY, 0, seed);
    const T = [
      [-w, z0 + sl],
      [w, z0 + sl],
      [w, z1 - sl * 0.4],
      [-w, z1 - sl * 0.4],
    ];
    b.prism(
      [
        [-w, z0],
        [w, z0],
        [w, z1],
        [-w, z1],
      ],
      y0,
      y1,
      0,
      false,
      T,
    );
    b.use(MAT.SLAB, 37, seed);
    b.cap(T, y1);
  };
  tier(-112, 138, 18.6, 13, 29, 6);
  tier(-100, 130, 17.8, 29, 42, 8);
  tier(-84, 60, 16.4, 42, 48.5, 6);
  b.use(MAT.GLASS, 23, seed, 90);
  b.box(0, -88, 39, 7, 42, 45.6, true, true);
  b.use(MAT.GLOSS, 0, seed);
  b.box(0, -88, 42, 6, 45.6, 46.2, true, true);
  b.use(MAT.POOL, 45, 200);
  for (let k = 0; k < n; k++) {
    b.flat(-5, 72 + k * 22, 5, 84 + k * 22, 42.4);
    b.flat(-4, -28 + k * 30, 4, -14 + k * 30, 48.9);
  }
  b.use(MAT.GLOSS, 25, seed);
  loft(b, [
    [34, 48, 66, 6, 4],
    [38, 48, 70, 7, 5],
    [56, 48, 68, 7, 4.5],
  ]);
  b.use(MAT.STEEL, 7, 1);
  b.box(0, 46, 6, 9, 68, 71.5);
  b.use(MAT.STEEL, 0, 1);
  b.beam([0, 48, -70], [0, 66, -62], 0.9);
  b.box(0, -64, 9, 0.8, 58, 58.8, true, true);
  if (lod === 0)
    b.more(() => {
      for (let k = 0; k < 11; k++)
        for (const s of [-1, 1]) {
          const n0 = b.nv;
          b.use(MAT.GLOSS, 27, k);
          b.whole(() =>
            loft(b, [
              [-74 + k * 17, 15.4, 17, 1.2, 0.8],
              [-72 + k * 17, 15, 18.2, 2, 1.4],
              [-64 + k * 17, 15, 18.2, 2, 1.4],
              [-62 + k * 17, 15.4, 17, 1.2, 0.8],
            ]),
          );
          b.nudge(n0, s * 19.9, 0, 0);
        }
      b.use(MAT.SLAB, 25, 3);
      b.flat(-8, 108, 8, 126, 42.5);
    });
}
/** Car carrier, 200 m: a slab-sided garage with a stern ramp. */
export function carCarrier(b: MeshBuf, seed: number, lod: number) {
  hull(
    b,
    [
      [-100, 1.6, 0.3, 17],
      [-91, 10, 3.5, 16],
      [-76, 15.6, 11, 15],
      [82, 16, 15.6, 15],
      [100, 15.4, 11.5, 15],
    ],
    24,
    13,
    seed,
  );
  const P = [
    [-8.5, -92],
    [8.5, -92],
    [15.7, -75],
    [15.7, 97],
    [13.5, 99.5],
    [-13.5, 99.5],
    [-15.7, 97],
    [-15.7, -75],
  ];
  b.use(MAT.GLOSS, 0, seed);
  b.prism(P, 14, 32);
  b.use(MAT.CONCRETE, 13, seed);
  b.cap(P, 32);
  b.use(MAT.GLOSS, 0, seed);
  b.box(0, -74, 33, 9, 32, 35.6, true, true);
  windows(b, -16, 16, 33.4, -78.54, true);
  windows(b, -16, 16, 33.4, -69.46, false);
  b.use(MAT.GLOSS, 24, seed);
  b.box(9, 74, 7, 10, 32, 40);
  b.use(MAT.STEEL, 0, 1);
  b.beam([0, 35, -72], [0, 45, -71], 0.6);
  if (lod < 2) {
    b.use(MAT.METAL, 0, seed);
    for (let i = 0; i < 9; i++) b.box(-9 + (i % 3) * 9, -44 + Math.floor(i / 3) * 44, 3, 3, 32, 34.4);
    b.use(MAT.STEEL, 29, 1);
    b.beam([-14, 3.2, 104], [-30, 3.2, 122], 7);
  }
}
/** Tanker or bulk carrier, 180 m. */
export function bulker(b: MeshBuf, seed: number, lod: number) {
  const c = [13, 29, 26, 25][seed % 4];
  hull(
    b,
    [
      [-90, 0.6, 0.2, 13],
      [-82, 8, 3, 11.5],
      [-68, 14.5, 11, 10],
      [40, 15, 15, 9.5],
      [74, 15, 13, 9.5],
      [90, 12, 7, 9.5],
    ],
    c,
    13,
    seed,
  );
  b.use(MAT.GLOSS, 0, seed);
  b.box(0, 72, 25, 11, 9.5, 27);
  for (let d = 0; d < 4; d++) windows(b, -11, 11, 12 + d * 3.4, 66.46, true);
  b.box(0, 70, 30, 6, 27, 30, true, true);
  windows(b, -14.5, 14.5, 28.1, 66.96, true);
  b.use(MAT.GLOSS, 27, seed);
  b.box(0, 82, 6, 6, 9.5, 28);
  b.use(MAT.STEEL, 13, seed);
  for (let k = 0; k < 5; k++) b.box(0, -58 + k * 24, 18, 14, 9, 11.4);
  if (!lod)
    b.more(() => {
      for (let k = 0; k < 4; k++) {
        b.use(MAT.STEEL, 28, seed);
        b.cyl(0, -46 + k * 24, 1, 0.8, 9, 24, 8);
        b.beam([0, 23, -46 + k * 24], [4, 26, -62 + k * 24], 0.7);
      }
    });
}
/** Sloop under sail; `L` is the hull length. */
export function sailboat(b: MeshBuf, L: number, seed: number, lod: number, sails = true) {
  b.always(() => sloop(b, L, seed, lod, sails));
}
function sloop(b: MeshBuf, L: number, seed: number, lod: number, sails: boolean) {
  const w = L * 0.15,
    f = L * 0.095,
    S = [
      [-0.5, 0.03, 0.02, 1.25],
      [-0.34, 0.5, 0.36, 1.12],
      [-0.05, 0.96, 0.8, 1.0],
      [0.25, 1, 0.85, 0.94],
      [0.5, 0.72, 0.5, 0.96],
    ].map(([z, a, c, h]) => [z * L, a * w, c * w, h * f]),
    col = seed % 4 === 0 ? 25 : 0;
  for (let i = 1; i < S.length; i++) {
    const [z0, a0, c0, h0] = S[i - 1],
      [z1, a1, c1, h1] = S[i];
    b.use(MAT.GLOSS, col, seed);
    for (const s of [-1, 1]) {
      const A = [s * c0, -0.3, z0],
        B = [s * c1, -0.3, z1],
        C = [s * a1, h1, z1],
        D = [s * a0, h0, z0];
      if (s > 0) b.quad(B, A, D, C);
      else b.quad(A, B, C, D);
    }
    b.use(MAT.WOOD, 36, seed);
    b.quad([-a1, h1 - 0.03, z1], [a1, h1 - 0.03, z1], [a0, h0 - 0.03, z0], [-a0, h0 - 0.03, z0]);
  }
  const e = S[4];
  b.use(MAT.GLOSS, col, seed);
  b.quad([-e[2], -0.3, e[0]], [e[2], -0.3, e[0]], [e[1], e[3], e[0]], [-e[1], e[3], e[0]]);
  b.use(MAT.GLOSS, 0, seed);
  loft(b, [
    [-L * 0.18, f * 0.9, f * 1.1, w * 0.4, w * 0.35],
    [-L * 0.1, f * 0.9, f * 1.5, w * 0.6, w * 0.45],
    [L * 0.18, f * 0.9, f * 1.5, w * 0.6, w * 0.45],
  ]);
  const H = L * 1.32,
    m = -L * 0.08;
  b.use(MAT.STEEL, 31, 1);
  b.beam([0, f, m], [0, H, m], L * 0.014);
  b.beam([0, f + L * 0.09, m], [0, f + L * 0.09, L * 0.36], L * 0.012);
  if (!lod)
    b.more(() => {
      b.use(MAT.STEEL, 29, 1);
      b.beam([0, H, m], [0, f, -L * 0.49], 0.03);
      b.beam([0, H, m], [0, f, L * 0.5], 0.03);
    });
  if (sails) {
    b.use(MAT.CONCRETE, 0, seed);
    const N = lod ? 3 : 6,
      main = (t: number, u: number) => {
        const l = L * 0.42 * (1 - t) * (1 - 0.12 * t);
        return [
          Math.sin(u * Math.PI) * l * 0.13 + u * l * 0.18,
          f + L * 0.11 + t * (H - f - L * 0.13),
          m + 0.1 + u * l,
        ];
      },
      jib = (t: number, u: number) => {
        const z0 = -L * 0.49 + (m + L * 0.49) * t,
          l = L * 0.44 * (1 - t);
        return [Math.sin(u * Math.PI) * l * 0.14 + u * l * 0.1, f + L * 0.03 + t * (H * 0.9 - f), z0 + u * l];
      };
    for (const g of [main, jib])
      for (let i = 0; i < N; i++)
        for (let j = 0; j < 3; j++) {
          const a = g(i / N, j / 3),
            c = g(i / N, (j + 1) / 3),
            d = g((i + 1) / N, (j + 1) / 3),
            q = g((i + 1) / N, j / 3);
          b.quad(a, c, d, q);
          b.quad(c, a, q, d);
        }
  }
}
/** Ship-to-shore gantry crane: rails along local z, water side towards local +x. `up` raises the boom. */
export function crane(b: MeshBuf, up: boolean, seed: number, lod: number) {
  const c = seed & 1 ? 25 : 0,
    G = 30,
    H = 44,
    W = 18,
    T = 1.5;
  b.use(MAT.STEEL, c, seed);
  const at = (x: number, y: number, z: number) => [x, y, z];
  for (const x of [0, -G]) {
    for (const s of [-1, 1]) b.beam(at(x, 1.4, (s * W) / 2), at(x, H, (s * W) / 2), T);
    b.beam(at(x, 13, -W / 2), at(x, 13, W / 2), T);
    b.beam(at(x, H, -W / 2), at(x, H, W / 2), T);
    if (!lod) b.more(() => b.beam(at(x, 2.2, -W / 2 - 4), at(x, 2.2, W / 2 + 4), 1.8));
  }
  for (const s of [-1, 1]) {
    b.beam(at(0, 13, (s * W) / 2), at(-G, 13, (s * W) / 2), T);
    b.beam(at(0, H, (s * W) / 2), at(-G, H, (s * W) / 2), T);
    if (!lod) b.more(() => b.beam(at(-G, 14, (s * W) / 2), at(0, H - 2, (s * W) / 2), 0.8));
    b.beam(at(-3, H, (s * W) / 2), at(-5, H + 28, s * 2), 1.1);
    b.beam(at(-G, H, (s * W) / 2), at(-5, H + 28, s * 2), 0.7);
  }
  const tip = up ? at(12, H + 58, 0) : at(62, H + 1, 0);
  for (const s of [-1.8, 1.8]) {
    b.beam(at(-G - 18, H + 1, s), at(2, H + 1, s), 1.6);
    b.beam(at(2, H + 1, s), [tip[0], tip[1], s], 1.5);
    if (!lod)
      b.more(() => {
        b.beam(at(-5, H + 28, s), [2 + (tip[0] - 2) * 0.55, H + 1 + (tip[1] - H - 1) * 0.55, s], 0.35);
        b.beam(at(-5, H + 28, s), [2 + (tip[0] - 2) * 0.94, H + 1 + (tip[1] - H - 1) * 0.94, s], 0.35);
        b.beam(at(-5, H + 28, s), at(-G - 14, H + 1, s), 0.35);
      });
  }
  b.use(MAT.METAL, 0, seed);
  b.box(-G - 6, 0, 12, 7, H + 2, H + 8);
  if (!lod) {
    b.use(MAT.GLASS, 30, 1, 40);
    b.more(() => b.box(up ? -8 : 26, 0, 3, 2.6, H - 3.2, H - 0.4, true, true));
  }
}
export { boat };
