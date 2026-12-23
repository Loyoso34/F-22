/** Small signal-processing building blocks. Plain numbers in, plain numbers out, no allocation while running. */
export const TAU = Math.PI * 2;
/** Fast repeatable white noise in -1..1. */
export class Noise {
  private s: number;
  constructor(seed = 1) {
    this.s = (seed * 2654435761) >>> 0 || 1;
  }
  next() {
    let s = this.s;
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    this.s = s;
    return s / 2147483648 - 1;
  }
  uni() {
    return this.next() * 0.5 + 0.5;
  }
}
/** Noise with equal energy per octave. */
export class Pink {
  private a = 0;
  private b = 0;
  private c = 0;
  next(w: number) {
    this.a = 0.99765 * this.a + w * 0.099046;
    this.b = 0.963 * this.b + w * 0.2965164;
    this.c = 0.57 * this.c + w * 1.0526913;
    return (this.a + this.b + this.c + w * 0.1848) * 0.24;
  }
}
export class OnePole {
  y = 0;
  k = 1;
  set(f: number, sr: number) {
    this.k = 1 - Math.exp((-TAU * Math.min(f, sr * 0.45)) / sr);
    return this;
  }
  lp(x: number) {
    return (this.y += this.k * (x - this.y));
  }
  hp(x: number) {
    return x - this.lp(x);
  }
}
/** State-variable filter that stays stable while its frequency moves. */
export class Svf {
  private s1 = 0;
  private s2 = 0;
  private a1 = 0;
  private a2 = 0;
  private a3 = 0;
  private k = 1;
  low = 0;
  band = 0;
  set(f: number, q: number, sr: number) {
    const g = Math.tan((Math.PI * Math.min(f, sr * 0.46)) / sr);
    this.k = 1 / q;
    this.a1 = 1 / (1 + g * (g + this.k));
    this.a2 = g * this.a1;
    this.a3 = g * this.a2;
    return this;
  }
  tick(x: number) {
    const v3 = x - this.s2,
      v1 = this.a1 * this.s1 + this.a2 * v3,
      v2 = this.s2 + this.a2 * this.s1 + this.a3 * v3;
    this.s1 = 2 * v1 - this.s1;
    this.s2 = 2 * v2 - this.s2;
    this.low = v2;
    this.band = v1 * this.k;
    return v2;
  }
}
/** Ring buffer read at a fractional age in samples. */
export class Delay {
  private readonly b: Float32Array;
  private readonly m: number;
  private w = 0;
  readonly max: number;
  constructor(bits: number) {
    this.b = new Float32Array(1 << bits);
    this.m = this.b.length - 1;
    this.max = this.b.length - 4;
  }
  write(x: number) {
    this.w = (this.w + 1) & this.m;
    this.b[this.w] = x;
  }
  read(age: number) {
    const a = age < 0 ? 0 : age > this.max ? this.max : age,
      i = Math.floor(a),
      f = a - i,
      j = this.w - i;
    return this.b[j & this.m] * (1 - f) + this.b[(j - 1) & this.m] * f;
  }
  clear() {
    this.b.fill(0);
  }
}
/** Periodic waveform with a chosen set of partials: amplitudes by harmonic number. */
export function wavetable(partials: readonly (readonly [number, number])[], seed: number, size = 2048): Float32Array {
  const t = new Float32Array(size + 1),
    n = new Noise(seed);
  let peak = 0;
  for (const [h, a] of partials) {
    const ph = n.uni() * TAU;
    for (let i = 0; i < size; i++) t[i] += a * Math.sin((TAU * h * i) / size + ph);
  }
  for (let i = 0; i < size; i++) peak = Math.max(peak, Math.abs(t[i]));
  for (let i = 0; i < size; i++) t[i] /= peak || 1;
  t[size] = t[0];
  return t;
}
export class Osc {
  ph = 0;
  constructor(private readonly t: Float32Array) {}
  next(inc: number) {
    this.ph += inc;
    this.ph -= Math.floor(this.ph);
    const x = this.ph * (this.t.length - 1),
      i = x | 0;
    return this.t[i] + (this.t[i + 1] - this.t[i]) * (x - i);
  }
}
export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
/** Soft limit: transparent below about 0.6, never beyond 1. */
export const soft = (x: number) => {
  const a = Math.abs(x);
  return a < 0.6 ? x : Math.sign(x) * (0.6 + 0.4 * Math.tanh((a - 0.6) / 0.4));
};
