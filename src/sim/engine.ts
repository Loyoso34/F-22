import { clamp, damp, lerp, sat, slew, table } from '../core/math';
import { P0, T0 } from './isa';
import type { Air } from './isa';
import { F22 } from './config';

/** Throttle lever detents (0..1 lever travel). */
export const THR = { IDLE: 0.0, MIL: 0.78, AB: 0.82, MAX: 1.0 } as const;

export type EnginePhase = 'off' | 'crank' | 'light' | 'run' | 'spooldown';

const N_IDLE = 0.62;
/** Installed thrust factors versus Mach: ram recovery, spill and nozzle losses (ESTIMATE, calibrated to public performance). */
const instDry = table([0, 0.4, 0.9, 1.2, 1.5, 1.7, 1.9, 2.2, 2.5], [1, 0.93, 0.94, 0.9, 0.82, 0.74, 0.62, 0.45, 0.3]);
const instAB = table([0, 0.4, 0.9, 1.2, 1.6, 1.9, 2.1, 2.3, 2.6], [1, 0.95, 0.97, 0.95, 0.9, 0.82, 0.74, 0.62, 0.4]);

/**
 * One afterburning low-bypass turbofan in the F119 thrust class.
 * Each engine owns its spool, gas path temperature, afterburner stages, nozzle schedule and fuel flow.
 */
export class Engine {
  phase: EnginePhase = 'off';
  n2 = 0; // core speed fraction
  n1 = 0; // fan speed fraction
  egt = 288; // K
  ab = 0; // afterburner fraction actually burning
  abLit = false;
  nozzle = 0.75; // area fraction 0 (closed) .. 1 (open)
  tv = 0; // vector angle, rad, trailing edge down positive
  thrust = 0; // N, gross along the nozzle axis
  fuelFlow = 0; // kg/s
  npr = 1; // nozzle pressure ratio, drives the shock cell pattern
  private abTimer = 0;
  private lightTimer = 0;
  /** rises to 1 for a moment when the afterburner lights */
  abKick = 0;

  /** Put the engine straight into a running state, for airborne starts. */
  setRunning(throttle: number) {
    this.phase = 'run';
    const x = clamp(throttle / THR.MIL, 0, 1);
    this.n2 = Engine.n2Target(x);
    this.n1 = this.n2;
    this.ab = throttle >= THR.AB ? lerp(0.2, 1, sat((throttle - THR.AB) / (THR.MAX - THR.AB))) : 0;
    this.abLit = this.ab > 0;
    this.egt = 700 + 420 * x;
    this.nozzle = 0.2;
  }
  setOff(T: number) {
    this.phase = 'off';
    this.n1 = this.n2 = this.ab = this.thrust = this.fuelFlow = 0;
    this.abLit = false;
    this.egt = T;
    this.nozzle = 0.75;
  }

  static n2Target(x: number) {
    return N_IDLE + (1 - N_IDLE) * Math.pow(x, 0.72);
  }

