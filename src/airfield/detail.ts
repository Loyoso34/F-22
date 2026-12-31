import { DEG, hyp } from '../core/math';
import { MAT, MeshBuf } from '../city/mesh';
import { buildWall, seawalls } from '../city/seawall';
import { GATE } from '../world/design';
import type { Airfield, Runway } from '../world/design';
import type { WorldShape } from '../world/shape';

/** Small things around an airfield: signs, light fixtures, perimeter road and fence, bulkheads. Collected per 400 m square. */
export class Clutter {
  private readonly m = new Map<number, { x: number; z: number; b: MeshBuf }>();
  readonly wires: number[] = [];
  /** `plain`: light fixtures in their simplest shape */
  constructor(readonly plain = false) {}
  /** buffer covering a point, with its frame set there */
  at(x: number, z: number, hdg = 0, y = 0): MeshBuf {
    const s = this.plain ? 640 : 400,
      i = Math.round(x / s),
      j = Math.round(z / s),
      k = i * 4096 + j;
    let c = this.m.get(k);
    if (!c) this.m.set(k, (c = { x: i * s, z: j * s, b: new MeshBuf(1) }));
    c.b.frame(x - c.x, y, z - c.z, hdg);
    return c.b;
  }
  /** `sized`: the pieces in order of their size, see `MeshBuf.done` */
  done(sized = false) {
    return [...this.m.values()]
      .filter((c) => !c.b.empty)
      .map((c) => ({ x: c.x, z: c.z, m: c.b.done(sized ? 'far' : undefined), r: 2400 }));
  }
}
type S2 = [number, number][];
/** Characters for signs, 10 x 16 units, y up. */
// prettier-ignore
export const G: Record<string, S2[]> = {
  '0': [
    [
      [3, 0],
      [7, 0],
      [9, 3],
      [9, 13],
      [7, 16],
      [3, 16],
      [1, 13],
      [1, 3],
      [3, 0],
    ],
  ],
  '1': [
    [
      [5.5, 0],
      [5.5, 16],
      [2.5, 13],
    ],
  ],
  '2': [
    [
      [9, 0],
      [1, 0],
      [8.5, 9.5],
      [8.5, 13],
      [6.5, 16],
      [3, 16],
      [1, 13],
    ],
  ],
  '3': [
    [
      [1, 3],
      [3, 0],
      [7, 0],
      [9, 2.5],
      [9, 6],
      [6.5, 8.5],
      [9, 11],
      [9, 13.5],
      [7, 16],
      [3, 16],
      [1, 13.5],
    ],
    [
      [4, 8.5],
      [6.5, 8.5],
    ],
  ],
  '4': [
    [
      [7, 0],
      [7, 16],
      [1, 5],
      [9.5, 5],
    ],
  ],
  '5': [
    [
      [1, 2.5],
      [3, 0],
      [7, 0],
      [9, 3],
      [9, 7],
      [7, 9.5],
      [2, 9],
      [2.5, 16],
      [8.5, 16],
    ],
  ],
  '6': [
    [
      [8, 15.5],
      [4, 13],
      [1, 7],
      [1, 3],
      [3, 0],
      [7, 0],
      [9, 3],
      [9, 6.5],
      [7, 9],
      [3, 9],
      [1, 6],
    ],
  ],
  '7': [
    [
      [1, 16],
      [9, 16],
      [4, 0],
    ],
  ],
  '8': [
    [
      [5, 8.5],
      [2, 10.5],
      [2, 13.5],
      [3.5, 16],
      [6.5, 16],
      [8, 13.5],
      [8, 10.5],
      [5, 8.5],
      [1, 6],
      [1, 2.5],
      [3, 0],
      [7, 0],
      [9, 2.5],
      [9, 6],
      [5, 8.5],
    ],
  ],
  '9': [
    [
      [2, 0.5],
      [6, 3],
      [9, 9],
      [9, 13],
      [7, 16],
      [3, 16],
      [1, 13],
      [1, 9.5],
      [3, 7],
      [7, 7],
      [9, 10],
    ],
  ],
  A: [
    [
      [0.5, 0],
      [5, 16],
      [9.5, 0],
    ],
    [
      [2.3, 5],
      [7.7, 5],
    ],
  ],
  B: [
    [
      [1.5, 0],
      [1.5, 16],
      [6.5, 16],
      [8.5, 14],
      [8.5, 10.5],
      [6.5, 8.5],
      [1.5, 8.5],
    ],
    [
      [6.5, 8.5],
      [9, 6.5],
      [9, 2.5],
      [7, 0],
      [1.5, 0],
    ],
  ],
  C: [
    [
      [9, 3],
      [7, 0],
      [3, 0],
      [1, 3],
      [1, 13],
      [3, 16],
      [7, 16],
      [9, 13],
    ],
  ],
  D: [
    [
      [1.5, 0],
      [1.5, 16],
      [6, 16],
      [9, 13],
      [9, 3],
      [6, 0],
      [1.5, 0],
    ],
  ],
  E: [
    [
      [9, 0],
      [1.5, 0],
      [1.5, 16],
      [9, 16],
    ],
    [
      [1.5, 8.5],
      [7.5, 8.5],
    ],
  ],
  F: [
    [
      [1.5, 0],
      [1.5, 16],
      [9, 16],
    ],
    [
      [1.5, 8.5],
      [7.5, 8.5],
    ],
  ],
  G: [
    [
      [6, 7.5],
      [9, 7.5],
      [9, 2.5],
      [7, 0],
      [3, 0],
      [1, 3],
      [1, 13],
      [3, 16],
      [7, 16],
      [9, 13],
    ],
  ],
  H: [
    [
      [1.5, 0],
      [1.5, 16],
    ],
    [
      [8.5, 0],
      [8.5, 16],
    ],
    [
      [1.5, 8.5],
      [8.5, 8.5],
    ],
  ],
  L: [
    [
      [1.5, 16],
      [1.5, 0],
      [9, 0],
    ],
  ],
  R: [
    [
      [1.5, 0],
      [1.5, 16],
      [6.5, 16],
      [9, 13.5],
      [9, 10.5],
      [6.5, 8],
      [1.5, 8],
    ],
    [
      [5, 8],
      [9, 0],
    ],
  ],
  '-': [
    [
      [2, 8],
      [8, 8],
    ],
  ],
  I: [[[5, 0], [5, 16]]],
  J: [[[8, 16], [8, 3], [6, 0], [3, 0], [1, 3]]],
  K: [[[1.5, 0], [1.5, 16]], [[9, 16], [1.5, 7], [9, 0]]],
  M: [[[1, 0], [1, 16], [5, 7], [9, 16], [9, 0]]],
  N: [[[1.5, 0], [1.5, 16], [8.5, 0], [8.5, 16]]],
  O: [[[3, 0], [7, 0], [9, 3], [9, 13], [7, 16], [3, 16], [1, 13], [1, 3], [3, 0]]],
  P: [[[1.5, 0], [1.5, 16], [6.5, 16], [9, 13.5], [9, 10], [6.5, 7.5], [1.5, 7.5]]],
  Q: [[[3, 0], [7, 0], [9, 3], [9, 13], [7, 16], [3, 16], [1, 13], [1, 3], [3, 0]], [[6, 4], [9.5, -0.5]]],
  S: [[[1, 2.5], [3, 0], [7, 0], [9, 2.5], [9, 5.5], [7, 8], [3, 8.5], [1, 10.5], [1, 13.5], [3, 16], [7, 16], [9, 13.5]]],
  T: [[[5, 0], [5, 16]], [[0.5, 16], [9.5, 16]]],
  U: [[[1.5, 16], [1.5, 3], [3.5, 0], [6.5, 0], [8.5, 3], [8.5, 16]]],
  V: [[[0.5, 16], [5, 0], [9.5, 16]]],
  W: [[[0, 16], [2.5, 0], [5, 11], [7.5, 0], [10, 16]]],
  X: [[[1, 0], [9, 16]], [[1, 16], [9, 0]]],
  Y: [[[0.5, 16], [5, 8], [9.5, 16]], [[5, 8], [5, 0]]],
  Z: [[[1, 16], [9, 16], [1, 0], [9, 0]]],
  // arrows: left, right, ahead, half left and half right
  '<': [[[9.5, 8], [0.5, 8]], [[4.5, 12.5], [0.5, 8], [4.5, 3.5]]],
  '>': [[[0.5, 8], [9.5, 8]], [[5.5, 12.5], [9.5, 8], [5.5, 3.5]]],
  '^': [[[5, 0], [5, 16]], [[1, 11], [5, 16], [9, 11]]],
  '\\': [[[8.5, 3], [1, 13]], [[1.3, 6.5], [1, 13], [7, 12]]],
  '/': [[[1.5, 3], [9, 13]], [[3, 12], [9, 13], [8.7, 6.5]]],
};
/** Lettering made of flat strokes on the plane z = z0, readable from +z, centred on x. */
export function lettering(b: MeshBuf, s: string, x: number, y: number, h: number, z0: number, turn = false) {
  const k = h / 16,
    adv = 12.5 * k,
    w = 1.15 * k,
    W = s.length * adv - 2.5 * k;
  let ox = x - W / 2;
  for (const ch of s) {
    for (const line of G[ch] ?? [])
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1],
          c = line[i],
          dx = c[0] - a[0],
          dy = c[1] - a[1],
          l = hyp(dx, dy),
          ex = (dx / l) * w,
          ey = (dy / l) * w,
          nx = -ey,
          ny = ex,
          P = (q: [number, number], e: number, n: number) => {
            const px = ox + q[0] * k + ex * e + nx * n,
              py = y + q[1] * k + ey * e + ny * n;
            return turn ? [2 * x - px, py, -z0] : [px, py, z0];
          };
        b.quad(P(a, -0.9, -1), P(c, 0.9, -1), P(c, 0.9, 1), P(a, -0.9, 1));
      }
    ox += adv;
  }
}
/** Where the panel of a sign and its letters lie in front of the middle: vertices are rounded to 1/64 m, so with less than two of these steps one would sink into the other. */
export const FACE = 0.17,
  LETTERS = 0.21;
