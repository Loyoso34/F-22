import { Cabin, Warnings } from './cabin';
import { Contact } from './ground';
import { JetVoice } from './jet';
import { P, PARAMS, STEPPED } from './params';
import type { AudioMessage, Param } from './params';
import { Scene } from './scene';
import { ShotPool } from './shots';
import { Delay, Noise, OnePole, Pink, Svf, soft } from './units';

const BLOCK = 32;
/** The whole soundscape. Runs in the audio thread; also runs offline in tests because it only needs a sample rate. */
export class Synth {
  /** targets and current values of all controls */
  readonly want = new Float32Array(PARAMS.length);
  private readonly p = new Float32Array(PARAMS.length);
  private readonly step = new Set(STEPPED.map((n) => P[n]));
  private readonly eng: JetVoice[];
  private readonly line = [new Delay(19), new Delay(19)];
  private readonly air: Svf[];
  private readonly back: OnePole[];
  private readonly cabin: Cabin;
  private readonly warn: Warnings;
  private readonly contact: Contact;
  private readonly scene: Scene;
  private readonly shots: ShotPool;
  private readonly n = new Noise(99);
  private readonly wash = new Svf();
  private readonly washP = new Pink();
  private d1 = 0;
  private d2 = 0;
  private fade = 1;
  private env = 0;
  private glide: number;
  private k = 0;
  constructor(readonly sr: number) {
    this.eng = [new JetVoice(sr, 5), new JetVoice(sr, 8)];
    this.air = [new Svf(), new Svf()];
    this.back = [new OnePole(), new OnePole()];
    this.cabin = new Cabin(sr);
    this.warn = new Warnings(sr);
    this.contact = new Contact(sr);
    this.scene = new Scene(sr);
    this.shots = new ShotPool(sr, this.n);
    this.glide = 1 - Math.exp(-BLOCK / (0.028 * sr));
    this.want[P.cut] = 16000;
    this.want[P.gain] = 0;
    this.p.set(this.want);
  }
  message(m: AudioMessage) {
    if ('p' in m) this.want.set(m.p.subarray(0, this.want.length));
    else if ('shot' in m) this.shots.start(m.shot, m.level, m.tone, m.wait);
    else {
      for (const l of this.line) l.clear();
      this.p.set(this.want);
      this.d1 = this.d2 = this.want[P.delay] * this.sr;
    }
  }

