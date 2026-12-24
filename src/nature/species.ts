/** Tree geometry in metres around the foot of the trunk. Leaves are cards from the leaf atlas, wood is solid. */
import { Rng } from '../core/rng';
import { hyp3, smooth } from '../core/math';

export const SP = { COCONUT: 0, ROYAL: 1, OAK: 2, TALL: 3, CONIFER: 4, SHRUB: 5, SAGUARO: 6, MESQUITE: 7 } as const;
export const SPECIES = 8;
/** nominal height and bounding radius around the middle of the tree */
export const SIZE: [h: number, r: number][] = [
  [11, 7.6],
  [16, 9.4],
  [10, 8.6],
  [15, 9.2],
  [20, 10.8],
  [2.6, 2.5],
  [7, 4.0],
  [4.6, 4.4],
];
/** Crowns as bodies that shade each other: half width in metres, height of the middle and half height as shares of the tree. Palms count little, their crowns are thin. */
export const CROWN: [w: number, mid: number, half: number][] = [
  [1.6, 0.85, 0.12],
  [1.6, 0.85, 0.1],
  [6.6, 0.6, 0.38],
  [5.0, 0.62, 0.37],
  [2.7, 0.45, 0.5],
  [1.8, 0.5, 0.5],
  [0.5, 0.5, 0.5],
  [3.1, 0.6, 0.36],
];
/** strongest crowding that can be stored: metres of crown per square metre of ground that stand above the middle of a tree */
export const CROWD = 0.15;
export interface TreeGeo {
  pos: Float32Array;
  nrm: Float32Array;
  uv: Float32Array;
  col: Float32Array;
  idx: Uint16Array;
}

class G {
  p: number[] = [];
  n: number[] = [];
  t: number[] = [];
  c: number[] = [];
  i: number[] = [];
  v(p: number[], n: number[], u: number, w: number, c: number[], ao: number) {
    this.p.push(...p);
    this.n.push(...n);
    this.t.push(u, w);
    this.c.push(c[0], c[1], c[2], ao);
    return this.p.length / 3 - 1;
  }
  q(a: number, b: number, c: number, d: number) {
    this.i.push(a, b, c, a, c, d);
  }
  done(): TreeGeo {
    return {
      pos: new Float32Array(this.p),
      nrm: new Float32Array(this.n),
      uv: new Float32Array(this.t),
      col: new Float32Array(this.c),
      idx: new Uint16Array(this.i),
    };
  }
}
const norm = (a: number[]) => {
    const l = hyp3(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  },
  cross = (a: number[], b: number[]) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
/** Solid tube along a path of [x, y, z, radius]. */
function tube(g: G, path: number[][], sides: number, col: number[], ao0 = 0.7, ao1 = 1) {
  const rows: number[][] = [];
  path.forEach((q, k) => {
    const d = norm(path[Math.min(path.length - 1, k + 1)].map((v, i) => v - path[Math.max(0, k - 1)][i]).slice(0, 3)),
      a = norm(cross(d, Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])),
      b = cross(d, a),
      r: number[] = [];
    for (let s = 0; s <= sides; s++) {
      const t = (s / sides) * 6.2832,
        c = Math.cos(t),
        n = Math.sin(t),
        nn = [a[0] * c + b[0] * n, a[1] * c + b[1] * n, a[2] * c + b[2] * n];
      r.push(
        g.v(
          [q[0] + nn[0] * q[3], q[1] + nn[1] * q[3], q[2] + nn[2] * q[3]],
          nn,
          2 + s / sides,
          q[1],
          col,
          ao0 + ((ao1 - ao0) * k) / (path.length - 1),
        ),
      );
    }
    rows.push(r);
  });
  for (let k = 1; k < rows.length; k++)
    for (let s = 0; s < sides; s++) g.q(rows[k - 1][s], rows[k - 1][s + 1], rows[k][s + 1], rows[k][s]);
}
/** Leaf card: centre, half-width vector, half-height vector, soft shading normal, atlas cell. Normals lean outwards at the corners, so a clump of leaves is lit as a rounded shape. */
function card(
  g: G,
  c: number[],
  a: number[],
  b: number[],
  n: number[],
  cell: [number, number],
  col: number[],
  ao: number,
) {
  const la = hyp3(a[0], a[1], a[2]) || 1,
    lb = hyp3(b[0], b[1], b[2]) || 1,
    U = (x: number) => (cell[0] + 0.5 + x * 0.485) / 2,
    V = (y: number) => (cell[1] + 0.5 - y * 0.485) / 2;
  const at = (x: number, y: number) =>
    g.v(
      [c[0] + a[0] * x + b[0] * y, c[1] + a[1] * x + b[1] * y, c[2] + a[2] * x + b[2] * y],
      norm([0, 1, 2].map((i) => n[i] + 0.42 * ((a[i] / la) * x + (b[i] / lb) * y))),
      U(x),
      V(y),
      col,
      y < 0 ? ao * 0.9 : ao,
    );
  g.q(at(-1, -1), at(1, -1), at(1, 1), at(-1, 1));
}

