import { Rng } from '../core/rng';
import { spectral } from '../render/spectral';
import { hyp3 } from '../core/math';

export const DETAIL_N = 512;
/** Tiling close-range surface detail. a: grass, rock, sand and soil, forest canopy (brightness around 0.5). b: rock normal xy, soft ground normal xy. */
export function makeDetail(): { a: Uint8Array; b: Uint8Array; c: Uint8Array } {
  const n = DETAIL_N,
    r = new Rng(4242),
    T = n * n,
    a = new Uint8Array(T * 4),
    b = new Uint8Array(T * 4),
    u8 = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  const f1 = spectral(n, 1.35, 3, n * 0.45, r),
    f2 = spectral(n, 1.7, 3, n * 0.42, r),
    f3 = spectral(n, 1.1, 24, n * 0.48, r),
    f4 = spectral(n, 2.0, 5, 90, r),
    wh = spectral(n, 0.2, 60, n * 0.49, r),
    f5 = spectral(n, 1.5, 13, n * 0.42, r); // f5 has nothing coarse in it, so the tiling does not show from afar
  const rock = new Float32Array(T),
    soft = new Float32Array(T),
    can = cells(n, 900, r),
    peb = cells(n, 5200, r),
    tuft = cells(n, 2600, r);
  for (let i = 0; i < T; i++) {
    const crack = Math.min(1, Math.abs(f2[i]) * 1.9),
      crack2 = Math.min(1, Math.abs(f1[i] + 0.4 * f4[i]) * 2.6);
    rock[i] = 0.5 * crack + 0.22 * crack2 + 0.16 * f1[i] + 0.05 * f3[i];
    const t = tuft[i],
      g = 0.5 + 0.2 * (0.62 - t) + 0.11 * f3[i] + 0.1 * f5[i] + 0.05 * wh[i];
    const s = 0.5 + 0.055 * f3[i] + 0.05 * f5[i] + 0.03 * wh[i] + (peb[i] < 0.3 ? 0.1 * (f4[i] > 0.6 ? 1 : 0) : 0);
    a[i * 4] = u8(g);
    a[i * 4 + 1] = u8(0.18 + 0.62 * rock[i]);
    a[i * 4 + 2] = u8(s);
    a[i * 4 + 3] = u8(0.86 - 0.62 * can[i] + 0.05 * f3[i]);
    soft[i] = 0.35 * (1 - t) + 0.07 * f3[i] + 0.09 * f5[i];
  }
  const at = (h: Float32Array, x: number, y: number) => h[((y + n) % n) * n + ((x + n) % n)];
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const i = (y * n + x) * 4,
        d = (h: Float32Array, k: number) => {
          const gx = (at(h, x - 1, y) - at(h, x + 1, y)) * k,
            gy = (at(h, x, y - 1) - at(h, x, y + 1)) * k,
            l = hyp3(gx, gy, 1);
          return [gx / l, gy / l];
        };
      const p = d(rock, 3.2),
        q = d(soft, 2.6);
      b[i] = u8(p[0] * 0.5 + 0.5);
      b[i + 1] = u8(p[1] * 0.5 + 0.5);
      b[i + 2] = u8(q[0] * 0.5 + 0.5);
      b[i + 3] = u8(q[1] * 0.5 + 0.5);
    }
  // water: r caustic web, g soft second web, b large blotches, a foam lace with bubble holes
  const c = new Uint8Array(T * 4),
    w1 = webs(n, 144, r, f4, 0.02),
    w2 = webs(n, 400, r, f2, 0.012),
    h1 = webs(n, 1024, r, f1, 0.006),
    h2 = webs(n, 5000, r, f3, 0.002);
  for (let i = 0; i < T; i++) {
    c[i * 4] = u8(Math.exp(-w1[i] * 5.5));
    c[i * 4 + 1] = u8(Math.exp(-w2[i] * 5));
    c[i * 4 + 2] = u8(0.5 + 0.2 * f4[i]);
    c[i * 4 + 3] = u8(0.18 + 0.44 * Math.exp(-h1[i] * 3.4) + 0.3 * Math.exp(-h2[i] * 3.0) + 0.12 * f2[i] + 0.1 * f4[i]);
  }
  return { a, b, c };
}
/** Tiling web of cell borders: 0 on a border, growing inwards, warped by a noise field. */
function webs(n: number, count: number, r: Rng, warp: Float64Array, amt: number): Float32Array {
  const g = Math.round(Math.sqrt(count)),
    P: number[] = [];
  for (let i = 0; i < g * g; i++)
    P.push(((i % g) + 0.08 + 0.84 * r.next()) / g, (Math.floor(i / g) + 0.08 + 0.84 * r.next()) / g);
  const o = new Float32Array(n * n);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const q = y * n + x,
        u = ((x + 0.5) / n + warp[q] * amt + 1) % 1,
        v = ((y + 0.5) / n + warp[((y + 97) % n) * n + ((x + 41) % n)] * amt + 1) % 1,
        i = Math.floor(u * g),
        j = Math.floor(v * g);
      let d1 = 9,
        d2 = 9;
      for (let b = -1; b <= 1; b++)
        for (let a = -1; a <= 1; a++) {
          const k = (((j + b + g) % g) * g + ((i + a + g) % g)) * 2;
          let dx = Math.abs(P[k] - u),
            dy = Math.abs(P[k + 1] - v);
          dx = Math.min(dx, 1 - dx);
          dy = Math.min(dy, 1 - dy);
          const d = dx * dx + dy * dy;
          if (d < d1) {
            d2 = d1;
            d1 = d;
          } else if (d < d2) d2 = d;
        }
      o[q] = (Math.sqrt(d2) - Math.sqrt(d1)) * g * 2;
    }
  return o;
}
/** Tiling distance to the nearest of `count` jittered points, about 0..1. */
function cells(n: number, count: number, r: Rng): Float32Array {
  const g = Math.round(Math.sqrt(count)),
    P: number[] = [];
  for (let i = 0; i < g * g; i++)
    P.push(((i % g) + 0.12 + 0.76 * r.next()) / g, (Math.floor(i / g) + 0.12 + 0.76 * r.next()) / g);
  const o = new Float32Array(n * n);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const u = (x + 0.5) / n,
        v = (y + 0.5) / n,
        i = Math.floor(u * g),
        j = Math.floor(v * g);
      let d = 9;
      for (let b = -1; b <= 1; b++)
        for (let a = -1; a <= 1; a++) {
          const k = (((j + b + g) % g) * g + ((i + a + g) % g)) * 2;
          let dx = Math.abs(P[k] - u),
            dy = Math.abs(P[k + 1] - v);
          dx = Math.min(dx, 1 - dx);
          dy = Math.min(dy, 1 - dy);
          d = Math.min(d, dx * dx + dy * dy);
        }
      o[y * n + x] = Math.min(1, Math.sqrt(d) * g * 1.25);
    }
  return o;
}
