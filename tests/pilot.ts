import type { Aircraft, PilotInput } from '../src/sim/aircraft';
import { DEG, KT, clamp, wrapPi } from '../src/core/math';

/** A scripted pilot. Uses nothing but the controls a player has, and what a player can read from the instruments. */
export class Pilot {
  private i = 0;
  private speedI = 0;
  private legI = 0;
  constructor(
    readonly ac: Aircraft,
    readonly u: PilotInput,
  ) {}
  private lever(t: number) {
    this.u.thrL = this.u.thrR = clamp(t, 0, 1);
  }
  /** Follow a line of points on the ground. Returns the distance to the last one. */
  taxi(pts: readonly (readonly [number, number])[], speed: number) {
    const { ac, u } = this,
      x = ac.pos[0],
      z = ac.pos[2];
    while (this.i < pts.length - 1 && Math.hypot(pts[this.i][0] - x, pts[this.i][1] - z) < 14) this.i++;
    const [tx, tz] = pts[this.i],
      err = wrapPi(Math.atan2(tx - x, -(tz - z)) - ac.psi),
      end = pts[pts.length - 1],
      left = Math.hypot(end[0] - x, end[1] - z);
    const v = ac.groundSpeed,
      want = Math.min(speed, 3 + left * 0.12, Math.abs(err) > 0.12 ? 5 : 99);
    u.yaw = clamp(err * 1.6, -1, 1);
    u.pitch = u.roll = 0;
    this.speedI = clamp(this.speedI + (want - v) * 0.0006, 0, 0.35);
    this.lever((want - v) * 0.03 + this.speedI);
    u.brakeL = u.brakeR = clamp((v - want - 1) * 0.12, 0, 0.6);
    return left;
  }
  next() {
    this.i = 0;
    this.speedI = this.legI = 0;
  }
  halt() {
    this.u.brakeL = this.u.brakeR = 1;
    this.lever(0);
    this.u.yaw = 0;
    return this.ac.groundSpeed;
  }
  /** Bank towards a track, hold a flight path angle. Angles in radians. */
  fly(track: number, gamma: number, maxBank = 45 * DEG, firm = 1) {
    const { ac, u } = this,
      bank = clamp(wrapPi(track - ac.track) * 1.6, -maxBank, maxBank);
    u.roll = clamp((bank - ac.phi) * 1.3 - ac.p * 0.25, -0.7, 0.7);
    u.yaw = 0;
    this.legI = clamp(this.legI + (gamma - ac.gamma) * 0.004, -0.25, 0.25);
    u.pitch = clamp(
      (gamma - ac.gamma) * 2.4 * firm + this.legI + (1 / Math.max(0.5, Math.cos(ac.phi)) - 1) * 0.12,
      -0.6,
      0.6,
    );
  }
  climbTo(alt: number, steep: number) {
    return clamp((alt - this.ac.pos[1]) * 0.0012, -steep, steep);
  }
  speed(kcas: number) {
    const e = kcas - this.ac.cas / KT;
    this.speedI = clamp(this.speedI + e * 0.00012, 0, 0.78);
    this.lever(e * 0.02 + this.speedI);
    this.u.airbrake = e < -25 ? 1 : 0;
  }
}
