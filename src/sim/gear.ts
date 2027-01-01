import { clamp, sat, slew, hyp } from '../core/math';
import { GEAR } from './config';

/** Ground surface classes shared by the simulation, audio and effects. */
export const SURF = {
  WATER: 0,
  CONCRETE: 1,
  ASPHALT: 2,
  GRASS: 3,
  SAND: 4,
  DIRT: 5,
  ROCK: 6,
  SNOW: 7,
  STRUCTURE: 8,
  /** dry lake: hard enough to land on */
  CLAY: 9,
} as const;
/** Ground that rises as dust. */
export const dusty = (s: number) => (s >= SURF.GRASS && s <= SURF.DIRT) || s === SURF.CLAY;
export interface GroundHit {
  h: number;
  nx: number;
  ny: number;
  nz: number;
  surf: number;
}
export interface SimWorld {
  /** Terrain or pavement under a point; with a height, also bridges and elevated roads below it. */
  ground(x: number, z: number, out: GroundHit, y?: number): GroundHit;
  /** True when the point is inside a building, bridge deck or other solid. */
  solid(x: number, y: number, z: number): boolean;
}
export const FRICTION: Record<number, { mu: number; roll: number; rough: number }> = {
  [SURF.WATER]: { mu: 0.05, roll: 0.5, rough: 0 },
  [SURF.CONCRETE]: { mu: 0.8, roll: 0.012, rough: 0.0016 },
  [SURF.ASPHALT]: { mu: 0.78, roll: 0.013, rough: 0.0022 },
  [SURF.GRASS]: { mu: 0.42, roll: 0.075, rough: 0.018 },
  [SURF.SAND]: { mu: 0.38, roll: 0.16, rough: 0.02 },
  [SURF.DIRT]: { mu: 0.5, roll: 0.05, rough: 0.02 },
  [SURF.ROCK]: { mu: 0.55, roll: 0.05, rough: 0.05 },
  [SURF.SNOW]: { mu: 0.22, roll: 0.06, rough: 0.015 },
  [SURF.STRUCTURE]: { mu: 0.75, roll: 0.012, rough: 0.002 },
  [SURF.CLAY]: { mu: 0.6, roll: 0.03, rough: 0.005 },
};

type Leg = (typeof GEAR)['nose'] | (typeof GEAR)['main'];

/** Oleo strut with a rolling, braking, sliding tyre. */
export class Wheel {
  x = 0; // strut compression, m
  omega = 0; // wheel spin, rad/s
  angle = 0;
  load = 0; // N
  slip = 0; // sliding speed at the contact patch, m/s
  steer = 0;
  onGround = false;
  air = 0; // seconds since the tyre last touched
  surf: number = SURF.CONCRETE;
  failed = false;
  fx = 0;
  fy = 0; // contact forces in the tyre frame
  heat = 0; // brake energy, J, for the display
  private ax = 0;
  private ay = 0;
  private skid = 1;
  constructor(
    readonly leg: Leg,
    readonly side: number,
    readonly inertia: number,
  ) {}

  reset() {
    this.x = 0;
    this.omega = 0;
    this.load = 0;
    this.slip = 0;
    this.steer = 0;
    this.onGround = false;
    this.air = 0;
    this.failed = false;
    this.fx = this.fy = 0;
    this.ax = this.ay = 0;
  }

  /** Strut force for compression x (m) and rate v (m/s, positive compressing). */
  strut(x: number, v: number): number {
    const L = this.leg;
    const spring = L.preload + (L.stat - L.preload) * Math.pow(Math.max(0, x) / L.statX, 1.6);
    const c = L.stat * 0.44;
    const av = Math.abs(v);
    const damp = (v < 0 ? 1.25 : 1) * c * (av < 1.4 ? av : 1.4 + (av - 1.4) * 0.42) * Math.sign(v);
    const stop = Math.max(0, x - L.travel * 0.93) * L.stat * 55;
    return Math.max(0, spring + damp + stop);
  }

