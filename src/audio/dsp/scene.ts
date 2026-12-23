import { Noise, OnePole, Osc, Pink, Svf, wavetable } from './units';

const PAD = wavetable(
    [
      [1, 1],
      [2, 0.42],
      [3, 0.3],
      [4, 0.13],
      [5, 0.12],
      [6, 0.05],
      [7, 0.05],
      [9, 0.03],
    ],
    61,
  ),
  AIR = wavetable(
    [
      [1, 1],
      [2, 0.2],
    ],
    63,
  ),
  SINE = wavetable([[1, 1]], 65);
const hz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
/** Slow progression for the menu, as MIDI notes: open voicings that share tones, so changes feel like light moving. */
const CHORDS = [
  [38, 50, 57, 64, 69],
  [34, 53, 58, 62, 69],
  [41, 53, 60, 64, 67],
  [36, 52, 55, 62, 67],
  [43, 50, 58, 62, 65],
  [33, 52, 57, 61, 64],
].map((c) => c.map(hz));
const HOLD = 11;

/** Surf, wind, distant city, birds and insects, and the quiet music of the menu. */
export class Scene {
  private readonly n = new Noise(71);
  private readonly pL = new Pink();
  private readonly pR = new Pink();
  private readonly surfL = new Svf();
  private readonly surfR = new Svf();
  private readonly wind = new Svf();
  private readonly town = new OnePole();
  private readonly town2 = new OnePole();
  private readonly bird = new Osc(SINE);
  private readonly bug = new Osc(SINE);
  private t = 0;
  private k = 0;
  private bT = 0;
  private bF = 3000;
  private bG = 0;
  private bN = 0;
  private bL = 0.5;
  private wave = [0, 0, 0];
  private readonly va: Osc[] = [];
  private readonly vb: Osc[] = [];
  private readonly vc: Osc[] = [];
  private readonly fa = new Float32Array(5);
  private readonly fb = new Float32Array(5);
  private mix = 0;
  private readonly mf = [new Svf(), new Svf()];
  private readonly gate = new Float32Array(5);
  left = 0;
  right = 0;
  send = 0;
  private aS = 0;
  private aT = 0;
  private aB = 0;
  private aC = 0;
  private aW = 0;
  private aM = 0;
  constructor(private readonly sr: number) {
    for (let i = 0; i < 5; i++) {
      this.va.push(new Osc(PAD));
      this.vb.push(new Osc(PAD));
      this.vc.push(new Osc(AIR));
      this.va[i].ph = i * 0.17;
      this.vb[i].ph = i * 0.31;
    }
    this.town.set(210, sr);
    this.town2.set(60, sr);
  }
  set(sea: number, town: number, birds: number, crickets: number, breeze: number, music: number) {
    this.aS = sea;
    this.aT = town;
    this.aB = birds;
    this.aC = crickets;
    this.aW = breeze;
    this.aM = music;
  }
  private control() {
    const t = this.t,
      sr = this.sr;
    for (let i = 0; i < 3; i++) {
      const T = [9.3, 13.7, 6.1][i],
        x = (t / T + i * 0.37) % 1;
      this.wave[i] = x < 0.28 ? (x / 0.28) ** 2 : Math.pow(1 - (x - 0.28) / 0.72, 2.2);
    }
    const w = this.wave;
    this.surfL.set(330 + 900 * w[0] + 300 * w[2], 0.42, sr);
    this.surfR.set(300 + 850 * w[1] + 380 * w[2], 0.42, sr);
    this.wind.set(230 + 90 * Math.sin(t * 0.31) + 60 * Math.sin(t * 0.83), 0.7, sr);
    const c = t / HOLD,
      i = Math.floor(c),
      f = c - i,
      A = CHORDS[i % CHORDS.length],
      B = CHORDS[(i + 1) % CHORDS.length];
    for (let v = 0; v < 5; v++) {
      const s = Math.max(0, Math.min(1, (f - 0.62 - v * 0.05) / 0.16));
      this.fa[v] = A[v] / sr;
      this.fb[v] = B[v] / sr;
      this.gate[v] = s * s * (3 - 2 * s);
    }
    this.mix = 0.5 + 0.5 * Math.sin(t * 0.17);
    const cut = 420 + 520 * this.mix + 180 * Math.sin(t * 0.071);
    this.mf[0].set(cut, 0.8, sr);
    this.mf[1].set(cut * 1.12, 0.8, sr);
  }
  tick() {
    if (this.k-- <= 0) {
      this.k = 64;
      this.control();
    }
    this.t += 1 / this.sr;
    const n = this.n,
      a = n.next(),
      b = n.next();
    let L = 0,
      R = 0;
    const w = this.wave;
    if (this.aS > 0.002) {
      this.surfL.tick(this.pL.next(a));
      this.surfR.tick(this.pR.next(b));
      L += this.surfL.band * 0.62 * (0.16 + 0.62 * w[0] + 0.32 * w[2]) * this.aS;
      R += this.surfR.band * 0.62 * (0.16 + 0.62 * w[1] + 0.32 * w[2]) * this.aS;
    }
    if (this.aW > 0.002) {
      this.wind.tick(this.pL.next(b));
      const y = this.wind.band * 1.4 * this.aW * (0.6 + 0.4 * Math.sin(this.t * 0.47));
      L += y;
      R += y * 0.8;
    }
    if (this.aT > 0.002) {
      const x = this.town.lp(a),
        y = (x - this.town2.lp(x)) * 3.2 * this.aT;
      L += y;
      R += y;
    }
    if (this.aB > 0.01) {
      this.bT -= 1 / this.sr;
      if (this.bT < 0) {
        if (this.bN > 0) {
          this.bN--;
          this.bT = 0.09 + 0.05 * n.uni();
        } else {
          this.bN = 1 + ((n.uni() * 6) | 0);
          this.bT = 1.2 + n.uni() * 5;
          this.bF = 2300 + 2600 * n.uni();
          this.bL = n.uni();
        }
        this.bG = 1;
      }
      this.bG *= 0.99955;
      const y =
        this.bird.next((this.bF * (0.86 + 0.24 * this.bG)) / this.sr) * this.bG * (1 - this.bG) * 0.12 * this.aB;
      L += y * this.bL;
      R += y * (1 - this.bL);
      this.send = y;
    } else this.send = 0;
    if (this.aC > 0.01) {
      const T = this.t,
        ph = (T * 0.71) % 1,
        y =
          this.bug.next(4300 / this.sr) *
          Math.max(0, Math.sin(T * 2 * Math.PI * 27)) *
          (ph < 0.62 ? 1 : 0.15) *
          0.016 *
          this.aC;
      L += y;
      R += y * 0.6;
    }
    if (this.aM > 0.002) {
      let l = 0,
        r = 0,
        sh = 0;
      for (let v = 0; v < 5; v++) {
        const g = this.gate[v],
          f = this.fa[v] * (1 - g) + this.fb[v] * g,
          dip = 1 - 1.2 * g * (1 - g),
          k = v ? 0.038 : 0.046;
        l += this.va[v].next(f * 1.0021) * k * dip;
        r += this.vb[v].next(f * 0.9979) * k * dip;
        if (v > 1) sh += this.vc[v].next(f * 2.001) * 0.01 * dip;
      }
      this.mf[0].tick(l);
      this.mf[1].tick(r);
      const s = sh * this.mix;
      l = (this.mf[0].low + s) * this.aM;
      r = (this.mf[1].low + s * 0.8) * this.aM;
      L += l;
      R += r;
      this.send += (l + r) * 0.7;
    }
    this.left = L;
    this.right = R;
  }
}
