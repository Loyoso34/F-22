import type { Rng } from '../core/rng';
import { hyp } from '../core/math';

/** In-place radix-2 FFT of one line inside interleaved arrays. */
function fft(re: Float64Array, im: Float64Array, o: number, st: number, n: number) {
  for (let i = 1, j = 0; i < n; i++) {
    let b = n >> 1;
    for (; j & b; b >>= 1) j ^= b;
    j ^= b;
    if (i < j) {
      const a = o + i * st,
        c = o + j * st;
      let t = re[a];
      re[a] = re[c];
      re[c] = t;
      t = im[a];
      im[a] = im[c];
      im[c] = t;
    }
  }
  for (let l = 2; l <= n; l <<= 1) {
    const a = (2 * Math.PI) / l,
      wr = Math.cos(a),
      wi = Math.sin(a);
    for (let i = 0; i < n; i += l) {
      let r = 1,
        s = 0;
      for (let k = 0; k < l >> 1; k++) {
        const p = o + (i + k) * st,
          q = p + (l >> 1) * st,
          x = re[q] * r - im[q] * s,
          y = re[q] * s + im[q] * r;
        re[q] = re[p] - x;
        im[q] = im[p] - y;
        re[p] += x;
        im[p] += y;
        const t = r * wr - s * wi;
        s = r * wi + s * wr;
        r = t;
      }
    }
  }
}
/** Tiling fractal field made from random phases: isotropic, with no lattice pattern. Zero mean, unit variance. */
export function spectral(n: number, slope: number, kMin: number, kMax: number, rng: Rng): Float64Array {
  const re = new Float64Array(n * n),
    im = new Float64Array(n * n);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const kx = x < n / 2 ? x : x - n,
        ky = y < n / 2 ? y : y - n,
        k = hyp(kx, ky),
        ph = rng.next() * Math.PI * 2,
        g = Math.sqrt(-2 * Math.log(1 - rng.next() * 0.9999));
      if (k < kMin || k > kMax) continue;
      const a = g * Math.pow(k, -slope);
      re[y * n + x] = a * Math.cos(ph);
      im[y * n + x] = a * Math.sin(ph);
    }
  for (let y = 0; y < n; y++) fft(re, im, y * n, 1, n);
  for (let x = 0; x < n; x++) fft(re, im, x, n, n);
  let s = 0;
  for (const v of re) s += v * v;
  s = 1 / Math.sqrt(s / re.length);
  for (let i = 0; i < re.length; i++) re[i] *= s;
  return re;
}
