import { damp, sat, slew } from '../core/math';
import type { Engine } from './engine';

/** Every cockpit switch that exists drives something here. */
export interface Switches {
  batt: boolean;
  gen_l: boolean;
  gen_r: boolean;
  apu: boolean;
  eng_l: boolean;
  eng_r: boolean;
  nav_lt: boolean;
  strobe: boolean;
  form_lt: boolean;
  ldg_lt: boolean;
  tvc: boolean;
  pbrake: boolean;
  canopy: boolean;
  ecs: boolean;
  kn_hud: number;
  kn_mfd: number;
  kn_flood: number;
  kn_panel: number;
}
export const defaultSwitches = (running: boolean): Switches => ({
  batt: running,
  gen_l: running,
  gen_r: running,
  apu: false,
  eng_l: running,
  eng_r: running,
  nav_lt: running,
  strobe: running,
  form_lt: running,
  ldg_lt: false,
  tvc: true,
  pbrake: !running,
  canopy: false,
  ecs: running,
  kn_hud: 0.8,
  kn_mfd: 0.85,
  kn_flood: 0.4,
  kn_panel: 0.6,
});

/** Electrical, hydraulic, auxiliary power, canopy and start sequencing. */
export class Systems {
  sw: Switches = defaultSwitches(true);
  apu = 0; // rpm fraction
  hyd = 1; // hydraulic pressure fraction
  battery = 1; // charge fraction
  canopy = 0; // 0 closed .. 1 open
  /** main AC bus (displays, lights) and essential DC bus */
  main = true;
  essential = true;
  /** automatic start sequence step, -1 when idle */
  auto = -1;
  private autoT = 0;
  private autoOff = false;
  get stopping() {
    return this.autoOff;
  }

  reset(running: boolean) {
    this.sw = defaultSwitches(running);
    this.apu = 0;
    this.hyd = running ? 1 : 0;
    this.battery = 1;
    this.canopy = running ? 0 : 1;
    this.sw.canopy = !running;
    this.main = this.essential = running;
    this.auto = -1;
    this.autoOff = false;
  }
  autoStart() {
    if (this.auto < 0) {
      this.auto = 0;
      this.autoT = 0;
      this.autoOff = false;
    }
  }
  autoShutdown() {
    if (this.auto < 0) {
      this.auto = 0;
      this.autoT = 0;
      this.autoOff = true;
    }
  }

  step(dt: number, L: Engine, R: Engine) {
    const s = this.sw;
    const genL = s.gen_l && L.n2 > 0.55,
      genR = s.gen_r && R.n2 > 0.55,
      genA = this.apu > 0.92;
    this.essential = s.batt && (this.battery > 0.02 || genL || genR || genA);
    this.main = this.essential && (genL || genR || genA);
    if (s.batt) this.battery = sat(this.battery + (this.main ? 0.004 : -0.0011) * dt);
    this.apu = slew(this.apu, s.apu && this.essential ? 1 : 0, s.apu ? 1 / 9 : 1 / 14, dt);
    const press = Math.max(
      sat((L.n2 - 0.3) / 0.25),
      sat((R.n2 - 0.3) / 0.25),
      this.essential ? 0.55 * sat(this.apu * 1.5 - 0.5) : 0,
      0.35 * sat(L.n2 * 6 - 0.4),
      0.35 * sat(R.n2 * 6 - 0.4),
    );
    this.hyd = damp(this.hyd, press, press > this.hyd ? 2.2 : 0.14, dt);
    if (this.essential) this.canopy = slew(this.canopy, s.canopy ? 1 : 0, 1 / 6.5, dt);
    if (this.auto >= 0) this.sequence(dt, L, R);
  }
  /** Starter air for one engine: the APU, or cross-bleed from the other engine. */
  bleed(other: Engine) {
    return Math.max(this.apu > 0.9 ? 1 : 0, other.running ? sat((other.n2 - 0.55) / 0.08) : 0);
  }

  private sequence(dt: number, L: Engine, R: Engine) {
    const s = this.sw;
    this.autoT += dt;
    const next = () => {
      this.auto++;
      this.autoT = 0;
    };
    if (this.autoOff) {
      const steps: [() => void, () => boolean][] = [
        [
          () => {
            s.pbrake = true;
            s.ldg_lt = false;
          },
          () => this.autoT > 0.6,
        ],
        [
          () => {
            s.eng_r = false;
          },
          () => R.n2 < 0.45,
        ],
        [
          () => {
            s.eng_l = false;
          },
          () => L.n2 < 0.45,
        ],
        [
          () => {
            s.apu = false;
            s.strobe = false;
            s.canopy = true;
          },
          () => this.canopy > 0.99,
        ],
        [
          () => {
            s.gen_l = s.gen_r = s.nav_lt = s.form_lt = s.ecs = false;
          },
          () => this.autoT > 0.8,
        ],
        [
          () => {
            s.batt = false;
          },
          () => true,
        ],
      ];
      if (this.auto >= steps.length) {
        this.auto = -1;
        return;
      }
      steps[this.auto][0]();
      if (steps[this.auto][1]()) next();
      return;
    }
    const steps: [() => void, () => boolean][] = [
      [
        () => {
          s.batt = true;
          s.pbrake = true;
        },
        () => this.autoT > 1.2,
      ],
      [
        () => {
          s.apu = true;
          s.nav_lt = true;
          s.form_lt = true;
        },
        () => this.apu > 0.95,
      ],
      [
        () => {
          s.gen_l = s.gen_r = s.ecs = true;
          s.canopy = false;
        },
        () => this.canopy < 0.02,
      ],
      [
        () => {
          s.eng_l = true;
        },
        () => L.running,
      ],
      [
        () => {
          s.eng_r = true;
        },
        () => R.running,
      ],
      [
        () => {
          s.apu = false;
          s.strobe = true;
          s.tvc = true;
        },
        () => this.autoT > 1,
      ],
    ];
    if (this.auto >= steps.length) {
      this.auto = -1;
      return;
    }
    steps[this.auto][0]();
    if (steps[this.auto][1]()) next();
  }
}
