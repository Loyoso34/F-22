import { DEG, G0, clamp, damp, lerp, sat, slew, smooth, table } from '../core/math';
import { ACT, F22 } from './config';
import { aeroBase, alphaForCL, controlEffect, newCoeffs, newSurfaces } from './aero';
import type { AeroState, Effect, Surfaces } from './aero';

/**
 * Digital fly-by-wire control laws.
 *
 * Original model-following design for this simulator: stick -> load factor / angle of attack command, inner
 * loops by dynamic inversion of the public-domain style aero model, then weighted control allocation over
 * stabilators, ailerons, flaperons, rudders and pitch thrust vectoring. It does not reproduce, or claim to
 * reproduce, the real aircraft's proprietary control laws.
 */
export interface Sensors extends AeroState {
  theta: number;
  phi: number;
  gamma: number;
  nz: number; // measured load factor along body up
  ny: number;
  mass: number;
  ixx: number;
  iyy: number;
  izz: number;
  ixz: number;
  thrustL: number;
  thrustR: number;
  armZ: number;
  wowMain: boolean;
  wowNose: boolean;
  ias: number;
  mainArm: number;
}
export interface PilotCommand {
  pitch: number;
  roll: number;
  yaw: number; // -1..1: aft, right, right
  airbrake: number; // 0..1
}
export interface FcsCommand extends Surfaces {
  tv: number;
}

/** Peak roll rate schedule (deg/s) against calibrated airspeed in m/s. */
const rollTab = table([40, 70, 110, 160, 240, 330, 420], [55, 95, 155, 225, 250, 225, 150]);
const PITCH_STOP = 0.72; // stick position of the soft stop: beyond it the high-alpha region opens

export class Fcs {
  tvc = true;
  /** hold the turn: neutral stick keeps the flight path in banked flight */
  turnAssist = true;
  readonly cmd: FcsCommand = { ...newSurfaces(), tv: 0 };
  /** exposed for displays and tests */
  alphaCmd = 0;
  nCmd = 1;
  limiter: '' | 'G' | 'AOA' = '';
  /** autopilot references (rad); NaN when the pilot is flying */
  apGamma = NaN;
  apPhi = NaN;
  private bias = 0;
  private nShape = NaN;
  private nModel = NaN;
  private nPrev = 0;
  private gRef = NaN;
  private phiRef = NaN;
  private flap = 0;
  private brake = 0;
  private air = 0;
  private c = newCoeffs();
  private e = {} as Effect;

  reset(airborne: boolean) {
    this.bias = 0;
    this.nShape = NaN;
    this.nModel = NaN;
    this.nPrev = 0;
    this.gRef = NaN;
    this.phiRef = NaN;
    this.flap = 0;
    this.brake = 0;
    this.air = airborne ? 1 : 0;
    Object.assign(this.cmd, newSurfaces(), { tv: 0 });
  }
  /** Nose-wheel command, -1..1: the pilot's pedal plus runway heading hold while the pedals are centred. */
  steer(u: PilotCommand, psi: number, track: number, r: number, V: number, wow: boolean): number {
    if (!wow || V < 2) {
      this.hdg = NaN;
      this.rolled = false;
      return u.yaw;
    }
    if (Math.abs(u.yaw) > 0.02) {
      this.hdg = NaN;
      this.rolled = true;
      return u.yaw;
    }
    // first contact: line up with the direction of travel, which removes the crosswind crab
    if (Number.isNaN(this.hdg)) {
      this.hdg = this.rolled ? psi + r * 0.3 : track;
      this.rolled = true;
    }
    let e = this.hdg - psi;
    e -= 2 * Math.PI * Math.round(e / (2 * Math.PI));
    return clamp((e * 2.6 - r * 1.3) * clamp(V / 14, 1, 5), -1, 1);
  }
  private rolled = false;
  private hdg = NaN;
  /** Fraction of flight (1) versus ground (0) law. */
  get airborne() {
    return this.air;
  }

