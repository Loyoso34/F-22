import type { ShotKind } from './params';
import { Noise, OnePole, Svf, TAU } from './units';

/** modes: frequency Hz, level, decay s. noise: level, attack s, decay s, centre Hz, Q, glide of the centre per second (factor). bus 0 heard everywhere, 1 cockpit only */
interface Recipe {
  modes: readonly (readonly [number, number, number])[];
  noise?: readonly [number, number, number, number, number, number];
  len: number;
  bus?: 1;
}
const RECIPES: Record<Exclude<ShotKind, 'boom' | 'chirp'>, Recipe> = {
  tap: {
    modes: [
      [1450, 0.05, 0.012],
      [2300, 0.03, 0.008],
    ],
    len: 0.08,
  },
  switch: {
    modes: [
      [880, 0.1, 0.012],
      [2150, 0.09, 0.01],
      [3900, 0.05, 0.006],
    ],
    noise: [0.12, 0.0004, 0.006, 3200, 0.8, 1],
    len: 0.1,
  },
  detent: {
    modes: [
      [320, 0.14, 0.018],
      [1150, 0.07, 0.012],
    ],
    noise: [0.07, 0.0005, 0.008, 1500, 0.8, 1],
    len: 0.1,
  },
  thump: {
    modes: [
      [34, 0.42, 0.16],
      [57, 0.38, 0.11],
      [96, 0.16, 0.07],
      [148, 0.07, 0.05],
    ],
    noise: [0.3, 0.002, 0.05, 190, 0.7, 0.4],
    len: 0.8,
  },
  clunk: {
    modes: [
      [78, 0.26, 0.1],
      [131, 0.22, 0.09],
      [214, 0.13, 0.07],
      [347, 0.07, 0.05],
      [610, 0.04, 0.03],
    ],
    noise: [0.16, 0.001, 0.03, 700, 0.8, 0.6],
    len: 0.6,
  },
  ignite: {
    modes: [
      [31, 0.5, 0.26],
      [44, 0.34, 0.2],
    ],
    noise: [0.75, 0.05, 0.28, 150, 0.6, 2.6],
    len: 1.4,
  },
  blast: {
    modes: [
      [27, 0.8, 0.5],
      [41, 0.6, 0.35],
    ],
    noise: [1.9, 0.003, 0.95, 260, 0.45, 0.45],
    len: 4,
  },
  crunch: {
    modes: [
      [92, 0.3, 0.1],
      [173, 0.25, 0.12],
      [411, 0.17, 0.1],
      [927, 0.1, 0.07],
    ],
    noise: [0.7, 0.001, 0.16, 900, 0.6, 0.3],
    len: 1,
  },
  caution: {
    modes: [
      [1046.5, 0.16, 0.22],
      [2093, 0.05, 0.12],
    ],
    len: 0.9,
    bus: 1,
  },
  alarm: {
    modes: [
      [880, 0.16, 0.16],
      [1318.5, 0.14, 0.16],
      [2637, 0.04, 0.08],
    ],
    len: 0.8,
    bus: 1,
  },
  slab: {
    modes: [
      [41, 0.2, 0.045],
      [73, 0.13, 0.035],
    ],
    noise: [0.06, 0.002, 0.018, 240, 0.8, 1],
    len: 0.2,
  },
};
/** One sounding event: a handful of decaying resonances plus a shaped burst of noise. */
class Shot {
  on = false;
  bus = 0;
  private t = 0;
  private len = 0;
  private kind: ShotKind = 'tap';
  private level = 0;
  private nm = 0;
  private readonly c = new Float32Array(6);
  private readonly s = new Float32Array(6);
  private readonly re = new Float32Array(6);
  private readonly im = new Float32Array(6);
  private readonly d = new Float32Array(6);
  private readonly f = new Svf();
  private readonly f2 = new Svf();
  private readonly f3 = new Svf();
  private readonly lp = new OnePole();
  private nz: Recipe['noise'];
  private centre = 0;
  private k = 0;
  private T = 0.09;
  constructor(
    private readonly sr: number,
    private readonly n: Noise,
  ) {}
  start(kind: ShotKind, level: number, tone: number, wait: number) {
    const sr = this.sr;
    this.on = true;
    this.kind = kind;
    this.t = -wait;
    this.level = level;
    this.nz = undefined;
    this.nm = 0;
    this.bus = 0;
    if (kind === 'boom') {
      this.T = 0.085 + 0.05 * tone;
      this.len = 3.4;
      this.lp.set(3200 - 2300 * tone, sr);
      this.f.set(52, 0.7, sr);
      return;
    }
    if (kind === 'chirp') {
      this.len = 0.62;
      this.f.set(1020 * tone, 7, sr);
      this.f2.set(1630 * tone, 9, sr);
      this.f3.set(640 * tone, 4, sr);
      return;
    }
    const R = RECIPES[kind];
    this.len = R.len;
    this.bus = R.bus ?? 0;
    this.nm = R.modes.length;
    R.modes.forEach(([f, a, d], i) => {
      const w = (TAU * f * tone) / sr;
      this.c[i] = Math.cos(w);
      this.s[i] = Math.sin(w);
      this.re[i] = 0;
      this.im[i] = a;
      this.d[i] = Math.exp(-1 / (d * sr));
    });
    this.nz = R.noise;
    if (R.noise) {
      this.centre = R.noise[3] * tone;
      this.k = 0;
    }
  }
  tick(): number {
    const t = this.t;
    this.t += 1 / this.sr;
    if (t < 0) return 0;
    if (t > this.len) {
      this.on = false;
      return 0;
    }
    if (this.kind === 'boom') {
      const T = this.T,
        N = t < T ? 1 - (2 * t) / T : 0,
        r = this.f.tick(this.n.next()) * 5 * Math.exp(-t / 0.75) * (t < 0.02 ? t / 0.02 : 1);
      return (this.lp.lp(N) * 1.25 + r * 0.55) * this.level;
    }
    if (this.kind === 'chirp') {
      const e = Math.min(1, t / 0.006) * Math.exp(-t / 0.11),
        x = this.n.next();
      this.f.tick(x);
      this.f2.tick(x);
      this.f3.tick(x);
      return (this.f.band * 0.9 + this.f2.band * 0.6 + this.f3.band * 0.7) * e * this.level * 1.5;
    }
    let y = 0;
    for (let i = 0; i < this.nm; i++) {
      const a = this.re[i],
        b = this.im[i],
        d = this.d[i];
      this.re[i] = (a * this.c[i] - b * this.s[i]) * d;
      this.im[i] = (a * this.s[i] + b * this.c[i]) * d;
      y += this.re[i];
    }
    if (this.nz) {
      const [a, at, dc, , q, gl] = this.nz;
      if (this.k-- <= 0) {
        this.k = 32;
        this.f.set(Math.max(30, this.centre * Math.pow(gl, t)), q, this.sr);
      }
      this.f.tick(this.n.next());
      y += this.f.band * 1.5 * a * Math.min(1, t / at) * Math.exp(-t / dc);
    }
    return y * this.level;
  }
}
/** Fixed pool of voices; the oldest gives way when all are busy. */
export class ShotPool {
  private readonly v: Shot[];
  private i = 0;
  open = 0;
  cockpit = 0;
  constructor(sr: number, n: Noise, size = 14) {
    this.v = Array.from({ length: size }, () => new Shot(sr, n));
  }
  start(k: ShotKind, level: number, tone: number, wait = 0) {
    const free = this.v.find((x) => !x.on) ?? this.v[this.i++ % this.v.length];
    free.start(k, level, tone, wait);
  }
  tick() {
    let a = 0,
      b = 0;
    for (const s of this.v)
      if (s.on) {
        const y = s.tick();
        if (s.bus) b += y;
        else a += y;
      }
    this.open = a;
    this.cockpit = b;
  }
}
