import * as THREE from 'three/webgpu';
import { Rng } from '../core/rng';
import { dataTexture } from './gpu';

/** One tiling noise texture shared by all materials: R/G smooth fractal noise, B ridged noise, A white noise. */
export function makeNoiseTexture(n = 256): THREE.DataTexture {
  const rng = new Rng(9001), d = new Uint8Array(n * n * 4);
  const layer = (cells: number) => { const g = new Float32Array(cells * cells); for (let i = 0; i < g.length; i++) g[i] = rng.next(); return (x: number, y: number) => {
    const u = (x / n) * cells, v = (y / n) * cells, i = Math.floor(u), j = Math.floor(v), f = u - i, h = v - j, a = f * f * f * (f * (f * 6 - 15) + 10), b = h * h * h * (h * (h * 6 - 15) + 10);
    const q = (p: number, r: number) => g[((r % cells) + cells) % cells * cells + (((p % cells) + cells) % cells)];
    return (q(i, j) * (1 - a) + q(i + 1, j) * a) * (1 - b) + (q(i, j + 1) * (1 - a) + q(i + 1, j + 1) * a) * b;
  }; };
  const oct = (base: number, k: number) => Array.from({ length: k }, (_, i) => layer(base << i));
  const A = oct(4, 6), B = oct(4, 6), C = oct(4, 6);
  const fbm = (L: ((x: number, y: number) => number)[], x: number, y: number, f: (v: number) => number) => { let s = 0, w = 1, t = 0; for (const l of L) { s += f(l(x, y)) * w; t += w; w *= 0.55; } return s / t; };
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const o = (y * n + x) * 4;
    d[o] = clamp8(fbm(A, x, y, (v) => v), 1.9); d[o + 1] = clamp8(fbm(B, x, y, (v) => v), 1.9); d[o + 2] = clamp8(fbm(C, x, y, (v) => 1 - Math.abs(v * 2 - 1)), 1.6); d[o + 3] = rng.int(256);
  }
  const t = dataTexture(d, n, n, THREE.RGBAFormat, THREE.UnsignedByteType, { repeat: true, mip: true, aniso: 8 });
  t.name = 'noise';
  return t;
}
const clamp8 = (v: number, c: number) => Math.max(0, Math.min(255, ((v - 0.5) * c + 0.5) * 255));
