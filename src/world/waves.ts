import * as THREE from 'three/webgpu';
import { Rng } from '../core/rng';
import { clamp, hyp } from '../core/math';
import {
  Fn,
  cos,
  float,
  floor,
  ivec2,
  length,
  max,
  mod,
  screenCoordinate,
  sin,
  smoothstep,
  sqrt,
  textureLoad,
  twoOutputs,
  uniform,
  table,
  uniformArray,
  vec2,
  vec4,
} from '../render/tsl';
import type { N } from '../render/tsl';
import { Pass, dataTexture, makeTarget, toHalf } from '../render/gpu';
import { smaller } from '../render/mips';

const S = 256,
  CASCADES = 3,
  W = S * CASCADES,
  G = 9.81;
/** Patch sizes in metres: whole fractions of the 4096 m origin wrap, with no common factor so repeats never line up. */
export const PATCH = [4096 / 7, 4096 / 43, 4096 / 263];
/** Mip levels of the results; every user has faded them out before it would need a coarser one. */
export const SEA_LEVELS = 6;
/** wavenumber limits handled by each cascade */
const BAND = [0, ((2 * Math.PI) / PATCH[1]) * 5.5, ((2 * Math.PI) / PATCH[2]) * 5.5, 1e9];
/** Share of the open sea covered with whitecaps at a wind speed in m/s (Monahan and O'Muircheartaigh 1980). */
export const whitecaps = (wind: number) => (wind < 3.5 ? 0 : Math.min(0.08, 3.84e-6 * wind ** 3.41));
/** How many standard deviations a normally distributed value exceeds with probability p < 0.5 (Abramowitz and Stegun 26.2.23). */
const tail = (p: number) => {
  const t = Math.sqrt(-2 * Math.log(p));
  return t - (2.515517 + 0.802853 * t + 0.010328 * t * t) / (1 + 1.432788 * t + 0.189269 * t * t + 0.001308 * t ** 3);
};

/** Texels along the crest that break together, on either side of a point, per cascade. */
const TOGETHER = [[1, 2], [4, 8], []];
/** How fast the memory of a squeezed crest fades, in standard deviations per second. */
const FADE = 0.4;
/** Squeeze, in standard deviations from the mean, that is exceeded on a share p of the sea; fitted to a simulation at 4.5 to 14 m/s. */
const limit = (p: number) => 0.616 * tail(Math.min(p, 0.45)) - 0.143;

export interface SeaState {
  wind: number;
  dir: number;
  fetchKm: number;
  swell: number;
  swellDir: number;
  swellLen: number;
}

/**
 * Ocean surface from a directional wind-sea and swell spectrum, evolved in the frequency domain and transformed with
 * radix-4 FFT passes on the GPU. Three patches cover wavelengths from 600 m swell down to centimetre ripples.
 */
