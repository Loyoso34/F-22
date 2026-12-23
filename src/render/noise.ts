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
    const t = dataTexture(d, n, n, THREE.RGBAFormat, THREE.UnsignedByteType, { repeat: true, mip: true, aniso });
    t.name = name;
    return t;
  };
  return { noise: make('noise', 4), sharp: make('noise sharp', 8) };
}
