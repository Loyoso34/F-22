import type { V3 } from '../core/math';
import { hyp3 } from '../core/math';

export const SOUND_SPEED = 338;
const N = 1500;
/** Where the sound heard now was made. */
export interface Arrival {
  heard: boolean;
  /** seconds the sound travelled */
  delay: number;
  /** source position and distance when it was made */
  x: number;
  y: number;
  z: number;
  r: number;
  /** the shock front has just swept over the listener */
  boom: boolean;
}

/**
 * Sound path from a moving source to a listener. The source leaves a trail of positions; what arrives now is the
 * most recent sound whose travel time has elapsed. For a supersonic pass nothing arrives before the shock front,
 * then everything at once: silence, boom and Doppler shift all follow from this one rule.
 */
export class SoundPath {
  private readonly b = new Float64Array(N * 4);
  private n = 0;
  private now = 0;
  private was = -1;
  private last = -9;
  readonly a: Arrival = { heard: false, delay: 0, x: 0, y: 0, z: 0, r: 1, boom: false };
  reset() {
    this.n = 0;
    this.was = -1;
    this.last = -9;
  }
  /** Record the source; `dt` seconds have passed since the last call. */
  move(p: V3, dt: number) {
    this.now += dt;
    const o = (this.n++ % N) * 4;
    this.b[o] = this.now;
    this.b[o + 1] = p[0];
    this.b[o + 2] = p[1];
    this.b[o + 3] = p[2];
  }
  private late(i: number, l: V3) {
    const o = (i % N) * 4,
      b = this.b;
    return b[o] + hyp3(b[o + 1] - l[0], b[o + 2] - l[1], b[o + 3] - l[2]) / SOUND_SPEED - this.now;
  }
  /** `cut` tells that the listener was moved by an edit, so a jump in arrival time is not a shock. */
  hear(l: V3, cut = false): Arrival {
    const { b, a } = this,
      last = this.n - 1,
      first = Math.max(0, this.n - N);
    a.boom = false;
    let i = last,
      li = 1e9,
      lj = 1e9;
    for (; i >= first; i--) {
      lj = li;
      li = this.late(i, l);
      if (li <= 0) break;
    }
    if (i < first || last < 1) {
      a.heard = false;
      this.was = -1;
      return a;
    }
    // between sample i (already here) and i + 1 (still on its way)
    const f = i === last ? 0 : Math.min(1, li / (li - lj)),
      o = (i % N) * 4,
      q = i === last ? o : ((i + 1) % N) * 4,
      t = b[o] + (b[q] - b[o]) * f;
    a.x = b[o + 1] + (b[q + 1] - b[o + 1]) * f;
    a.y = b[o + 2] + (b[q + 2] - b[o + 2]) * f;
    a.z = b[o + 3] + (b[q + 3] - b[o + 3]) * f;
    a.r = Math.max(1, hyp3(a.x - l[0], a.y - l[1], a.z - l[2]));
    a.delay = this.now - t;
    a.heard = true;
    const fast =
      i < last ? hyp3(b[q + 1] - b[o + 1], b[q + 2] - b[o + 2], b[q + 3] - b[o + 3]) / Math.max(1e-4, b[q] - b[o]) : 0; // at the front the heard moment jumps ahead; it keeps racing for a while, which is still the same shock
    if (
      !cut &&
      fast > SOUND_SPEED * 1.01 &&
      this.now - this.last > 2 &&
      (this.was < 0 ? this.n > 30 : t - this.was > 0.14)
    ) {
      a.boom = true;
      this.last = this.now;
    }
    this.was = t;
    return a;
  }
}
/** Loudness by angle from the exhaust axis (0 straight behind): jet noise is strongest at about 45 degrees, blade tones ahead. */
export const jetBeam = (th: number) => 0.3 + 0.95 * Math.exp(-(((th - 0.78) / 0.62) ** 2));
export const bladeBeam = (th: number) =>
  0.25 + 1.15 * Math.exp(-(((Math.PI - th) / 0.9) ** 2)) + 0.35 * Math.exp(-((th / 0.6) ** 2));
