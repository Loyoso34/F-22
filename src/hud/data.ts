import { FOLDED } from '../sim/gear';
import { DEG, FT, KT, RAD, clamp, unrotate, wrap360, wrapPi, hyp, hyp3 } from '../core/math';
import type { Q4, V3 } from '../core/math';
import { CH } from '../sim/snapshot';
import type { Snapshot } from '../sim/snapshot';
import { THR } from '../sim/engine';
import { AIRFIELDS, threshold } from '../world/design';
import type { Airfield, Runway } from '../world/design';

export const LB = 2.20462262;
export interface Waypoint {
  name: string;
  x: number;
  z: number;
  alt?: number;
}
export type Severity = 'W' | 'C' | 'A';
export interface Alert {
  id: string;
  text: string;
  sev: Severity;
}
export interface Approach {
  field: Airfield;
  rwy: Runway;
  name: string;
  hdg: number;
  dist: number;
  loc: number;
  gs: number;
  thr: V3;
}

/** Everything the displays show, derived once per frame from the flight snapshot. No display reads the simulation directly. */
export class FlightData {
  ias = 0;
  tas = 0;
  gs = 0;
  mach = 0;
  alt = 0;
  ralt = 0;
  vs = 0;
  g = 1;
  gMax = 1;
  gMin = 1;
  aoa = 0;
  beta = 0;
  hdg = 0;
  track = 0;
  pitch = 0;
  roll = 0;
  gamma = 0;
  /** velocity and world-up directions in the aircraft frame */
  readonly vb: V3 = [0, 0, -1];
  readonly ub: V3 = [0, 1, 0];
  readonly pos: V3 = [0, 0, 0];
  readonly q: Q4 = [0, 0, 0, 1];
  fuel = 0;
  ff = 0;
  bingo = 4000;
  thrL = 0;
  thrR = 0;
  power = '';
  endurance = 0;
  windDir = 0;
  windKt = 0;
  time = 0;
  readonly alerts: Alert[] = [];
  master: Severity | '' = '';
  route: Waypoint[] = [];
  leg = 0;
  wpDist = 0;
  wpBrg = 0;
  wpTtg = 0;
  app: Approach | null = null;
  /** seconds to ground contact along the current path, from the ground-proximity probe */
  impact = 99;
  stall = false;
  ap = { on: false, alt: false, hdg: false, spd: false };
  gLimit = 9;
  private slow = 0;
  /** height of the ground at a point; set by the session */
  groundAt: ((x: number, z: number) => number) | null = null;
  private readonly tmp: V3 = [0, 0, 0];

