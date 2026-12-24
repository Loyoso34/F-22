import type { Rdt } from '../core/rdt';

export interface RasterMeta {
  n: number;
  cell: number;
  x0: number;
  z0: number;
  enc: [number, number, number, number];
}

/** Height raster with uniform cubic B-spline reconstruction: smooth slopes, exact on constant areas. */
export class HeightRaster {
  readonly n: number;
  readonly cell: number;
  readonly x0: number;
  readonly z0: number;
  private readonly d: Uint16Array;
  private readonly lut: Float32Array;
  constructor(img: { data: Uint16Array }, m: RasterMeta) {
    this.n = m.n;
    this.cell = m.cell;
    this.x0 = m.x0;
    this.z0 = m.z0;
    this.d = img.data;
    const [z0, fine, coarse, c0] = m.enc;
    let top = 0;
    for (let i = 0; i < this.d.length; i += 1) if (this.d[i] > top) top = this.d[i];
    this.lut = new Float32Array(top + 1);
    for (let c = 0; c <= top; c++) this.lut[c] = c >= c0 ? (c - c0) * fine - z0 : -z0 - (c0 - c) * coarse;
  }
  get size() {
    return this.n * this.cell;
  }
  /** Metres inside the border, negative outside. */
  inside(x: number, z: number) {
    const a = x - this.x0,
      b = z - this.z0,
      s = this.size;
    return Math.min(a, b, s - a, s - b);
  }
  sample(x: number, z: number): number {
    const n = this.n,
      u = (x - this.x0) / this.cell - 0.5,
      v = (z - this.z0) / this.cell - 0.5,
      i = Math.floor(u),
      j = Math.floor(v),
      f = u - i,
      g = v - j;
    weights(f, WX, 0);
    weights(g, WZ, 0);
    let s = 0;
    for (let b = 0; b < 4; b++) {
      const r = clampi(j - 1 + b, n) * n;
      let t = 0;
      for (let a = 0; a < 4; a++) t += WX[a] * this.lut[this.d[r + clampi(i - 1 + a, n)]];
      s += t * WZ[b];
    }
    return s;
  }
  /** Resample onto a regular grid (separable, much faster than point sampling). `o` receives nx*nz values. */
  grid(x: number, z: number, step: number, nx: number, nz: number, o: Float32Array) {
    const n = this.n,
      inv = step / this.cell,
      u0 = (x - this.x0) / this.cell - 0.5,
      v0 = (z - this.z0) / this.cell - 0.5;
    if (inv >= 1.5) {
      this.coarse(u0, v0, inv, nx, nz, o);
      return;
    }
    const j0 = Math.floor(v0) - 1,
      rows = Math.floor(v0 + inv * (nz - 1)) + 2 - j0 + 1;
    const T = new Float32Array(rows * nx),
      W = new Float64Array(nx * 4),
      I = new Int32Array(nx);
    for (let a = 0; a < nx; a++) {
      const u = u0 + a * inv,
        i = Math.floor(u);
      I[a] = i - 1;
      weights(u - i, W, a * 4);
    }
    for (let r = 0; r < rows; r++) {
      const q = clampi(j0 + r, n) * n;
      for (let a = 0; a < nx; a++) {
        const i = I[a],
          w = a * 4;
        let t = 0;
        for (let k = 0; k < 4; k++) t += W[w + k] * this.lut[this.d[q + clampi(i + k, n)]];
        T[r * nx + a] = t;
      }
    }
    for (let b = 0; b < nz; b++) {
      const v = v0 + b * inv,
        j = Math.floor(v);
      weights(v - j, WZ, 0);
      const r = (j - 1 - j0) * nx,
        q = b * nx;
      for (let a = 0; a < nx; a++)
        o[q + a] = T[r + a] * WZ[0] + T[r + nx + a] * WZ[1] + T[r + 2 * nx + a] * WZ[2] + T[r + 3 * nx + a] * WZ[3];
    }
  }
  /** Box-filtered lookup for grids much coarser than the raster. */
  private coarse(u0: number, v0: number, inv: number, nx: number, nz: number, o: Float32Array) {
    const n = this.n,
      k = Math.min(8, Math.max(2, Math.round(inv))),
      h = inv / k;
    for (let b = 0; b < nz; b++)
      for (let a = 0; a < nx; a++) {
        let s = 0;
        for (let q = 0; q < k; q++) {
          const r = clampi(Math.round(v0 + b * inv + (q - (k - 1) / 2) * h), n) * n;
          for (let p = 0; p < k; p++)
            s += this.lut[this.d[r + clampi(Math.round(u0 + a * inv + (p - (k - 1) / 2) * h), n)]];
        }
        o[b * nx + a] = s / (k * k);
      }
  }
}
const WX = new Float64Array(4),
  WZ = new Float64Array(4);
const clampi = (i: number, n: number) => (i < 0 ? 0 : i >= n ? n - 1 : i);
/** The four weights of a cubic B-spline at `f` between its two middle points. */
export function weights(f: number, w: Float64Array, o: number) {
  const g = 1 - f;
  w[o] = (g * g * g) / 6;
  w[o + 1] = (4 + f * f * (3 * f - 6)) / 6;
  w[o + 2] = (4 + g * g * (3 * g - 6)) / 6;
  w[o + 3] = (f * f * f) / 6;
}

/** Climate raster: moisture, tree cover, red rock or wetland, water clarity. Bilinear. */
export class BiomeRaster {
  readonly out = new Float64Array(5);
  constructor(
    private readonly img: Rdt,
    private readonly m: { n: number; cell: number; x0: number; z0: number },
  ) {}
  /** Fills out: moist, tree, red, wet, murk (0..1). */
  sample(x: number, z: number) {
    const n = this.m.n,
      u = (x - this.m.x0) / this.m.cell - 0.5,
      v = (z - this.m.z0) / this.m.cell - 0.5,
      i = Math.floor(u),
      j = Math.floor(v),
      f = u - i,
      g = v - j,
      d = this.img.data,
      o = this.out;
    o[0] = o[1] = o[2] = o[3] = o[4] = 0;
    for (let b = 0; b < 2; b++)
      for (let a = 0; a < 2; a++) {
        const w = (a ? f : 1 - f) * (b ? g : 1 - g),
          k = (clampi(j + b, n) * n + clampi(i + a, n)) * 4,
          t = d[k + 2];
        o[0] += w * d[k];
        o[1] += w * d[k + 1];
        if (t >= 128) o[2] += w * (t - 128);
        else o[3] += w * t;
        o[4] += w * d[k + 3];
      }
    o[0] /= 255;
    o[1] /= 255;
    o[2] /= 124;
    o[3] /= 124;
    o[4] /= 255;
    return o;
  }
}
