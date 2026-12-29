import { roadCar } from './cars';
import { MAT, MeshBuf } from './mesh';
import { hyp, hyp3 } from '../core/math';
import type { V3 } from '../core/math';

/** Reusable man-made objects, described in local metres (x right, z down the map, y up). */
type P2 = number[];
export const rot = (p: P2[], a: number): P2[] => {
  const c = Math.cos(a),
    s = Math.sin(a);
  return p.map(([x, z]) => [x * c - z * s, x * s + z * c]);
};
export const rectPts = (cx: number, cz: number, w: number, d: number): P2[] => [
  [cx - w / 2, cz - d / 2],
  [cx + w / 2, cz - d / 2],
  [cx + w / 2, cz + d / 2],
  [cx - w / 2, cz + d / 2],
];
export const ellipse = (cx: number, cz: number, a: number, b: number, n = 24): P2[] =>
  Array.from({ length: n }, (_, i) => {
    const t = (i / n) * 2 * Math.PI;
    return [cx + a * Math.cos(t), cz + b * Math.sin(t)];
  });

/** Upstand around a flat roof, given its outline in map order: outer face, inner face and coping. */
export function parapet(b: MeshBuf, pts: P2[], y0: number, y1: number, t = 0.3, foot = y0) {
  const n = pts.length,
    N = pts.map((p, i) => {
      const q = pts[(i + 1) % n],
        x = q[0] - p[0],
        z = q[1] - p[1],
        l = hyp(x, z) || 1;
      return [z / l, -x / l];
    });
  const I = pts.map((p, i) => {
    const a = N[(i + n - 1) % n],
      c = N[i],
      k = t / Math.max(0.35, 1 + a[0] * c[0] + a[1] * c[1]);
    return [p[0] - (a[0] + c[0]) * k, p[1] - (a[1] + c[1]) * k];
  });
  b.prism(pts, y0, y1);
  b.more(() => {
    b.prism([...I].reverse(), foot, y1);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      b.quad([pts[i][0], y1, pts[i][1]], [I[i][0], y1, I[i][1]], [I[j][0], y1, I[j][1]], [pts[j][0], y1, pts[j][1]]);
    }
  });
}
/** Body of revolution along local -z (nose first): rows of [distance from nose, radius x, radius y, centre height]. */
export function fuselage(b: MeshBuf, rows: number[][], z0: number, seg = 14) {
  const R: number[] = [];
  rows.forEach((r, i) => {
    R.push(b.nv);
    const q = rows[Math.min(rows.length - 1, i + 1)],
      p = rows[Math.max(0, i - 1)],
      sl = (q[1] - p[1]) / Math.max(0.01, q[0] - p[0]);
    for (let k = 0; k <= seg; k++) {
      const t = (k / seg) * 2 * Math.PI,
        c = Math.sin(t),
        s = Math.cos(t),
        l = hyp(1, sl);
      b.v(c * r[1], r[3] + s * r[2], z0 + r[0], c / l, s / l, -sl / l, (k / seg) * 2 * Math.PI * 2, r[0]);
    }
  });
  for (let i = 1; i < rows.length; i++)
    for (let k = 0; k < seg; k++) {
      const a = R[i - 1] + k,
        c = R[i] + k;
      b.tri(a, c + 1, a + 1);
      b.tri(a, c, c + 1);
    }
}
/** Tapered wing panel from a root to a tip section: each [x, y, zLeading, chord, thickness]. */
export function panel(b: MeshBuf, r: number[], t: number[]) {
  const S = (q: number[], z: number, y: number) => [q[0], q[1] + y * q[4], q[2] + z * q[3]],
    prof = [
      [0, 0],
      [0.12, 0.42],
      [0.4, 0.5],
      [1, 0.03],
    ],
    low = [
      [0, 0],
      [0.12, -0.36],
      [0.4, -0.42],
      [1, -0.03],
    ],
    f = t[0] < r[0] || (t[0] === r[0] && t[1] < r[1]);
  for (const [pr, up] of [
    [prof, true],
    [low, false],
  ] as const)
    for (let i = 1; i < pr.length; i++) {
      const a = S(r, pr[i - 1][0], pr[i - 1][1]),
        c = S(r, pr[i][0], pr[i][1]),
        d = S(t, pr[i][0], pr[i][1]),
        e = S(t, pr[i - 1][0], pr[i - 1][1]);
      if (up !== f) b.quad(c, d, e, a);
      else b.quad(a, e, d, c);
    }
}
/** Cockpit glazing: three panes a side that follow the curve of the nose between two heights. */
export function windscreen(b: MeshBuf, rows: number[][], z0: number, y0: number, y1: number, n: number) {
  const end = rows.find((r) => r[0] > 6)![0];
  const on = (t: number, y: number, o: number): number[] => {
    let lo = 0,
      hi = end,
      q = rows[0];
    for (let i = 0; i < 18; i++) {
      const m = (lo + hi) / 2;
      let j = 1;
      while (rows[j][0] < m) j++;
      const f = (m - rows[j - 1][0]) / (rows[j][0] - rows[j - 1][0]);
      q = rows[j].map((v, c) => rows[j - 1][c] + (v - rows[j - 1][c]) * f);
      if (q[3] + q[2] * Math.cos(t) < y) lo = m;
      else hi = m;
    }
    return [(q[1] + o) * Math.sin(t), q[3] + (q[2] + o) * Math.cos(t), z0 + q[0] - o * 0.6];
  };
  b.use(MAT.GLASS, 30, 3);
  for (const s of [-1, 1])
    for (const [t0, t1, top] of [
      [0.03, 0.5, 1],
      [0.56, 0.86, 0.94],
      [0.91, 1.1, 0.8],
    ])
      for (let i = 0; i < n; i++)
        for (let j = 0; j < n; j++) {
          const T = (k: number) => s * (t0 + ((t1 - t0) * k) / n),
            Y = (k: number) => y0 + ((y1 - y0) * top * k) / n,
            o = 0.035,
            A = on(T(i), Y(j), o),
            B = on(T(i + 1), Y(j), o),
            C = on(T(i + 1), Y(j + 1), o),
            D = on(T(i), Y(j + 1), o);
          if (s > 0) b.quad(B, A, D, C);
          else b.quad(A, B, C, D);
        }
}
/** Narrow- or wide-body jet standing on its gear, nose towards local -z. Level 2 is a shape of some 80 triangles for distances beyond 2 km. */
export function airliner(
  b: MeshBuf,
  x: number,
  y: number,
  z: number,
  hdg: number,
  k: number,
  livery: number,
  lod = 0,
  /** overall grey, without cabin windows */
  tanker = false,
) {
  b.frame(x, y, z, hdg);
  const L = 37.6 * k,
    r = 1.98 * (k > 1.2 ? 1.12 * k * 0.93 : 1),
    H = 3.6 * k,
    seg = lod ? 8 : 16,
    z0 = -L * 0.45;
  const rows = [
    [0, 0.05, 0.05, H - 0.45],
    [0.5, 0.62, 0.55, H - 0.4],
    [1.6, 1.22, 1.15, H - 0.25],
    [3.2, 1.72, 1.68, H - 0.08],
    [5.2, r, r, H],
    [L * 0.62, r, r, H],
    [L * 0.76, r * 0.86, r * 0.84, H + 0.28],
    [L * 0.9, r * 0.46, r * 0.5, H + 0.95],
    [L, 0.22, 0.3, H + 1.35],
  ];
  b.use(MAT.GLOSS, tanker ? 29 : 0, 11);
  if (lod > 1) {
    const wx = 17.0 * k,
      wz = z0 + L * 0.34,
      both = (p: number[][]) => {
        b.quad(p[0], p[1], p[2], p[3]);
        b.quad(p[3], p[2], p[1], p[0]);
      },
      wing = (s: number, r: number[], t: number[]) =>
        both([
          [s * r[0], r[1], r[2]],
          [s * r[0], r[1], r[2] + r[3]],
          [s * t[0], t[1], t[2] + t[3]],
          [s * t[0], t[1], t[2]],
        ]);
    fuselage(b, [rows[0], rows[4], rows[5], rows[8]], z0, 6);
    b.use(MAT.GLOSS, tanker ? 29 : 31, 9);
    for (const s of [-1, 1]) {
      wing(s, [r * 0.6, H - r * 0.5, wz, 7.4 * k], [wx, H + 1.0, wz + 9.0 * k, 1.55 * k]);
      wing(s, [0.2, H + 1.1, z0 + L * 0.87, 4.0 * k], [6.2 * k, H + 1.6, z0 + L * 0.955, 1.5 * k]);
    }
    b.use(MAT.GLOSS, livery, 9);
    both([
      [0, H + 1.3, z0 + L * 0.83],
      [0, H + 1.6, z0 + L * 0.985],
      [0, H + 7.9 * Math.sqrt(k), z0 + L * 1.015],
      [0, H + 7.9 * Math.sqrt(k), z0 + L * 0.955],
    ]);
    for (const s of [-1, 1])
      b.box(s * wx * 0.345, wz + 2.6 * k, 1.9 * k, 4.4 * k, H - r * 0.62 - 2.1 * k, H - r * 0.62 - 0.2 * k, true, true);
    return;
  }
  fuselage(b, rows, z0, seg);
  windscreen(b, rows, z0, H + 0.34, H + 0.94, lod ? 1 : 2);
  // cabin windows as a dark band of small panes
  b.use(MAT.GLASS, 30, 3);
  for (const s of [-1, 1]) {
    const n = lod || tanker ? 0 : Math.floor((L * 0.62) / 1.05);
    for (let i = 0; i < n; i++) {
      const zz = z0 + 6 + i * 1.05,
        xx = s * (r * 0.985 + 0.012),
        a = [xx, H + 0.32, zz],
        c = [s * (r * 0.955 + 0.012), H + 0.62, zz + 0.34 * s],
        d = [a[0], a[1], zz + 0.34 * s];
      b.quad(s > 0 ? d : d, a, [c[0], c[1], zz], c);
    }
  }
  // tanker: refuelling boom under the tail, cargo door and dark walkway lines
  if (tanker) {
    b.use(MAT.STEEL, 31, 5);
    b.beam([0, H - r * 0.62, z0 + L * 0.7], [0, H + 0.12, z0 + L * 0.985], 0.34);
    for (const s of [-1, 1]) b.beam([0, H - 0.02, z0 + L * 0.955], [s * 1.0, H + 0.5, z0 + L * 0.975], 0.1, 0.5);
    if (!lod) {
      b.use(MAT.STEEL, 7, 5);
      for (const e of [3.0, 6.4])
        b.beam([-r - 0.004, H - 0.7, z0 + e + 3], [-r - 0.004, H + 0.9, z0 + e + 3], 0.03, 0.05);
    }
  }
  b.use(MAT.GLOSS, tanker ? 29 : 31, 9);
  const wx = 17.0 * k,
    wz = z0 + L * 0.34;
  for (const s of [-1, 1]) {
    panel(b, [s * r * 0.6, H - r * 0.62, wz, 7.4 * k, 1.0], [s * wx * 0.36, H - r * 0.35, wz + 3.4 * k, 4.4 * k, 0.55]);
    panel(
      b,
      [s * wx * 0.36, H - r * 0.35, wz + 3.4 * k, 4.4 * k, 0.55],
      [s * wx, H + 1.0, wz + 9.0 * k, 1.55 * k, 0.2],
    );
    panel(b, [s * wx, H + 1.0, wz + 9.0 * k, 1.5 * k, 0.16], [s * (wx + 0.35), H + 3.1, wz + 10.4 * k, 0.6 * k, 0.1]);
    panel(b, [s * 0.4, H + 1.0, z0 + L * 0.87, 4.0 * k, 0.4], [s * 6.2 * k, H + 1.6, z0 + L * 0.955, 1.5 * k, 0.15]);
  }
  b.use(MAT.GLOSS, livery, 9);
  for (const s of [-1, 1]) {
    const A = [s * 0.17, H + 1.3, z0 + L * 0.83],
      B = [s * 0.17, H + 1.6, z0 + L * 0.985],
      C = [s * 0.06, H + 7.9 * Math.sqrt(k), z0 + L * 1.015],
      D = [s * 0.06, H + 7.9 * Math.sqrt(k), z0 + L * 0.955];
    if (s > 0) {
      b.quad(B, A, D, C);
      const m = (p: number[]) => [-p[0], p[1], p[2]];
      b.quad(A, m(A), m(D), D);
      b.quad(m(B), B, C, m(C));
      b.quad(D, m(D), m(C), C);
    } else b.quad(A, B, C, D);
  }
  for (const s of [-1, 1]) {
    const ex = s * wx * 0.345,
      ez = wz + 0.4 * k,
      ey = H - r * 0.62 - 1.15 * k;
    b.frame(x, y, z, hdg);
    b.use(MAT.GLOSS, livery, 9);
    shiftFuse(
      b,
      ex,
      ey,
      [
        [0, 0.98, 0.98, 0],
        [0.35, 1.12, 1.12, 0],
        [2.0, 1.16, 1.16, 0],
        [3.4, 0.92, 0.92, 0],
        [4.6, 0.5, 0.5, 0],
      ].map((q) => q.map((v, i) => (i === 3 ? v : v * k))),
      ez,
      lod ? 6 : 12,
    );
    b.use(MAT.GLOSS, 30, 2);
    const disc = b.nv;
    b.v(ex, ey, ez + 0.25, 0, 0, -1, 0, 0);
    for (let i = 0; i <= 10; i++) {
      const t = (i / 10) * 2 * Math.PI;
      b.v(ex + Math.cos(t) * 0.97 * k, ey + Math.sin(t) * 0.97 * k, ez + 0.25, 0, 0, -1, 0, 0);
    }
    for (let i = 0; i < 10; i++) b.tri(disc, disc + 2 + i, disc + 1 + i);
    b.use(MAT.GLOSS, 31, 1);
    b.box(ex, ez + 2.4 * k, 0.3, 3.0 * k, ey + 0.9 * k, H - r * 0.3);
  }
  for (const [gx, gz] of [
    [0, z0 + 5.1],
    [-3.8 * Math.sqrt(k), wz + 6.6 * k],
    [3.8 * Math.sqrt(k), wz + 6.6 * k],
  ]) {
    b.use(MAT.STEEL, 31, 1);
    b.box(gx, gz, 0.22, 0.22, 0.5, H - r * 0.6, false);
    b.use(MAT.STEEL, 7, 1);
    for (const o of [-0.42, 0.42]) wheel(b, gx + o, 0.55, gz, 0.55, 0.32);
  }
}
/** The same around any axis: rows of [distance, radius x, radius y, unused]. */
export function shiftFuse(b: MeshBuf, x: number, y: number, rows: number[][], z0: number, seg: number) {
  const R: number[] = [];
  rows.forEach((r, i) => {
    R.push(b.nv);
    const q = rows[Math.min(rows.length - 1, i + 1)],
      p = rows[Math.max(0, i - 1)],
      sl = (q[1] - p[1]) / Math.max(0.01, q[0] - p[0]),
      l = hyp(1, sl);
    for (let k = 0; k <= seg; k++) {
      const t = (k / seg) * 2 * Math.PI,
        c = Math.sin(t),
        s = Math.cos(t);
      b.v(x + c * r[1], y + s * r[2], z0 + r[0], c / l, s / l, -sl / l, k, r[0]);
    }
  });
  for (let i = 1; i < rows.length; i++)
    for (let k = 0; k < seg; k++) {
      const a = R[i - 1] + k,
        c = R[i] + k;
      b.tri(a, c + 1, a + 1);
      b.tri(a, c, c + 1);
    }
}
/** Wheel with its axle along local x. */
export function wheel(b: MeshBuf, x: number, y: number, z: number, r: number, w: number, seg = 10) {
  for (let i = 0; i < seg; i++) {
    const a = (i / seg) * 2 * Math.PI,
      c = ((i + 1) / seg) * 2 * Math.PI,
      A = [Math.cos(a) * r, Math.sin(a) * r],
      B = [Math.cos(c) * r, Math.sin(c) * r];
    b.quad(
      [x - w / 2, y + A[1], z + A[0]],
      [x + w / 2, y + A[1], z + A[0]],
      [x + w / 2, y + B[1], z + B[0]],
      [x - w / 2, y + B[1], z + B[0]],
    );
  }
  for (const s of [-1, 1]) {
    const f = b.nv;
    b.v(x + (s * w) / 2, y, z, s, 0, 0, 0, 0);
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * 2 * Math.PI;
      b.v(x + (s * w) / 2, y + Math.sin(a) * r, z + Math.cos(a) * r, s, 0, 0, 0, 0);
    }
    for (let i = 0; i < seg; i++)
      if (s > 0) b.tri(f, f + 2 + i, f + 1 + i);
      else b.tri(f, f + 1 + i, f + 2 + i);
  }
}
/** Lofted vehicle body: side profile rows [z, bottom, top, half width low, half width high], front at the first row. */
export function loft(b: MeshBuf, rows: number[][]) {
  const S = (r: number[]) => [
    [-r[3], r[1]],
    [-r[3], r[1] + (r[2] - r[1]) * 0.55],
    [-r[4], r[2]],
    [r[4], r[2]],
    [r[3], r[1] + (r[2] - r[1]) * 0.55],
    [r[3], r[1]],
  ];
  for (let i = 1; i < rows.length; i++) {
    const A = S(rows[i - 1]),
      B = S(rows[i]);
    for (let k = 0; k < 5; k++)
      b.quad(
        [A[k][0], A[k][1], rows[i - 1][0]],
        [B[k][0], B[k][1], rows[i][0]],
        [B[k + 1][0], B[k + 1][1], rows[i][0]],
        [A[k + 1][0], A[k + 1][1], rows[i - 1][0]],
      );
  }
  for (const [r, f] of [
    [rows[0], true],
    [rows[rows.length - 1], false],
  ] as const) {
    const s = S(r);
    if (f) {
      b.quad([s[5][0], s[5][1], r[0]], [s[0][0], s[0][1], r[0]], [s[1][0], s[1][1], r[0]], [s[4][0], s[4][1], r[0]]);
      b.quad([s[4][0], s[4][1], r[0]], [s[1][0], s[1][1], r[0]], [s[2][0], s[2][1], r[0]], [s[3][0], s[3][1], r[0]]);
    } else {
      b.quad([s[0][0], s[0][1], r[0]], [s[5][0], s[5][1], r[0]], [s[4][0], s[4][1], r[0]], [s[1][0], s[1][1], r[0]]);
      b.quad([s[1][0], s[1][1], r[0]], [s[4][0], s[4][1], r[0]], [s[3][0], s[3][1], r[0]], [s[2][0], s[2][1], r[0]]);
    }
  }
}
export type Vehicle = 'car' | 'suv' | 'pickup' | 'van' | 'fuel' | 'tug' | 'bus' | 'truck' | 'fire';
/** Disc facing local +x or -x: wheel hubs. */
export function disc(b: MeshBuf, x: number, y: number, z: number, r: number, s: number, seg: number) {
  const f = b.nv;
  b.v(x, y, z, s, 0, 0, 0, 0);
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * 2 * Math.PI;
    b.v(x, y + Math.sin(a) * r, z + Math.cos(a) * r, s, 0, 0, 0, 0);
  }
  for (let i = 0; i < seg; i++)
    if (s > 0) b.tri(f, f + 2 + i, f + 1 + i);
    else b.tri(f, f + 1 + i, f + 2 + i);
}
/** Tube of radius `r` along a smooth curve through the points given. */
export function cable(b: MeshBuf, P: number[][], r: number, steps = 4, seg = 5) {
  const Q = [P[0]];
  for (let i = 1; i < P.length; i++) {
    const [a, c, d, e] = [P[Math.max(0, i - 2)], P[i - 1], P[i], P[Math.min(P.length - 1, i + 1)]];
    for (let k = 1; k <= steps; k++) {
      const u = k / steps;
      Q.push(
        [0, 1, 2].map(
          (j) =>
            c[j] +
            0.5 *
              u *
              (d[j] - a[j] + u * (2 * a[j] - 5 * c[j] + 4 * d[j] - e[j] + u * (3 * (c[j] - d[j]) + e[j] - a[j]))),
        ),
      );
    }
  }
  let n = [0, 1, 0],
    first = 0;
  Q.forEach((q, i) => {
    // the frame is carried along without twisting
    const A = Q[Math.max(0, i - 1)],
      B = Q[Math.min(Q.length - 1, i + 1)],
      l = hyp3(B[0] - A[0], B[1] - A[1], B[2] - A[2]) || 1,
      t = [0, 1, 2].map((k) => (B[k] - A[k]) / l);
    if (!i && Math.abs(t[1]) > 0.9) n = [1, 0, 0];
    const d = n[0] * t[0] + n[1] * t[1] + n[2] * t[2],
      m = [0, 1, 2].map((k) => n[k] - d * t[k]),
      w = hyp3(m[0], m[1], m[2]) || 1;
    n = m.map((x) => x / w);
    const s = [t[1] * n[2] - t[2] * n[1], t[2] * n[0] - t[0] * n[2], t[0] * n[1] - t[1] * n[0]],
      ring = b.nv;
    for (let k = 0; k <= seg; k++) {
      const a = (k / seg) * 2 * Math.PI,
        c = Math.cos(a),
        e = Math.sin(a),
        N = [0, 1, 2].map((j) => n[j] * c + s[j] * e);
      b.v(q[0] + N[0] * r, q[1] + N[1] * r, q[2] + N[2] * r, N[0], N[1], N[2], k * 0.05, i * 0.3);
    }
    if (i)
      for (let k = 0; k < seg; k++) {
        b.tri(first + k, first + k + 1, ring + k + 1);
        b.tri(first + k, ring + k + 1, ring + k);
      }
    first = ring;
  });
}
/** Towed ground power unit: louvred housing on four wheels, control panel, exhaust, tow bar and a cable that lies on the ground and hangs from the `plug` in an aircraft. */
export function powerCart(
  b: MeshBuf,
  x: number,
  y: number,
  z: number,
  hdg: number,
  col: number,
  seed: number,
  plug?: V3,
) {
  b.frame(x, y, z, hdg);
  b.use(MAT.GLOSS, col, seed);
  loft(b, [
    [-1.32, 0.44, 1.18, 0.66, 0.6],
    [-1.22, 0.4, 1.34, 0.74, 0.68],
    [1.22, 0.4, 1.34, 0.74, 0.68],
    [1.32, 0.44, 1.18, 0.66, 0.6],
  ]);
  b.flat(-0.68, -1.22, 0.68, 1.22, 1.342);
  b.use(MAT.STEEL, 30, seed);
  for (const s of [-1, 1])
    for (const [a, c] of [
      [-1.05, -0.15],
      [0.15, 1.05],
    ])
      for (let i = 0; i < 6; i++) {
        const h = 0.62 + i * 0.105,
          u = (q: number) => 0.74 - ((q - 0.918) / 0.422) * 0.06 * (q > 0.918 ? 1 : 0) + 0.012;
        b.beam([s * u(h), h, a], [s * u(h), h, c], 0.014, 0.05);
      }
  b.box(0, -0.35, 0.95, 0.9, 1.34, 1.42, true);
  b.cyl(0.36, 0.72, 0.06, 0.06, 1.34, 1.72, 8);
  b.use(MAT.STEEL, 31, seed);
  b.cyl(-0.3, 0.75, 0.13, 0.13, 1.34, 1.38, 12);
  for (const e of [-0.9, 0.9]) b.beam([-0.5, 1.45, e], [0.5, 1.45, e], 0.035);
  b.use(MAT.GLASS, 30, seed);
  b.quad([0.36, 0.78, -1.292], [-0.36, 0.78, -1.292], [-0.34, 1.1, -1.29], [0.34, 1.1, -1.29]);
  for (const e of [-0.85, 0.85])
    for (const s of [-1, 1]) {
      b.use(MAT.CONCRETE, 30, seed);
      wheel(b, s * 0.68, 0.25, e, 0.25, 0.17, 14);
      b.use(MAT.STEEL, 31, seed);
      disc(b, s * 0.785, 0.25, e, 0.12, s, 10);
    }
  b.use(MAT.STEEL, 28, seed);
  for (const s of [-1, 1]) b.beam([s * 0.42, 0.42, 1.3], [0, 0.34, 2.1], 0.05);
  b.beam([0, 0.34, 2.1], [0, 0.34, 2.45], 0.06);
  if (!plug) return;
  const c = Math.cos(hdg),
    s = Math.sin(hdg),
    O = (f: number, h: number) => [x + 0.3 * c + (1.28 + f) * s, y + h, z + 0.3 * s - (1.28 + f) * c],
    [px, py, pz] = plug,
    A = O(0.75, 0.035),
    l = hyp(A[0] - px, A[2] - pz) || 1,
    ux = (A[0] - px) / l,
    uz = (A[2] - pz) / l,
    G = (f: number, h: number, side = 0) => [px + ux * f - uz * side, y + h, pz + uz * f + ux * side];
  b.frame(0, 0, 0, 0);
  b.use(MAT.CONCRETE, 30, seed);
  cable(
    b,
    [
      O(0, 0.62),
      O(0.3, 0.5),
      O(0.55, 0.16),
      A,
      G(l * 0.68, 0.035, 0.4),
      G(l * 0.38, 0.035, -0.3),
      G(0.5, 0.035),
      G(0.14, 0.2),
      G(0.01, 0.62),
      [px, py, pz],
    ],
    0.032,
  );
  b.use(MAT.STEEL, 28, seed);
  b.beam([px, py, pz], [px, py - 0.22, pz], 0.09);
}
/** Names in the sign atlas (tools/city/signs.py). */
export const NAME = {
  SHOPS: 39,
  MARKET: 39,
  HOTELS: 40,
  HOTEL_N: 15,
  OFFICES: 55,
  OFFICE_N: 5,
  ARENA: 60,
  STADIUM: 61,
  AIRPORT: 62,
  PORT: 63,
} as const;
/**
 * A name on a board: centre x, z of its face, outward normal, height of the lower edge, width and height, name, colour.
 * Style 0 white and 1 coloured letters on a dark board, 2 white and 3 dark letters on a lit box in the colour given.
 */
