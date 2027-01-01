/** Outlines and walls of the towers. Outlines run clockwise seen from above, x to the right and z down, in metres around the middle of the tower. */
import { hyp, hyp3 } from '../../core/math';
import { MAT } from '../mesh';
import type { MeshBuf } from '../mesh';
import { OPEN, REACH, RECIPES } from './recipes';

export type P2 = number[];
const TAU = Math.PI * 2;

// ---------------------------------------------------------------- outlines
export const rect = (w: number, d: number, x = 0, z = 0): P2[] => [
  [x - w / 2, z - d / 2],
  [x + w / 2, z - d / 2],
  [x + w / 2, z + d / 2],
  [x - w / 2, z + d / 2],
];
export const move = (p: P2[], x: number, z: number): P2[] => p.map((q) => [q[0] + x, q[1] + z]);
export const size = (p: P2[], k: number, kz = k): P2[] => p.map((q) => [q[0] * k, q[1] * kz]);
export const turn = (p: P2[], a: number): P2[] => {
  const c = Math.cos(a),
    s = Math.sin(a);
  return p.map(([x, z]) => [x * c - z * s, x * s + z * c]);
};
/** Mirrored left to right, still clockwise. */
export const flip = (p: P2[]): P2[] => p.map(([x, z]) => [-x, z]).reverse();
/** Ellipse, or with a larger exponent something between it and a rectangle. */
export const oval = (w: number, d: number, n: number, e = 2, a0 = 0): P2[] =>
  Array.from({ length: n }, (_, i) => {
    const a = a0 + (i / n) * TAU,
      c = Math.cos(a),
      s = Math.sin(a),
      k = e === 2 ? 1 : Math.pow(Math.abs(c) ** e + Math.abs(s) ** e, -1 / e);
    return [(w / 2) * c * k, (d / 2) * s * k];
  });
/** Three rounded wings. `k` 0 is a circle, 0.3 a clover leaf. */
export const trefoil = (r: number, k: number, n: number, a0 = -Math.PI / 2): P2[] =>
  Array.from({ length: n }, (_, i) => {
    const a = a0 + (i / n) * TAU,
      q = (r * (1 + k * Math.cos(3 * (a - a0)))) / (1 + k);
    return [Math.cos(a) * q, Math.sin(a) * q];
  });
