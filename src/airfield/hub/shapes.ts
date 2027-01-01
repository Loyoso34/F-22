/** Curved roofs, walls along open lines, tapered tubes and letters: what the buildings of Meridian International are put together from. */
import { hyp, hyp3 } from '../../core/math';
import { MAT } from '../../city/mesh';
import type { MeshBuf } from '../../city/mesh';
import { RECIPES } from '../../city/towers/recipes';
import { G } from '../detail';

export type P2 = readonly number[];
export type P3 = readonly number[];
/** a number, or one for each point */
type Val = number | ((i: number) => number);
const val = (v: Val, i: number) => (typeof v === 'number' ? v : v(i));
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
/** Smooth curve through points [x, y] in ascending order of x. */
export function curve(...p: P2[]): (x: number) => number {
  const n = p.length,
    m = p.map((_, i) => {
      const a = p[Math.max(0, i - 1)],
        c = p[Math.min(n - 1, i + 1)];
      return (c[1] - a[1]) / (c[0] - a[0]);
    });
  return (x) => {
    let i = 0;
    while (i < n - 2 && x > p[i + 1][0]) i++;
    const [x0, y0] = p[i],
      [x1, y1] = p[i + 1],
      h = x1 - x0,
      t = Math.max(0, Math.min(1, (x - x0) / h)),
      a = 1 - t;
    return a * a * (1 + 2 * t) * y0 + t * a * a * h * m[i] + t * t * (3 - 2 * t) * y1 - t * t * a * h * m[i + 1];
  };
}
/**
 * Curved surface: `at` gives its points for u and v from 0 to 1. It faces the side from which u runs to the right while v runs upwards.
 * `uv` gives the texture coordinates in metres. `rear`: the other side of the same surface, triangle for triangle.
 */
export function sheet(
  b: MeshBuf,
  n: number,
  m: number,
  at: (u: number, v: number) => P3,
  uv: (u: number, v: number) => P2,
  ao = 1,
  rear = false,
) {
  const E = 2e-3;
  b.whole(() => {
    const k = b.nv,
      w = n + 1;
    for (let j = 0; j <= m; j++)
      for (let i = 0; i <= n; i++) {
        const u = i / n,
          v = j / m,
          p = at(u, v),
          a = at(u + E, v),
          c = at(u - E, v),
          d = at(u, v + E),
          e = at(u, v - E),
          [ux, uy, uz] = [a[0] - c[0], a[1] - c[1], a[2] - c[2]],
          [vx, vy, vz] = [d[0] - e[0], d[1] - e[1], d[2] - e[2]],
          x = uy * vz - uz * vy,
          y = uz * vx - ux * vz,
          z = ux * vy - uy * vx,
          l = (hyp3(x, y, z) || 1) * (rear ? -1 : 1),
          t = uv(u, v);
        b.v(p[0], p[1], p[2], x / l, y / l, z / l, t[0], t[1], ao);
      }
    for (let j = 0; j < m; j++)
      for (let i = 0; i < n; i++) {
        const q = k + j * w + i,
          [c, d] = rear ? [q + w, q + 1] : [q + 1, q + w];
        b.tri(q, c, q + w + 1);
        b.tri(q, q + w + 1, d);
      }
  });
}
export interface Look {
  /** recipe of a facade, or another surface with its parameter */
  rx?: number;
  mat?: number;
  ext?: number;
  col: number;
  seed: number;
  /** height from which the storeys count, distance along the wall at its first point */
  v0?: number;
  u0?: number;
  ao?: number;
}
/**
 * Wall along a line of points. It faces to the left of somebody who walks along it, like the walls of `MeshBuf.prism`, and is smooth where the
 * line bends. The bays of a facade are fitted to its length. `lean`: how far its upper edge stands out.
 */
