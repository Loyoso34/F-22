import * as THREE from 'three/webgpu';
import { Rng } from '../core/rng';
import { dataTexture } from './gpu';
import { spectral } from './spectral';

/**
 * One tiling noise texture shared by all materials: R/G smooth fractal noise, B ridged noise, A white noise. `sharp` is the same with
 * twice the anisotropic filtering, for paving and paint seen at grazing angles from close by. Ground, town and sea read noise up to
 * ten times per pixel; there 4 samples instead of 8 look the same and make the whole pass about a sixth cheaper.
 */
export function makeNoiseTextures(n = 256): { noise: THREE.DataTexture; sharp: THREE.DataTexture } {
  const rng = new Rng(9001),
    d = new Uint8Array(n * n * 4);
  const A = spectral(n, 1.75, 2.5, n * 0.42, rng),
    B = spectral(n, 1.75, 2.5, n * 0.42, rng),
    C = spectral(n, 1.9, 2.5, n * 0.4, rng),
    D = spectral(n, 1.9, 6, n * 0.42, rng);
  const u8 = (v: number) => Math.max(0, Math.min(255, v * 255));
  for (let i = 0; i < n * n; i++) {
    d[i * 4] = u8(0.5 + A[i] * 0.19);
    d[i * 4 + 1] = u8(0.5 + B[i] * 0.19);
    d[i * 4 + 2] = u8(
      (1 - Math.min(1, Math.abs(C[i]) * 0.75)) * 0.65 + (1 - Math.min(1, Math.abs(D[i]) * 0.75)) * 0.35,
    );
    d[i * 4 + 3] = rng.int(256);
  }
  const make = (name: string, aniso: number) => {
    const t = dataTexture(d, n, n, THREE.RGBAFormat, THREE.UnsignedByteType, {
      repeat: true,
      mip: true,
      aniso,
      once: true,
    });
    t.name = name;
    return t;
  };
  return { noise: make('noise', 4), sharp: make('noise sharp', 8) };
}

/** Circular blur of a cube of numbers along all three axes with a bell curve of `r` points. */
function soften(f: Float32Array, n: number, r: number): Float32Array {
  const R = Math.ceil(r * 2.6),
    w = Array.from({ length: R + 1 }, (_, i) => Math.exp((-0.5 * i * i) / (r * r)));
  let a: Float32Array = f,
    b: Float32Array = new Float32Array(f.length);
  for (const st of [1, n, n * n]) {
    for (let i = 0; i < f.length; i++) {
      const c = Math.floor(i / st) % n,
        o = i - c * st;
      let s = a[i];
      for (let k = 1; k <= R; k++) s += w[k] * (a[o + ((c + k) % n) * st] + a[o + ((c - k + n * 4) % n) * st]);
      b[i] = s;
    }
    [a, b] = [b, a === f ? new Float32Array(f.length) : a];
  }
  let m = 0,
    v = 0;
  for (const q of a) m += q;
  m /= a.length;
  for (const q of a) v += (q - m) ** 2;
  v = 1 / Math.sqrt(v / a.length);
  return a.map((q) => (q - m) * v);
}
/**
 * Turbulence as a tiling volume for everything that streams past the aircraft: three independent smooth fields that push things about, and
 * in alpha a web of thin threads. Two sizes of eddies each, the larger ones a quarter of the cube wide.
 */
export function makeTurbulence(n = 32): THREE.Data3DTexture {
  const rng = new Rng(4711),
    d = new Uint8Array(n ** 3 * 4),
    u8 = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  for (let c = 0; c < 4; c++) {
    const white = () => Float32Array.from({ length: n ** 3 }, () => rng.next() - 0.5),
      a = soften(white(), n, n / 11),
      b = soften(white(), n, n / 26);
    for (let i = 0; i < a.length; i++)
      d[i * 4 + c] =
        c < 3
          ? u8(0.5 + (a[i] + b[i] * 0.55) * 0.155)
          : u8(0.62 * Math.max(0, 1 - Math.abs(a[i]) * 0.95) + 0.38 * Math.max(0, 1 - Math.abs(b[i]) * 0.95));
  }
  const t = new THREE.Data3DTexture(d as never, n, n, n);
  t.name = 'turbulence';
  t.format = THREE.RGBAFormat;
  t.type = THREE.UnsignedByteType;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  t.needsUpdate = true;
  return t;
}