/** Rectangle whose front (towards -z) and back bulge by `f` and `g` metres. */
export const bow = (w: number, d: number, f: number, g: number, n: number): P2[] => {
  const o: P2[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    o.push([-w / 2 + w * t, -d / 2 - f * 4 * t * (1 - t)]);
  }
  for (let i = n; i >= 0; i--) {
    const t = i / n;
    o.push([-w / 2 + w * t, d / 2 + g * 4 * t * (1 - t)]);
  }
  return o;
};
/** Slab whose long sides swing in a wave, both alike. */
export const wave = (w: number, d: number, amp: number, turns: number, phase: number, n: number): P2[] => {
  const o: P2[] = [],
    f = (t: number) => amp * Math.sin(phase + t * turns * TAU);
  for (let i = 0; i <= n; i++) o.push([-w / 2 + (w * i) / n, -d / 2 + f(i / n)]);
  for (let i = n; i >= 0; i--) o.push([-w / 2 + (w * i) / n, d / 2 + f(i / n)]);
  return o;
};
/** Part of a ring: a slab bent around a point `r` metres behind it (towards +z), `w` long and `d` deep. */
export const crescent = (w: number, d: number, r: number, n: number): P2[] => {
  const o: P2[] = [],
    a = w / r / 2;
  for (let i = 0; i <= n; i++) {
    const t = -a + (2 * a * i) / n;
    o.push([Math.sin(t) * (r + d / 2), r - Math.cos(t) * (r + d / 2)]);
  }
  for (let i = n; i >= 0; i--) {
    const t = -a + (2 * a * i) / n;
    o.push([Math.sin(t) * (r - d / 2), r - Math.cos(t) * (r - d / 2)]);
  }
  return o;
};
/** The same outline with its corners rounded by `r` metres in `n` steps; one step cuts them off. */
export function soften(p: P2[], r: number | ((i: number) => number), n: number): P2[] {
  const o: P2[] = [],
    N = p.length;
  for (let i = 0; i < N; i++) {
    const a = p[(i + N - 1) % N],
      c = p[i],
      e = p[(i + 1) % N],
      la = hyp(a[0] - c[0], a[1] - c[1]),
      le = hyp(e[0] - c[0], e[1] - c[1]),
      ua = [(a[0] - c[0]) / la, (a[1] - c[1]) / la],
      ue = [(e[0] - c[0]) / le, (e[1] - c[1]) / le],
      cos = ua[0] * ue[0] + ua[1] * ue[1],
      R = typeof r === 'number' ? r : r(i);
    if (R < 0.05 || cos < -0.995) {
      o.push(c);
      continue;
    }
    // distance from the corner to where the arc begins
    const half = Math.acos(Math.max(-1, Math.min(1, cos))) / 2,
      t = Math.min(R / Math.tan(half), la * 0.49, le * 0.49),
      A = [c[0] + ua[0] * t, c[1] + ua[1] * t],
      E = [c[0] + ue[0] * t, c[1] + ue[1] * t];
    if (n < 2) {
      o.push(A, E);
      continue;
    }
    const rr = t * Math.tan(half),
      m = [ua[0] + ue[0], ua[1] + ue[1]],
      lm = hyp(m[0], m[1]) || 1,
      dm = rr / Math.sin(half),
      M = [c[0] + (m[0] / lm) * dm, c[1] + (m[1] / lm) * dm],
      a0 = Math.atan2(A[1] - M[1], A[0] - M[0]);
    let a1 = Math.atan2(E[1] - M[1], E[0] - M[0]) - a0;
    if (a1 > Math.PI) a1 -= TAU;
    if (a1 < -Math.PI) a1 += TAU;
    for (let k = 0; k <= n; k++) {
      const q = a0 + (a1 * k) / n;
      o.push([M[0] + Math.cos(q) * rr, M[1] + Math.sin(q) * rr]);
    }
  }
  return o;
}
/** `n` points of an outline at equal angles around the origin, so that different outlines can be turned into each other. */
export function polar(p: P2[], n: number, a0 = -Math.PI * 0.75): P2[] {
  return Array.from({ length: n }, (_, i) => {
    const a = a0 + (i / n) * TAU,
      dx = Math.cos(a),
      dz = Math.sin(a);
    let best = 0;
    for (let k = 0; k < p.length; k++) {
      const q = p[k],
        e = p[(k + 1) % p.length],
        ex = e[0] - q[0],
        ez = e[1] - q[1],
        D = dx * ez - dz * ex;
      if (Math.abs(D) < 1e-9) continue;
      const t = (q[0] * ez - q[1] * ex) / D,
        s = (q[0] * dz - q[1] * dx) / D;
      if (t > best && s > -1e-6 && s < 1 + 1e-6) best = t;
    }
    return [dx * best, dz * best];
  });
}
export const blend = (a: P2[], b: P2[], t: number): P2[] =>
  a.map((p, i) => [p[0] + (b[i][0] - p[0]) * t, p[1] + (b[i][1] - p[1]) * t]);
