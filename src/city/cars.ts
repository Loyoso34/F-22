import { hyp3, lerp } from '../core/math';
import { MAT } from './mesh';
import type { MeshBuf } from './mesh';

/**
 * Road vehicles for the view from close by: rounded bodies with open wheel arches, glazed cabins, alloy wheels, lamps and
 * mirrors, 600 to 900 triangles each. Front towards local -z, standing on y = 0. Further away the light shapes of `vehicle`
 * in parts.ts take over.
 */
export type RoadCar = 'car' | 'suv' | 'pickup' | 'van' | 'truck' | 'bus';
type P3 = number[];

/** Stations along a body, front to back: z, half width and height of the shoulder, height and half width of the deck, height of the sill. */
interface Body {
  rows: number[][];
  wheels: number[];
  r: number;
  crown: number;
}
/** Cabin: z of the windscreen's foot, its top, the rear window's top and its foot; height of the waistline and roof; half widths; z of the posts between the side windows. */
interface Cabin {
  z: number[];
  yb: number;
  h: number;
  wb: number;
  wt: number;
  posts: number[];
}

const BODY: Record<RoadCar, Body> = {
  car: {
    crown: 0.03,
    r: 0.33,
    wheels: [-1.38, 1.36],
    rows: [
      [-2.3, 0.64, 0.6, 0.64, 0.5, 0.34],
      [-2.18, 0.8, 0.63, 0.72, 0.64, 0.24],
      [-1.86, 0.88, 0.68, 0.8, 0.73, 0.19],
      [-0.92, 0.915, 0.82, 0.945, 0.78, 0.19],
      [0.2, 0.92, 0.86, 0.965, 0.79, 0.19],
      [0.86, 0.92, 0.88, 0.98, 0.785, 0.19],
      [1.86, 0.88, 0.88, 0.995, 0.72, 0.21],
      [2.04, 0.85, 0.87, 0.985, 0.69, 0.25],
      [2.22, 0.72, 0.8, 0.93, 0.58, 0.36],
    ],
  },
  suv: {
    crown: 0.035,
    r: 0.37,
    wheels: [-1.38, 1.38],
    rows: [
      [-2.28, 0.7, 0.74, 0.8, 0.58, 0.4],
      [-2.16, 0.84, 0.78, 0.9, 0.68, 0.3],
      [-1.9, 0.91, 0.84, 0.98, 0.76, 0.26],
      [-0.88, 0.94, 0.96, 1.08, 0.8, 0.25],
      [0.2, 0.945, 1.0, 1.1, 0.81, 0.25],
      [0.86, 0.945, 1.01, 1.11, 0.81, 0.25],
      [1.92, 0.92, 1.01, 1.12, 0.78, 0.28],
      [2.1, 0.89, 1.0, 1.12, 0.75, 0.32],
      [2.24, 0.8, 0.94, 1.08, 0.68, 0.42],
    ],
  },
  pickup: {
    crown: 0.03,
    r: 0.4,
    wheels: [-1.85, 1.85],
    rows: [
      [-2.88, 0.74, 0.8, 0.9, 0.64, 0.42],
      [-2.76, 0.9, 0.86, 1.02, 0.74, 0.32],
      [-2.42, 0.965, 0.91, 1.07, 0.8, 0.3],
      [-1.24, 1.0, 1.01, 1.145, 0.84, 0.3],
      [0.9, 1.0, 1.06, 1.17, 0.86, 0.3],
      [2.44, 0.99, 1.06, 1.17, 0.88, 0.32],
      [2.74, 0.985, 1.06, 1.17, 0.88, 0.34],
      [2.88, 0.95, 1.02, 1.14, 0.86, 0.44],
    ],
  },
  van: {
    crown: 0.03,
    r: 0.38,
    wheels: [-1.72, 1.66],
    rows: [
      [-2.78, 0.74, 0.72, 0.86, 0.62, 0.4],
      [-2.66, 0.9, 0.8, 1.02, 0.72, 0.3],
      [-2.24, 0.99, 0.93, 1.19, 0.8, 0.27],
      [-1.98, 1.005, 1.0, 1.26, 0.84, 0.27],
      [-1.12, 1.02, 1.06, 2.19, 0.8, 0.27],
      [-0.8, 1.02, 1.08, 2.28, 0.82, 0.27],
      [2.62, 1.02, 1.08, 2.3, 0.82, 0.3],
      [2.78, 0.98, 1.08, 2.22, 0.76, 0.42],
    ],
  },
  truck: {
    crown: 0.03,
    r: 0.5,
    wheels: [-3.36],
    rows: [
      [-4.58, 1.08, 1.2, 2.45, 0.92, 0.5],
      [-4.48, 1.16, 1.2, 2.62, 1.0, 0.42],
      [-4.2, 1.2, 1.2, 2.72, 1.04, 0.4],
      [-2.72, 1.2, 1.2, 2.74, 1.04, 0.4],
      [-2.62, 1.18, 1.2, 2.68, 1.0, 0.46],
    ],
  },
  bus: {
    crown: 0.05,
    r: 0.48,
    wheels: [-3.15, 2.75],
    rows: [
      [-5.88, 1.15, 1.1, 2.88, 1.0, 0.36],
      [-5.78, 1.23, 1.1, 3.0, 1.07, 0.32],
      [-5.4, 1.26, 1.1, 3.05, 1.1, 0.3],
      [0, 1.26, 1.1, 3.05, 1.1, 0.3],
      [5.55, 1.26, 1.1, 3.05, 1.1, 0.3],
      [5.84, 1.21, 1.1, 2.98, 1.04, 0.36],
    ],
  },
};
const CABIN: Partial<Record<RoadCar, Cabin>> = {
  car: { z: [-0.98, -0.22, 0.86, 1.66], yb: 0.94, h: 1.44, wb: 0.765, wt: 0.6, posts: [0.3] },
  suv: { z: [-1.02, -0.42, 1.88, 2.14], yb: 1.06, h: 1.76, wb: 0.79, wt: 0.66, posts: [0.32, 1.22] },
  pickup: { z: [-1.5, -0.9, 0.7, 0.9], yb: 1.12, h: 1.83, wb: 0.83, wt: 0.7, posts: [-0.08] },
};