export class Waves {
  /** per cascade: [0] displacement xyz and slope variance, [1] slopes xz, how much the water was squeezed together lately, fold factor */
  readonly out: THREE.RenderTarget[];
  /** the pictures of the first cascade, of the first two, of all */
  private readonly results: THREE.Texture[][];
  private readonly spec: THREE.DataTexture;
  private readonly specData = new Float32Array(W * S * 4);
  private readonly ping: THREE.RenderTarget[];
  private readonly foam = makeTarget(W, S, { filter: THREE.NearestFilter, name: 'foamPrev' });
  private readonly t = uniform(0);
  private readonly dt = uniform(0.016);
  private readonly passes: { pass: Pass; cascade: number }[] = [];
  /** mean square slope of each cascade, for distant roughness */
  readonly mss = uniformArray([0, 0, 0], 'float');
  readonly chop = uniform(1.15);
  /** direction along the crests of the wind sea; standard deviation of the squeeze per cascade */
  private readonly crest = uniform(new THREE.Vector2(0, 1));
  private readonly dev = uniformArray([0, 0, 0], 'float');
  /** squeeze, summed over the cascades, where foam begins and where all is white; mean squeeze of the first two cascades */
  readonly breaking = uniform(new THREE.Vector4(9, 10, 0, 0));
  /** share of the open sea covered with whitecaps */
  readonly white = uniform(0);
  /** significant wave height, m */
  hs = 1;
  state: SeaState = { wind: 7, dir: 0.6, fetchKm: 90, swell: 0.55, swellDir: 0.2, swellLen: 105 };
  constructor() {
    this.spec = dataTexture(new Uint16Array(W * S * 4), W, S, THREE.RGBAFormat, THREE.HalfFloatType, {
      filter: THREE.NearestFilter,
    });
    const o = { count: 2, filter: THREE.NearestFilter as THREE.MagnificationTextureFilter };
    this.ping = [makeTarget(W, S, { ...o, name: 'fftA' }), makeTarget(W, S, { ...o, name: 'fftB' })];
    this.out = PATCH.map((_, i) => {
      const t = makeTarget(S, S, {
        count: 2,
        mip: SEA_LEVELS,
        wrapS: THREE.RepeatWrapping,
        wrapT: THREE.RepeatWrapping,
        name: 'sea' + i,
      });
      for (const x of t.textures) {
        x.anisotropy = 4;
        x.mipmapsAutoUpdate = false; // all at once, see `update`
      }
      return t;
    });
    this.results = this.out.map((_, i) => this.out.slice(0, i + 1).flatMap((t) => t.textures));
    this.build();
    this.setState(this.state);
  }
  private build() {
    const L = table(PATCH, 'float');
    const px = () => floor(screenCoordinate.xy),
      cas = (p: N) => floor(p.x.div(S)),
      loc = (p: N) => vec2(mod(p.x, S), p.y);
    const cmul = (a: N, b: N) => vec2(a.x.mul(b.x).sub(a.y.mul(b.y)), a.x.mul(b.y).add(a.y.mul(b.x)));
    const K = (p: N) => {
      const l = loc(p);
      return l
        .sub(vec2(S).mul(smoothstep(S / 2 - 0.5, S / 2 - 0.4, l)))
        .mul(2 * Math.PI)
        .div(L.element(cas(p).toInt()));
    };
    // --- time evolution, two real fields packed into every complex pair
    const evolve = twoOutputs(() => {
      const p = px().toVar(),
        k = K(p).toVar(),
        kl = max(length(k), 1e-5).toVar(),
        s = textureLoad(this.spec, ivec2(p), 0),
        w = sqrt(kl.mul(G).mul(float(1).add(kl.div(370).pow(2)))).mul(this.t),
        e = vec2(cos(w), sin(w).negate()).toVar(); // crests travel along +k
      const h = cmul(s.xy, e)
          .add(cmul(vec2(s.z, s.w.negate()), vec2(e.x, e.y.negate())))
          .toVar(),
        ih = vec2(h.y.negate(), h.x).toVar(),
        u = k.div(kl).toVar();
      const pack = (a: N, b: N) => a.add(vec2(b.y.negate(), b.x)); // a + i b
      const dx = ih.mul(u.x).negate(),
        dz = ih.mul(u.y).negate();
      return [
        vec4(pack(dx, dz), pack(h, h.mul(k.x.mul(u.y)))),
        vec4(pack(ih.mul(k.x), ih.mul(k.y)), pack(h.mul(k.x.mul(u.x)), h.mul(k.y.mul(u.y)))),
      ];
    });
    const add = (f: N, name: string, to: THREE.RenderTarget, cascade = 0) =>
      this.passes.push({ pass: new Pass(f, name, to), cascade });
    add(evolve, 'seaEvolve', this.ping[0]);
    // --- 4 + 4 radix-4 Stockham passes
    let src = 0;
    for (const vert of [false, true])
      for (let ns = 1; ns < S; ns *= 4) {
        const A = this.ping[src];
        const f = twoOutputs(() => {
          const p = px().toVar(),
            c = cas(p).mul(S).toVar(),
            l = loc(p).toVar(),
            o = vert ? l.y : l.x,
            m = ns * 4;
          const b = floor(o.div(m)).mul(ns).add(mod(o, ns)).toVar(),
            th = mod(o, m)
              .mul((2 * Math.PI) / m)
              .toVar();
          const rd = (t: number, q: number) => {
            const i = b.add((q * S) / 4);
            return textureLoad(A.textures[t], vert ? ivec2(vec2(p.x, i)) : ivec2(vec2(i.add(c), p.y)), 0);
          };
          const w1 = vec2(cos(th), sin(th)).toVar(),
            w2 = vec2(cos(th.mul(2)), sin(th.mul(2))).toVar(),
            w3 = vec2(cos(th.mul(3)), sin(th.mul(3))).toVar();
          const tw = (v: N, w: N) => vec4(cmul(v.xy, w), cmul(v.zw, w)),
            sum = (t: number) =>
              rd(t, 0)
                .add(tw(rd(t, 1).toVar(), w1))
                .add(tw(rd(t, 2).toVar(), w2))
                .add(tw(rd(t, 3).toVar(), w3));
          return [sum(0), sum(1)];
        });
        add(f, `seaFft${vert ? 'V' : 'H'}${ns}`, this.ping[1 - src]);
        src = 1 - src;
      }
    // --- unpack, fold factor, and a memory of how much the crest that has just passed squeezed the water together
    const D = this.ping[src];
    PATCH.forEach((_, i) => {
      const f = twoOutputs(() => {
        const p = floor(screenCoordinate.xy).toVar(),
          q = ivec2(vec2(p.x.add(i * S), p.y)),
          a = textureLoad(D.textures[0], q, 0).toVar(),
          b = textureLoad(D.textures[1], q, 0).toVar(),
          c = this.chop;
        const fold = (a: N, b: N) => b.z.mul(c).negate().add(1).mul(b.w.mul(c).negate().add(1)).sub(a.w.mul(c).pow(2)),
          J = fold(a, b).toVar(),
          s2 = b.x.mul(b.x).add(b.y.mul(b.y)),
          near = TOGETHER[i].flatMap((k) => [-k, k]);
        let squeeze: N = J.oneMinus();
        if (near.length) {
          for (const k of near) {
            const o = mod(p.add(this.crest.mul(k).round()), S).toVar(),
              at = ivec2(vec2(o.x.add(i * S), o.y));
            squeeze = squeeze.add(
              fold(textureLoad(D.textures[0], at, 0), textureLoad(D.textures[1], at, 0)).oneMinus(),
            );
          }
          squeeze = squeeze.div(near.length + 1);
        }
        const old = textureLoad(this.foam.texture, q, 0)[(['x', 'y', 'z'] as const)[i]];
        return [
          vec4(a.x.mul(c), a.z, a.y.mul(c), s2),
          vec4(b.x, b.y, max(old.sub(this.dev.element(i).mul(this.dt).mul(FADE)), squeeze), J),
        ];
      });
      add(f, 'seaOut' + i, this.out[i], i);
    });
    // --- keep the foam of this frame for the next one (atlas position picks the cascade)
    const keep = Fn(() => {
      const q = ivec2(vec2(mod(floor(screenCoordinate.x), S), floor(screenCoordinate.y)));
      return vec4(
        textureLoad(this.out[0].textures[1], q, 0).z,
        textureLoad(this.out[1].textures[1], q, 0).z,
        textureLoad(this.out[2].textures[1], q, 0).z,
        1,
      );
    })();
    add(keep, 'seaFoam', this.foam);
  }