  update(v: Snapshot, dt: number, live: boolean) {
    const g = (c: keyof typeof CH) => v[CH[c]],
      q = this.q;
    q[0] = g('qx');
    q[1] = g('qy');
    q[2] = g('qz');
    q[3] = g('qw');
    this.pos[0] = g('x');
    this.pos[1] = g('y');
    this.pos[2] = g('z');
    this.time = g('time');
    this.ias = g('cas') / KT;
    this.tas = g('tas') / KT;
    this.gs = g('gs') / KT;
    this.mach = g('mach');
    this.alt = g('y') / FT;
    this.ralt = Math.max(0, g('agl') - 1.81) / FT;
    this.vs = (g('vs') / FT) * 60;
    this.g = g('nz');
    this.aoa = g('alpha') * RAD;
    this.beta = g('beta') * RAD;
    const vx = g('vx'),
      vy = g('vy'),
      vz = g('vz'),
      sp = hyp3(vx, vy, vz);
    this.tmp[0] = vx;
    this.tmp[1] = vy;
    this.tmp[2] = vz;
    unrotate(this.vb, q, this.tmp);
    this.tmp[0] = 0;
    this.tmp[1] = 1;
    this.tmp[2] = 0;
    unrotate(this.ub, q, this.tmp);
    this.pitch = Math.asin(clamp(-this.ub[2], -1, 1));
    this.roll = Math.atan2(-this.ub[0], this.ub[1]);
    this.gamma = sp > 1 ? Math.asin(clamp(vy / sp, -1, 1)) : 0;
    const fx = 2 * (q[0] * q[2] + q[3] * q[1]),
      fz = 1 - 2 * (q[0] * q[0] + q[1] * q[1]);
    this.hdg = wrap360(Math.atan2(-fx, fz) * RAD);
    this.track = hyp(vx, vz) > 5 ? wrap360(Math.atan2(vx, -vz) * RAD) : this.hdg;
    this.fuel = g('fuel') * LB;
    this.ff = (g('ffL') + g('ffR')) * LB * 3600;
    this.endurance = this.ff > 200 ? (this.fuel / this.ff) * 60 : 0;
    this.thrL = g('levL');
    this.thrR = g('levR');
    const t = Math.max(this.thrL, this.thrR),
      ab = Math.max(g('abL'), g('abR'));
    this.power =
      g('n2L') < 0.3 && g('n2R') < 0.3
        ? 'OFF'
        : t >= THR.AB
          ? ab > 0.05
            ? 'AB ' + Math.max(1, Math.ceil(((t - THR.AB) / (1 - THR.AB)) * 5))
            : 'AB'
          : t > THR.MIL - 0.02
            ? 'MIL'
            : t < 0.02
              ? 'IDLE'
              : Math.round((t / THR.MIL) * 100) + '%';
    if (g('wow') === 0) {
      this.gMax = Math.max(this.gMax, this.g);
      this.gMin = Math.min(this.gMin, this.g);
    }
    this.navigate(dt);
    this.slow -= dt;
    if (this.slow <= 0) {
      this.slow = 0.12;
      this.warn(v, live);
      this.approach(v);
    }
  }
  /** A new flight starts without the peaks and warnings of the last one. */
  reset() {
    this.gMax = this.gMin = 1;
    this.slow = 0;
    this.alerts.length = 0;
    this.master = '';
    this.quiet.clear();
    this.impact = 99;
    this.stall = false;
    this.app = null;
  }
  private navigate(_dt: number) {
    const w = this.route[this.leg];
    if (!w) {
      this.wpDist = 0;
      return;
    }
    const dx = w.x - this.pos[0],
      dz = w.z - this.pos[2],
      d = hyp(dx, dz);
    this.wpDist = d / 1852;
    this.wpBrg = wrap360(Math.atan2(dx, -dz) * RAD);
    this.wpTtg = this.gs > 40 ? (this.wpDist / this.gs) * 3600 : 0;
    if (d < Math.max(900, this.gs * 4) && this.leg < this.route.length - 1) this.leg++;
  }
  step(n: number) {
    if (this.route.length) this.leg = (this.leg + n + this.route.length) % this.route.length;
  }

  private approach(v: Snapshot) {
    this.app = v[CH.wow] || this.alt > 9000 + 2800 ? null : approachTo(this.pos, this.hdg * DEG);
  }