/** Smooth surface through a grid of points: rows from front to back, columns from the left over the top to the right. */
function skin(b: MeshBuf, g: P3[][]) {
  const n = g.length,
    m = g[0].length,
    N = g.map((r) => r.map(() => [0, 0, 0])),
    F: number[][] = [];
  const tri = (...q: number[]) => {
    const [p, r, s] = [0, 1, 2].map((k) => g[(q[k] / m) | 0][q[k] % m]),
      u = r.map((v, k) => v - p[k]),
      w = s.map((v, k) => v - p[k]);
    const c = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    if (hyp3(c[0], c[1], c[2]) < 1e-7) return;
    for (const k of q) for (let a = 0; a < 3; a++) N[(k / m) | 0][k % m][a] += c[a];
    F.push(q);
  };
  for (let i = 0; i < n - 1; i++) {
    for (let k = 0; k < m - 1; k++) {
      // the fold of each quad follows the pillars of a cabin, mirrored left to right and front to back
      const a = i * m + k,
        c = a + m,
        d = c + 1,
        e = a + 1;
      if (k < (m - 1) / 2 === i < (n - 1) / 2) {
        tri(a, c, d);
        tri(a, d, e);
      } else {
        tri(a, c, e);
        tri(c, d, e);
      }
    }
  }
  const id = g
    .map((r, i) =>
      r.map((p, k) => {
        const q = N[i][k],
          l = hyp3(q[0], q[1], q[2]) || 1;
        return b.v(p[0], p[1], p[2], q[0] / l, q[1] / l, q[2] / l, k, i);
      }),
    )
    .flat();
  for (const f of F) b.tri(id[f[0]], id[f[1]], id[f[2]]);
}
/** Flat panel laid just outside a surface, so that the two never share a depth. Corners counter-clockwise from its front. */
function pane(b: MeshBuf, q: P3[], off = 0.022) {
  const u = q[1].map((v, k) => v - q[0][k]),
    w = q[3].map((v, k) => v - q[0][k]),
    c = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]],
    l = hyp3(c[0], c[1], c[2]) || 1;
  const [A, B, C, D] = q.map((p) => p.map((v, k) => v + (c[k] / l) * off));
  b.quad(A, B, C, D);
}
const mix3 = (a: P3, c: P3, t: number) => a.map((v, k) => lerp(v, c[k], t));

