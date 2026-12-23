/** Tiling noise volumes and the regional cloud map. Generated in workers; the same arrays serve the shader and the simulation. */
import { clamp, smooth, hyp } from '../core/math';
import { Rng } from '../core/rng';

export const BASE_N = 128,
  DETAIL_N = 64,
  MAP_N = 1024;
/**
 * Metres covered by one repeat of the cloud map and the shape volume, and the divisor of the detail volume. The detail is
 * looked up along axes turned by a matrix of whole numbers that lengthens every vector three times: it still repeats exactly,
 * but its layers no longer lie flat, where level sight lines would average them into stripes.
 */
export const MAP_M = 131072,
  BASE_M = 4096,
  DETAIL_M = 2048;
/** Largest number of metres per unit of the regional field. */
export const SPAN = 9000;

/** Inverted distance to the nearest of one random point per cell, tiling after `f` cells; adds weight * value for slices z0..z1. */
function worley(out: Float32Array, n: number, z0: number, z1: number, f: number, seed: number, weight: number) {
  const r = new Rng(seed),
    P = new Float32Array(f * f * f * 3),
    s = f / n;
  for (let i = 0; i < P.length; i++) P[i] = r.next();
  const near = new Float32Array(27 * 3);
  for (let cz = Math.floor(z0 * s); cz <= Math.floor((z1 - 1) * s); cz++)
    for (let cy = 0; cy < f; cy++)
      for (let cx = 0; cx < f; cx++) {
        let m = 0;
        for (let k = -1; k <= 1; k++)
          for (let j = -1; j <= 1; j++)
            for (let i = -1; i <= 1; i++) {
              const q = ((((cz + k + f) % f) * f + ((cy + j + f) % f)) * f + ((cx + i + f) % f)) * 3;
              near[m++] = cx + i + P[q];
              near[m++] = cy + j + P[q + 1];
              near[m++] = cz + k + P[q + 2];
            }
        const x1 = Math.ceil((cx + 1) / s),
          y1 = Math.ceil((cy + 1) / s),
          zb = Math.min(z1, Math.ceil((cz + 1) / s));
        for (let z = Math.max(z0, Math.ceil(cz / s)); z < zb; z++)
          for (let y = Math.ceil(cy / s); y < y1; y++)
            for (let x = Math.ceil(cx / s); x < x1; x++) {
              const px = x * s,
                py = y * s,
                pz = z * s;
              let d = 9;
              for (let q = 0; q < 81; q += 3) {
                const a = near[q] - px,
                  b = near[q + 1] - py,
                  c = near[q + 2] - pz,
                  e = a * a + b * b + c * c;
                if (e < d) d = e;
              }
              out[((z - z0) * n + y) * n + x] += weight * Math.max(0, 1 - Math.sqrt(d));
            }
      }
}
/** Tiling gradient noise, added with a weight. */
function perlin(out: Float32Array, n: number, z0: number, z1: number, f: number, seed: number, weight: number) {
  const r = new Rng(seed),
    G = new Float32Array(f * f * f * 3),
    s = f / n;
  for (let i = 0; i < G.length; i += 3) {
    const u = r.next() * 2 - 1,
      a = r.next() * Math.PI * 2,
      c = Math.sqrt(1 - u * u);
    G[i] = c * Math.cos(a);
    G[i + 1] = c * Math.sin(a);
    G[i + 2] = u;
  }
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10),
    at = (x: number, y: number, z: number, a: number, b: number, c: number) => {
      const q = ((z % f) * f * f + (y % f) * f + (x % f)) * 3;
      return G[q] * a + G[q + 1] * b + G[q + 2] * c;
    };
  for (let z = z0; z < z1; z++) {
    const pz = z * s,
      Z = Math.floor(pz),
      c = pz - Z,
      w = fade(c);
    for (let y = 0; y < n; y++) {
      const py = y * s,
        Y = Math.floor(py),
        b = py - Y,
        v = fade(b);
      for (let x = 0; x < n; x++) {
        const px = x * s,
          X = Math.floor(px),
          a = px - X,
          u = fade(a);
        const x00 = at(X, Y, Z, a, b, c),
          x10 = at(X + 1, Y, Z, a - 1, b, c),
          x01 = at(X, Y + 1, Z, a, b - 1, c),
          x11 = at(X + 1, Y + 1, Z, a - 1, b - 1, c),
          y00 = at(X, Y, Z + 1, a, b, c - 1),
          y10 = at(X + 1, Y, Z + 1, a - 1, b, c - 1),
          y01 = at(X, Y + 1, Z + 1, a, b - 1, c - 1),
          y11 = at(X + 1, Y + 1, Z + 1, a - 1, b - 1, c - 1);
        const p = x00 + (x10 - x00) * u,
          q = x01 + (x11 - x01) * u,
          g = y00 + (y10 - y00) * u,
          h = y01 + (y11 - y01) * u,
          l = p + (q - p) * v,
          k = g + (h - g) * v;
        out[((z - z0) * n + y) * n + x] += weight * (l + (k - l) * w);
      }
    }
  }
}
/** Shape volume slices: billows (cellular) joined up by smooth noise. Returned as 16-bit values, equalised once complete. */
export function baseSlices(z0: number, z1: number): Uint16Array {
  const n = BASE_N,
    len = n * n * (z1 - z0),
    W = new Float32Array(len),
    S = new Float32Array(len);
  worley(W, n, z0, z1, 6, 11, 0.5);
  worley(W, n, z0, z1, 12, 12, 0.32);
  worley(W, n, z0, z1, 24, 13, 0.18);
  perlin(S, n, z0, z1, 4, 21, 0.62);
  perlin(S, n, z0, z1, 8, 22, 0.3);
  perlin(S, n, z0, z1, 16, 23, 0.14);
  const o = new Uint16Array(len);
  for (let i = 0; i < len; i++) o[i] = clamp((W[i] * 0.72 + (S[i] * 1.2 + 0.5) * 0.32) * 52000, 0, 65535);
  return o;
}
/** Fine erosion volume. */
export function detailVolume(): Uint16Array {
  const n = DETAIL_N,
    len = n ** 3,
    W = new Float32Array(len);
  worley(W, n, 0, n, 4, 31, 0.44);
  worley(W, n, 0, n, 8, 32, 0.33);
  worley(W, n, 0, n, 16, 33, 0.23);
  const o = new Uint16Array(len);
  for (let i = 0; i < len; i++) o[i] = clamp(W[i] * 65535, 0, 65535);
  return o;
}
/** Replace every value by its rank: afterwards a threshold t selects exactly the share 1 - t of all samples. */
export function equalise(a: Uint16Array): Uint8Array {
  const h = new Uint32Array(65536),
    o = new Uint8Array(a.length);
  for (let i = 0; i < a.length; i++) h[a[i]]++;
  const lut = new Uint8Array(65536);
  let c = 0;
  for (let v = 0; v < 65536; v++) {
    lut[v] = Math.round((255 * (c + h[v] / 2)) / a.length);
    c += h[v];
  }
  for (let i = 0; i < a.length; i++) o[i] = lut[a[i]];
  return o;
}
/**
 * Regional map. Red and green hold one 16-bit field that says how readily cloud forms, blue the peak of that field in the
 * neighbourhood and alpha (as a square root) how many metres one unit of the field spans here. Field less threshold, times
 * that span, is the distance in metres to the rim of the cloud, and peak less threshold gives the half width of the whole
 * cloud, from which its height follows. So the noise that shapes the surface can be given in metres too and looks the same
 * on small and large clouds. Cumulus come as clusters of thermals with a wide range of sizes.
 */