  /**
   * Tyre forces for ground-plane velocities along (vx) and across (vy) the wheel heading.
   * The spin equation is solved implicitly, so braking and touchdown spin-up stay stable at 120 Hz.
   */
  tyre(dt: number, vx: number, vy: number, N: number, brake: number, mu: number, roll: number) {
    const r = this.leg.r,
      I = this.inertia;
    const muN = ((mu * this.leg.muMax) / 0.8) * N;
    const vref = Math.max(2.2, Math.abs(vx));
    const C = 16 * N; // longitudinal slip stiffness
    // anti-skid releases pressure as the wheel approaches a locked slip
    const ratio = vx > 6 ? 1 - (this.omega * r) / vx : 0;
    this.skid += (clamp(1.25 - ratio * 5.5, 0.12, 1) - this.skid) * Math.min(1, dt * 26);
    const Tmax = brake * this.leg.brake * this.skid;
    const hold = Tmax > 200 && Math.abs(vx) < 0.35 && Math.abs(vy) < 0.35;
    // implicit spin update with viscous slip force
    const a = (dt * r * C) / (I * vref);
    let w = (this.omega + a * vx) / (1 + a * r);
    let Fx = (C * (w * r - vx)) / vref;
    const Tb = Tmax;
    const dw = (dt * Tb) / (I * (1 + a * r));
    w = Math.abs(w) <= dw ? 0 : w - Math.sign(w) * dw;
    Fx = (C * (w * r - vx)) / vref;
    let Fy = (-9.5 * N * vy) / Math.max(3.0, hyp(vx, vy));
    if (hold) {
      // static friction: springs to an anchor point
      this.ax = clamp(this.ax + vx * dt, -0.03, 0.03);
      this.ay = clamp(this.ay + vy * dt, -0.03, 0.03);
      Fx = -this.ax * N * 28 - vx * N * 2.2;
      Fy = -this.ay * N * 28 - vy * N * 2.2;
      w = 0;
    } else {
      this.ax = 0;
      this.ay = 0;
    }
    const F = hyp(Fx, Fy);
    if (F > muN) {
      const slide = hyp(w * r - vx, vy);
      const m = muN * (0.8 + 0.2 * Math.exp(-slide / 9)); // sliding friction falls below the peak
      Fx *= m / F;
      Fy *= m / F;
      if (!hold) {
        w = this.omega - (dt * r * Fx) / I;
        const db = (dt * Tb) / I;
        w = Math.abs(w) <= db ? 0 : w - Math.sign(w) * db;
        if (Math.sign(w * r - vx) !== Math.sign(this.omega * r - vx) && Tb < 1) w = vx / r; // reached rolling speed
      }
    }
    Fx -= roll * N * clamp(vx / 0.6, -1, 1);
    this.omega = w;
    this.slip = hyp(w * r - vx, vy * sat(Math.abs(vy) / 1.5));
    this.heat += Math.abs(Tb * w) * dt;
    this.fx = Fx;
    this.fy = Fy;
  }
  spinDown(dt: number, brake: number) {
    this.omega = slew(this.omega, 0, 6 + brake * 400, dt);
    this.slip = 0;
    this.load = 0;
    this.fx = this.fy = 0;
    this.onGround = false;
    this.air += dt;
  }
}

/** Leg position after a collapse: nose, left, right. */
export const FOLDED = [0.35, 0.42, 0.42];
/**
 * Landing gear sequencer. Doors open before the legs move and close after they are stowed.
 * Positions are 0 (stowed / closed) to 1 (down / open).
 */
export class GearSequencer {
  down = true;
  leg = [1, 1, 1];
  door = [1, 1, 1]; // nose, left, right
  /** a second pair of nose doors that is open only while the leg passes; the F-22 has none */
  front = 0;
  private static LEG_T = [2.9, 3.5, 3.6];
  private static DOOR_T = [0.95, 1.1, 1.1];
  moving = false;
  /** a collapsed leg folds under the airframe and no longer follows the handle */
  readonly broken = [false, false, false];
  set(down: boolean) {
    this.down = down;
    this.broken.fill(false);
    const v = down ? 1 : 0;
    this.leg.fill(v);
    this.door.fill(v);
    this.moving = false;
  }
  step(dt: number, hyd: number) {
    this.moving = false;
    for (let i = 0; i < 3; i++) {
      const l0 = this.leg[i],
        d0 = this.door[i];
      if (this.broken[i]) this.leg[i] = slew(l0, Math.min(l0, FOLDED[i]), 2.6, dt);
      else if (this.down) {
        this.door[i] = slew(d0, 1, hyd / GearSequencer.DOOR_T[i], dt);
        if (this.door[i] > 0.94) this.leg[i] = slew(l0, 1, Math.max(hyd, 0.35) / GearSequencer.LEG_T[i], dt);
      } else {
        this.leg[i] = slew(l0, 0, hyd / GearSequencer.LEG_T[i], dt);
        if (this.leg[i] < 0.004) this.door[i] = slew(d0, 0, hyd / GearSequencer.DOOR_T[i], dt);
      }
      if (this.leg[i] !== l0 || this.door[i] !== d0) this.moving = true;
    }
  }
  get allDown() {
    return this.leg[0] > 0.999 && this.leg[1] > 0.999 && this.leg[2] > 0.999;
  }
  get allUp() {
    return (
      this.leg[0] < 0.001 &&
      this.leg[1] < 0.001 &&
      this.leg[2] < 0.001 &&
      this.door[0] < 0.001 &&
      this.door[1] < 0.001 &&
      this.door[2] < 0.001
    );
  }
  /** Drag factor of exposed gear and doors. */
  get drag() {
    return (
      (0.3 * this.leg[0] + 0.35 * this.leg[1] + 0.35 * this.leg[2]) * 0.8 +
      (0.2 * (this.door[0] + this.door[1] + this.door[2])) / 3
    );
  }
}