/** Tyre with sidewall and a rim of five spokes, its outside towards x = s. */
function wheel(b: MeshBuf, x: number, z: number, r: number, w: number, s: number, seed: number) {
  const n = 14,
    X = x + (s * w) / 2,
    P = (i: number, q: number, at = X) => {
      const a = (i / n) * 2 * Math.PI;
      return [at, r + Math.sin(a) * q, z + Math.cos(a) * q];
    };
  b.use(MAT.CONCRETE, 30, seed);
  for (let i = 0; i < n; i++) {
    b.quad(P(i, r, x - w / 2), P(i, r, x + w / 2), P(i + 1, r, x + w / 2), P(i + 1, r, x - w / 2));
    const q = [P(i + 1, r), P(i, r), P(i, r * 0.66), P(i + 1, r * 0.66)];
    if (s > 0) b.quad(q[0], q[1], q[2], q[3]);
    else b.quad(q[1], q[0], q[3], q[2]);
  }
  for (let i = 0; i < 10; i++) {
    b.use(MAT.STEEL, i & 1 ? 30 : 31, seed);
    const at = (k: number, q: number) => {
        const a = ((k + (k & 1 ? 0.12 : -0.12)) / 10) * 2 * Math.PI;
        return [X, r + Math.sin(a) * q, z + Math.cos(a) * q];
      },
      A = at(i, r * 0.66),
      B = at(i + 1, r * 0.66),
      c = [X, r, z],
      k = b.nv;
    for (const p of [c, s > 0 ? B : A, s > 0 ? A : B]) b.v(p[0], p[1], p[2], s, 0, 0, 0, 0);
    b.tri(k, k + 1, k + 2);
  }
}