  private control() {
    const { p, want, sr } = this;
    for (let i = 0; i < p.length; i++) p[i] = this.step.has(i) ? want[i] : p[i] + (want[i] - p[i]) * this.glide;
    const g = (k: Param) => p[P[k]];
    this.eng[0].set(g('n1L'), g('n2L'), g('jetL'), g('abL'), g('dirRoar'), g('dirWhine'));
    this.eng[1].set(g('n1R') * 1.004, g('n2R') * 1.003, g('jetR'), g('abR'), g('dirRoar'), g('dirWhine'));
    for (const a of this.air) a.set(Math.max(120, g('cut')), 0.62, sr);
    for (const b of this.back) b.set(16000 - 12500 * g('behind'), sr);
    this.wash.set(380 + 5 * g('speed'), 0.4, sr);
    this.cabin.set(g('wind'), g('mach'), g('buffet'), g('open'), g('power'), g('breath'), g('load'), g('hyd'));
    this.contact.set(
      g('gearMove'),
      g('gearAir'),
      g('roll'),
      g('speed'),
      g('joints'),
      g('skid'),
      g('brake'),
      g('scrape'),
      g('rain'),
      g('apu'),
    );
    this.scene.set(g('sea'), g('town'), g('birds'), g('crickets'), g('breeze'), g('music'));
  }
  /** Fill stereo output and a mono send for the reverberation. */
  process(L: Float32Array, R: Float32Array, S: Float32Array | null, n = L.length) {
    const { p, eng, line, air, back, cabin, contact, scene, shots, sr } = this;
    for (let i = 0; i < n; i++) {
      if (this.k-- <= 0) {
        this.k = BLOCK - 1;
        this.control();
      }
      const inside = p[P.inside],
        out = 1 - inside,
        gE = p[P.gEngine],
        gS = p[P.gSystems],
        gA = p[P.gAmbience];
      for (const e of eng) e.tick();
      line[0].write(eng[0].out);
      line[1].write(eng[1].out);
      // --- the way to the listener: travel time gives Doppler shift by itself; a jump in distance is faded over
      const want = p[P.delay] * sr;
      if (Math.abs(want - this.d2) > 0.12 * sr) {
        this.fade -= 1 / (0.01 * sr);
        if (this.fade <= 0) {
          this.fade = 0;
          this.d1 = this.d2 = want;
        }
      } else {
        this.fade = Math.min(1, this.fade + 1 / (0.05 * sr));
        this.d1 += (want - this.d1) * 0.00046;
        this.d2 += (this.d1 - this.d2) * 0.00046;
      }
      const pan = Math.max(-1, Math.min(1, p[P.pan])),
        itd = 0.00033 * sr,
        wide = 0.22 * (1 - Math.abs(pan)),
        D = this.d2 + itd + 1,
        gl = Math.sqrt(0.5 * (1 - 0.8 * pan)),
        gr = Math.sqrt(0.5 * (1 + 0.8 * pan));
      let l = 0,
        r = 0,
        mono = 0;
      if (out > 0.001) {
        const a = line[0].read(D + itd * pan),
          b = line[1].read(D + itd * pan),
          c = line[0].read(D - itd * pan + 3),
          d = line[1].read(D - itd * pan + 3),
          k = p[P.gain] * this.fade * out;
        l = back[0].lp(air[0].tick(a * (0.5 + wide) + b * (0.5 - wide))) * k * gl * 1.41;
        r = back[1].lp(air[1].tick(c * (0.5 - wide) + d * (0.5 + wide))) * k * gr * 1.41;
        mono = l + r;
      }
      const w = p[P.wash];
      if (w > 0.002) {
        this.wash.tick(this.washP.next(this.n.next()));
        const y = this.wash.band * 1.9 * w * out;
        l += y;
        r += y * 0.92;
      }
      // --- cockpit
      if (inside > 0.001) {
        cabin.tick();
        const b = (eng[0].body + eng[1].body) * 0.3;
        l += (b + eng[0].body * 0.1 + cabin.left) * inside;
        r += (b + eng[1].body * 0.1 + cabin.right) * inside;
      }
      l *= gE;
      r *= gE;
      mono *= gE;
      contact.tick();
      if (contact.joint > 0.01) shots.start('slab', contact.joint, 0.9 + 0.2 * this.n.uni());
      shots.tick();
      const c =
          contact.out * (0.35 + 0.65 * inside) * gS +
          contact.apu * (inside * 0.35 + out * Math.min(1, p[P.gain])) * gE +
          shots.open * gS,
        sys = (shots.cockpit + this.warn.tick(p[P.warn])) * gS * (0.3 + 0.7 * inside);
      l += c + sys;
      r += c + sys;
      mono += shots.open * gS * out * 1.4;
      scene.tick();
      l += scene.left * gA;
      r += scene.right * gA;
      // --- level control: quick to duck, slow to recover, then a soft ceiling
      const pk = Math.max(Math.abs(l), Math.abs(r));
      this.env += (pk - this.env) * (pk > this.env ? 0.02 : 0.00005);
      const k = p[P.master] / (this.env > 0.62 ? 1 + (this.env - 0.62) * 1.15 : 1);
      L[i] = soft(l * k);
      R[i] = soft(r * k);
      if (S) S[i] = soft((mono * 0.5 * p[P.wet] + scene.send * gA * 0.5) * k);
    }
  }
}