/** Outline `m` metres further in, or out if negative, with as many points. A short side that would turn inside out shrinks to a point. */
export function inset(p: P2[], m: number): P2[] {
  const n = p.length,
    N = p.map((a, i) => {
      const c = p[(i + 1) % n],
        l = hyp(c[0] - a[0], c[1] - a[1]);
      return l > 1e-4 ? [(c[1] - a[1]) / l, -(c[0] - a[0]) / l] : null;
    }),
    side = (i: number, d: number): P2 => {
      for (let k = 0; k < n; k++) {
        const v = N[(i + d * k + n * n) % n];
        if (v) return v;
      }
      return [0, 0];
    },
    o = p.map((q, i) => {
      const a = side(i - 1, -1),
        c = side(i, 1),
        x = a[0] + c[0],
        z = a[1] + c[1],
        l = hyp(x, z) || 1,
        k = m / Math.max(0.35, (x * c[0] + z * c[1]) / l);
      return [q[0] - (x / l) * k, q[1] - (z / l) * k];
    }),
    back = o.map((q, i) => {
      const j = (i + 1) % n;
      return N[i] && (o[j][0] - q[0]) * (p[j][0] - p[i][0]) + (o[j][1] - q[1]) * (p[j][1] - p[i][1]) < 0;
    }),
    first = back.findIndex((v, i) => v && !back[(i + n - 1) % n]);
  if (first < 0) return o;
  for (let i = first, left = n; left > 0;) {
    let c = 0;
    while (c < left && back[(i + c) % n]) c++;
    if (c) {
      // the sides before and after it meet
      const a = side(i - 1, -1),
        e = side(i + c, 1),
        P = p[i % n],
        Q = p[(i + c) % n],
        d = a[0] * e[1] - a[1] * e[0],
        A = a[0] * P[0] + a[1] * P[1] - m,
        E = e[0] * Q[0] + e[1] * Q[1] - m;
      if (Math.abs(d) > 0.05)
        for (let k = 0; k <= c; k++) o[(i + k) % n] = [(A * e[1] - E * a[1]) / d, (a[0] * E - e[0] * A) / d];
    }
    c = Math.max(c, 1);
    i += c;
    left -= c;
  }
  return o;
}
export interface Box2 {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}
export const bounds = (p: P2[]): Box2 => {
  const o = { x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9 };
  for (const [x, z] of p) {
    o.x0 = Math.min(o.x0, x);
    o.x1 = Math.max(o.x1, x);
    o.z0 = Math.min(o.z0, z);
    o.z1 = Math.max(o.z1, z);
  }
  return o;
};
/** Point of an outline a share `t` of the way around it, with the direction outwards. */
export function along(p: P2[], t: number): number[] {
  const n = p.length,
    len = p.map((a, i) => hyp(p[(i + 1) % n][0] - a[0], p[(i + 1) % n][1] - a[1])),
    all = len.reduce((a, c) => a + c, 0);
  let s = (t - Math.floor(t)) * all,
    i = 0;
  while (i < n - 1 && s > len[i]) s -= len[i++];
  const a = p[i],
    c = p[(i + 1) % n],
    l = len[i] || 1,
    ux = (c[0] - a[0]) / l,
    uz = (c[1] - a[1]) / l;
  return [a[0] + ux * s, a[1] + uz * s, uz, -ux];
}
/** Surface in square metres. */
export const area = (p: P2[]) => {
  let a = 0;
  p.forEach((q, i) => {
    const e = p[(i + 1) % p.length];
    a += q[0] * e[1] - e[0] * q[1];
  });
  return Math.abs(a) / 2;
};
export function inside(p: P2[], x: number, z: number): boolean {
  let o = false;
  for (let i = 0, k = p.length - 1; i < p.length; k = i++) {
    const a = p[i],
      b = p[k];
    if (a[1] > z !== b[1] > z && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) o = !o;
  }
  return o;
}