export function roadCar(b: MeshBuf, k: RoadCar, col: number, seed: number) {
  const { rows, wheels, r, crown } = BODY[k],
    cab = CABIN[k],
    z0 = rows[0][0],
    z1 = rows[rows.length - 1][0],
    Ra = r * 1.17;
  const paint = () => b.use(MAT.GLOSS, col, seed),
    glass = () => b.use(MAT.GLASS, 30, seed),
    black = () => b.use(MAT.CONCRETE, 30, seed);
  const at = (z: number) => {
    let i = 1;
    while (i < rows.length - 1 && z > rows[i][0]) i++;
    const p = rows[i - 1],
      q = rows[i],
      t = (z - p[0]) / (q[0] - p[0]);
    return p.map((v, j) => lerp(v, q[j], t));
  };
  const arch = (z: number) => {
    for (const w of wheels) {
      const d = Math.abs(z - w);
      if (d < Ra) return r + Math.sqrt(Ra * Ra - d * d);
    }
    return 0;
  };
  // --- body: sections at the given stations and around the wheel arches
  const zs = rows.map((q) => q[0]).filter((z) => wheels.every((w) => Math.abs(z - w) > Ra + 0.05));
  for (const w of wheels) for (const d of [Ra + 0.02, Ra * 0.95, Ra * 0.66]) zs.push(w - d, w + d);
  zs.push(...wheels);
  zs.sort((p, q) => p - q);
  const section = (z: number) => {
    const [, W, S, D, T, Y] = at(z),
      lo = Math.max(Y, arch(z)),
      mid = Math.max(lerp(Y, S, 0.5), lo + 0.02),
      L = [
        [-W + 0.035, lo, z],
        [-W + 0.004, mid, z],
        [-W, Math.max(S, mid + 0.02), z],
        [-T, D, z],
      ];
    return [...L, [0, D + crown, z], ...L.map(([x, y, q]) => [-x, y, q]).reverse()];
  };
  const G = zs.map(section),
    front = G[0],
    rear = G[G.length - 1],
    M = front.length - 1;
  paint();
  skin(b, G);
  for (let i = 0; i < M / 2; i++) {
    b.quad(front[M - i], front[i], front[i + 1], front[M - i - 1]);
    b.quad(rear[i], rear[M - i], rear[M - i - 1], rear[i + 1]);
  }
  // --- dark inside of the arches and underside
  black();
  b.ao = 0.3;
  const hull = Math.min(...rows.map((q) => q[1])) - 0.02;
  b.box(0, (z0 + z1) / 2, 2 * Math.min(hull, rows[2][1] - 0.27), z1 - z0 - 0.3, 0.2, r + Ra + 0.03, true, true);
  b.ao = 1;
  /** Point on the flank between shoulder and deck, and between sill and shoulder below 0. */
  const flank = (s: number, z: number, f: number) => {
    const [, W, S, D, T, Y] = at(z);
    return f >= 0 ? [s * lerp(W, T, f), lerp(S, D, f), z] : [s * lerp(W, W - 0.03, -f), lerp(S, Y, -f), z];
  };
  const side = (
    s: number,
    za: number,
    zb: number,
    f0: number,
    f1: number,
    P = (z: number, f: number) => flank(s, z, f),
  ) => {
    const q = [P(zb, f0), P(za, f0), P(za, f1), P(zb, f1)];
    pane(b, s > 0 ? q : [q[1], q[0], q[3], q[2]]);
  };
  const lamps = (y: number, h: number, wIn: number) => {
    const [, wf] = at(z0),
      [, wr] = at(z1),
      F = z0 - 0.022,
      R = z1 + 0.022;
    for (const s of [-1, 1]) {
      const a = Math.min(s * wIn, s * (wf - 0.02)),
        c = Math.max(s * wIn, s * (wf - 0.02)),
        e = Math.min(s * (wIn + 0.06), s * (wr - 0.02)),
        g = Math.max(s * (wIn + 0.06), s * (wr - 0.02));
      b.use(MAT.LAMP, 0, 1, 200);
      b.quad([c, y, F], [a, y, F], [a, y + h, F], [c, y + h, F]);
      b.use(MAT.LAMP, 24, 1, 60);
      b.quad([e, y + 0.08, R], [g, y + 0.08, R], [g, y + h + 0.12, R], [e, y + h + 0.12, R]);
    }
    b.use(MAT.STEEL, 1, seed);
    b.quad([-0.25, y - 0.06, R], [0.25, y - 0.06, R], [0.25, y + 0.05, R], [-0.25, y + 0.05, R]);
  };
  const mirror = (x: number, y: number, z: number, h: number) => {
    for (const s of [-1, 1]) b.box(s * x, z, 0.17, 0.11, y, y + h, true, true);
  };
  const grille = (w: number, y0: number, y1: number) => {
    black();
    b.quad([w, y0, z0 - 0.02], [-w, y0, z0 - 0.02], [-w * 0.94, y1, z0 - 0.02], [w * 0.94, y1, z0 - 0.02]);
  };
  for (const w of wheels)
    for (const s of [-1, 1])
      wheel(
        b,
        s * (at(w)[1] - 0.02 - (k === 'bus' || k === 'truck' ? 0.15 : 0.115)),
        w,
        r,
        k === 'bus' || k === 'truck' ? 0.3 : 0.23,
        s,
        seed,
      );

  if (cab) {
    const {
        z: [a, c, d, e],
        yb,
        h,
        wb,
        wt,
        posts,
      } = cab,
      ring = (z: number, up: number) => {
        const L = [
          [-wb, yb, z],
          [-wt, up ? h - 0.06 : yb, z],
          [-wt + 0.12, up ? h - 0.008 : yb, z],
        ];
        return [...L, [0, up ? h + 0.02 : yb, z], ...L.map(([x, y, q]) => [-x, y, q]).reverse()];
      };
    const R = [ring(a, 0), ring(c, 1), ring((c + d) / 2, 1), ring(d, 1), ring(e, 0)];
    paint();
    skin(b, R);
    // screens: strips between the lines of the shell, held back from its edges by the pillars
    glass();
    for (const [lo, hi, s] of [
      [R[0], R[1], -1],
      [R[4], R[3], 1],
    ] as const)
      for (let i = 1; i < 5; i++) {
        const q = [
          mix3(lo[i], hi[i], 0.07),
          mix3(lo[i + 1], hi[i + 1], 0.07),
          mix3(lo[i + 1], hi[i + 1], 0.93),
          mix3(lo[i], hi[i], 0.93),
        ];
        pane(b, s > 0 ? q : [q[1], q[0], q[3], q[2]]);
      }
    const edges = [
      (f: number) => lerp(a, c, f) + 0.09,
      ...posts.flatMap((p) => [() => p - 0.035, () => p + 0.035]),
      (f: number) => lerp(e, d, f) - 0.12,
    ];
    for (const s of [-1, 1])
      for (let i = 0; i < edges.length; i += 2) {
        const P = (g: (f: number) => number, f: number) => [s * lerp(wb, wt, f), lerp(yb, h - 0.06, f), g(f)],
          q = [P(edges[i + 1], 0.1), P(edges[i], 0.1), P(edges[i], 0.9), P(edges[i + 1], 0.9)];
        pane(b, s > 0 ? q : [q[1], q[0], q[3], q[2]]);
      }
    paint();
    mirror(at(a + 0.2)[1] + 0.05, yb + 0.02, a + 0.28, 0.12);
    // door seams down from the pillars
    b.use(MAT.STEEL, 30, seed);
    for (const s of [-1, 1])
      for (const z of [a + 0.24, ...posts, Math.min(posts[posts.length - 1] + 0.92, wheels[1] - Ra - 0.08)]) {
        side(s, z - 0.009, z + 0.009, 0, 0.5);
        side(s, z - 0.009, z + 0.009, -0.9, 0);
      }
    if (k === 'pickup') {
      black();
      b.flat(-0.8, 1.0, 0.8, 2.78, rows[5][3] + crown + 0.02);
    }
    if (k === 'suv') {
      b.use(MAT.STEEL, 31, seed);
      for (const s of [-1, 1])
        b.beam([s * (wt - 0.05), h + 0.035, c + 0.1], [s * (wt - 0.05), h + 0.035, d - 0.05], 0.035);
    }
    const y = k === 'car' ? 0.5 : k === 'suv' ? 0.62 : 0.68;
    lamps(y, 0.12, k === 'car' ? 0.36 : 0.42);
    grille(0.34, y - 0.14, y + 0.1);
    black();
    b.quad([-0.5, 0.36, z1 + 0.02], [0.5, 0.36, z1 + 0.02], [0.5, 0.42, z1 + 0.02], [-0.5, 0.42, z1 + 0.02]);
  } else if (k === 'van') {
    glass();
    const A = section(-1.98),
      B = section(-1.12);
    for (let i = 3; i < 5; i++) {
      const q = [
        mix3(A[i], B[i], 0.07),
        mix3(A[i + 1], B[i + 1], 0.07),
        mix3(A[i + 1], B[i + 1], 0.92),
        mix3(A[i], B[i], 0.92),
      ];
      pane(b, [q[1], q[0], q[3], q[2]]);
    }
    for (const s of [-1, 1]) {
      side(s, -1.1, -0.28, 0.04, 0.68);
      const q = [flank(s, -1.17, 0.04), flank(s, -1.62, 0.05), flank(s, -1.17, 0.62)];
      b.quad(
        ...((s > 0 ? [q[0], q[1], q[2], q[2]] : [q[1], q[0], q[2], q[2]]).map((p) => [p[0] + s * 0.03, p[1], p[2]]) as [
          P3,
          P3,
          P3,
          P3,
        ]),
      );
      const x = s * 0.42;
      b.quad(
        [x - 0.32, 1.25, z1 + 0.02],
        [x + 0.32, 1.25, z1 + 0.02],
        [x + 0.28, 1.95, z1 + 0.02],
        [x - 0.28, 1.95, z1 + 0.02],
      );
    }
    b.use(MAT.STEEL, 30, seed);
    for (const s of [-1, 1])
      for (const z of [-1.68, -0.2, 0.95]) {
        if (z > -1) side(s, z - 0.009, z + 0.009, 0, 0.9);
        side(s, z - 0.009, z + 0.009, -0.55, 0);
      }
    black();
    mirror(1.13, 1.14, -1.38, 0.26);
    lamps(0.62, 0.14, 0.44);
    grille(0.4, 0.46, 0.7);
  } else if (k === 'bus') {
    glass();
    const F = z0 - 0.02,
      R = z1 + 0.02;
    b.quad([1.02, 1.12, F], [-1.02, 1.12, F], [-0.98, 2.52, F], [0.98, 2.52, F]);
    b.quad([-0.9, 1.75, R], [0.9, 1.75, R], [0.86, 2.62, R], [-0.86, 2.62, R]);
    for (const s of [-1, 1]) {
      for (let i = 0; i < 7; i++)
        if (s < 0 || (i !== 0 && i !== 4)) side(s, -5.42 + i * 1.52, -4.02 + i * 1.52, 0.05, 0.7);
      if (s > 0)
        for (const i of [0, 4])
          for (const q of [0, 0.62]) {
            const a = -5.3 + i * 1.52 + q;
            side(1, a, a + 0.57, 0.02, 0.7);
            side(1, a, a + 0.57, -0.88, 0.02);
          }
    }
    b.use(MAT.LAMP, 27, 1, 40);
    b.quad([0.72, 2.6, F], [-0.72, 2.6, F], [-0.72, 2.8, F], [0.72, 2.8, F]);
    b.use(MAT.STEEL, 1, seed);
    b.box(0, -2.3, 1.7, 2.4, 3.06, 3.3);
    b.box(0, 2.7, 1.7, 2.8, 3.06, 3.26);
    black();
    mirror(1.38, 1.9, z0 + 0.1, 0.42);
    lamps(0.62, 0.16, 0.72);
    grille(0.62, 0.52, 0.8);
    b.quad([-0.8, 0.95, R], [0.8, 0.95, R], [0.8, 1.55, R], [-0.8, 1.55, R]);
  } else {
    // lorry with a box body
    glass();
    const F = z0 - 0.02;
    b.quad([0.94, 1.46, F], [-0.94, 1.46, F], [-0.86, 2.3, F], [0.86, 2.3, F]);
    for (const s of [-1, 1]) side(s, -4.16, -3.2, 0.14, 0.72);
    b.use(MAT.GLOSS, 0, seed);
    b.box(0, 1.03, 2.5, 7.06, 1.08, 3.6, true, true);
    b.use(MAT.STEEL, 1, seed);
    for (const s of [-1, 1])
      for (let i = 0; i < 7; i++) b.beam([s * 1.262, 1.1, -2.4 + i * 1.14], [s * 1.262, 3.58, -2.4 + i * 1.14], 0.05);
    black();
    b.box(0, 1.0, 0.9, 6.9, 0.62, 1.08, false, true);
    for (const s of [-1, 1]) {
      b.beam([s * 1.16, 0.62, -2.2], [s * 1.16, 0.62, 1.5], 0.07);
      b.beam([s * 1.16, 0.88, -2.2], [s * 1.16, 0.88, 1.5], 0.07);
      for (const z of [2.35, 3.45]) wheel(b, s * 1.03, z, r, 0.42, s, seed);
    }
    black();
    b.box(0, 4.5, 2.3, 0.12, 0.45, 0.6, true, true);
    mirror(1.34, 1.75, -4.42, 0.5);
    grille(0.7, 0.9, 1.25);
    const E = 4.58;
    for (const s of [-1, 1]) {
      const x = s * 0.86;
      b.use(MAT.LAMP, 0, 1, 200);
      b.quad([x + 0.16, 0.72, F], [x - 0.16, 0.72, F], [x - 0.16, 0.88, F], [x + 0.16, 0.88, F]);
      b.use(MAT.LAMP, 24, 1, 60);
      b.quad([x - 0.2, 0.72, E], [x + 0.2, 0.72, E], [x + 0.2, 0.86, E], [x - 0.2, 0.86, E]);
    }
  }
}
