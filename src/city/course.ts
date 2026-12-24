import { hyp } from '../core/math';
/** Smooth closed course through a few points, sampled at even spacing: position, heading vector and curvature. */
export interface Course {
  n: number;
  len: number;
  x: Float32Array;
  z: Float32Array;
  hx: Float32Array;
  hz: Float32Array;
  k: Float32Array;
}
export function course(p: readonly (readonly number[])[], step: number, closed = true): Course {
  const m = p.length,
    P = (i: number) => p[closed ? ((i % m) + m) % m : Math.max(0, Math.min(m - 1, i))],
    fine: number[][] = [],
    segs = closed ? m : m - 1;
  for (let i = 0; i < segs; i++)
    for (let j = 0; j < 40; j++) {
      const t = j / 40,
        [a, b, c, d] = [P(i - 1), P(i), P(i + 1), P(i + 2)],
        f = (q: number) =>
          500 *
          (2 * b[q] +
            (c[q] - a[q]) * t +
            (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * t * t +
            (3 * b[q] - a[q] - 3 * c[q] + d[q]) * t * t * t);
      fine.push([f(0), f(1)]);
    }
  fine.push([P(segs)[0] * 1000, P(segs)[1] * 1000]);
  const acc = [0];
  for (let i = 1; i < fine.length; i++)
    acc.push(acc[i - 1] + hyp(fine[i][0] - fine[i - 1][0], fine[i][1] - fine[i - 1][1]));
  const len = acc[acc.length - 1],
    n = Math.max(8, Math.round(len / step)),
    F = () => new Float32Array(n),
    o: Course = { n, len, x: F(), z: F(), hx: F(), hz: F(), k: F() };
  for (let i = 0, q = 1; i < n; i++) {
    const s = (len * i) / (closed ? n : n - 1);
    while (q < acc.length - 1 && acc[q] < s) q++;
    const t = (s - acc[q - 1]) / Math.max(1e-6, acc[q] - acc[q - 1]);
    o.x[i] = fine[q - 1][0] + (fine[q][0] - fine[q - 1][0]) * t;
    o.z[i] = fine[q - 1][1] + (fine[q][1] - fine[q - 1][1]) * t;
  }
  const I = (i: number) => (closed ? ((i % n) + n) % n : Math.max(0, Math.min(n - 1, i)));
  for (let i = 0; i < n; i++) {
    const a = I(i - 1),
      b = I(i + 1),
      dx = o.x[b] - o.x[a],
      dz = o.z[b] - o.z[a],
      l = hyp(dx, dz) || 1;
    o.hx[i] = dx / l;
    o.hz[i] = dz / l;
  }
  for (let i = 0; i < n; i++) {
    const a = I(i - 1),
      b = I(i + 1);
    o.k[i] = (o.hx[a] * o.hz[b] - o.hz[a] * o.hx[b]) / (2 * (len / n));
  }
  return o;
}