export function band(b: MeshBuf, p: readonly P2[], y0: Val, y1: Val, o: Look, lean = 0): void {
  const n = p.length,
    r = o.rx === undefined ? null : RECIPES[o.rx],
    cum = [0];
  for (let i = 1; i < n; i++) cum.push(cum[i - 1] + hyp(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
  const long = cum[n - 1],
    fit = r ? (Math.max(1, Math.round(long / r.bay)) * r.bay) / long : 1,
    u0 = o.u0 ?? (r ? r.pier / 2 : 0),
    v0 = o.v0 ?? val(y0, 0),
    nor = (i: number) => {
      const a = p[i],
        c = p[i + 1],
        l = hyp(c[0] - a[0], c[1] - a[1]) || 1;
      return [(c[1] - a[1]) / l, -(c[0] - a[0]) / l];
    };
  b.use(o.mat ?? MAT.FACADE, o.col, o.seed, r ? o.rx : (o.ext ?? 0));
  b.whole(() => {
    const k = b.nv;
    for (let i = 0; i < n; i++) {
      const a = nor(Math.max(0, i - 1)),
        c = nor(Math.min(n - 2, i)),
        x = a[0] + c[0],
        z = a[1] + c[1],
        l = hyp(x, z) || 1,
        [nx, nz] = [x / l, z / l],
        [h0, h1] = [val(y0, i), val(y1, i)],
        s = lean / (h1 - h0 || 1),
        q = hyp(1, s);
      b.v(p[i][0], h0, p[i][1], nx / q, -s / q, nz / q, u0 + cum[i] * fit, h0 - v0, o.ao);
      b.v(p[i][0] + nx * lean, h1, p[i][1] + nz * lean, nx / q, -s / q, nz / q, u0 + cum[i] * fit, h1 - v0, o.ao);
    }
    for (let i = 0; i < n - 1; i++) {
      const a = k + i * 2;
      b.tri(a + 2, a, a + 1);
      b.tri(a + 2, a + 1, a + 3);
    }
  });
}
/** Level strip between two lines with as many points, `left` on the left of somebody who walks along them. */
export function shelf(b: MeshBuf, left: readonly P2[], right: readonly P2[], y: Val, up = true, ao = 1): void {
  let u = 0;
  b.whole(() => {
    const k = b.nv,
      ny = up ? 1 : -1;
    left.forEach((p, i) => {
      const q = right[i];
      if (i) u += hyp(p[0] - left[i - 1][0], p[1] - left[i - 1][1]);
      b.v(p[0], val(y, i), p[1], 0, ny, 0, u, 0, ao);
      b.v(q[0], val(y, i), q[1], 0, ny, 0, u, hyp(p[0] - q[0], p[1] - q[1]), ao);
    });
    for (let i = 0; i < left.length - 1; i++) {
      const a = k + i * 2;
      if (up) {
        b.tri(a, a + 1, a + 2);
        b.tri(a + 2, a + 1, a + 3);
      } else {
        b.tri(a, a + 2, a + 1);
        b.tri(a + 2, a + 3, a + 1);
      }
    }
  });
}
/** Round member between two points, r0 metres thick at the first and r1 at the second. */
export function rod(b: MeshBuf, a: P3, c: P3, r0: number, r1 = r0, seg = 6) {
  const d = [c[0] - a[0], c[1] - a[1], c[2] - a[2]],
    l = hyp3(d[0], d[1], d[2]) || 1,
    [x, y, z] = d.map((v) => v / l),
    // two directions across it
    s = Math.abs(y) > 0.9 ? [1, 0, 0] : [0, 1, 0],
    e = [y * s[2] - z * s[1], z * s[0] - x * s[2], x * s[1] - y * s[0]],
    m = hyp3(e[0], e[1], e[2]) || 1,
    p = e.map((v) => v / m),
    q = [y * p[2] - z * p[1], z * p[0] - x * p[2], x * p[1] - y * p[0]];
  b.whole(() => {
    const k = b.nv;
    for (let i = 0; i <= seg; i++) {
      const t = (i / seg) * 2 * Math.PI,
        [f, g] = [Math.cos(t), Math.sin(t)],
        n = p.map((v, j) => v * f + q[j] * g);
      b.v(a[0] + n[0] * r0, a[1] + n[1] * r0, a[2] + n[2] * r0, n[0], n[1], n[2], t * r0, 0);
      b.v(c[0] + n[0] * r1, c[1] + n[1] * r1, c[2] + n[2] * r1, n[0], n[1], n[2], t * r0, l);
    }
    for (let i = 0; i < seg; i++) {
      const o = k + i * 2;
      b.tri(o, o + 2, o + 1);
      b.tri(o + 2, o + 3, o + 1);
    }
  });
}
/** Thin bar with three sides, for handrails and struts that nobody sees the ends of. */
export const rail = (b: MeshBuf, a: P3, c: P3, t: number) => rod(b, a, c, t * 0.62, t * 0.62, 3);
/** Tyre whose hidden side is left out; `x` is the middle of its tread, the outer side is that away from the vehicle's middle. */
export function tyre(b: MeshBuf, x: number, y: number, z: number, r: number, w: number, seg = 8) {
  const s = Math.sign(x) || 1,
    o = x + (s * w) / 2;
  b.whole(() => {
    const k = b.nv;
    for (let i = 0; i <= seg; i++) {
      const t = (i / seg) * 2 * Math.PI,
        [c, n] = [Math.cos(t), Math.sin(t)];
      b.v(o, y + n * r, z + c * r, 0, n, c, 0, 0);
      b.v(o - s * w, y + n * r, z + c * r, 0, n, c, 0, 0);
      b.v(o, y + n * r, z + c * r, s, 0, 0, 0, 0);
    }
    for (let i = 0; i < seg; i++) {
      const a = k + i * 3;
      if (s > 0) {
        b.tri(a, a + 1, a + 4);
        b.tri(a, a + 4, a + 3);
        if (i > 0 && i < seg - 1) b.tri(k + 2, a + 5, a + 2);
      } else {
        b.tri(a, a + 4, a + 1);
        b.tri(a, a + 3, a + 4);
        if (i > 0 && i < seg - 1) b.tri(k + 2, a + 2, a + 5);
      }
    }
  });
}
/** Board without joints or ribs that glows with `glow`, facing whoever sees x run to the right: `at` turns metres to the right and up into points. */
export function board(b: MeshBuf, at: (r: number, u: number) => number[], w: number, h: number, col: number, glow = 0) {
  const p = [at(-w / 2, -h / 2), at(w / 2, -h / 2), at(w / 2, h / 2), at(-w / 2, h / 2)],
    [a, c, d] = p,
    e = [c[0] - a[0], c[1] - a[1], c[2] - a[2]],
    f = [d[0] - c[0], d[1] - c[1], d[2] - c[2]],
    n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]],
    l = hyp3(n[0], n[1], n[2]) || 1;
  b.use(MAT.SLAB, col, 3, glow);
  const k = b.nv;
  for (const q of p) b.v(q[0], q[1], q[2], n[0] / l, n[1] / l, n[2] / l, 1.2, 1.2);
  b.tri(k, k + 1, k + 2);
  b.tri(k, k + 2, k + 3);
}
/** Letters `h` metres tall on a plane: `at` turns metres to the right and upwards into points on it. They are centred on 0, 0. */
export function letters(b: MeshBuf, s: string, h: number, at: (r: number, u: number) => number[], bold = 0.13) {
  const w = h * 0.74,
    t = (h * bold) / 2;
  b.whole(() => {
    [...s].forEach((ch, i) => {
      const x0 = (i - s.length / 2) * w + w * 0.12;
      for (const line of G[ch] ?? [])
        for (let k = 1; k < line.length; k++) {
          const p = [x0 + (line[k - 1][0] / 10) * w * 0.76, (line[k - 1][1] / 16 - 0.5) * h],
            q = [x0 + (line[k][0] / 10) * w * 0.76, (line[k][1] / 16 - 0.5) * h],
            l = hyp(q[0] - p[0], q[1] - p[1]) || 1,
            [ux, uy] = [((q[0] - p[0]) / l) * t, ((q[1] - p[1]) / l) * t];
          b.quad(
            at(p[0] - ux + uy, p[1] - uy - ux),
            at(q[0] + ux + uy, q[1] + uy - ux),
            at(q[0] + ux - uy, q[1] + uy + ux),
            at(p[0] - ux - uy, p[1] - uy + ux),
          );
        }
    });
  });
}
