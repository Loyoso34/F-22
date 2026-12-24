/**
 * Spherical atmosphere: Rayleigh, Mie, ozone and an optional low fog layer.
 * Method after Hillaire, "A Scalable and Production Ready Sky and Atmosphere Rendering Technique" (EGSR 2020).
 * All lengths in kilometres. The two lookup tables are computed here on the CPU because the simulation
 * also needs sun colour and ambient light; the GPU only integrates views.
 */
export const RG = 6360,
  RT = 6460;
export const T_W = 256,
  T_H = 64,
  MS_N = 32;

export interface AtmoParams {
  /** aerosol multiplier: 1 is exceptionally clear, 6 typical coastal air, 25 hazy */
  mie: number;
  /** extra ground fog extinction per km and its scale height in km */
  fog: number;
  fogH: number;
}
export type RGB = [number, number, number];
export const RAY: RGB = [5.802e-3, 13.558e-3, 33.1e-3],
  H_RAY = 8;
export const MIE_S = 3.996e-3,
  MIE_A = 0.444e-3,
  H_MIE = 1.2,
  MIE_G = 0.8;
/** Ozone averaged over the bands of the display primaries. Single wavelengths miss the absorption peak near 600 nm and turn twilight purple. */
export const OZ: RGB = [1.65e-3, 1.75e-3, 0.11e-3];

export const distTop = (h: number, mu: number) => {
  const r = RG + h;
  return Math.max(0, -r * mu + Math.sqrt(Math.max(0, r * r * (mu * mu - 1) + RT * RT)));
};
export const distGround = (h: number, mu: number) => {
  const r = RG + h,
    d = r * r * (mu * mu - 1) + RG * RG;
  return d < 0 || mu > 0 ? -1 : -r * mu - Math.sqrt(d);
};
/** Cosine of the geometric horizon seen from height h. */
export const horizonMu = (h: number) => -Math.sqrt(Math.max(0, h * (2 * RG + h))) / (RG + h);

function extinction(h: number, p: AtmoParams, o: RGB): RGB {
  const r = Math.exp(-h / H_RAY),
    m = Math.exp(-h / H_MIE) * p.mie,
    f = p.fog * Math.exp(-h / p.fogH),
    z = Math.max(0, 1 - Math.abs(h - 25) / 15);
  for (let i = 0; i < 3; i++) o[i] = RAY[i] * r + (MIE_S + MIE_A) * m + f + OZ[i] * z;
  return o;
}

export class AtmosphereModel {
  readonly transmittance = new Float32Array(T_W * T_H * 4);
  readonly multi = new Float32Array(MS_N * MS_N * 4);
  constructor(public params: AtmoParams) {
    this.compute(params);
  }

  compute(p: AtmoParams) {
    this.params = p;
    const e: RGB = [0, 0, 0],
      H = Math.sqrt(RT * RT - RG * RG),
      T = this.transmittance;
    for (let j = 0; j < T_H; j++) {
      const rho = (H * j) / (T_H - 1),
        h = Math.sqrt(rho * rho + RG * RG) - RG,
        r = RG + h;
      for (let i = 0; i < T_W; i++) {
        const dmin = RT - r,
          dmax = rho + H,
          d = dmin + ((dmax - dmin) * i) / (T_W - 1);
        const mu = d === 0 ? 1 : Math.max(-1, Math.min(1, (H * H - rho * rho - d * d) / (2 * r * d)));
        let a = 0,
          b = 0,
          c = 0;
        const n = 40;
        for (let k = 0; k < n; k++) {
          const t = (d * (k + 0.5)) / n,
            hh = Math.sqrt(r * r + t * t + 2 * r * mu * t) - RG;
          extinction(Math.max(0, hh), p, e);
          a += e[0];
          b += e[1];
          c += e[2];
        }
        const s = d / n,
          o = (j * T_W + i) * 4;
        T[o] = Math.exp(-a * s);
        T[o + 1] = Math.exp(-b * s);
        T[o + 2] = Math.exp(-c * s);
        T[o + 3] = 1;
      }
    }
    this.computeMulti(p);
  }

  /** Bilinear transmittance to the top of the atmosphere. */
  sampleT(h: number, mu: number, o: RGB): RGB {
    const H = Math.sqrt(RT * RT - RG * RG),
      rho = Math.sqrt(Math.max(0, h * (2 * RG + h))),
      r = RG + h;
    const d = distTop(h, mu),
      dmin = RT - r,
      dmax = rho + H;
    const x = Math.min(1, Math.max(0, (d - dmin) / (dmax - dmin))) * (T_W - 1),
      y = Math.min(1, rho / H) * (T_H - 1);
    return bilinear(this.transmittance, T_W, T_H, x, y, o);
  }
  sampleMs(h: number, muS: number, o: RGB): RGB {
    return bilinear(
      this.multi,
      MS_N,
      MS_N,
      Math.min(1, Math.max(0, muS * 0.5 + 0.5)) * (MS_N - 1),
      Math.min(1, Math.max(0, h / (RT - RG))) * (MS_N - 1),
      o,
    );
  }
  /** Direct light colour reaching height h (km) for sun elevation cosine mu, including the soft terminator. */
  sunColor(h: number, mu: number, o: RGB): RGB {
    this.sampleT(h, mu, o);
    const v = Math.min(1, Math.max(0, (mu - horizonMu(h) + 0.0046) / 0.0092)),
      k = v * v * (3 - 2 * v);
    o[0] *= k;
    o[1] *= k;
    o[2] *= k;
    return o;
  }