  private warn(v: Snapshot, live: boolean) {
    const g = (c: keyof typeof CH) => v[CH[c]],
      A = this.alerts,
      wow = g('wow') !== 0,
      down = g('gearCmd') > 0.5;
    A.length = 0;
    this.impact = 99;
    this.stall = false;
    const add = (id: string, text: string, sev: Severity) => A.push({ id, text, sev });
    if (!live || g('ess') < 0.5 || g('crashed') > 0.5) {
      this.master = '';
      return;
    }
    // predictive ground probe: fly the current velocity with a gentle pull and see when it meets the terrain
    if (!wow && this.groundAt && g('agl') < 4000) {
      const vx = g('vx'),
        vy = g('vy'),
        vz = g('vz'),
        pull = Math.min(5, 1.2 + (this.ias / 150) * 1.6) * 9.81 - 9.81;
      const land = down && this.ias < 230;
      for (let t = 0.7; t < 11; t += 0.7) {
        const y = g('y') + vy * t + 0.5 * pull * Math.max(0, t - 1.8) ** 2,
          h = this.groundAt(g('x') + vx * t, g('z') + vz * t);
        if (y < h + (land ? -20 : 14)) {
          this.impact = t;
          break;
        }
      }
      if (this.impact < (land ? 2.5 : 8)) add('pullup', 'PULL UP', 'W');
    }
    if (!wow && ((this.aoa > 28 && this.ias < 190) || (this.ias < 105 && !down))) {
      this.stall = true;
      add('aoa', 'AOA', 'W');
    }
    if (Math.abs(this.g) > this.gLimit + 0.35) add('overg', 'OVER G', 'W');
    if (g('cas') > 415 || this.mach > 2.28) add('vne', 'OVERSPEED', 'W');
    if (!wow && !down && this.ralt < 900 && this.ias < 185 && this.vs < -250) add('gear', 'GEAR', 'W');
    if (down && this.ias > 262 && !wow) add('gearspd', 'GEAR SPEED', 'C');
    if ([g('legN'), g('legL'), g('legR')].some((l, i) => Math.abs(l - FOLDED[i]) < 5e-4) && down)
      add('gearfail', 'GEAR FAIL', 'W');
    if (g('hyd') < 0.55) add('hyd', 'HYD PRESS', 'C');
    if (g('main') < 0.5) add('elec', 'MAIN GEN', 'C');
    if (g('n2L') < 0.5) add('engl', g('n2L') > 0.05 ? 'ENG L IDLE LO' : 'ENG L OFF', wow ? 'A' : 'W');
    if (g('n2R') < 0.5) add('engr', g('n2R') > 0.05 ? 'ENG R IDLE LO' : 'ENG R OFF', wow ? 'A' : 'W');
    if (g('egtL') > 1290 || g('egtR') > 1290) add('egt', 'ENG HOT', 'C');
    if (this.fuel < 900) add('fuelx', 'FUEL EMPTY', 'W');
    else if (this.fuel < this.bingo) add('bingo', 'BINGO', 'C');
    if (g('canopy') > 0.02) add('canopy', 'CANOPY', wow && this.gs < 40 ? 'A' : 'W');
    if (wow && g('brake') > 0.98 && Math.max(this.thrL, this.thrR) > 0.45) add('pbrk', 'PARK BRK', 'C');
    if (g('apu') > 0.1) add('apu', 'APU ON', 'A');
    if (g('airbrake') > 0.1 && !wow) add('spd', 'SPD BRK', 'A');
    if (g('nz') > 0 && g('buffet') > 0.55 && !wow) add('buf', 'BUFFET', 'A');
    // a silenced alert stays listed but no longer drives the master lights until it has cleared once
    for (const id of this.quiet) if (!A.some((a) => a.id === id)) this.quiet.delete(id);
    const M = A.filter((a) => !this.quiet.has(a.id));
    this.master = M.some((a) => a.sev === 'W') ? 'W' : M.some((a) => a.sev === 'C') ? 'C' : '';
  }
  private readonly quiet = new Set<string>();
  /** Master caution acknowledge: silences everything now showing except the ground-proximity warning. */
  acknowledge() {
    for (const a of this.alerts) if (a.id !== 'pullup') this.quiet.add(a.id);
  }
  silenced(id: string) {
    return this.quiet.has(id);
  }
}
/** The runway end an aircraft is lined up with, if any: gives localiser and 3 degree glide path deviation. Of parallel runways the one whose centreline is nearer counts, not the one whose threshold is, and where the approaches to two fields cross the one whose direction fits. */
export function approachTo([x, y, z]: V3, heading: number): Approach | null {
  let best: Approach | null = null,
    score = 1e9;
  for (const f of AIRFIELDS)
    for (const r of f.runways)
      for (const e of [0, 1] as const) {
        const h = (r.hdg + e * 180) * DEG,
          ux = Math.sin(h),
          uz = -Math.cos(h),
          [tx, tz] = threshold(r, e),
          dx = tx - x,
          dz = tz - z,
          along = dx * ux + dz * uz;
        if (along < -300 || along > 28000) continue;
        const off = Math.abs(wrapPi(heading - h));
        if (off > 60 * DEG) continue;
        const cross = -(-dx * uz + dz * ux),
          loc = Math.atan2(cross, along + 300),
          q = along + 40 * Math.abs(cross) + 1800 * off * RAD;
        if (Math.abs(loc) > 14 * DEG || q > score) continue;
        score = q;
        best = {
          field: f,
          rwy: r,
          name: r.names[e],
          hdg: r.hdg + e * 180,
          dist: along,
          loc: loc * RAD,
          gs: Math.atan2(y - f.elev - 1.8, Math.max(60, along + 300)) * RAD - 3,
          thr: [tx, f.elev, tz],
        };
      }
  return best;
}
export const pad = (n: number, l: number) => String(Math.round(n)).padStart(l, '0');
export const group = (n: number) => {
  const s = String(Math.max(0, Math.round(n)));
  return s.length > 3 ? s.slice(0, -3) + ',' + s.slice(-3) : s;
};
export const mmss = (s: number) =>
  s <= 0 || s > 5999 ? '--:--' : pad(Math.floor(s / 60), 2) + ':' + pad(Math.floor(s % 60), 2);
