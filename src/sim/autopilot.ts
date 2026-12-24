import { DEG, clamp, wrapPi } from '../core/math';
import type { Aircraft } from './aircraft';

/** Attitude, altitude and heading hold: feeds references to the flight control laws, which do the flying. */
export class Autopilot {
  on = false;
  alt = NaN; // m, NaN = hold the current flight path
  hdg = NaN; // rad, NaN = hold the current bank
  /** autothrottle target, m/s CAS, NaN = off */
  speed = NaN;
  private gam = 0;
  private bank = 0;
  private thrI = 0.3;

  engage(a: Aircraft) {
    if (a.wow || Math.abs(a.phi) > 80 * DEG || Math.abs(a.gamma) > 50 * DEG) return false;
    this.on = true;
    this.gam = a.gamma;
    this.bank = Math.abs(a.phi) < 6 * DEG ? 0 : clamp(a.phi, -60 * DEG, 60 * DEG);
    return true;
  }
  off(a: Aircraft) {
    this.on = false;
    this.alt = NaN;
    this.hdg = NaN;
    this.speed = NaN;
    a.fcs.apGamma = NaN;
    a.fcs.apPhi = NaN;
  }
  toggleAlt(a: Aircraft) {
    this.alt = Number.isNaN(this.alt) ? a.pos[1] : NaN;
    if (Number.isNaN(this.alt)) this.gam = a.gamma;
  }
  toggleHdg(a: Aircraft, target = a.psi) {
    this.hdg = Number.isNaN(this.hdg) ? target : NaN;
    if (Number.isNaN(this.hdg)) this.bank = 0;
  }

  /** Lever command that holds the target speed: proportional plus integral on airspeed, lead from acceleration. */
  throttle(a: Aircraft, target: number, dt: number): number {
    const e = target - a.cas,
      acc = (a.nx - Math.sin(a.theta)) * 9.81;
    this.thrI = clamp(this.thrI + e * 0.006 * dt, 0, 1);
    return clamp(this.thrI + e * 0.055 - acc * 0.05, 0, 0.78);
  }

  /** Stick force beyond the breakout disconnects, as in a real aircraft. */
  update(a: Aircraft, stick: number) {
    if (!this.on) return;
    if (stick > 0.22 || a.wow || a.crashed || a.cas < 55) {
      this.off(a);
      return;
    }
    const V = Math.max(80, a.V);
    if (!Number.isNaN(this.alt)) {
      const err = this.alt - a.pos[1];
      const vsMax = Math.min(90, V * 0.26);
      a.fcs.apGamma = Math.asin(clamp(clamp(err * 0.16, -vsMax, vsMax) / V, -0.35, 0.35));
    } else a.fcs.apGamma = this.gam;
    if (!Number.isNaN(this.hdg)) {
      const e = wrapPi(this.hdg - a.track);
      a.fcs.apPhi = clamp(e * 2.4, -52 * DEG, 52 * DEG);
    } else a.fcs.apPhi = this.bank;
  }
}