  private computeMulti(p: AtmoParams) {
    const N = 8,
      steps = 20,
      iso = 1 / (4 * Math.PI),
      T: RGB = [0, 0, 0],
      e: RGB = [0, 0, 0];
    const alb = 0.3;
    for (let j = 0; j < MS_N; j++)
      for (let i = 0; i < MS_N; i++) {
        const muS = (i / (MS_N - 1)) * 2 - 1,
          h = Math.max(0.005, (j / (MS_N - 1)) * (RT - RG)),
          r = RG + h;
        const sx = Math.sqrt(Math.max(0, 1 - muS * muS));
        const L: RGB = [0, 0, 0],
          F: RGB = [0, 0, 0];
        for (let a = 0; a < N; a++)
          for (let b = 0; b < N; b++) {
            const cz = 1 - (2 * (a + 0.5)) / N,
              sz = Math.sqrt(1 - cz * cz),
              ph = (2 * Math.PI * (b + 0.5)) / N,
              dx = sz * Math.cos(ph);
            const g = distGround(h, cz),
              d = g > 0 ? g : distTop(h, cz),
              dt = d / steps;
            let tr = 1,
              tg = 1,
              tb = 1;
            for (let k = 0; k < steps; k++) {
              const t = (k + 0.5) * dt,
                rr = Math.sqrt(r * r + t * t + 2 * r * cz * t),
                hh = Math.max(0, rr - RG);
              const mu = (r * muS + t * (dx * sx + cz * muS)) / rr;
              extinction(hh, p, e);
              const ray = Math.exp(-hh / H_RAY),
                mie = MIE_S * p.mie * Math.exp(-hh / H_MIE) + p.fog * Math.exp(-hh / p.fogH);
              this.sampleT(hh, mu, T);
              const vis = mu > horizonMu(hh) ? 1 : 0;
              for (let c = 0; c < 3; c++) {
                const st = Math.exp(-e[c] * dt),
                  sc = RAY[c] * ray + mie,
                  inS = (1 - st) / Math.max(1e-9, e[c]);
                const tc = c === 0 ? tr : c === 1 ? tg : tb;
                L[c] += tc * inS * sc * T[c] * vis * iso;
                F[c] += tc * inS * sc;
                if (c === 0) tr *= st;
                else if (c === 1) tg *= st;
                else tb *= st;
              }
            }
            if (g > 0) {
              const rr = RG,
                mu = (r * muS + d * (dx * sx + cz * muS)) / rr;
              if (mu > 0) {
                this.sampleT(0, mu, T);
                L[0] += (tr * T[0] * mu * alb) / Math.PI;
                L[1] += (tg * T[1] * mu * alb) / Math.PI;
                L[2] += (tb * T[2] * mu * alb) / Math.PI;
              }
            }
          }
        const o = (j * MS_N + i) * 4;
        for (let c = 0; c < 3; c++) this.multi[o + c] = L[c] / (N * N) / (1 - Math.min(0.98, F[c] / (N * N)));
        this.multi[o + 3] = 1;
      }
  }

  /** Sky radiance (relative to unit sun irradiance) along a direction; used for ambient light on the CPU. */
  sky(h: number, dirY: number, cosVS: number, muS: number, steps: number, o: RGB): RGB {
    const mu = dirY,
      r = RG + h,
      g = distGround(h, mu),
      d = g > 0 ? g : distTop(h, mu);
    const T: RGB = [0, 0, 0],
      M: RGB = [0, 0, 0],
      e: RGB = [0, 0, 0],
      tr: RGB = [1, 1, 1],
      p = this.params;
    const pr = (3 / (16 * Math.PI)) * (1 + cosVS * cosVS),
      G = MIE_G,
      pm = phaseMie(cosVS, G);
    o[0] = o[1] = o[2] = 0;
    let t0 = 0;
    for (let k = 0; k < steps; k++) {
      const t1 = d * ((k + 1) / steps) ** 2,
        dt = t1 - t0,
        t = t0 + dt * 0.4;
      t0 = t1;
      const rr = Math.sqrt(r * r + t * t + 2 * r * mu * t),
        hh = Math.max(0, rr - RG),
        ms = (r * muS + t * cosVS) / rr;
      extinction(hh, p, e);
      this.sunColor(hh, ms, T);
      this.sampleMs(hh, ms, M);
      const ray = Math.exp(-hh / H_RAY),
        mie = MIE_S * p.mie * Math.exp(-hh / H_MIE) + p.fog * Math.exp(-hh / p.fogH);
      for (let c = 0; c < 3; c++) {
        const s = RAY[c] * ray,
          S = T[c] * (s * pr + mie * pm) + M[c] * (s + mie),
          st = Math.exp(-e[c] * dt);
        o[c] += (tr[c] * S * (1 - st)) / Math.max(1e-9, e[c]);
        tr[c] *= st;
      }
    }
    return o;
  }
}
export const phaseMie = (c: number, g: number) =>
  ((3 / (8 * Math.PI)) * ((1 - g * g) * (1 + c * c))) / ((2 + g * g) * Math.pow(1 + g * g - 2 * g * c, 1.5));

function bilinear(a: Float32Array, w: number, h: number, x: number, y: number, o: RGB): RGB {
  const x0 = Math.min(w - 2, Math.floor(x)),
    y0 = Math.min(h - 2, Math.floor(y)),
    fx = x - x0,
    fy = y - y0;
  const i = (y0 * w + x0) * 4,
    j = i + w * 4;
  for (let c = 0; c < 3; c++)
    o[c] = (a[i + c] * (1 - fx) + a[i + 4 + c] * fx) * (1 - fy) + (a[j + c] * (1 - fx) + a[j + 4 + c] * fx) * fy;
  return o;
}