export function cloudMap(): Uint8Array {
  const n = MAP_N,
    cell = MAP_M / n,
    r = new Rng(77),
    v = new Float32Array(n * n),
    low = field(n, 6, 5, r),
    mid = field(n, 26, 4, r),
    turret = field(n, 100, 3, r),
    at = (x: number, y: number) => ((y + n) % n) * n + ((x + n) % n);
  for (let k = 0; k < 15000; k++) {
    const x = r.next() * n,
      y = r.next() * n,
      L = low[(y | 0) * n + (x | 0)];
    if (r.next() > smooth(-0.35, 0.5, L) * 0.95 + 0.05) continue;
    const rad = 2.2 + 13 * r.next() ** 5 + 2.5 * Math.max(0, L),
      amp = 0.45 + 0.55 * r.next(),
      x0 = Math.floor(x - rad),
      y0 = Math.floor(y - rad),
      m = Math.ceil(rad * 2) + 1,
      asp = 0.75 + 0.5 * r.next();
    for (let j = 0; j <= m; j++)
      for (let i = 0; i <= m; i++) {
        const X = x0 + i,
          Y = y0 + j,
          d = hyp((X - x) * asp, (Y - y) / asp) / rad;
        if (d >= 1) continue;
        const e = (1 - d) * amp,
          q = at(X, Y);
        if (e > v[q]) v[q] = e;
      }
  }
  for (let i = 0; i < v.length; i++)
    v[i] = clamp(v[i] * 0.66 + (mid[i] * 0.5 + 0.5) * 0.16 + (low[i] * 0.5 + 0.5) * 0.18, 0, 1);
  let g = new Float32Array(n * n);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++)
      g[y * n + x] = hyp(v[at(x + 1, y)] - v[at(x - 1, y)], v[at(x, y + 1)] - v[at(x, y - 1)]) / (2 * cell);
  // an even slope around each cloud: average over about 600 m, along one axis and then the other
  for (const [dx, dy] of [
    [1, 0],
    [0, 1],
  ]) {
    const b = new Float32Array(n * n);
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        let q = 0;
        for (let k = -2; k <= 2; k++) q += g[at(x + dx * k, y + dy * k)];
        b[y * n + x] = q / 5;
      }
    g = b;
  }
  // peaks: every value spreads over its surroundings and fades with distance; the second round closes the edges of the map
  const top = v.slice(),
    F = 0.012,
    G = F * Math.SQRT2;
  for (let k = 0; k < 2; k++)
    for (const s of [1, -1])
      for (let a = 0; a < n; a++)
        for (let b = 0; b < n; b++) {
          const y = s > 0 ? a : n - 1 - a,
            x = s > 0 ? b : n - 1 - b,
            q = y * n + x;
          top[q] = Math.max(
            top[q],
            top[at(x - s, y)] - F,
            top[at(x, y - s)] - F,
            top[at(x - s, y - s)] - G,
            top[at(x + s, y - s)] - G,
          );
        }
  const o = new Uint8Array(n * n * 4);
  for (let i = 0; i < v.length; i++) {
    const q = Math.round(v[i] * 65025),
      a = Math.floor(q / 255);
    o[i * 4] = a;
    o[i * 4 + 1] = q - a * 255;
    o[i * 4 + 2] = clamp(top[i] + 0.05 * turret[i], 0, 1) * 255;
    o[i * 4 + 3] = Math.sqrt(clamp(1 / Math.max(g[i], 1e-5) / SPAN, 0.004, 1)) * 255;
  }
  return o;
}
/** Tiles per side of the map of clear distances. */
export const REACH_N = 256;
/**
 * Largest value of the field within 512, 1024, 2048 and 4096 m of every tile of 512 m, rounded up. Where that stays below the
 * level there is certainly no cloud so near, whatever the weather: a ray can cross the gap in one stride and misses nothing.
 */