  /** Rebuild the spectrum for a wind and swell. Wind direction is where the wind blows towards, radians from +x to +z. */
  setState(s: SeaState) {
    this.state = s;
    const o = this.specData,
      rng = new Rng(77),
      mss = [0, 0, 0];
    let m0 = 0;
    const U = Math.max(1.5, s.wind),
      F = (G * s.fetchKm * 1000) / (U * U),
      wp = 22 * (G / U) * Math.pow(F, -0.33),
      al = 0.076 * Math.pow(F, -0.22),
      gs = () => {
        const u = Math.sqrt(-2 * Math.log(1 - rng.next())),
          v = rng.next() * 2 * Math.PI;
        return [u * Math.cos(v), u * Math.sin(v)];
      };
    const ws = Math.sqrt((G * 2 * Math.PI) / s.swellLen);
    /** directional wavenumber spectrum */
    const E = (kx: number, kz: number) => {
      const k = hyp(kx, kz),
        w = Math.sqrt(G * k),
        dw = G / (2 * w),
        th = Math.atan2(kz, kx);
      const sg = w <= wp ? 0.07 : 0.09,
        r = Math.exp(-((w - wp) ** 2) / (2 * sg * sg * wp * wp)),
        jon = ((al * G * G) / w ** 5) * Math.exp(-1.25 * (wp / w) ** 4) * 3.3 ** r;
      const sp =
          w < wp ? 6.97 * (w / wp) ** 4.06 : Math.max(0.9, 9.77 * (w / wp) ** (-2.33 - 1.45 * ((U * wp) / G - 1.17))),
        c = Math.cos((th - s.dir) / 2),
        D = norm(sp) * Math.pow(c * c, sp);
      const sw =
          (((s.swell * s.swell) / 16) * Math.exp(-((w - ws) ** 2) / (2 * (0.075 * ws) ** 2))) /
          (0.075 * ws * Math.sqrt(2 * Math.PI)),
        cs = Math.cos((th - s.swellDir) / 2),
        Ds = norm(38) * Math.pow(cs * cs, 38);
      // capillary range: keep ripples visible but bounded
      const hf = 1 / (1 + (k / 55) ** 2);
      return ((jon * D * hf + sw * Ds) * dw) / k;
    };
    for (let c = 0; c < CASCADES; c++) {
      const L = PATCH[c],
        dk = (2 * Math.PI) / L,
        A = new Float32Array(S * S * 2);
      for (let j = 0; j < S; j++)
        for (let i = 0; i < S; i++) {
          const kx = (i < S / 2 ? i : i - S) * dk,
            kz = (j < S / 2 ? j : j - S) * dk,
            k = hyp(kx, kz),
            [g0, g1] = gs();
          if (k < 1e-6 || k < BAND[c] || k >= BAND[c + 1] || i === S / 2 || j === S / 2) continue;
          const e = E(kx, kz),
            a = Math.sqrt(e * dk * dk * 0.5);
          A[(j * S + i) * 2] = g0 * a * Math.SQRT1_2 * 1.0;
          A[(j * S + i) * 2 + 1] = g1 * a * Math.SQRT1_2 * 1.0;
          m0 += e * dk * dk;
          mss[c] += e * dk * dk * k * k;
        }
      for (let j = 0; j < S; j++)
        for (let i = 0; i < S; i++) {
          const q = (j * W + c * S + i) * 4,
            a = (j * S + i) * 2,
            b = (((S - j) % S) * S + ((S - i) % S)) * 2;
          o[q] = A[a];
          o[q + 1] = A[a + 1];
          o[q + 2] = A[b];
          o[q + 3] = A[b + 1];
        }
    }
    this.hs = 4 * Math.sqrt(m0);
    (this.spec.image as { data: Uint16Array }).data.set(toHalf(o));
    this.spec.needsUpdate = true;
    const m = (this.mss as N).array as number[];
    m[0] = mss[0];
    m[1] = mss[1];
    m[2] = Math.max(mss[2], 0.0006 * U);
    // Crests break where the waves of all lengths together squeeze the surface most: short breakers on the back of the long ones. The
    // squeeze varies like the slope of the waves, so its limits follow from the share of the sea that is to be white. The torn web of the
    // foam leaves about a sixth of the area above the lower limit white.
    (this.crest.value as THREE.Vector2).set(-Math.sin(s.dir), Math.cos(s.dir));
    const white = (this.white.value = whitecaps(s.wind)),
      dev = (this.dev as N).array as number[];
    for (let c = 0; c < CASCADES; c++) dev[c] = (this.chop.value as number) * Math.sqrt(mss[c]);
    const all = hyp(dev[0], dev[1]),
      b = this.breaking.value as THREE.Vector4;
    if (white > 0) b.set(all * limit(white * 7), all * limit(white * 0.8), 0.62 * dev[0], 0.49 * dev[1]);
    else b.set(9, 10, 0, 0);
  }
  /** Moves the first `n` cascades on. The waves are a function of time, so whatever nobody looks at can be left out and is right again at once. */
  update(r: THREE.WebGPURenderer, time: number, dt: number, n = CASCADES) {
    if (n < 1) return;
    this.t.value = time % 4096;
    this.dt.value = clamp(dt, 0, 0.1);
    for (const t of [...this.ping, this.foam]) t.viewport.z = S * n;
    for (const { pass, cascade } of this.passes) if (cascade < n) pass.render(r);
    smaller(r, this.results[n - 1]);
  }
  dispose() {
    for (const t of [...this.out, ...this.ping, this.foam]) t.dispose();
    this.spec.dispose();
  }
}
const NORM = new Map<number, number>();
/** Normalisation of cos^2s(theta/2). */
function norm(s: number) {
  const k = Math.round(s * 20);
  let v = NORM.get(k);
  if (v === undefined) {
    let a = 0;
    const n = 256;
    for (let i = 0; i < n; i++) {
      const c = Math.cos(((i + 0.5) / n - 0.5) * Math.PI);
      a += Math.pow(c * c, s);
    }
    v = n / (a * 2 * Math.PI);
    NORM.set(k, v);
  }
  return v;
}
