/** Shock cells of the jet that leaves a flat nozzle with pointed lips, worked out once when the game starts. */
import * as THREE from 'three/webgpu';
import { clamp, lerp } from '../core/math';

/** Inside of the nozzle's flat part in metres behind the hinge of its flaps, measured on the model. */
export const LIPS = {
  /** half the width between the side walls */
  half: 0.4775,
  /** half the height between the flaps at full afterburner */
  high: 0.3,
  /** where the side walls end, and the edges of the flaps: at their corners, and how far the points stand out behind those */
  wall: 0.48,
  upper: [0.44, 0.38],
  lower: [0.54, 0.4],
} as const;
/** The box of the texture: from the middle to the edge, from the lower to the upper side, and `len` metres along the jet. */
export const CELLS = { x: 16, y: 24, z: 144, from: 0.3, len: 9, low: -1.25, span: 2.6 } as const;
/** root of M^2 - 1 for which the cells were worked out, and how much narrower the jet gets with every metre */
const BETA = 1.35;
export const SHRINK = 0.072;
/** Length of the first cell in metres. */
export const CELL = (2 * Math.PI * BETA) / Math.hypot(Math.PI / (2 * LIPS.half), Math.PI / (2 * LIPS.high));

/**
 * Pressure in the jet, 1 where the gas leaves the throat and 0 at the pressure of the air around it. In a supersonic jet differences
 * of pressure travel like waves, with the way downstream in the place of time: they bounce off the flaps and side walls, and off the
 * free surface with the opposite sign. Because the lips end in points, the first waves start from slanting edges, which gives
 * cells with arms that reach to the corners instead of the plain rings of a round nozzle. Mixing wears down the finest waves first.
 */
export function shockCells(): Float32Array {
  const { x: nx, y: ny, z: nz, from, len } = CELLS,
    { half, high, wall, upper, lower } = LIPS,
    n = nx * ny,
    out = new Float32Array(n * nz),
    dz = 0.01,
    top = new Float32Array(nx),
    bottom = new Float32Array(nx);
  for (let i = 0; i < nx; i++) {
    const k = 1 - (i + 0.5) / nx;
    top[i] = upper[0] + upper[1] * k;
    bottom[i] = lower[0] + lower[1] * k;
  }
  let P = new Float32Array(n).fill(1),
    Q = new Float32Array(n).fill(1),
    N = new Float32Array(n),
    row = 0;
  // the curvature of the field at one point; beyond an edge it goes on as its mirror image, with the sign of that edge
  const bend = (F: Float32Array, i: number, j: number, z: number, ax: number, ay: number) => {
    const c = i * ny + j,
      f = F[c],
      l = i ? F[c - ny] : f,
      r = i < nx - 1 ? F[c + ny] : z < wall ? f : -f,
      d = j ? F[c - 1] : z < bottom[i] ? f : -f,
      u = j < ny - 1 ? F[c + 1] : z < top[i] ? f : -f;
    return (l + r - 2 * f) * ax + (d + u - 2 * f) * ay;
  };
  for (let z = 0; row < nz; z += dz) {
    while (row < nz && z >= from + ((row + 0.5) / nz) * len) out.set(P, row++ * n);
    const k = Math.max(1 - SHRINK * z, 0.35),
      ax = (nx / (half * k)) ** 2,
      ay = (ny / (2 * high * k)) ** 2,
      stiff = 4 * (ax + ay),
      c = Math.min((dz / BETA) ** 2, 2.2 / stiff),
      nu = Math.min((0.0012 + 0.0009 * z) * dz, 0.35 / stiff);
    for (let i = 0; i < nx; i++)
      for (let j = 0; j < ny; j++) {
        const q = i * ny + j,
          v = P[q] - Q[q];
        N[q] = P[q] + v * (1 - 0.05 * dz) + c * bend(P, i, j, z, ax, ay);
        N[q] += nu * (bend(P, i, j, z, ax, ay) - bend(Q, i, j, z, ax, ay));
      }
    [Q, P, N] = [P, N, Q];
  }
  return out;
}

/** The same as a texture: red is the pressure, green is the pressure smeared along the jet, for rays that run along it. */
export function cellTexture(): THREE.Data3DTexture {
  const { x: nx, y: ny, z: nz, low, span, len } = CELLS,
    p = shockCells(),
    n = nx * ny,
    d = new Uint8Array(n * nz * 2),
    R = Math.round((0.6 / len) * nz),
    W = Array.from({ length: 2 * R + 1 }, (_, i) => Math.exp(-0.5 * (((i - R) / R) * 2.2) ** 2)),
    sum = W.reduce((a, b) => a + b, 0),
    u8 = (v: number) => Math.round(clamp((v - low) / span, 0, 1) * 255);
  for (let k = 0; k < nz; k++)
    for (let i = 0; i < nx; i++)
      for (let j = 0; j < ny; j++) {
        const o = ((k * ny + j) * nx + i) * 2;
        let s = 0;
        for (let m = -R; m <= R; m++) s += W[m + R] * p[clamp(k + m, 0, nz - 1) * n + i * ny + j];
        d[o] = u8(p[k * n + i * ny + j]);
        d[o + 1] = u8(s / sum);
      }
  const t = new THREE.Data3DTexture(d as never, nx, ny, nz);
  t.name = 'shock cells';
  t.format = THREE.RGFormat;
  t.type = THREE.UnsignedByteType;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.ClampToEdgeWrapping;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

/** Half the height between the flaps at their ends, in metres, for a nozzle opened by `nz` (0..1). */
export const exitHalf = (nz: number) => lerp(0.169, 0.343, nz);