/** Light of a panel or of letters at night by colour: white has ten times that of red and black none, otherwise the eye sees one pink field. */
export const shine = (col: number) => ({ 24: 20, 28: 44, 30: 0 })[col] ?? 110;
/** Lit guidance sign on short legs. `col`: panel, `txt`: lettering (palette). Faces local +z; `back` puts other text on the rear. */
export function sign(
  c: Clutter,
  x: number,
  z: number,
  hdg: number,
  s: string,
  panel: number,
  txt: number,
  h = 0.62,
  back?: string,
) {
  const b = c.at(x, z, hdg),
    w = Math.max(s.length, back?.length ?? 0) * 0.78 * h + 0.45,
    y0 = 0.32,
    y1 = y0 + h * 1.55;
  b.use(MAT.STEEL, 7, 1);
  b.box(0, 0, w + 0.12, 0.26, y0 - 0.05, y1 + 0.05, true, true);
  for (const s2 of [-1, 1]) b.box(s2 * w * 0.36, 0, 0.08, 0.08, 0, y0, false);
  const face = (t: string, turn: boolean) => {
    const z1 = FACE;
    b.use(MAT.METAL, panel, 1, c.plain ? shine(panel) : 150);
    if (turn) b.quad([w / 2, y0, -z1], [-w / 2, y0, -z1], [-w / 2, y1, -z1], [w / 2, y1, -z1]);
    else b.quad([-w / 2, y0, z1], [w / 2, y0, z1], [w / 2, y1, z1], [-w / 2, y1, z1]);
    b.use(MAT.METAL, txt, 1, c.plain ? shine(txt) : 220);
    lettering(b, t, 0, y0 + h * 0.275, h, LETTERS, turn);
  };
  face(s, false);
  if (back !== undefined) face(back, true);
}
/** Elevated runway or taxiway light on its frangible stem. */
export function fixture(c: Clutter, x: number, z: number, h: number, cap: 'white' | 'blue' | 'bar') {
  const b = c.at(x, z);
  if (c.plain) {
    // thousands of them: with four sides instead of six and without the foot nobody can see from a cockpit
    b.use(MAT.STEEL, cap === 'bar' ? 29 : 28, 1);
    b.cyl(0, 0, 0.05, 0.04, 0, h - 0.06, 4, false);
    if (cap === 'bar') b.box(0, 0, 0.2, 0.16, h - 0.1, h + 0.08, true, true);
    else {
      b.use(MAT.GLASS, cap === 'blue' ? 20 : 23, 1, 0);
      b.cyl(0, 0, 0.07, 0.05, h - 0.06, h + 0.1, 4);
    }
    return;
  }
  b.use(MAT.STEEL, 28, 1);
  b.cyl(0, 0, 0.11, 0.045, 0, 0.09, 6, false);
  b.cyl(0, 0, 0.03, 0.03, 0.05, h - 0.08, 5, false);
  if (cap === 'bar') {
    b.use(MAT.STEEL, 29, 1);
    b.cyl(0, 0, 0.09, 0.09, h - 0.1, h + 0.08, 6);
    return;
  }
  b.use(MAT.STEEL, 28, 1);
  b.cyl(0, 0, 0.075, 0.075, h - 0.1, h - 0.02, 6);
  b.use(MAT.GLASS, cap === 'blue' ? 20 : 23, 1, 0);
  b.cyl(0, 0, 0.065, 0.045, h - 0.02, h + 0.1, 6);
}
/** Precision approach path indicator unit: a low box with lenses towards the approach. */
export function papi(c: Clutter, x: number, z: number, hdg: number) {
  const b = c.at(x, z, hdg);
  b.use(MAT.GLOSS, 27, 1);
  b.box(0, 0, 1.15, 1.3, 0.28, 0.66, true, true);
  b.use(MAT.GLASS, 23, 1);
  for (const q of [-0.34, 0, 0.34])
    b.quad([q + 0.12, 0.36, -0.66], [q - 0.12, 0.36, -0.66], [q - 0.12, 0.58, -0.66], [q + 0.12, 0.58, -0.66]);
  b.use(MAT.STEEL, 7, 1);
  for (const [lx, lz] of [
    [-0.45, -0.5],
    [0.45, -0.5],
    [0, 0.5],
  ])
    b.box(lx, lz, 0.05, 0.05, 0, 0.28, false);
}