  /**
   * @param run    engine master switch
   * @param crank  0..1 starter air available (APU or cross-bleed)
   * @param fuel   fuel available at the engine
   */
  step(dt: number, throttle: number, air: Air, mach: number, run: boolean, crank: number, fuel: boolean) {
    const ram = 1 + 0.2 * mach * mach;
    const th0 = (air.T / T0) * ram,
      de0 = (air.p / P0) * Math.pow(ram, 3.5);
    const windmill = clamp(0.42 * mach * Math.sqrt(air.p / P0) + 0.05 * mach, 0, 0.45);

    // ---- spool and combustion state ------------------------------------------------------------
    if (this.phase === 'off' || this.phase === 'spooldown') {
      if (run && fuel && (crank > 0.6 || this.n2 > 0.16)) {
        this.phase = 'crank';
        this.lightTimer = 0;
      }
    } else if (!run || !fuel) {
      this.phase = 'spooldown';
    }
    let target = windmill,
      up = 0.03,
      down = 0.055 + 0.08 * this.n2;
    switch (this.phase) {
      case 'crank':
        target = Math.max(0.27, windmill);
        up = 0.036 + 0.02 * crank;
        if (this.n2 > 0.15) {
          this.lightTimer += dt;
          if (this.lightTimer > 1.1) this.phase = 'light';
        }
        if (crank < 0.3 && this.n2 < 0.12) this.phase = 'spooldown';
        break;
      case 'light':
        target = N_IDLE;
        up = 0.022 + 0.075 * sat((this.n2 - 0.15) / 0.4);
        if (this.n2 > N_IDLE - 0.012) this.phase = 'run';
        break;
      case 'run': {
        // idle speed rises with altitude and Mach to keep the core stable
        const idle = clamp(N_IDLE + 0.1 * sat(1 - air.p / P0) + 0.12 * sat(mach - 0.8), N_IDLE, 0.86);
        const x = clamp(throttle / THR.MIL, 0, 1);
        target = Math.max(idle, Engine.n2Target(x));
        // acceleration is limited by surge margin at low speed
        up = 0.065 + 0.21 * sat((this.n2 - N_IDLE) / 0.3);
        down = 0.1 + 0.16 * sat((this.n2 - N_IDLE) / 0.3);
        break;
      }
    }
    const d = clamp((target - this.n2) * 3.2, -down, up);
    this.n2 += d * dt;
    this.n1 = damp(this.n1, this.n2 < 0.2 ? this.n2 * 0.5 : Math.max(0, (this.n2 - 0.2) / 0.8) ** 1.25 * 1.0, 3.5, dt);

    // ---- thrust --------------------------------------------------------------------------------
    const hot = this.phase === 'run' || this.phase === 'light';
    const TR = 1.1;
    // burner pressure limit: total pressure beyond about 1.3 bar adds thrust only slowly
    const dT = de0 < 1.3 ? de0 : 1.3 + (de0 - 1.3) * 0.38;
    const lapse = (k: number) => (th0 > TR ? Math.max(0.05, 1 - (k * (th0 - TR)) / th0) : 1);
    const mil = F22.thrustAB * F22.dryRatio * dT * lapse(3.0) * instDry(mach);
    const max = F22.thrustAB * dT * lapse(2.4) * instAB(mach);
    const x = sat((this.n2 - N_IDLE) / (1 - N_IDLE));
    const dry = hot ? mil * (0.042 * sat(this.n2 / N_IDLE) + 0.958 * Math.pow(x, 1.9)) : 0;

    // ---- afterburner: five light-off zones -----------------------------------------------------
    const want =
      this.phase === 'run' && throttle >= THR.AB - 1e-4 && fuel ? sat((throttle - THR.AB) / (THR.MAX - THR.AB)) : -1;
    if (want >= 0 && this.n2 > 0.955) {
      this.abTimer += dt;
      if (!this.abLit && this.abTimer > 0.32) {
        this.abLit = true;
        this.abKick = 1;
      }
    } else {
      this.abTimer = 0;
      if (want < 0 || this.n2 < 0.9) this.abLit = false;
    }
    const stage = this.abLit
      ? 0.2 * Math.ceil(clamp(want, 0.001, 1) * 5) * 0.35 + 0.65 * lerp(0.2, 1, Math.max(0, want))
      : 0;
    this.ab = slew(this.ab, stage, this.abLit ? 1.5 : 3.0, dt);
    this.abKick = damp(this.abKick, 0, 4, dt);
    this.thrust = dry + Math.max(0, max - mil) * this.ab * sat(dry / Math.max(1, mil));

    // ---- nozzle: open at idle, closed at military, opening again with the afterburner ------------
    const nz = this.phase === 'run' ? lerp(lerp(0.72, 0.16, Math.pow(x, 0.7)), 0.98, Math.pow(this.ab, 0.8)) : 0.75;
    this.nozzle = slew(this.nozzle, nz, 0.75, dt);
    this.npr = hot ? 1 + (((1.2 + 3.2 * x) * de0) / Math.max(0.01, air.p / P0)) * 0.62 : 1;

    // ---- fuel and temperature ------------------------------------------------------------------
    if (hot) {
      const idleFf = 0.13 * Math.sqrt(Math.max(0.12, de0)) * (this.phase === 'light' ? 0.6 : 1);
      this.fuelFlow =
        Math.max(idleFf, dry * 2.25e-5 * Math.sqrt(th0)) + (this.thrust - dry) * 9.4e-5 * Math.sqrt(Math.max(0.8, th0));
    } else this.fuelFlow = 0;
    const Tt = air.T * ram;
    const egtT =
      this.phase === 'run'
        ? Tt + 385 + 440 * Math.pow(x, 0.85)
        : this.phase === 'light'
          ? Tt + 330 + 260 * sat((0.5 - this.n2) / 0.35)
          : Tt + 25 * this.n2;
    this.egt = damp(this.egt, egtT, this.phase === 'run' ? 1.4 : this.phase === 'light' ? 0.8 : 0.055, dt);
  }
  get running() {
    return this.phase === 'run';
  }
}
