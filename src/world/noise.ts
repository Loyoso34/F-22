/** Fast coherent noise for world generation. Deterministic across threads and platforms. */
const P = new Uint8Array(512),
  GX = new Float64Array(256),
  GZ = new Float64Array(256);
{
  let s = 0x2f6e2b1;
  const r = () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [p[i], p[j]] = [p[j], p[i]];
  }
  for (let i = 0; i < 512; i++) P[i] = p[i & 255];
  for (let i = 0; i < 256; i++) {
    const a = ((i * 0.61803398875) % 1) * Math.PI * 2;
    GX[i] = Math.cos(a) * 1.6;
    GZ[i] = Math.sin(a) * 1.6;
  }
}
/** Gradient noise, roughly -1..1. */
export function noise2(x: number, z: number, seed = 0): number {
  const X = Math.floor(x),
    Z = Math.floor(z),
    fx = x - X,
    fz = z - Z,
    i = (X + seed * 37) & 255,
    j = (Z + seed * 101) & 255;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10),
    v = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
  const a = P[P[i] + j],
    b = P[P[i + 1] + j],
    c = P[P[i] + j + 1],
    d = P[P[i + 1] + j + 1];
  const n0 = GX[a] * fx + GZ[a] * fz,
    n1 = GX[b] * (fx - 1) + GZ[b] * fz,
    n2 = GX[c] * fx + GZ[c] * (fz - 1),
    n3 = GX[d] * (fx - 1) + GZ[d] * (fz - 1);
  return n0 + (n1 - n0) * u + (n2 + (n3 - n2) * u - n0 - (n1 - n0) * u) * v;
}
export function fbm2(x: number, z: number, oct: number, seed = 0, gain = 0.5): number {
  let s = 0,
    a = 1;
  for (let k = 0; k < oct; k++) {
    s += a * noise2(x, z, seed + k);
    a *= gain;
    x = x * 2.03 + 11.7;
    z = z * 2.03 - 5.3;
  }
  return s;
}
export const hash01 = (x: number, z: number, s = 0): number => {
  let n = (Math.imul(x | 0, 374761393) + Math.imul(z | 0, 668265263) + Math.imul(s | 0, 1274126177)) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  n ^= n >>> 16;
  return (n >>> 0) / 4294967296;
};

// ---------------------------------------------------------------- directional gully noise
const CN = 1024,
  CT = new Float64Array(CN + 1),
  ET = new Float64Array(513),
  HX = new Float64Array(256),
  HZ = new Float64Array(256);
for (let i = 0; i <= CN; i++) CT[i] = Math.cos((i / CN) * Math.PI * 2);
for (let i = 0; i <= 512; i++) ET[i] = Math.exp(-(i / 64) * 2);
for (let i = 0; i < 256; i++) {
  HX[i] = hash01(i, 7, 3) * 0.5;
  HZ[i] = hash01(i, 13, 5) * 0.5;
}
/** Result of the last gully() call: value and derivative-like terms used to branch the next octave. */
export const G = { v: 0, dx: 0, dz: 0 };
/**
 * Stripes that run down the slope: wave fronts perpendicular to (dx, dz), blended between jittered cells.
 * After the cellular erosion noise published by C. John; only the idea is shared, the code is ours.
 */
export function gully(x: number, z: number, dx: number, dz: number): void {
  const X = Math.floor(x),
    Z = Math.floor(z),
    fx = x - X,
    fz = z - Z;
  let s = 0,
    w = 0,
    gx = 0,
    gz = 0;
  for (let j = -1; j <= 2; j++)
    for (let i = -1; i <= 2; i++) {
      const h = P[P[(X + i) & 255] + ((Z + j) & 255)],
        px = fx - i + HX[h],
        pz = fz - j + HZ[h],
        d = px * px + pz * pz;
      if (d >= 4) continue;
      const e = ET[(d * 64) | 0];
      let m = px * dx + pz * dz;
      m -= Math.floor(m);
      const c = CT[(m * CN) | 0];
      let q = m + 0.25;
      q -= Math.floor(q);
      const sn = CT[(q * CN) | 0]; // cos(m + 90 deg) = -sin
      w += e;
      s += c * e;
      gx += sn * (px + dx) * e;
      gz += sn * (pz + dz) * e;
    }
  const k = 1 / w;
  G.v = s * k;
  G.dx = gx * k;
  G.dz = gz * k;
}