/** Hold-position, taxiway and distance-remaining signs. */
export function signs(a: Airfield, c: Clutter, D: (x: number, z: number) => number) {
  const L = 'ABCDEFGH';
  a.taxiways.forEach((t, ti) => {
    const P = t.pts.map((p) => [p[0] * 1000, p[1] * 1000]),
      name = ti < 2 ? 'AB'[ti] : L[(ti % 6) + 2] + (ti > 7 ? String((ti % 3) + 1) : '');
    for (let i = 1; i < P.length; i++)
      for (const [p, q] of [
        [P[i - 1], P[i]],
        [P[i], P[i - 1]],
      ])
        for (const r of a.runways) {
          // travelling from p to q: does the way cross the hold line of this runway?
          const h = r.hdg * DEG,
            dz = (v: number[]) => (v[0] - r.x * 1000) * Math.cos(h) + (v[1] - r.z * 1000) * Math.sin(h),
            al = (v: number[]) => (v[0] - r.x * 1000) * Math.sin(h) - (v[1] - r.z * 1000) * Math.cos(h),
            H = r.wid / 2 + 54,
            d0 = Math.abs(dz(p)),
            d1 = Math.abs(dz(q));
          if (Math.abs(al(q)) > r.len / 2 + 40 || d0 < H || d1 >= H) continue;
          const l = hyp(q[0] - p[0], q[1] - p[1]),
            u = [(q[0] - p[0]) / l, (q[1] - p[1]) / l],
            s = ((d0 - H) / (d0 - d1)) * l,
            w = t.w / 2 + 7.5,
            hd = Math.atan2(u[0], -u[1]),
            near = al(q) < 0 === dz(p) > 0,
            N = r.names,
            tx = near ? N[0] + '-' + N[1] : N[1] + '-' + N[0];
          for (const sd of [-1, 1]) {
            const x = p[0] + u[0] * s - u[1] * w * sd,
              z = p[1] + u[1] * s + u[0] * w * sd;
            if (D(x, z) > 1.5) continue;
            sign(c, x, z, hd + Math.PI + Math.PI, tx, 24, 0, 0.62);
            const y = 3.4 * sd;
            sign(c, x - u[1] * y, z + u[0] * y, hd + 2 * Math.PI, name, 30, 10, 0.62);
          }
        }
  });
  if (a.id === 'halcyon') for (const r of a.runways) remaining(r, c, D);
}
/** What is left of a runway in thousands of feet, on both sides of it or, with `rows` 1, on the first side that has room. */
export function remaining(r: Runway, c: Clutter, D: (x: number, z: number) => number, rows = 2) {
  const h = r.hdg * DEG,
    u = [Math.sin(h), -Math.cos(h)],
    n = Math.floor((r.len - 60) / 304.8);
  for (let k = 1; k <= n; k++) {
    let left = rows;
    for (const sd of [-1, 1]) {
      const s = -r.len / 2 + k * 304.8,
        w = (r.wid / 2 + 17) * sd,
        x = r.x * 1000 + u[0] * s - u[1] * w,
        z = r.z * 1000 + u[1] * s + u[0] * w;
      if (D(x, z) > 1 || !left) continue;
      left--;
      sign(c, x, z, h, String(Math.round((r.len - k * 304.8) / 304.8)), 30, 0, 1.0, String(k));
    }
  }
}
/** The parts of the way from p to q that `free` says yes to, looked at every two metres. */
function parts(
  p: number[],
  q: number[],
  free: (x: number, z: number) => boolean,
  f: (p: number[], q: number[]) => void,
) {
  const n = Math.max(1, Math.ceil(hyp(q[0] - p[0], q[1] - p[1]) / 2)),
    at = (t: number) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
  let a = -1;
  for (let i = 0; i <= n; i++) {
    const m = at((i + 0.5) / n),
      on = i < n && free(m[0], m[1]);
    if (on && a < 0) a = i;
    if (!on && a >= 0) {
      f(at(a / n), at(i / n));
      a = -1;
    }
  }
}
/**
 * Road just inside the boundary with the fence beyond it; open where the field meets the water. An open fence leaves the gates free to which
 * paved ways lead, and its road joins them.
 */