// ---------------------------------------------------------------- surfaces
/** Triangles that fill an outline of any shape, as indices into it. */
export function ears(p: P2[]): number[] {
  const o: number[] = [],
    v = p
      .map((_, i) => i)
      .filter((i) => {
        const a = p[(i + p.length - 1) % p.length];
        return hyp(p[i][0] - a[0], p[i][1] - a[1]) > 1e-3;
      }),
    turnOf = (a: P2, b: P2, c: P2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  let guard = p.length * p.length;
  while (v.length > 3 && guard-- > 0) {
    let done = false;
    for (let i = 0; i < v.length; i++) {
      const ia = v[(i + v.length - 1) % v.length],
        ib = v[i],
        ic = v[(i + 1) % v.length],
        a = p[ia],
        b = p[ib],
        c = p[ic];
      if (turnOf(a, b, c) < 1e-9) continue; // clockwise with z down: a convex corner turns the positive way
      let free = true;
      for (const k of v) {
        if (k === ia || k === ib || k === ic) continue;
        const q = p[k];
        if (turnOf(a, b, q) > -1e-9 && turnOf(b, c, q) > -1e-9 && turnOf(c, a, q) > -1e-9) {
          free = false;
          break;
        }
      }
      if (!free) continue;
      o.push(ia, ib, ic);
      v.splice(i, 1);
      done = true;
      break;
    }
    if (!done) v.splice(0, 1);
  }
  if (v.length === 3) o.push(v[0], v[1], v[2]);
  return o;
}
/** Level surface with any outline, facing up or down; with `ys` a sloping one, given the heights of the points. */
export function fill(b: MeshBuf, p: P2[], y: number, up = true, ys?: number[]): void {
  const { x0, z0 } = bounds(p),
    ny = up ? 1 : -1;
  let n = [0, ny, 0];
  if (ys) {
    // the plane through three points far apart
    const k = Math.floor(p.length / 3),
      a = [p[k][0] - p[0][0], ys[k] - ys[0], p[k][1] - p[0][1]],
      c = [p[2 * k][0] - p[0][0], ys[2 * k] - ys[0], p[2 * k][1] - p[0][1]],
      m = [c[1] * a[2] - c[2] * a[1], c[2] * a[0] - c[0] * a[2], c[0] * a[1] - c[1] * a[0]],
      l = hyp3(m[0], m[1], m[2]) * (m[1] < 0 ? -1 : 1) || 1;
    n = m.map((v) => (v / l) * ny);
  }
  b.whole(() => {
    const k = b.nv;
    p.forEach(([x, z], i) => b.v(x, ys ? ys[i] : y, z, n[0], n[1], n[2], x - x0, z - z0));
    const t = ears(p);
    for (let i = 0; i < t.length; i += 3)
      if (up) b.tri(k + t[i], k + t[i + 2], k + t[i + 1]);
      else b.tri(k + t[i], k + t[i + 1], k + t[i + 2]);
  });
}
/** Level ring between two outlines with the same number of points. */
export function ledge(b: MeshBuf, out: P2[], inn: P2[], y: number, up = true): void {
  const { x0, z0 } = bounds(out),
    n = out.length,
    ny = up ? 1 : -1;
  b.whole(() => {
    const k = b.nv;
    for (let i = 0; i < n; i++)
      for (const [x, z] of [out[i], inn[i]]) b.v(x, y, z, 0, ny, 0, Math.max(0, x - x0), Math.max(0, z - z0));
    for (let i = 0; i < n; i++) {
      const a = k + i * 2,
        c = k + ((i + 1) % n) * 2;
      if (up) {
        b.tri(a, a + 1, c);
        b.tri(c, a + 1, c + 1);
      } else {
        b.tri(a, c, a + 1);
        b.tri(c, c + 1, a + 1);
      }
    }
  });
}
/** Low wall around an outline: outer face, top and inner face. */
export function curb(b: MeshBuf, p: P2[], y0: number, y1: number, t: number, foot = y0): void {
  const q = inset(p, t);
  b.whole(() => {
    b.prism(p, y0, y1);
    ledge(b, p, q, y1);
    b.prism([...q].reverse(), foot, y1);
  });
}

// ---------------------------------------------------------------- walls
export interface Ring {
  y: number;
  p: P2[];
  /** heights of the single points where the ring is not level */
  ys?: number[];
}
export interface SideLook {
  rx?: number;
  col?: number;
  /** another surface than a facade, with its parameter */
  mat?: number;
  ext?: number;
}
export interface Skin {
  /** recipe, colour of the outer face, seed */
  rx: number;
  col: number;
  seed: number;
  /** height the storeys are counted from */
  v0?: number;
  /** another look for one side: given its index, outward direction and length */
  side?: (i: number, nx: number, nz: number, len: number) => SideLook | undefined;
  /** corners where the wall turns further than this stay sharp (cosine) */
  sharp?: number;
}
/** A stretch of wall between two sharp corners. */
export interface Side {
  /** first point of the outline and number of edges */
  at: number;
  n: number;
  /** place along the wall for every point */
  u: number[];
  rx: number;
  col: number;
  facade: boolean;
  /** the same for any point of a plane side */
  on?: (x: number, z: number) => number;
}
const cosine = (a: number[], b: number[]) => {
  const l = hyp3(a[0], a[1], a[2]) * hyp3(b[0], b[1], b[2]);
  return l < 1e-9 ? 1 : (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / l;
};
/**
 * Walls through a pile of outlines with the same number of points each. They are smooth where the outline bends gently and have an edge where
 * it does not, in both directions. The bays of the facade are fitted to every side, so that uprights stand in the corners.
 */
export function skin(b: MeshBuf, rings: readonly Ring[], o: Skin): Side[] {
  const N = rings[0].p.length,
    v0 = o.v0 ?? rings[0].y,
    sharp = o.sharp ?? 0.82,
    hard = new Array<boolean>(N).fill(false),
    sides: Side[] = [];
  for (const { p } of rings)
    for (let i = 0; i < N; i++) {
      const a = p[(i + N - 1) % N],
        c = p[i],
        e = p[(i + 1) % N],
        ax = c[0] - a[0],
        az = c[1] - a[1],
        ex = e[0] - c[0],
        ez = e[1] - c[1],
        l = hyp(ax, az) * hyp(ex, ez);
      if (l < 0.01 || (ax * ex + az * ez) / l < sharp) hard[i] = true;
    }
  const first = hard.indexOf(true);
  let uu = 0;
  for (let i = Math.max(first, 0), left = N, k = 0; left > 0; k++) {
    let n = 1;
    while (n < left && !hard[(i + n) % N]) n++;
    // bays are laid out where the side is longest
    let ref: number[] = [0],
      long = -1,
      at = 0;
    rings.forEach(({ p }, j) => {
      const cum = [0];
      for (let c = 0; c < n; c++) {
        const s = p[(i + c) % N],
          e = p[(i + c + 1) % N];
        cum.push(cum[c] + hyp(e[0] - s[0], e[1] - s[1]));
      }
      if (cum[n] > long) {
        long = cum[n];
        ref = cum;
        at = j;
      }
    });
    if (long > 0.05) {
      // a plane side that gets narrower cuts its bays off instead of squeezing them
      const p = rings[at].p,
        s = p[i],
        e = p[(i + n) % N],
        mid = p[(i + (n >> 1)) % N],
        q = n > 1 ? mid : e,
        nx = first < 0 ? 0 : (e[1] - s[1] || q[1] - s[1]) / long,
        nz = first < 0 ? -1 : -(e[0] - s[0] || q[0] - s[0]) / long,
        look = o.side?.(k, nx, nz, long) ?? {},
        rx = look.rx ?? o.rx,
        col = look.col ?? o.col,
        r = RECIPES[rx],
        facade = look.mat === undefined,
        unit = long < r.bay * 0.7 ? r.pane : r.bay,
        fit = facade ? (Math.max(1, Math.round(long / unit)) * unit) / long : 1,
        u0 = facade ? Math.ceil(uu / r.bay - 1e-6) * r.bay + (unit === r.bay ? r.pier / 2 : r.pier) : 0,
        side: Side = { at: i, n, u: ref.map((c) => u0 + c * fit), rx, col, facade };
      if (n === 1) {
        const dx = ((e[0] - s[0]) / long) * fit,
          dz = ((e[1] - s[1]) / long) * fit;
        side.on = (x, z) => u0 + (x - s[0]) * dx + (z - s[1]) * dz;
      }
      sides.push(side);
      if (facade) uu = side.u[n] + r.bay * 2;
      b.use(look.mat ?? MAT.FACADE, col, o.seed, look.mat === undefined ? rx : (look.ext ?? 0));
      b.whole(() => wallOf(b, rings, side, v0, first < 0));
    }
    i = (i + n) % N;
    left -= n;
  }
  return sides;
}
function wallOf(b: MeshBuf, rings: readonly Ring[], s: Side, v0: number, closed: boolean) {
  const N = rings[0].p.length,
    { n } = s,
    m = rings.length,
    P = (j: number, c: number) => {
      const k = (s.at + c) % N,
        p = rings[j].p[k];
      return [p[0], rings[j].ys?.[k] ?? rings[j].y, p[1]];
    },
    Q: number[][][] = [];
  for (let j = 0; j < m - 1; j++) {
    const row: number[][] = [];
    for (let c = 0; c < n; c++) {
      const a0 = P(j, c),
        b0 = P(j, c + 1),
        a1 = P(j + 1, c),
        b1 = P(j + 1, c + 1),
        q = [0, 0, 0];
      for (const [e, f] of [
        [a0, a1],
        [a1, b1],
      ]) {
        const x = e[0] - b0[0],
          y = e[1] - b0[1],
          z = e[2] - b0[2],
          X = f[0] - b0[0],
          Y = f[1] - b0[1],
          Z = f[2] - b0[2];
        q[0] += y * Z - z * Y;
        q[1] += z * X - x * Z;
        q[2] += x * Y - y * X;
      }
      row.push(q);
    }
    Q.push(row);
  }
  for (let j0 = 0; j0 < m - 1;) {
    let j1 = j0 + 1;
    while (j1 < m - 1 && Q[j1].every((q, c) => cosine(q, Q[j1 - 1][c]) > 0.94)) j1++;
    const k = b.nv;
    for (let j = j0; j <= j1; j++)
      for (let c = 0; c <= n; c++) {
        let x = 0,
          y = 0,
          z = 0;
        for (const e of [j - 1, j])
          if (e >= j0 && e < j1)
            for (const f of [c - 1, c]) {
              const g = closed ? (f + n) % n : f;
              if (g < 0 || g >= n) continue;
              const q = Q[e][g],
                l = hyp3(q[0], q[1], q[2]);
              if (l < 1e-6) continue;
              x += q[0] / l;
              y += q[1] / l;
              z += q[2] / l;
            }
        const l = hyp3(x, y, z) || 1,
          p = P(j, c);
        b.v(p[0], p[1], p[2], x / l, y / l, z / l, s.on ? s.on(p[0], p[2]) : s.u[c], p[1] - v0);
      }
    const w = n + 1,
      same = (p: number[], q: number[]) => Math.abs(p[0] - q[0]) + Math.abs(p[2] - q[2]) < 0.02;
    for (let j = 0; j < j1 - j0; j++)
      for (let c = 0; c < n; c++) {
        const a0 = k + j * w + c,
          a1 = a0 + w;
        if (!same(P(j0 + j, c), P(j0 + j, c + 1))) b.tri(a0 + 1, a0, a1);
        if (!same(P(j0 + j + 1, c), P(j0 + j + 1, c + 1))) b.tri(a0 + 1, a1, a1 + 1);
      }
    j0 = j1;
  }
}
/**
 * Facade on plane triangles, each with corners [x, y, z] counter-clockwise seen from outside. Bays run up in line with the topmost corner,
 * or the lowest one of a triangle that stands on its tip.
 */
export function facets(b: MeshBuf, tris: readonly number[][][], o: Skin): void {
  const v0 = o.v0 ?? Math.min(...tris.flat().map((p) => p[1]));
  for (const t of tris) {
    const [A, B, C] = t,
      n = [
        (B[1] - A[1]) * (C[2] - A[2]) - (B[2] - A[2]) * (C[1] - A[1]),
        (B[2] - A[2]) * (C[0] - A[0]) - (B[0] - A[0]) * (C[2] - A[2]),
        (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]),
      ],
      l = hyp3(n[0], n[1], n[2]);
    if (l < 0.01) continue;
    const h = hyp(n[0], n[2]) || 1,
      tx = -n[2] / h,
      tz = n[0] / h,
      sort = [...t].sort((p, q) => p[1] - q[1]),
      tip = sort[2][1] - sort[1][1] > sort[1][1] - sort[0][1] ? sort[2] : sort[0],
      bay = RECIPES[o.rx].bay,
      u0 = Math.ceil(80 / bay) * bay + RECIPES[o.rx].pier / 2;
    b.use(MAT.FACADE, o.col, o.seed, o.rx);
    b.whole(() => {
      const k = b.nv;
      for (const p of t)
        b.v(
          p[0],
          p[1],
          p[2],
          n[0] / l,
          n[1] / l,
          n[2] / l,
          u0 + (p[0] - tip[0]) * tx + (p[2] - tip[2]) * tz,
          p[1] - v0,
        );
      b.tri(k, k + 1, k + 2);
    });
  }
}
/**
 * Slabs, balustrades and partitions of the balconies on walls made by `skin`. They lie exactly where the shader draws them on the plain wall,
 * and are only drawn close by, where that wall draws back behind them.
 */
export function balconies(b: MeshBuf, rings: readonly Ring[], sides: readonly Side[], seed: number, v0 = rings[0].y) {
  const N = rings[0].p.length,
    y0 = rings[0].y,
    y1 = rings[rings.length - 1].y,
    straight = rings.every((r) => r.p.every((q, i) => hyp(q[0] - rings[0].p[i][0], q[1] - rings[0].p[i][1]) < 0.02));
  for (const s of sides) {
    const r = RECIPES[s.rx];
    if (!s.facade || r.deep < OPEN) continue;
    const { n } = s,
      closed = n === N && hyp(s.u[n] - s.u[0], 0) > 0 && sides.length === 1,
      IN = r.deep + REACH,
      OUT = 0.05;
    /** outline of this side at height y, with its outward directions */
    const row = (y: number) => {
      let j = 0;
      while (j < rings.length - 2 && rings[j + 1].y < y) j++;
      const A = rings[j],
        B = rings[j + 1],
        t = Math.max(0, Math.min(1, (y - A.y) / (B.y - A.y || 1))),
        p: number[][] = [],
        e: number[][] = [];
      for (let c = 0; c <= n; c++) {
        const i = (s.at + c) % N;
        p.push([A.p[i][0] + (B.p[i][0] - A.p[i][0]) * t, A.p[i][1] + (B.p[i][1] - A.p[i][1]) * t]);
      }
      for (let c = 0; c < n; c++) {
        const x = p[c + 1][0] - p[c][0],
          z = p[c + 1][1] - p[c][1],
          l = hyp(x, z) || 1;
        e.push([z / l, -x / l]);
      }
      return p.map(([x, z], c) => {
        const f = e[c ? c - 1 : closed ? n - 1 : 0],
          g = e[c < n ? c : closed ? 0 : n - 1],
          nx = f[0] + g[0],
          nz = f[1] + g[1],
          l = hyp(nx, nz) || 1;
        return [x, z, nx / l, nz / l];
      });
    };
    const nook = (u: number[][], down: boolean, y: number) => {
        b.use(MAT.NOOK, s.col, seed, s.rx);
        b.whole(() => {
          const k = b.nv;
          u.forEach(([x, z, nx, nz], c) => {
            b.v(x + nx * OUT, y, z + nz * OUT, nx, 0, nz, s.u[c], y - v0, 0);
            b.v(x - nx * IN, y, z - nz * IN, nx, 0, nz, s.u[c], y - v0, 1);
          });
          for (let c = 0; c < n; c++) {
            const a = k + c * 2,
              e = a + 2;
            if (down) {
              b.tri(a, e, a + 1);
              b.tri(e, e + 1, a + 1);
            } else {
              b.tri(a, a + 1, e);
              b.tri(e, a + 1, e + 1);
            }
          }
        });
      },
      strip = (u: number[][], y: number, h: number) => {
        b.use(MAT.RAIL, s.col, seed, s.rx);
        b.whole(() => {
          const k = b.nv;
          for (let c = 0; c <= n; c++) {
            const [x, z, nx, nz] = u[c];
            b.v(x + nx * OUT, y, z + nz * OUT, nx, 0, nz, s.u[c], y - v0);
            b.v(x + nx * OUT, y + h, z + nz * OUT, nx, 0, nz, s.u[c], y + h - v0);
          }
          for (let c = 0; c < n; c++) {
            const a = k + c * 2;
            b.tri(a + 2, a, a + 1);
            b.tri(a + 2, a + 1, a + 3);
          }
        });
      };
    /** place on the outline by its distance along the wall */
    const along = (u: number[][], at: number) => {
      let c = 0;
      while (c < n - 1 && s.u[c + 1] < at) c++;
      const t = Math.max(0, Math.min(1, (at - s.u[c]) / (s.u[c + 1] - s.u[c] || 1))),
        q = u[c].map((v, i) => v + (u[c + 1][i] - v) * t),
        l = hyp(q[2], q[3]) || 1;
      return [q[0], q[1], q[2] / l, q[3] / l];
    };
    b.close(() => {
      const K0 = Math.max(0, Math.ceil((y0 - v0) / r.fh - 0.02)),
        K1 = Math.floor((y1 - v0) / r.fh + 0.02);
      for (let f = K0; f <= K1; f++) {
        const y = Math.max(v0 + f * r.fh, y0),
          u = row(Math.min(y, y1));
        nook(u, true, y);
        if (f === K1) break;
        nook(u, false, y + r.slab);
        strip(u, y, r.slab + r.rail);
      }
      // partitions between neighbours, and at both ends
      const from = Math.ceil((s.u[0] - r.pier) / r.bay - 0.01),
        to = Math.floor(s.u[n] / r.bay + 0.01),
        levels = straight ? [y0, y1] : rings.map((q) => q.y);
      for (let j = 0; j < levels.length - 1; j++) {
        const A = row(levels[j]),
          B = row(levels[j + 1]);
        for (let g = from; g <= to; g++) {
          const u0 = Math.max(s.u[0], g * r.bay),
            u1 = Math.min(s.u[n], g * r.bay + r.pier);
          if (u1 - u0 < 0.02 && g > from && g < to) continue;
          const c = [along(A, u0), along(A, u1), along(B, u0), along(B, u1)],
            at = (q: number[], d: number) => [q[0] - q[2] * d, q[1] - q[3] * d],
            Y0 = levels[j],
            Y1 = levels[j + 1];
          b.whole(() => {
            // front between the balustrades
            b.use(MAT.RAIL, s.col, seed, s.rx);
            const [p, q, P, W] = c.map((e) => at(e, -OUT)),
              k = b.v(q[0], Y0, q[1], c[1][2], 0, c[1][3], u1, Y0 - v0);
            b.v(p[0], Y0, p[1], c[0][2], 0, c[0][3], u0, Y0 - v0);
            b.v(P[0], Y1, P[1], c[2][2], 0, c[2][3], u0, Y1 - v0);
            b.v(W[0], Y1, W[1], c[3][2], 0, c[3][3], u1, Y1 - v0);
            b.tri(k, k + 1, k + 2);
            b.tri(k, k + 2, k + 3);
            b.use(MAT.NOOK, s.col, seed, s.rx);
            for (const [lo, hi, back] of [
              [c[0], c[2], true],
              [c[1], c[3], false],
            ] as const) {
              // the outer ends of a side lie in the wall around the corner
              if (back ? u0 < s.u[0] + 0.01 : u1 > s.u[n] - 0.01) continue;
              const e = [at(lo, -OUT), at(lo, IN), at(hi, IN), at(hi, -OUT)],
                h = b.nv;
              e.forEach((v, i) => {
                const w = i < 2 ? lo : hi,
                  y = i < 2 ? Y0 : Y1;
                b.v(v[0], y, v[1], w[2], 0, w[3], back ? u0 : u1, y - v0, i === 1 || i === 2 ? 1 : 0);
              });
              if (back) {
                b.tri(h, h + 1, h + 2);
                b.tri(h, h + 2, h + 3);
              } else {
                b.tri(h, h + 2, h + 1);
                b.tri(h, h + 3, h + 2);
              }
            }
          });
        }
      }
    });
  }
}
