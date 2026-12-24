import { Delay, Noise, OnePole, Osc, Pink, Svf, wavetable } from './units';

/** Blade rows as heard: strong tones at the blade-passing rate and irregular shaft harmonics from small differences between blades. */
const rows = (blades: number, rough: number, seed: number) => {
  const n = new Noise(seed),
    h: [number, number][] = [];
  for (let k = 1; k <= 72; k++) {
    const near = Math.exp(-(((k - blades) / (blades * 0.42)) ** 2));
    h.push([k, rough * n.uni() * (0.35 + near)]);
  }
  h.push([blades, 1], [blades * 2, 0.42], [blades * 3, 0.16]);
  return h;
};
const FAN_CLEAN = wavetable(rows(23, 0.05, 3), 5),
  FAN_BUZZ = wavetable(rows(17, 0.75, 7), 9),
  CORE = wavetable(rows(19, 0.04, 11), 13),
  GEARS = wavetable(
    [
      [4, 1],
      [8, 0.5],
      [12, 0.35],
      [7, 0.3],
      [21, 0.2],
    ],
    17,
  );
/** Shaft revolutions per second at full speed. */
const N1 = 172,
  N2 = 254;

/**
 * One turbofan as sound sources: mixing noise of the jet with its large and small eddies, shocks that steepen
 * loud pressure waves into the crackle of an afterburning fighter, and the tones of fan and compressor.
 */
export class JetVoice {
  /** sound radiated outside, and what reaches the cockpit through the structure */
  out = 0;
  body = 0;
  private readonly n: Noise;
  private readonly pink = new Pink();
  private readonly rum = new Svf();
  private readonly mid = new Svf();
  private readonly low = new OnePole();
  private readonly hiss = new Svf();
  private readonly hissH = new OnePole();
  private readonly turb = new OnePole();
  private readonly turb2 = new OnePole();
  private readonly steep = new Delay(9);
  private readonly smooth = new OnePole();
  private readonly cockpit = new Svf();
  private readonly cockpit2 = new Svf();
  private readonly fanA = new Osc(FAN_CLEAN);
  private readonly fanB = new Osc(FAN_BUZZ);
  private readonly core = new Osc(CORE);
  private readonly gears = new Osc(GEARS);
  private readonly whineLp = new OnePole();
  private crack = 0;
  private i1 = 0;
  private i2 = 0;
  private aR = 0;
  private aM = 0;
  private aT = 0;
  private rate = 0;
  private kap = 0;
  private aW = 0;
  private aB = 0;
  private aC = 0;
  private aG = 0;
  private dR = 1;
  private dW = 1;
  private flut = 0;
  private wall = 1;
  constructor(
    private readonly sr: number,
    seed: number,
  ) {
    this.n = new Noise(seed);
    this.turb.set(7, sr);
    this.turb2.set(1.3, sr);
    this.smooth.set(14000, sr);
  }
  /** Control-rate update. `jet` dry strength 0..1, `ab` afterburner 0..1, directivity for jet noise and for blade tones. */
  set(n1: number, n2: number, jet: number, ab: number, dirRoar: number, dirWhine: number) {
    const sr = this.sr,
      j = Math.pow(jet, 1.35);
    this.i1 = (n1 * N1) / sr;
    this.i2 = (n2 * N2) / sr;
    this.rum.set(64 + 26 * jet - 10 * ab, 0.8, sr);
    this.mid.set(300 + 520 * jet + 160 * ab, 0.62, sr);
    this.low.set(150 + 60 * jet - 40 * ab, sr);
    this.hiss.set(3400 + 1800 * jet, 0.5, sr);
    this.hissH.set(900 + 600 * jet, sr);
    this.cockpit.set(150 + 110 * jet + 60 * ab, 0.7, sr);
    this.cockpit2.set(620, 0.8, sr);
    this.whineLp.set(6500, sr);
    this.aR = 0.03 * j + 0.085 * ab;
    this.aM = 0.034 * Math.min(1, n2 * 1.6) + 0.135 * j + 0.15 * ab;
    this.aT = 0.03 * Math.min(1, n2 * 1.6) + 0.044 * j + 0.012 * ab;
    this.rate = (14 * j * j + 95 * ab) / sr;
    this.kap = 105 * j * j - 60 * ab;
    const on = Math.min(1, n2 * 3),
      buzz = Math.max(0, Math.min(1, (n1 - 0.66) * 3.4));
    this.aW = 0.072 * on * Math.pow(n1, 0.7) * (1 - 0.6 * buzz);
    this.aB = 0.05 * buzz;
    this.aC = 0.05 * on * (0.4 + 0.6 * n2) * (1 - 0.5 * jet);
    this.aG = 0.022 * on;
    this.dR = dirRoar;
    this.dW = dirWhine;
    this.flut = 0.0009 * (1 - jet);
    this.wall = 1 / (1 + 1.1 * ab);
  }
  tick() {
    const n = this.n,
      w = n.next(),
      w2 = n.next(),
      p = this.pink.next(w),
      tb = this.turb.lp(w2) * 26,
      t2 = this.turb2.lp(tb) * 2.2;
    // large eddies come in slow surges, small ones ride on top
    const swell = 1 + 0.3 * tb + 0.22 * t2,
      r = this.rum.tick(p) * 5.2 * this.aR * swell,
      m = this.mid.tick(p) * 2.6;
    const x = r + (m - this.low.lp(m) * 0.72) * this.aM * swell * 1.7;
    // louder parts of a wave travel faster: compressions catch up and turn into shocks
    this.steep.write(x);
    const x0 = this.steep.read(100),
      x1 = this.steep.read(100 - Math.max(-96, Math.min(96, this.kap * x0)));
    let y = this.steep.read(100 - Math.max(-96, Math.min(96, this.kap * (x0 * 0.4 + x1 * 0.6))));
    if (n.uni() < this.rate) {
      const u = n.uni();
      this.crack += (0.07 + 0.3 * u * u * u) * (1 + 0.8 * tb);
    }
    this.crack *= 0.9935;
    this.hiss.tick(w2);
    y += this.hissH.hp(this.hiss.band) * this.aT * (1 + 0.25 * tb) + this.smooth.lp(this.crack);
    const wob = 1 + this.flut * tb,
      a = this.fanA.next(this.i1 * wob),
      b = this.fanB.next(this.i1 * wob),
      c = this.core.next(this.i2 * wob),
      g = this.gears.next(this.i2),
      tone = a * this.aW + b * this.aB + c * this.aC + g * this.aG;
    this.out = y * this.dR + this.whineLp.lp(tone) * this.dW;
    this.body =
      this.cockpit.tick(x * 1.0 + this.crack * 0.4) * this.wall +
      this.cockpit2.tick(b * this.aB * 0.55 + g * this.aG * 0.4 + a * this.aW * 0.1);
  }
}