function palm(lod: number, H: number, o: { bend: number; crown: number; royal: boolean; seed: number }): G {
  const g = new G(),
    r = new Rng(o.seed),
    n = lod ? 3 : 7,
    path = Array.from({ length: n }, (_, i) => {
      const f = i / (n - 1);
      return [
        o.bend * f * f,
        H * f,
        0,
        o.royal ? 0.27 * (1 + 0.25 * Math.sin(f * 3)) * (1 - 0.35 * f) : 0.2 * (1 - 0.35 * f) + (f < 0.05 ? 0.12 : 0),
      ];
    });
  tube(g, path, lod ? 4 : 7, o.royal ? [0.215, 0.2, 0.18] : [0.17, 0.142, 0.11]);
  const top = [o.bend, H, 0];
  if (o.royal) {
    tube(
      g,
      [
        [o.bend, H - 1.0, 0, 0.17],
        [o.bend, H + 0.9, 0, 0.13],
      ],
      lod ? 4 : 7,
      [0.1, 0.17, 0.05],
    );
    top[1] += 0.8;
  }
  const N = lod ? 10 : o.royal ? 16 : 20;
  for (let i = 0; i < N; i++) {
    const f = i / N,
      a = i * 2.39996 + r.next() * 0.3,
      e0 = 1.32 - f * (o.royal ? 1.75 : 2.05),
      L = o.crown * (0.86 + 0.2 * r.next()) * (f < 0.12 ? 0.8 : 1),
      W = L * 0.17,
      S = lod ? 2 : 5,
      col = f > 0.86 && !o.royal ? [0.08, 0.07, 0.05] : [0.05 + 0.016 * f, 0.086 - 0.01 * f, 0.026],
      ca = Math.cos(a),
      sa = Math.sin(a);
    let x = 0,
      y = 0,
      e = e0;
    const st: number[][] = [];
    for (let k = 0; k <= S; k++) {
      st.push([x, y, e]);
      const ds = L / S;
      x += Math.cos(e) * ds;
      y += Math.sin(e) * ds;
      e -= ((0.85 + 0.6 * Math.cos(e0)) / S) * (0.7 + (k / S) * 1.2);
    }
    const rows = st.map(([d, h, el], k) => {
      const c = [top[0] + ca * d, top[1] + h, top[2] + sa * d],
        side = [-sa, 0, ca],
        up = [-ca * Math.sin(el), Math.cos(el), -sa * Math.sin(el)],
        v = k / S,
        w = W * (lod ? 1.25 : 1.12),
        nn = norm([up[0] * 0.8 + ca * 0.25, up[1] * 0.8 + 0.3, up[2] * 0.8 + sa * 0.25]),
        P = (s: number) => [
          c[0] + side[0] * w * s - up[0] * w * 0.42 * Math.abs(s),
          c[1] + side[1] * w * s - up[1] * w * 0.42 * Math.abs(s),
          c[2] + side[2] * w * s - up[2] * w * 0.42 * Math.abs(s),
        ],
        tv = (1 - (0.012 + 0.976 * v)) / 2,
        ao = 0.72 + 0.28 * v;
      return [
        g.v(P(-1), nn, 0.504, tv, col, ao),
        g.v(P(0), nn, 0.75, tv, col, ao * 0.92),
        g.v(P(1), nn, 0.996, tv, col, ao),
      ];
    });
    for (let k = 1; k <= S; k++) {
      g.q(rows[k - 1][0], rows[k - 1][1], rows[k][1], rows[k][0]);
      g.q(rows[k - 1][1], rows[k - 1][2], rows[k][2], rows[k][1]);
    }
  }
  if (!lod && !o.royal)
    for (let i = 0; i < 5; i++) {
      const a = i * 1.3,
        c = [top[0] + Math.cos(a) * 0.32, top[1] - 0.35, Math.sin(a) * 0.32];
      tube(
        g,
        [
          [c[0], c[1] - 0.17, c[2], 0.05],
          [c[0], c[1], c[2], 0.15],
          [c[0], c[1] + 0.17, c[2], 0.04],
        ],
        5,
        [0.15, 0.14, 0.05],
      );
    }
  return g;
}
/** Broadleaf crown: cards scattered over overlapping lobes. */
function crown(
  lod: number,
  o: {
    H: number;
    W: number;
    trunk: number;
    cards: number;
    size: number;
    lobes: number;
    col: number[];
    seed: number;
    cell: [number, number];
    flat: number;
  },
): G {
  const g = new G(),
    r = new Rng(o.seed),
    base = o.H * o.trunk,
    cy = (o.H + base) / 2,
    ry = (o.H - base) / 2,
    bark = [0.15, 0.125, 0.1];
  if (o.trunk > 0) {
    tube(
      g,
      [
        [0, -0.3, 0, (0.42 * o.W) / 13],
        [0.1, base * 0.8, 0.05, (0.27 * o.W) / 13],
        [0.15, cy, 0.1, (0.16 * o.W) / 13],
      ],
      lod ? 4 : 7,
      bark,
      0.55,
      0.5,
    );
    if (!lod)
      for (let i = 0; i < 5; i++) {
        const a = i * 1.257 + 0.4;
        tube(
          g,
          [
            [0.1, base * 0.85, 0.05, (0.16 * o.W) / 13],
            [Math.cos(a) * o.W * 0.17, cy * 0.95, Math.sin(a) * o.W * 0.17, (0.1 * o.W) / 13],
            [Math.cos(a) * o.W * 0.32, cy + ry * 0.35, Math.sin(a) * o.W * 0.32, 0.03],
          ],
          4,
          bark,
          0.5,
          0.45,
        );
      }
  }
  const lobes = Array.from({ length: o.lobes }, (_, i) => {
    const a = i * 2.39996 + 0.7,
      d = i === 0 ? 0 : o.W * (0.21 + 0.13 * r.next()),
      k = i === 0 ? 0.55 : 0.3 + 0.2 * r.next();
    return [
      Math.cos(a) * d,
      cy + (i === 0 ? ry * 0.22 : ry * (-0.42 + 0.8 * r.next())),
      Math.sin(a) * d,
      o.W * 0.5 * k,
      ry * k * 1.15,
    ];
  });
  for (let i = 0; i < o.cards; i++) {
    const L = lobes[i % lobes.length],
      u = r.next() * 2 - 1,
      a = r.next() * 6.283,
      s = Math.sqrt(1 - u * u),
      d = [s * Math.cos(a), Math.max(u, -0.55), s * Math.sin(a)],
      k = 0.72 + 0.3 * r.next(),
      c = [L[0] + d[0] * L[3] * k, L[1] + d[1] * L[4] * k, L[2] + d[2] * L[3] * k],
      ctr = norm([c[0] / o.W, ((c[1] - cy) / (ry * 2)) * 1.2 + 0.1, c[2] / o.W]),
      out = norm([ctr[0] * 0.5 + d[0] * 0.8, ctr[1] * 0.5 + d[1] * 0.8 + 0.08, ctr[2] * 0.5 + d[2] * 0.8]),
      q = norm([
        d[0] + (r.next() - 0.5) * 1.1,
        d[1] * (1 + o.flat) + (r.next() - 0.5) * 1.1,
        d[2] + (r.next() - 0.5) * 1.1,
      ]),
      A = norm(cross(q, Math.abs(q[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0])),
      B = cross(A, q),
      sz = o.size * (0.8 + 0.5 * r.next()),
      hi = (c[1] - base) / (o.H - base),
      v = 0.86 + 0.28 * r.next();
    card(
      g,
      c,
      A.map((x) => x * sz),
      B.map((x) => x * sz),
      out,
      o.cell,
      o.col.map((x) => x * v),
      (0.34 + 0.66 * smooth(0.25, 0.95, hyp3(c[0] / (o.W / 2), (c[1] - cy) / ry, c[2] / (o.W / 2)))) *
        (0.6 + 0.4 * Math.min(1, Math.max(0, d[1] * 0.9 + 0.6))) *
        (0.74 + 0.26 * Math.min(1, Math.max(0, hi))),
    );
  }
  return g;
}
/** Whorls of sprays that droop at the foot of the tree and reach upwards at its tip; neighbouring sprays are tilted against each other, so the crown is full from every side. */
function conifer(lod: number): G {
  const g = new G(),
    r = new Rng(77),
    H = 20,
    W = lod ? 12 : 20,
    B = lod ? 5 : 7;
  tube(
    g,
    [
      [0, -0.4, 0, 0.3],
      [0, H * 0.5, 0, 0.15],
      [0, H * 0.95, 0, 0.02],
    ],
    lod ? 4 : 6,
    [0.085, 0.066, 0.052],
    0.5,
    0.6,
  );
  // upright sprays wrap the thin upper trunk
  for (const [y, h, w, n] of lod
    ? [
        [17.1, 3.1, 1.55, 2],
        [12.4, 3.6, 1.9, 2],
      ]
    : [
        [17.6, 2.7, 1.25, 3],
        [14.2, 2.9, 1.5, 3],
        [10.6, 3.1, 1.7, 3],
      ])
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 3.1416 + y,
        c = Math.cos(a),
        s = Math.sin(a);
      card(g, [0, y, 0], [c * w, 0, s * w], [0, h, 0], norm([-s, 0.5, c]), [0, 1], [0.039, 0.063, 0.029], 0.55);
    }
  for (let k = 0; k < W; k++) {
    const f = (k + 0.15) / W,
      y = 1.5 + (H - 2.3) * Math.pow(f, 0.94),
      L = 3.7 * Math.pow(1 - f, 0.72) + 0.55,
      n0 = f > 0.86 ? B - 1 : B;
    for (let i = 0; i < n0; i++) {
      const a = (i / n0) * 6.283 + k * 0.9 + r.next() * 0.45,
        c = Math.cos(a),
        s = Math.sin(a),
        l = L * (0.78 + 0.36 * r.next()),
        dr = -0.52 + 1.25 * f * f + 0.22 * (r.next() - 0.5),
        d = norm([c, dr, s]),
        flat = [-s, 0, c],
        up = cross(flat, d),
        q = (i & 1 ? 1 : -1) * (0.42 + 0.35 * r.next()),
        side = flat.map((v, j) => v * Math.cos(q) + up[j] * Math.sin(q)),
        v = 0.82 + 0.34 * r.next();
      card(
        g,
        [c * l * 0.5, y + d[1] * l * 0.5, s * l * 0.5],
        side.map((x) => x * l * (lod ? 0.56 : 0.44)),
        d.map((x) => x * l * 0.56),
        norm([c * 0.85, 0.55, s * 0.85]),
        [0, 1],
        [0.045 * v, 0.072 * v, 0.033 * v],
        0.42 + 0.46 * f + 0.1 * r.next(),
      );
    }
  }
  return g;
}
function saguaro(lod: number): G {
  const g = new G(),
    s = lod ? 5 : 9,
    c = [0.085, 0.115, 0.055];
  tube(
    g,
    [
      [0, -0.3, 0, 0.26],
      [0, 2, 0, 0.31],
      [0, 5.6, 0, 0.27],
      [0, 6.8, 0, 0.17],
      [0, 7, 0, 0.02],
    ],
    s,
    c,
    0.75,
    1,
  );
  for (const [a, y, h] of [
    [0.4, 2.4, 2.6],
    [3.3, 3.1, 2.2],
    [1.9, 3.5, 1.3],
  ]) {
    const x = Math.cos(a),
      z = Math.sin(a);
    tube(
      g,
      [
        [x * 0.2, y, z * 0.2, 0.15],
        [x * 0.75, y + 0.05, z * 0.75, 0.18],
        [x * 0.95, y + 0.5, z * 0.95, 0.19],
        [x * 0.95, y + h, z * 0.95, 0.16],
        [x * 0.95, y + h + 0.15, z * 0.95, 0.02],
      ],
      lod ? 4 : 7,
      c,
      0.75,
      1,
    );
  }
  return g;
}

