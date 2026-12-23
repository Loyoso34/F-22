import { Noise, OnePole, Osc, Pink, Svf, wavetable } from './units';

const MOTOR = wavetable(
    [
      [1, 1],
      [2, 0.6],
      [3, 0.35],
      [6, 0.4],
      [11, 0.2],
    ],
    41,
  ),
  TURBINE = wavetable(
    [
      [1, 1],
      [2, 0.35],
      [3, 0.2],
      [13, 0.1],
    ],
    43,
  );
/** Landing gear, tyres, scraping metal, rain on the skin and the small turbine that starts the engines. */
export class Contact {
  private readonly n = new Noise(51);
  private readonly pink = new Pink();
  private readonly motor = new Osc(MOTOR);
  private readonly motor2 = new Osc(MOTOR);
  private readonly mf = new Svf();
  private readonly bay = new Svf();
  private readonly tyre = new Svf();
  private readonly tyre2 = new Svf();
  private readonly s1 = new Svf();
  private readonly s2 = new Svf();
  private readonly s3 = new Svf();
  private readonly g1 = new Svf();
  private readonly g2 = new Svf();
  private readonly g3 = new Svf();
  private readonly drop = new Svf();
  private readonly wash = new Svf();
  private readonly am = new OnePole();
  private readonly am2 = new OnePole();
  private readonly t1 = new Osc(TURBINE);
  private readonly tf = new Svf();
  private readonly br = new Svf();
  private aM = 0;
  private aG = 0;
  private aR = 0;
  private aS = 0;
  private aX = 0;
  private aD = 0;
  private aA = 0;
  private aB = 0;
  private rate = 0;
  private hit = 0;
  private inc = 0;
  private dist = 0;
  private step = 0;
  private joints = 0;
  private apuF = 0;
  /** heard outside and inside alike / mostly outside */
  out = 0;
  apu = 0;
  /** set when a wheel crosses a slab joint */
  joint = 0;
  constructor(private readonly sr: number) {
    this.am.set(32, sr);
    this.am2.set(9, sr);
    this.mf.set(1300, 1.4, sr);
    this.drop.set(2700, 2.2, sr);
    this.wash.set(5200, 0.5, sr);
    this.g1.set(430, 9, sr);
    this.g2.set(1130, 12, sr);
    this.g3.set(2620, 8, sr);
    this.tf.set(3400, 0.7, sr);
    this.br.set(330, 6, sr);
  }
  /** move: actuators running 0..1; air: gear in the airstream; roll: tyre load 0..1; v m/s; skid 0..1 */
  set(
    move: number,
    air: number,
    roll: number,
    v: number,
    joints: number,
    skid: number,
    brake: number,
    scrape: number,
    rain: number,
    apu: number,
  ) {
    const sr = this.sr;
    this.aM = move;
    this.aG = air;
    this.bay.set(62 + 40 * air, 0.7, sr);
    this.aR = roll * Math.pow(Math.min(1.3, v / 75), 1.15);
    this.tyre.set(70 + 2.1 * v, 0.8, sr);
    this.tyre2.set(520 + 9 * v, 0.5, sr);
    this.aS = skid;
    this.s1.set(780 + 3 * v, 5, sr);
    this.s2.set(1290 + 4 * v, 7, sr);
    this.s3.set(2050, 5, sr);
    this.aX = scrape;
    this.aD = rain;
    this.rate = (rain * (260 + 6 * Math.min(120, v))) / sr;
    this.aA = apu;
    this.apuF += (apu - this.apuF) * 0.004;
    this.inc = (1120 * (0.25 + 0.75 * this.apuF)) / sr;
    this.aB = brake * roll * Math.min(1, v / 14) * (v < 24 ? 1 : 0.2);
    this.step = v / sr;
    this.joints = joints * roll;
  }
  tick() {
    const n = this.n,
      w = n.next(),
      w2 = n.next(),
      p = this.pink.next(w),
      am = this.am.lp(w2) * 14;
    let y = 0,
      amb = 0;
    this.joint = 0;
    if (this.aM > 0.002) {
      this.mf.tick(w);
      y +=
        (this.motor.next(311 / this.sr) * 0.05 + this.motor2.next(468 / this.sr) * 0.03 + this.mf.band * 0.09) *
        this.aM;
    }
    if (this.aG > 0.002) {
      this.bay.tick(p);
      y += this.bay.band * 0.9 * this.aG * (1 + this.am2.lp(w) * 10);
    }
    if (this.aR > 0.001) {
      this.tyre.tick(p);
      this.tyre2.tick(w2);
      y += (this.tyre.band * 0.44 + this.tyre2.band * 0.07) * this.aR * (1 + 0.35 * am);
      this.dist += this.step;
      if (this.dist > 6.1) {
        this.dist -= 6.1;
        this.joint = this.joints * Math.min(1, this.step * this.sr * 0.022);
      }
    }
    if (this.aS > 0.003) {
      this.s1.tick(w);
      this.s2.tick(w);
      this.s3.tick(w);
      y += (this.s1.band + this.s2.band * 0.8 + this.s3.band * 0.35) * this.aS * 0.55 * (1 + 0.4 * am);
    }
    if (this.aB > 0.003) {
      this.br.tick(w);
      y += this.br.band * this.aB * 0.1;
    }
    if (this.aX > 0.002) {
      const e = w * (n.uni() < 0.03 ? 5 : 0.7) * (1 + am);
      this.g1.tick(e);
      this.g2.tick(e);
      this.g3.tick(e);
      y += (this.g1.band * 0.8 + this.g2.band * 0.7 + this.g3.band * 0.5) * this.aX * 0.6;
    }
    if (this.aD > 0.004) {
      if (n.uni() < this.rate) this.hit = 0.25 + n.uni();
      this.drop.tick(this.hit * w2);
      this.hit *= 0.965;
      this.wash.tick(w);
      y += this.drop.band * 0.3 * Math.min(1, this.aD * 1.6) + this.wash.band * 0.035 * this.aD;
    }
    if (this.aA > 0.004 || this.apuF > 0.01) {
      this.tf.tick(w);
      amb = (this.t1.next(this.inc) * 0.03 + this.tf.band * 0.085) * this.apuF;
    }
    this.out = y;
    this.apu = amb;
  }
}