export function reachMap(map: Uint8Array): Uint8Array {
  const n = REACH_N,
    M = MAP_N,
    C = M / n,
    o = new Uint8Array(n * n * 4);
  let a = new Uint8Array(n * n);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      let m = 0;
      for (let j = -1; j <= C; j++)
        for (let i = -1; i <= C; i++) {
          const q = (((y * C + j + M) % M) * M + ((x * C + i + M) % M)) * 4;
          m = Math.max(m, map[q] + (map[q + 1] > 0 ? 1 : 0));
        }
      a[y * n + x] = Math.min(255, m);
    }
  // what has been widened by r already is widened by another r with three samples along each axis
  [1, 1, 2, 4].forEach((r, k) => {
    for (const [dx, dy] of [
      [r, 0],
      [0, r],
    ]) {
      const b = new Uint8Array(n * n);
      for (let y = 0; y < n; y++)
        for (let x = 0; x < n; x++)
          b[y * n + x] = Math.max(
            a[y * n + x],
            a[((y + dy) % n) * n + ((x + dx) % n)],
            a[((y - dy + n) % n) * n + ((x - dx + n) % n)],
          );
      a = b;
    }
    for (let i = 0; i < a.length; i++) o[i * 4 + k] = a[i];
  });
  return o;
}
/** For each of 256 levels the share of the map above it; `levelFor` finds the level that a given share exceeds. */
export function coverLevels(map: Uint8Array): Float32Array {
  const h = new Float32Array(257),
    n = map.length / 4;
  for (let i = 0; i < map.length; i += 4) h[map[i]]++;
  for (let v = 255; v >= 0; v--) h[v] = h[v] / n + h[v + 1];
  return h;
}
export function levelFor(h: Float32Array, cover: number): number {
  if (cover <= 0) return 2;
  let v = 256;
  while (v > 0 && h[v] < cover) v--;
  const a = h[v],
    b = h[Math.min(256, v + 1)];
  return (v + (a > b ? clamp((a - cover) / (a - b), 0, 1) : 0)) / 255;
}
/** Tiling value noise with a few octaves, roughly -1..1. */
function field(n: number, f0: number, oct: number, r: Rng): Float32Array {
  const o = new Float32Array(n * n);
  let a = 0.6,
    f = f0;
  for (let k = 0; k < oct; k++) {
    const g = new Float32Array(f * f);
    for (let i = 0; i < g.length; i++) g[i] = r.next() * 2 - 1;
    const s = f / n;
    for (let y = 0; y < n; y++) {
      const py = y * s,
        Y = Math.floor(py),
        v = smooth(0, 1, py - Y),
        A = Y * f,
        B = ((Y + 1) % f) * f;
      for (let x = 0; x < n; x++) {
        const px = x * s,
          X = Math.floor(px),
          u = smooth(0, 1, px - X),
          X1 = (X + 1) % f,
          p = g[A + X] + (g[A + X1] - g[A + X]) * u,
          q = g[B + X] + (g[B + X1] - g[B + X]) * u;
        o[y * n + x] += a * (p + (q - p) * v);
      }
    }
    a *= 0.55;
    f *= 2;
  }
  return o;
}