export function board(
  b: MeshBuf,
  x: number,
  z: number,
  nx: number,
  nz: number,
  y: number,
  w: number,
  h: number,
  name: number,
  col: number,
  style: number,
  back = true,
) {
  const rx = (nz * w) / 2,
    rz = (-nx * w) / 2;
  b.use(MAT.SIGN, col, Math.min(255, Math.max(1, Math.round(h * 10))), name + 64 * style);
  b.quad([x - rx, y, z - rz], [x + rx, y, z + rz], [x + rx, y + h, z + rz], [x - rx, y + h, z - rz], 128 - w / 2, 0);
  if (back) {
    b.use(MAT.STEEL, 7, 1);
    const t = 0.35,
      X = x - nx * t,
      Z = z - nz * t,
      P = (s: number, q: number, u: number) => [
        q ? X + rx * s : x + rx * s,
        u ? y + h : y,
        q ? Z + rz * s : z + rz * s,
      ];
    b.quad(P(1, 0, 0), P(1, 1, 0), P(1, 1, 1), P(1, 0, 1));
    b.quad(P(-1, 1, 0), P(-1, 0, 0), P(-1, 0, 1), P(-1, 1, 1));
    b.quad(P(-1, 0, 1), P(1, 0, 1), P(1, 1, 1), P(-1, 1, 1));
    b.quad(P(1, 1, 0), P(-1, 1, 0), P(-1, 1, 1), P(1, 1, 1));
  }
}
/** Road and ramp vehicles, front towards local -z: light shapes for the middle distance, or `fine` ones that one can walk up to. */
export function vehicle(
  b: MeshBuf,
  k: Vehicle,
  x: number,
  y: number,
  z: number,
  hdg: number,
  col: number,
  seed = 0,
  fine = false,
) {
  b.frame(x, y, z, hdg);
  if (fine && k !== 'fuel' && k !== 'tug' && k !== 'fire') {
    roadCar(b, k, col, seed);
    return;
  }
  const body = () => b.use(MAT.GLOSS, col, seed),
    gl = () => b.use(MAT.GLASS, 30, seed),
    blk = () => b.use(MAT.STEEL, 30, seed),
    W = (zs: number[], hw: number, r: number, w = 0.24, side = 0) => {
      if (fine && side) hw = side + 0.05 - w / 2;
      for (const q of zs)
        for (const s of [-1, 1]) {
          b.use(MAT.CONCRETE, 30, seed);
          wheel(b, s * (fine ? hw : hw + 0.03), r, q, r, w, fine ? 16 : 8);
          if (!fine) {
            b.use(MAT.STEEL, 31, seed);
            disc(b, s * (hw + 0.062 + w / 2), r, q, r * 0.6, s, 6);
            continue;
          } // clear of the tyre by more than the 1/64 m positions are rounded to
          b.use(MAT.STEEL, 31, seed);
          disc(b, s * (hw + w / 2 + 0.018), r, q, r * 0.58, s, 12);
          b.use(MAT.STEEL, 7, seed);
          disc(b, s * (hw + w / 2 + 0.036), r, q, r * 0.17, s, 8);
          if (side) {
            b.use(MAT.CONCRETE, 30, seed);
            b.ao = 0.3;
            const x = s * (side + 0.02),
              R = r * 1.22,
              y0 = r * 0.98,
              P = (i: number) => {
                const a = (i / 12) * Math.PI;
                return [x, y0 + Math.sin(a) * R, q + Math.cos(a) * R];
              };
            for (let i = 0; i < 12; i += 2)
              if (s > 0) b.quad([x, y0, q], P(i + 2), P(i + 1), P(i));
              else b.quad([x, y0, q], P(i), P(i + 1), P(i + 2));
            b.ao = 1;
          } // dark wheel arch
        }
    };
  if (k === 'pickup') {
    body();
    loft(b, [
      [-2.9, 0.42, 0.8, 0.88, 0.82],
      [-2.74, 0.36, 1.03, 0.97, 0.89],
      [-1.45, 0.34, 1.13, 1.0, 0.93],
      [0.98, 0.34, 1.13, 1.0, 0.95],
    ]);
    loft(b, [
      [0.98, 0.34, 0.72, 0.99, 0.98],
      [2.9, 0.38, 0.72, 0.97, 0.96],
    ]);
    for (const s of [-1, 1]) b.box(s * 0.925, 1.93, 0.09, 1.92, 0.7, 1.13, true);
    b.box(0, 2.84, 1.8, 0.1, 0.5, 1.12, true);
    gl();
    loft(b, [
      [-1.5, 1.08, 1.13, 0.9, 0.88],
      [-0.76, 1.08, 1.76, 0.92, 0.73],
      [0.66, 1.08, 1.78, 0.92, 0.73],
      [0.98, 1.08, 1.16, 0.9, 0.86],
    ]);
    body();
    loft(b, [
      [-0.8, 1.74, 1.79, 0.75, 0.7],
      [0.7, 1.76, 1.81, 0.75, 0.7],
    ]);
    for (const s of [-1, 1]) {
      b.beam([s * 0.9, 1.12, -1.46], [s * 0.735, 1.76, -0.78], 0.07);
      b.beam([s * 0.925, 1.12, -0.05], [s * 0.735, 1.77, -0.05], 0.09);
      b.beam([s * 0.91, 1.12, 0.94], [s * 0.735, 1.78, 0.68], 0.12);
    }
    blk();
    b.box(0, -2.93, 1.7, 0.14, 0.4, 0.6, true);
    b.box(0, 2.95, 1.7, 0.12, 0.42, 0.58, true);
    b.quad([0.55, 0.62, -2.905], [-0.55, 0.62, -2.905], [-0.55, 0.8, -2.885], [0.55, 0.8, -2.885]);
    W([-1.85, 1.85], 0.88, 0.4, 0.26, 0.995);
  } else if (k === 'car' || k === 'suv') {
    const h = k === 'car' ? 1.42 : 1.78,
      t = k === 'car' ? 0.92 : 1.12;
    body();
    loft(b, [
      [-2.25, 0.35, 0.68, 0.8, 0.72],
      [-2.05, 0.25, 0.78, 0.9, 0.84],
      [-0.95, 0.22, t, 0.92, 0.86],
      [1.55, 0.22, t + 0.02, 0.92, 0.86],
      [2.2, 0.32, t - 0.06, 0.86, 0.8],
    ]);
    const e = k === 'suv' ? 2.05 : 1.75;
    gl();
    loft(b, [
      [-1.05, t - 0.05, t, 0.8, 0.78],
      [-0.35, t - 0.05, h - 0.02, 0.8, 0.66],
      [e - 0.7, t - 0.05, h, 0.8, 0.66],
      [e, t - 0.05, t + (k === 'suv' ? 0.4 : 0.02), 0.8, 0.7],
    ]);
    body();
    b.flat(-0.64, -0.3, 0.64, e - 0.75, h + 0.015);
    W([-1.4, 1.38], 0.8, 0.33, 0.24, 0.92);
  } else if (k === 'van' || k === 'bus') {
    const L = k === 'bus' ? 11.8 : 5.6,
      h = k === 'bus' ? 3.1 : 2.3;
    body();
    loft(b, [
      [-L / 2, 0.4, h * 0.5, 0.95, 0.9],
      [-L / 2 + 0.7, 0.35, h - 0.05, 1.1, 0.98],
      [L / 2, 0.38, h, 1.1, 0.98],
    ]);
    gl();
    b.quad(
      [1.0, h * 0.52, -L / 2 + 0.03],
      [-1.0, h * 0.52, -L / 2 + 0.03],
      [-0.92, h * 0.88, -L / 2 + 0.56],
      [0.92, h * 0.88, -L / 2 + 0.56],
    );
    for (const s of [-1, 1]) {
      const zz = [-L / 2 + 0.9, k === 'bus' ? L / 2 - 0.5 : -L / 2 + 2.1],
        a = [s * 1.075, h * 0.52, zz[s > 0 ? 1 : 0]],
        c = [s * 1.075, h * 0.52, zz[s > 0 ? 0 : 1]];
      b.quad(a, c, [s * 1.03, h * 0.86, c[2]], [s * 1.03, h * 0.86, a[2]]);
    }
    W([-L / 2 + 1.3, L / 2 - 1.5], 0.95, 0.42, 0.28, 1.1);
  } else if (k === 'tug') {
    // low tractor with an open cab: bonnet in front, ballast deck behind
    body();
    loft(b, [
      [-1.82, 0.42, 0.86, 0.78, 0.72],
      [-1.68, 0.36, 1.02, 0.86, 0.78],
      [-0.42, 0.34, 1.1, 0.88, 0.82],
      [-0.4, 0.34, 0.74, 0.88, 0.86],
      [0.92, 0.34, 0.74, 0.88, 0.86],
      [0.94, 0.34, 0.98, 0.88, 0.86],
      [1.82, 0.4, 0.96, 0.86, 0.84],
    ]);
    blk();
    b.box(0, -1.86, 1.72, 0.12, 0.4, 0.66, true);
    b.box(0, 1.88, 1.72, 0.12, 0.4, 0.66, true);
    for (let i = 0; i < 5; i++)
      b.beam([-0.5, 0.62 + i * 0.07, -1.8 + i * 0.02], [0.5, 0.62 + i * 0.07, -1.8 + i * 0.02], 0.02, 0.03);
    for (const s of [-0.42, 0.42]) {
      b.box(s, 0.42, 0.52, 0.5, 0.74, 1.0, true);
      b.box(s, 0.72, 0.52, 0.12, 1.0, 1.5, true);
    }
    b.beam([-0.42, 0.98, -0.34], [-0.42, 1.24, 0.02], 0.04);
    b.beam([-0.58, 1.25, 0.03], [-0.26, 1.25, 0.03], 0.05);
    b.use(MAT.STEEL, col, seed);
    for (const s of [-1, 1]) {
      b.beam([s * 0.8, 1.08, -0.44], [s * 0.74, 1.94, -0.22], 0.06);
      b.beam([s * 0.8, 0.96, 0.96], [s * 0.74, 1.94, 0.86], 0.06);
    }
    body();
    b.box(0, 0.32, 1.62, 1.3, 1.93, 2.0, true, true);
    gl();
    b.quad([0.74, 1.12, -0.42], [-0.74, 1.12, -0.42], [-0.7, 1.88, -0.24], [0.7, 1.88, -0.24]);
    b.use(MAT.GLOSS, 27, seed);
    b.cyl(0.5, 0.4, 0.08, 0.07, 2.0, 2.14, 10);
    b.use(MAT.GLOSS, 0, seed);
    for (const s of [-0.56, 0.56]) b.box(s, -1.8, 0.2, 0.05, 0.72, 0.86, true);
    W([-1.12, 1.18], 0.8, 0.36, 0.28, 0.875);
  } else {
    // fuel bowser, box truck, fire engine
    const L = k === 'fire' ? 10.5 : 9.2;
    body();
    loft(b, [
      [-L / 2, 0.55, 1.5, 1.16, 1.12],
      [-L / 2 + 0.35, 0.5, 2.75, 1.22, 1.08],
      [-L / 2 + 2.1, 0.5, 2.8, 1.22, 1.08],
    ]);
    gl();
    b.quad(
      [1.05, 1.6, -L / 2 + 0.0],
      [-1.05, 1.6, -L / 2 + 0.0],
      [-0.98, 2.45, -L / 2 + 0.24],
      [0.98, 2.45, -L / 2 + 0.24],
    );
    blk();
    b.box(0, 0.6, 1.0, L - 1.2, 0.55, 0.85);
    if (k === 'fuel') {
      b.use(MAT.GLOSS, 0, seed);
      fuselage(
        b,
        [
          [-0.03, 0.04, 0.03, 1.85],
          [0, 0.75, 0.6, 1.85],
          [0.15, 1.12, 0.92, 1.85],
          [L - 2.9, 1.12, 0.92, 1.85],
          [L - 2.7, 0.75, 0.6, 1.85],
          [L - 2.67, 0.04, 0.03, 1.85],
        ],
        -L / 2 + 2.4,
        fine ? 20 : 12,
      );
    } else {
      body();
      b.box(0, 1.15, 2.4, L - 2.5, 0.9, k === 'fire' ? 3.0 : 3.6);
      b.use(MAT.STEEL, 31, seed);
      if (k === 'fire') {
        b.box(0, 0.6, 0.9, L - 3, 3.0, 3.25);
      }
    }
    W([-L / 2 + 1.25, L / 2 - 2.6, L / 2 - 1.3], 1.05, 0.52, 0.34);
  }
}
/** Steel lattice between two points: four legs with diagonal bracing. */
export function lattice(b: MeshBuf, a: number[], c: number[], w0: number, w1: number, bays: number, t = 0.18) {
  const L = [c[0] - a[0], c[1] - a[1], c[2] - a[2]],
    horiz = Math.abs(L[1]) < hyp(L[0], L[2]),
    ux = horiz ? [0, 1, 0] : [1, 0, 0],
    l = hyp3(L[0], L[1], L[2]),
    d = L.map((v) => v / l),
    vx = [d[1] * ux[2] - d[2] * ux[1], d[2] * ux[0] - d[0] * ux[2], d[0] * ux[1] - d[1] * ux[0]];
  const P = (f: number, i: number, j: number) => {
    const w = (w0 + (w1 - w0) * f) / 2;
    return [0, 1, 2].map((k) => a[k] + L[k] * f + (ux[k] * i + vx[k] * j) * w);
  };
  for (const [i, j] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ])
    b.beam(P(0, i, j), P(1, i, j), t);
  for (let k = 0; k < bays; k++) {
    const f = k / bays,
      g = (k + 1) / bays,
      C = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ];
    for (let q = 0; q < 4; q++) {
      const p = C[(q + (k & 1)) % 4],
        r = C[(q + 1 + (k & 1)) % 4];
      b.beam(P(f, p[0], p[1]), P(g, r[0], r[1]), t * 0.6);
      if (k) b.beam(P(f, C[q][0], C[q][1]), P(f, C[(q + 1) % 4][0], C[(q + 1) % 4][1]), t * 0.5);
    }
  }
}
/** Palm of a roof garden, `h` metres tall: a leaning trunk under a crown of folded fronds, the lowest ones hanging. */
export function palm(b: MeshBuf, x: number, y: number, z: number, h: number, seed: number) {
  b.frame(x, y, z, seed * 0.37);
  b.use(MAT.TRUNK, 38, seed);
  const lean = ((seed % 7) - 3) * 0.05 * h,
    mid = h * 0.5,
    ring = (x: number, r: number) => ellipse(x, 0, r, r, 6);
  b.prism(ring(0, 0.21), 0, mid, 0, true, ring(lean * 0.25, 0.14));
  b.prism(ring(lean * 0.25, 0.14), mid, h, mid, true, ring(lean, 0.12));
  for (let i = 0; i < 9; i++) {
    const low = i > 5,
      a = i * 2.4 + seed,
      L = 2.7 + ((i * 5 + seed) % 4) * 0.22,
      c = Math.cos(a),
      s = Math.sin(a),
      rise = low ? 0.1 : 1.25 - i * 0.14,
      end = low ? -1.5 : rise - 0.75,
      // along the frond, across it and up; the edges hang below the rib
      P = (r: number, w: number, dy: number) => [lean + c * r - s * w, h + dy - Math.abs(w) * 0.6, s * r + c * w],
      root = P(0.05, 0, 0),
      rib = P(L * 0.55, 0, rise),
      tip = P(L * (low ? 0.85 : 1), 0, end);
    b.use(MAT.LEAF, low ? 33 : 32, seed + i);
    for (const w of [-0.5, 0.5]) {
      const e0 = P(0.25, w * 0.3, rise * 0.4),
        e1 = P(L * 0.62, w, rise - 0.05);
      b.quad(root, rib, e1, e0);
      b.quad(rib, tip, tip, e1);
      b.quad(root, e0, e1, rib);
      b.quad(rib, e1, tip, tip);
    }
  }
}
/** White sunshade with a pair of loungers, for pool decks. */
export function sunshade(b: MeshBuf, x: number, y: number, z: number, seed: number) {
  b.use(MAT.CONCRETE, 0, seed);
  b.beam([x, y, z], [x, y + 2.5, z], 0.07);
  for (let i = 0; i < 6; i++) {
    const P = (k: number) => [x + 1.6 * Math.cos((k * Math.PI) / 3), y + 2.1, z + 1.6 * Math.sin((k * Math.PI) / 3)],
      top = [x, y + 2.7, z];
    b.quad(P(i + 1), P(i), top, top);
  }
  for (const s of [-1, 1]) b.box(x + s * 0.75, z + 0.3, 0.65, 1.9, y, y + 0.35);
}
