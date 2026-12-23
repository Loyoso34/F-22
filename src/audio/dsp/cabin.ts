import { WARN } from './params';
import { Noise, OnePole, Osc, Pink, Svf, wavetable } from './units';

const HUM = wavetable(
    [
      [1, 1],
      [2, 0.5],
      [3, 0.6],
      [5, 0.25],
      [7, 0.12],
    ],
    21,
  ),
  PUMP = wavetable(
    [
      [1, 0.5],
      [9, 1],
      [18, 0.3],
    ],
    23,
  ),
  TONE = wavetable(
    [
      [1, 1],
      [3, 0.28],
      [5, 0.1],
    ],
    25,
  ),
  PLAIN = wavetable(
    [
      [1, 1],
      [2, 0.12],
    ],
    27,
  );
/** What the pilot hears besides the engines: air rushing over the canopy, conditioning, pumps, breathing. */
export class Cabin {
  private readonly n = new Noise(31);
  private readonly pink = new Pink();
  private readonly rush = new Svf();
  private readonly rush2 = new Svf();
  private readonly boundary = new OnePole();
  private readonly shake = new Svf();
  private readonly ecs = new Svf();
  private readonly breathF = new Svf();
  private readonly breathG = new Svf();
  private readonly slow = new OnePole();
  private readonly hum = new Osc(HUM);
  private readonly pump = new Osc(PUMP);
  private readonly act = new Svf();
  private ph = 0;
  private inc = 0;
  private aW = 0;
  private aW2 = 0;
  private aB = 0;
  private aE = 0;
  private aH = 0;
  private aP = 0;
  private aBr = 0;
  private strain = 0;
  private env = 0;
  private readonly open = new Svf();
  private aO = 0;
  left = 0;
  right = 0;
  constructor(private readonly sr: number) {
    this.slow.set(2.2, sr);
    this.ecs.set(1050, 0.45, sr);
    this.act.set(760, 1.6, sr);
    this.breathF.set(1250, 1.1, sr);
    this.breathG.set(520, 1.0, sr);
  }
  /** wind: dynamic pressure relative to 30 kPa; buffet 0..1; open: canopy 0..1; load: excess load factor */
  set(
    wind: number,
    mach: number,
    buffet: number,
    open: number,
    power: number,
    breath: number,
    load: number,
    hyd: number,
  ) {
    const sr = this.sr,
      w = Math.pow(wind, 0.75);
    this.rush.set(260 + 420 * Math.min(1.6, w), 0.45, sr);
    this.rush2.set(1500 + 900 * Math.min(1.5, mach), 0.55, sr);
    this.boundary.set(5200, sr);
    this.shake.set(13 + 5 * mach, 1.6, sr);
    this.aW = 0.078 * w;
    this.aW2 = 0.046 * w * (0.7 + 0.5 * Math.min(1.4, mach));
    this.aB = buffet;
    this.aE = 0.028 * power;
    this.aH = 0.0075 * power;
    this.aP = hyd;
    this.aBr = breath * (0.03 + 0.028 * Math.min(1, load / 6));
    this.strain = Math.min(1, load / 6);
    this.inc = 1 / ((3.9 - 1.7 * this.strain) * sr);
    this.open.set(420 + 500 * wind, 0.6, sr);
    this.aO = open * (0.03 + 0.2 * w);
  }
  tick() {
    const w = this.n.next(),
      w2 = this.n.next(),
      p = this.pink.next(w),
      sl = 1 + this.slow.lp(w2) * 18;
    this.rush.tick(p);
    this.rush2.tick(w2);
    this.shake.tick(w);
    const bf = this.shake.band * 9,
      gust = sl * (1 + bf * 0.8 * this.aB);
    const a = this.rush.band * 3.2 * this.aW * gust,
      b = this.boundary.lp(this.rush2.band) * this.aW2 * gust,
      sh = bf * this.aB * 0.1;
    this.ecs.tick(w2);
    const cond = this.ecs.band * this.aE + this.hum.next(400 / this.sr) * this.aH;
    this.act.tick(w);
    const hy = (this.pump.next(96 / this.sr) * 0.01 + this.act.band * 0.05) * this.aP;
    // a mask: valve, inhale, short pause, longer exhale; heavier under load
    this.ph += this.inc;
    if (this.ph >= 1) this.ph -= 1;
    const t = this.ph,
      inh = t < 0.36 ? Math.sin((t / 0.36) * Math.PI) ** 0.8 : 0,
      exh = t > 0.46 && t < 0.96 ? Math.sin(((t - 0.46) / 0.5) * Math.PI) ** 0.6 * (1 - 0.35 * t) : 0;
    this.env += ((inh > 0 ? inh : exh * 0.75) - this.env) * 0.002;
    this.breathF.tick(w);
    this.breathG.tick(w2);
    const br =
      (inh > 0 ? this.breathF.band * 1.0 : this.breathG.band * 1.25 + this.breathF.band * 0.25) *
      this.env *
      this.aBr *
      3.2;
    this.open.tick(p);
    const op = this.open.band * 2.6 * this.aO * sl,
      m = sh + cond + hy + br,
      side = b * 0.35;
    this.left = a + b + side + m + op;
    this.right = a + b - side + m + op;
  }
}
/** Warning tones, one at a time by priority. */
export class Warnings {
  private readonly osc = new Osc(TONE);
  private readonly osc2 = new Osc(PLAIN);
  private t = 0;
  private g = 0;
  private last = 0;
  constructor(private readonly sr: number) {}
  tick(mask: number): number {
    if (mask !== this.last) {
      if (!this.last) this.t = 0;
      this.last = mask;
    }
    this.t += 1 / this.sr;
    const t = this.t;
    let f = 700,
      on = 0,
      k = 0.17,
      plain = false;
    if (mask & WARN.pullup) {
      const c = (t * 1.55) % 1;
      f = 430 * Math.pow(2.5, Math.min(1, c / 0.62));
      on = c < 0.66 ? 1 : 0;
      k = 0.24;
    } else if (mask & WARN.aoa) {
      f = 1580;
      on = (t * 9) % 1 < 0.5 ? 1 : 0;
      k = 0.13;
      plain = true;
    } else if (mask & WARN.overg) {
      f = 960;
      on = (t * 5) % 1 < 0.55 ? 1 : 0;
      k = 0.14;
    } else if (mask & WARN.speed) {
      const c = (t * 6.5) % 1;
      f = 1250 - 500 * c;
      on = c < 0.22 ? 1 : 0;
      k = 0.18;
    } else if (mask & WARN.gear) {
      f = 262;
      on = (t * 2) % 1 < 0.72 ? 1 : 0;
      k = 0.18;
    }
    this.g += (on * k - this.g) * 0.006;
    const o = plain ? this.osc2 : this.osc;
    return o.next(f / this.sr) * this.g;
  }
}