  update(dt: number, s: Sensors, u: PilotCommand, gearDown: number) {
    const V = Math.max(25, s.V),
      qS = Math.max(120, s.qbar) * F22.S;
    this.air = slew(this.air, s.wowMain ? 0 : 1, s.wowMain ? 3 : 1.6, dt);
    const c = aeroBase(s, this.c),
      e = controlEffect(s, this.e);
    const g = G0,
      W = s.mass * g;
    const cphi = Math.cos(s.phi),
      cgam = Math.cos(s.gamma),
      cth = Math.cos(s.theta);
    const aDeg = Math.abs(s.alpha) / DEG;

    // ------------------------------------------------------------------ configuration: flaps, speed brake
    const slow = 1 - smooth(105, 135, s.ias);
    this.flap = slew(this.flap, gearDown > 0.6 ? slow : 0, 0.35, dt);
    const brakeWant = u.airbrake * (1 - 0.65 * smooth(24000, 60000, s.qbar));
    this.brake = slew(this.brake, brakeWant, 1.6, dt);
    const fS = this.flap * 26 * DEG * (1 - this.brake) + this.brake * 33 * DEG;
    const aS = this.flap * 18 * DEG * (1 - this.brake) - this.brake * 23 * DEG;
    const rD = this.brake * 28 * DEG;

    // ------------------------------------------------------------------ pitch: load factor / alpha command
    const pull = clamp(u.pitch, -1, 1);
    const neutral = Math.abs(pull) < 0.015;
    // neutral-stick load factor: holds the flight path, compensating bank up to about 70 degrees
    const cb = Math.abs(cphi) < 1e-3 ? 1e-3 : cphi;
    const rolling = smooth(0.08, 0.45, Math.max(Math.abs(u.roll), Math.abs(s.p) * 0.25));
    const w = this.turnAssist ? smooth(0.17, 0.35, Math.abs(cphi)) * (1 - rolling) : 0;
    let n0 = cgam * lerp(cphi, 1 / cb, w);
    if (!this.turnAssist) n0 = cth * cphi;
    const hold = smooth(0.18, 0.35, Math.abs(cphi)) * smooth(0.17, 0.35, cgam);
    if (!neutral || hold < 0.02 || this.air < 0.9) this.gRef = NaN;
    else if (Number.isNaN(this.gRef)) this.gRef = s.gamma + s.q * Math.sign(cphi) * 0.12;
    const gRef = Number.isNaN(this.apGamma) ? this.gRef : this.apGamma;
    if (!Number.isNaN(gRef) && neutral)
      n0 += clamp(((gRef - s.gamma) * 0.9 * V) / g, -1.6, 2.2) * hold * (1 - rolling) * Math.sign(cphi);

    // lift available sets the achievable load factor; the stick is scaled to it so response stays uniform
    // with the landing gear out the angle of attack stays in the range that is useful for approach and take-off
    const dirty = smooth(0.3, 0.9, gearDown),
      aSoft = Math.min(lerp(26, 18, sat((s.mach - 0.55) / 0.5)), lerp(26, F22.alphaGear, dirty)) * DEG;
    const nLim = F22.gMax,
      nMin = F22.gMin;
    const w1 = W / qS;
    let nTop = Math.min(nLim, this.nAt(aSoft, s) / w1);
    nTop = Math.max(nTop, n0 + 0.15);
    const nBot = Math.max(nMin, -this.nAt(13 * DEG, s) / w1);
    const inner = clamp(pull / PITCH_STOP, 0, 1),
      outer = sat((pull - PITCH_STOP) / (1 - PITCH_STOP));
    let n = pull >= 0 ? lerp(n0, nTop, inner) : lerp(n0, Math.min(nBot, n0 - 0.3), -pull);
    n = clamp(n, nMin, nLim);
    // command model: the response the trim integrator compares against, so it never winds up in a transient
    this.nShape = Number.isNaN(this.nShape) ? s.nz : slew(this.nShape, n, 14, dt);
    n = this.nShape;
    this.nModel = Number.isNaN(this.nModel) ? s.nz : damp(this.nModel, n, 2.6, dt);
    this.nCmd = n;
    let aCmd = alphaForCL(clamp(n * w1, -1.4, 1.75), s.mach);
    // high-alpha region past the soft stop, only where it cannot exceed the load limit
    const slowEnough = 1 - smooth(0.55, 1.0, this.nAt(24 * DEG, s) / w1 / nLim);
    const aHigh = lerp((this.tvc ? 62 : 38) * DEG, aSoft, dirty);
    this.limiter = '';
    if (outer > 0 && slowEnough > 0) {
      aCmd = lerp(Math.min(aCmd, aSoft), lerp(aSoft, aHigh, slowEnough), outer);
      if (s.alpha > aSoft) this.limiter = 'AOA';
    } else if (pull > 0 && aCmd + this.bias >= aSoft) {
      this.limiter = 'AOA';
    }
    if (n > nLim - 0.35 && s.nz > nLim - 0.8) this.limiter = 'G';
    // automatic trim: integrate the load factor error into an alpha bias
    const attached = 1 - smooth(20, 30, aDeg);
    const slope = Math.max(1.2, 3.2 * attached);
    const err = ((this.nModel - s.nz) * w1) / slope;
    if (this.air > 0.95 && outer < 0.02)
      this.bias = clamp(this.bias + clamp(err, -0.12, 0.12) * 1.0 * dt, -9 * DEG, 9 * DEG);
    else this.bias = damp(this.bias, 0, 0.8, dt);
    aCmd += this.bias * attached;
    // protection ahead of the g limit, with lead from the pitch rate
    const over = s.nz + clamp((this.nPrev === 0 ? 0 : (s.nz - this.nPrev) / dt) * 0.12, -1, 2.2) - (nLim - 0.05);
    this.nPrev = s.nz;
    if (over > 0) aCmd -= ((over * w1) / slope) * 1.6;
    const under = s.nz - (nMin + 0.1);
    if (under < 0) aCmd -= ((under * w1) / slope) * 1.2;
    aCmd = Math.max(aCmd, -16 * DEG);
    this.alphaCmd = aCmd;
    const kA = lerp(1.7, 2.7, sat(s.qbar / 9000));
    const gRate = (g / V) * (s.nz - cth * cphi); // rotation of the flight path in the plane of symmetry
    const qMax = lerp(62, 40, sat(s.ias / 260)) * DEG;
    let qCmd = clamp(kA * (aCmd - s.alpha), -qMax, qMax) + clamp(gRate, -0.6, 0.6) + s.beta * s.p;

    // ------------------------------------------------------------------ roll and yaw about the velocity vector
    const pMax = rollTab(s.ias) * DEG * (1 - 0.8 * smooth(14, 45, aDeg)) * (1 - 0.35 * smooth(4, 9, Math.abs(s.nz)));
    const rollNeutral = Math.abs(u.roll) < 0.015;
    let ps = u.roll * pMax;
    const vertical = smooth(0.2, 0.42, cth);
    if (!rollNeutral || this.air < 0.9 || vertical < 0.02 || aDeg > 30) this.phiRef = NaN;
    else if (Number.isNaN(this.phiRef)) {
      const pred = s.phi + s.p * 0.16;
      if (Math.abs(s.p) < 0.25) this.phiRef = Math.abs(pred) < 3 * DEG ? 0 : pred;
    }
    const phiRef = Number.isNaN(this.apPhi) ? this.phiRef : this.apPhi;
    if (!Number.isNaN(phiRef) && rollNeutral) {
      let dphi = phiRef - s.phi;
      if (dphi > Math.PI) dphi -= 2 * Math.PI;
      if (dphi < -Math.PI) dphi += 2 * Math.PI;
      ps += clamp(dphi * 1.8, -0.7, 0.7) * vertical;
    }
    const bMax = lerp(14, 2.5, sat((s.qbar - 1500) / 40000)) * DEG;
    const bCmd = -u.yaw * bMax;
    const kB = lerp(1.2, 2.3, sat(s.qbar / 8000));
    const rs = (g / V) * (Math.sin(s.phi) * cth + s.ny) + clamp(kB * (s.beta - bCmd), -0.7, 0.7);
    const ca = Math.cos(s.alpha),
      sa = Math.sin(s.alpha);
    const cs = Math.max(0.35, ca);
    let pCmd = ps * ca - rs * sa,
      rCmd = (rs + s.p * sa) / cs; // yaw follows the measured roll rate to stay coordinated

    // ------------------------------------------------------------------ ground law
    const gnd = 1 - this.air;
    if (gnd > 0) {
      // rotate with the stick up to a tail-safe attitude; lower the nose gently when it is released
      const rotate =
        (pull > 0.05 ? clamp(pull * 11 * DEG, 0, 0.2) : -3.5 * DEG) - clamp(s.theta - 11.5 * DEG, 0, 0.2) * 2.4;
      qCmd = lerp(qCmd, s.wowNose && pull < 0.05 ? 0 : rotate, gnd);
      pCmd = lerp(pCmd, u.roll * 0.25, gnd);
      rCmd = lerp(rCmd, u.yaw * 0.25, gnd);
    }

    // ------------------------------------------------------------------ dynamic inversion
    const kq = lerp(3.2, 5.2, sat(s.qbar / 9000)),
      kp = lerp(2.6, 5.0, sat(s.qbar / 9000)),
      kr = lerp(2.0, 3.6, sat(s.qbar / 9000));
    const dq = clamp(kq * (qCmd - s.q), -5, 5),
      dp = clamp(kp * (pCmd - s.p), -14, 14),
      dr = clamp(kr * (rCmd - s.r) + (0.85 * this.air * dp * sa) / cs, -3.5, 3.5);
    const Mx = s.ixx * dp - s.ixz * dr + s.q * s.r * (s.izz - s.iyy) - s.ixz * s.p * s.q;
    const My = s.iyy * dq + s.p * s.r * (s.ixx - s.izz) + s.ixz * (s.p * s.p - s.r * s.r);
    const Mz = s.izz * dr - s.ixz * dp + s.p * s.q * (s.iyy - s.ixx) + s.ixz * s.q * s.r;
    const cmSym = c.Cm + e.Cm_df * fS + e.Cm_da * aS;
    let needY = My - qS * F22.c * cmSym;
    // weight carried by the main wheels acts behind the CG and must be balanced to raise or hold the nose
    if (gnd > 0 && (pull > 0.05 || !s.wowNose))
      needY +=
        Math.max(0, W - (c.CL + e.CL_df * fS + e.CL_da * aS) * qS) * s.mainArm * gnd * (s.wowNose ? sat(pull * 3) : 1);
    const needX = Mx - qS * F22.b * c.Cl;
    const needZ = Mz - qS * F22.b * c.Cn - (s.thrustL - s.thrustR) * F22.engineY;

    // ------------------------------------------------------------------ allocation: pitch
    const hMax = 21 * DEG,
      tMax = F22.tvMax;
    const Bh = qS * F22.c * e.Cm_dh,
      Bt = -(s.thrustL + s.thrustR) * s.armZ;
    const useTv = this.tvc ? Math.max(1 - 0.85 * smooth(6000, 26000, s.qbar), smooth(16, 26, aDeg)) : 0;
    const wh = hMax * hMax,
      wt = tMax * tMax * useTv;
    const lam = needY / Math.max(1, Bh * Bh * wh + Bt * Bt * wt);
    let dh = clamp(wh * Bh * lam, -hMax, hMax);
    let dt_ = clamp(wt * Bt * lam, -tMax, tMax);
    if (this.tvc && Math.abs(dh) >= hMax - 1e-6 && Math.abs(Bt) > 1) dt_ = clamp((needY - Bh * dh) / Bt, -tMax, tMax);
    if (Math.abs(dt_) >= tMax - 1e-6 && Math.abs(Bh) > 1) dh = clamp((needY - Bt * dt_) / Bh, -hMax, hMax);
    if (gnd > 0) {
      // on the wheels: direct link so the surfaces visibly follow the stick
      const direct = clamp(-pull * 19 * DEG, -hMax, hMax);
      const roll = s.wowNose && s.ias < 45 ? 1 : 0;
      dh = lerp(dh, direct, gnd * roll);
      dt_ = lerp(dt_, this.tvc && this.running(s) ? direct * 0.8 : 0, gnd * roll);
    }

    // ------------------------------------------------------------------ allocation: roll and yaw
    const k = qS * F22.b;
    const bx = this._bx,
      bz = this._bz,
      lim = this._lim,
      x = this._x;
    bx[0] = 2 * e.Cl_da * k;
    bx[1] = 2 * e.Cl_df * k;
    bx[2] = 2 * e.Cl_dh * k;
    bx[3] = e.Cl_dr * k;
    bz[0] = 2 * e.Cn_da * k;
    bz[1] = 0;
    bz[2] = 2 * e.Cn_dh * k;
    bz[3] = e.Cn_dr * k;
    lim[0] = (this.brake > 0.2 ? 12 : 22) * DEG;
    lim[1] = (this.brake > 0.2 ? 8 : 16) * DEG;
    lim[2] = Math.min(12 * DEG, ACT.stab.max - Math.abs(dh));
    lim[3] = 28 * DEG - rD * 0.6;
    x[0] = x[1] = x[2] = x[3] = 0;
    let rx = needX,
      rz = needZ,
      free = 15;
    for (let pass = 0; pass < 3; pass++) {
      let a = 1e-3,
        b = 0,
        d = 1e-3;
      for (let i = 0; i < 4; i++)
        if (free & (1 << i)) {
          const wi = lim[i] * lim[i];
          a += bx[i] * bx[i] * wi;
          b += bx[i] * bz[i] * wi;
          d += bz[i] * bz[i] * wi;
        }
      const det = a * d - b * b;
      if (det < 1e-3 * a * d + 1e-9) break;
      const l0 = (d * rx - b * rz) / det,
        l1 = (a * rz - b * rx) / det;
      let clipped = false;
      for (let i = 0; i < 4; i++)
        if (free & (1 << i)) {
          const v = x[i] + lim[i] * lim[i] * (bx[i] * l0 + bz[i] * l1);
          const cl = clamp(v, -lim[i], lim[i]);
          rx -= bx[i] * (cl - x[i]);
          rz -= bz[i] * (cl - x[i]);
          x[i] = cl;
          if (cl !== v) {
            free &= ~(1 << i);
            clipped = true;
          }
        }
      if (!clipped || !free) break;
    }
    if (gnd > 0) {
      const level = clamp(u.roll - clamp(s.phi * 4 + s.p * 0.8, -1, 1) * sat(s.ias / 40), -1, 1);
      x[0] = lerp(x[0], -level * 18 * DEG, gnd);
      x[1] = lerp(x[1], -level * 12 * DEG, gnd);
      x[2] = lerp(x[2], -level * 5 * DEG, gnd);
      x[3] = lerp(x[3], clamp(-u.yaw * 26 * DEG + s.r * 0.6, -0.5, 0.5), gnd);
    }

    // ------------------------------------------------------------------ mixing
    const o = this.cmd;
    o.stabL = dh - x[2];
    o.stabR = dh + x[2];
    o.ailL = aS - x[0];
    o.ailR = aS + x[0];
    o.flapL = fS - x[1];
    o.flapR = fS + x[1];
    o.rudL = x[3] + rD;
    o.rudR = x[3] - rD;
    o.tv = dt_;
    const lefA = clamp(s.alpha * 1.25 * (1 - smooth(0.85, 1.15, s.mach)) + 0.02, -3 * DEG, 32 * DEG);
    o.lef = this.air > 0.5 ? lefA + this.flap * 4 * DEG : this.flap * 14 * DEG;
    return o;
  }
  private _bx = [0, 0, 0, 0];
  private _bz = [0, 0, 0, 0];
  private _lim = [0, 0, 0, 0];
  private _x = [0, 0, 0, 0];
  private running(s: Sensors) {
    return s.thrustL + s.thrustR > 2000;
  }
  /** Lift coefficient of the attached curve at a given alpha. */
  private nAt(a: number, s: Sensors) {
    const t = this._t;
    t.alpha = a;
    t.beta = 0;
    t.V = s.V;
    t.mach = s.mach;
    t.qbar = s.qbar;
    t.hb = 10;
    t.gear = 0;
    return aeroBase(t, this._tc).CL;
  }
  private _t: AeroState = { alpha: 0, beta: 0, V: 0, mach: 0, qbar: 0, p: 0, q: 0, r: 0, hb: 10, gear: 0 };
  private _tc = newCoeffs();
}

/** Second-order electro-hydraulic actuator reduced to a rate-limited first-order lag. */
export function actuate(
  cur: number,
  cmd: number,
  a: { min: number; max: number; rate: number; w: number },
  hyd: number,
  load: number,
  dt: number,
) {
  const t = clamp(cmd, a.min, a.max);
  const rate = a.rate * hyd * load;
  const step = clamp((t - cur) * (1 - Math.exp(-a.w * dt)), -rate * dt, rate * dt);
  return cur + step;
}