/** All species at two levels of detail. */
export function makeSpecies(lod: number): TreeGeo[] {
  const k = lod ? 1 : 0,
    C = (o: Omit<Parameters<typeof crown>[1], 'cards' | 'size'>, n: number, m: number, s: number) =>
      crown(k, { ...o, cards: k ? m : n, size: s * (k ? 1.3 : 1) });
  return [
    palm(k, 10.2, { bend: 1.7, crown: 4.3, royal: false, seed: 5 }),
    palm(k, 13.4, { bend: 0.2, crown: 4.2, royal: true, seed: 8 }),
    C(
      { H: 10, W: 14, trunk: 0.2, lobes: 9, col: [0.049, 0.075, 0.026], seed: 21, cell: [0, 0], flat: 0.5 },
      250,
      110,
      1.15,
    ),
    C(
      { H: 15, W: 10.5, trunk: 0.24, lobes: 9, col: [0.044, 0.072, 0.024], seed: 34, cell: [0, 0], flat: 0 },
      250,
      110,
      1.12,
    ),
    conifer(k),
    C({ H: 2.6, W: 3.7, trunk: 0, lobes: 4, col: [0.053, 0.073, 0.03], seed: 55, cell: [1, 1], flat: 0 }, 44, 26, 0.62),
    saguaro(k),
    C(
      { H: 4.6, W: 6.6, trunk: 0.22, lobes: 5, col: [0.083, 0.091, 0.046], seed: 63, cell: [1, 1], flat: 0.4 },
      60,
      34,
      0.85,
    ),
  ].map((g) => g.done());
}
