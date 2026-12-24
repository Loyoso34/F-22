import { clamp, damp } from '../core/math';
import { THR } from '../sim/engine';
import type { Simulator } from '../sim/simulator';
import type { Settings } from '../app/settings';

/** Dead zone, then a blend of linear and cubic response, then sensitivity. */
export function shape(v: number, s: Pick<Settings, 'deadzone' | 'curve' | 'sensitivity'>) {
  const m = Math.abs(v),
    a = clamp((m - s.deadzone) / Math.max(0.01, 1 - s.deadzone), 0, 1);
  return Math.sign(v) * clamp(((1 - s.curve) * a + s.curve * a * a * a) * s.sensitivity, 0, 1);
}

// Throttle slider travel, bottom to top: idle stop, dry range, gate at military power, afterburner, maximum stop.
const IDLE_END = 0.03,
  MIL_AT = 0.66,
  GATE_END = 0.74,
  MAX_AT = 0.97;
export const travelToThrottle = (s: number) =>
  s <= IDLE_END
    ? 0
    : s < MIL_AT
      ? ((s - IDLE_END) / (MIL_AT - IDLE_END)) * THR.MIL
      : s < GATE_END
        ? THR.MIL
        : s < MAX_AT
          ? THR.AB + ((s - GATE_END) / (MAX_AT - GATE_END)) * (1 - THR.AB)
          : 1;
export const throttleToTravel = (t: number) =>
  t <= 0
    ? 0
    : t < THR.MIL - 1e-4
      ? IDLE_END + (t / THR.MIL) * (MIL_AT - IDLE_END)
      : t < THR.AB
        ? MIL_AT + 0.02
        : t < 1
          ? GATE_END + ((t - THR.AB) / (1 - THR.AB)) * (MAX_AT - GATE_END)
          : 1;
/** Which part of the slider the lever is in: idle stop, dry range, military gate, afterburner, maximum stop. */
export const throttleZone = (s: number) => (s <= IDLE_END ? 0 : s < MIL_AT ? 1 : s < GATE_END ? 2 : s < MAX_AT ? 3 : 4);

/** Collects what the player's fingers and the gyroscope ask for and turns it into cockpit control positions. */
export class PilotControls {
  /** raw stick deflection, -1..1, x right and y down the screen */
  stickX = 0;
  stickY = 0;
  stickHeld = false;
  tiltX = 0;
  tiltY = 0;
  throttle = 0;
  rudder = 0;
  rudderHeld = false;
  brakeHeld = false;
  airbrake = false;
  private x = 0;
  private y = 0;
  private r = 0;
  private b = 0;
  constructor(private readonly set: Settings) {}
  /** Take over the lever, gear and brake positions of a freshly placed aircraft. */
  sync(sim: Simulator) {
    this.throttle = sim.ac.thr[0];
    this.stickX = this.stickY = this.x = this.y = this.r = this.b = 0;
    this.rudder = 0;
    this.brakeHeld = false;
    this.airbrake = false;
  }
  release() {
    this.stickX = this.stickY = this.rudder = 0;
    this.stickHeld = this.rudderHeld = this.brakeHeld = false;
  }

  apply(sim: Simulator, dt: number) {
    const u = sim.input,
      s = this.set;
    const k = this.stickHeld ? 60 : 15; // released: ease back to centre
    this.x = damp(this.x, this.stickX, k, dt);
    this.y = damp(this.y, this.stickY, k, dt);
    this.r = damp(this.r, this.rudder, this.rudderHeld ? 40 : 11, dt);
    this.b = damp(this.b, this.brakeHeld ? 1 : 0, this.brakeHeld ? 5 : 14, dt);
    if (Math.abs(this.x) < 1e-3) this.x = 0;
    if (Math.abs(this.y) < 1e-3) this.y = 0;
    if (Math.abs(this.r) < 1e-3) this.r = 0;
    const inv = s.invert ? -1 : 1;
    u.roll = clamp(shape(this.x, s) + this.tiltX, -1, 1);
    u.pitch = clamp((shape(this.y, s) + this.tiltY) * inv, -1, 1);
    u.yaw = clamp(Math.sign(this.r) * Math.pow(Math.abs(this.r), 1.5), -1, 1);
    u.brakeL = u.brakeR = this.b < 0.01 ? 0 : this.b;
    u.airbrake = this.airbrake ? 1 : 0;
    const ap = sim.ap;
    if (ap.on && !Number.isNaN(ap.speed)) this.throttle = ap.throttle(sim.ac, ap.speed, dt);
    u.thrL = u.thrR = this.throttle;
  }
}