export function perimeter(a: Airfield, c: Clutter, S: WorldShape, D: (x: number, z: number) => number) {
  const open = !!a.fence,
    P = (a.fence ?? a.ground).map((p) => [p[0] * 1000, p[1] * 1000]),
    n = P.length;
  let area = 0;
  for (let i = 0; i < n; i++) {
    const q = P[(i + 1) % n];
    area += P[i][0] * q[1] - q[0] * P[i][1];
  }
  const sg = area > 0 ? 1 : -1;
  const nor = (j: number) => {
      const i = open ? Math.max(0, Math.min(n - 2, j)) : j,
        p = P[(i + n) % n],
        q = P[(i + 1 + n) % n],
        l = hyp(q[0] - p[0], q[1] - p[1]);
      return [(-(q[1] - p[1]) / l) * sg, ((q[0] - p[0]) / l) * sg];
    },
    mit = (i: number, d: number) => {
      const e = nor(i - 1),
        f = nor(i),
        k = 1 + e[0] * f[0] + e[1] * f[1];
      return [P[(i + n) % n][0] + ((e[0] + f[0]) / k) * d, P[(i + n) % n][1] + ((e[1] + f[1]) / k) * d];
    };
  const y = a.elev,
    W = c.wires;
  for (let i = 0; i < (open ? n - 1 : n); i++) {
    const A = mit(i, 7),
      B = mit(i + 1, 7),
      l = hyp(B[0] - A[0], B[1] - A[1]),
      k = Math.ceil(l / 48),
      R0 = mit(i, 19),
      R1 = mit(i + 1, 19);
    for (let s = 0; s < k; s++) {
      const f = (t: number, p: number[], q: number[]) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t],
        p = f(s / k, A, B),
        q = f((s + 1) / k, A, B),
        m = f((s + 0.5) / k, A, B),
        o = nor(i),
        out = S.at(m[0] - o[0] * 26, m[1] - o[1] * 26);
      if (out < 0.8 || Math.abs(S.at(m[0], m[1]) - y) > 0.6) continue;
      // chain link seen edge-on is a veil: one wide translucent ribbon, rails, three strands of wire and a post every 4 m
      const fence = (p: number[], q: number[]) => {
        W.push(p[0], y + 1.22, p[1], q[0], y + 1.22, q[1], 1.18, 10.62);
        W.push(p[0], y + 2.42, p[1], q[0], y + 2.42, q[1], 0.024, 0.9);
        for (const e of [0, 1, 2])
          W.push(
            p[0] - o[0] * e * 0.12,
            y + 2.55 + e * 0.13,
            p[1] - o[1] * e * 0.12,
            q[0] - o[0] * e * 0.12,
            y + 2.55 + e * 0.13,
            q[1] - o[1] * e * 0.12,
            0.004,
            0.7,
          );
        const np = Math.max(1, Math.round(hyp(q[0] - p[0], q[1] - p[1]) / 4));
        for (let e = 0; e < np; e++) {
          const t = f(e / np, p, q);
          W.push(t[0], y - 0.1, t[1], t[0], y + 2.45, t[1], 0.035, 0.85);
          W.push(t[0], y + 2.45, t[1], t[0] - o[0] * 0.3, y + 2.84, t[1] - o[1] * 0.3, 0.02, 0.85);
        }
      };
      if (a.id === 'halcyon' && hyp(m[0] - GATE.x * 1000, m[1] - GATE.z * 1000) < 20) {
        // the main gate stands in the middle of this stretch
        const w = 16.3 / hyp(q[0] - p[0], q[1] - p[1]);
        fence(p, f(0.5 - w, p, q));
        fence(f(0.5 + w, p, q), q);
      } else if (open && D(m[0], m[1]) > -28) parts(p, q, (x, z) => D(x, z) < -0.2, fence);
      else fence(p, q);
      const r = f(s / k, R0, R1),
        v = f((s + 1) / k, R0, R1),
        rm = f((s + 0.5) / k, R0, R1);
      const strip = (r: number[], v: number[]) => {
        const L = hyp(v[0] - r[0], v[1] - r[1]),
          b = c.at(r[0], r[1], Math.atan2(v[0] - r[0], -(v[1] - r[1])));
        b.use(MAT.ROAD, 41, 5, 64 + 32 + 1);
        b.flat(-3, -L - 0.4, 3, 0.4, 0.07, 0, (s * L) % 1000);
      };
      if (open && D(rm[0], rm[1]) > -28) parts(r, v, (x, z) => D(x, z) < 0.5, strip);
      else if (D(rm[0], rm[1]) <= -6) strip(r, v);
    }
  }
}
/** Sea wall around the made ground this field stands on. */
export function bulkhead(c: Clutter, S: WorldShape, name: string, elev: number) {
  for (const w of seawalls(S))
    if (w.name === name) {
      const x = (w.ax + w.bx) / 2,
        z = (w.az + w.bz) / 2,
        b = c.at(x, z);
      buildWall(b, w, Math.round(x / 400) * 400, Math.round(z / 400) * 400, true, elev);
    }
}
