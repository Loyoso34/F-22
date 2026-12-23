import { lerp, qslerp } from '../core/math';
import type { Q4 } from '../core/math';
import type { Aircraft } from './aircraft';

/**
 * Flat numeric view of the aircraft. Rendering, audio, effects, cameras, HUD and the replay recorder all
 * read this and never touch the simulation, so replays and interpolation use one code path.
 * `crashed` is 1 for a wreck in one piece and 2 when the airframe has broken up.
 */
const NAMES = [
  'x', 'y', 'z', 'qx', 'qy', 'qz', 'qw', 'vx', 'vy', 'vz', 'p', 'q', 'r', 'time',
  'stabL', 'stabR', 'ailL', 'ailR', 'flapL', 'flapR', 'rudL', 'rudR', 'lef', 'tvL', 'tvR',
  'n1L', 'n1R', 'n2L', 'n2R', 'abL', 'abR', 'nozL', 'nozR', 'thrustL', 'thrustR', 'nprL', 'nprR', 'egtL', 'egtR', 'ffL', 'ffR', 'kickL', 'kickR',
  'legN', 'legL', 'legR', 'doorN', 'doorL', 'doorR', 'strutN', 'strutL', 'strutR', 'spinN', 'spinL', 'spinR', 'omN', 'omL', 'omR', 'slipN', 'slipL', 'slipR', 'loadN', 'loadL', 'loadR', 'steer',
  'canopy', 'levL', 'levR', 'stickP', 'stickR', 'pedal', 'airbrake', 'brake', 'gearCmd',
  'alpha', 'beta', 'mach', 'qbar', 'cas', 'tas', 'nz', 'ny', 'nx', 'agl', 'groundH', 'vs', 'gs', 'rho', 'temp', 'press', 'sos', 'buffet', 'CL', 'fuel', 'hyd', 'apu',
  'nav', 'strobe', 'form', 'land', 'main', 'ess', 'wow', 'surf', 'crashed', 'windx', 'windz',
] as const;
export type Channel = (typeof NAMES)[number];
export const CH = Object.fromEntries(NAMES.map((n, i) => [n, i])) as Record<Channel, number>;
export const SNAP_N = NAMES.length;
export type Snapshot = Float64Array;
export const newSnapshot = (): Snapshot => new Float64Array(SNAP_N);

/** Channels that must not be blended between two states. */
const STEP = new Set<number>(['nav', 'strobe', 'form', 'land', 'main', 'ess', 'wow', 'surf', 'crashed', 'gearCmd'].map((n) => CH[n as Channel]));

export function capture(a: Aircraft, u: { pitch: number; roll: number; yaw: number; airbrake: number; brakeL: number; brakeR: number; gearDown: boolean }, o: Snapshot) {
  const [L, R] = a.eng, s = a.surf, g = a.gear, w = a.wheels, sw = a.sys.sw;
  const v = [
    a.pos[0], a.pos[1], a.pos[2], a.q[0], a.q[1], a.q[2], a.q[3], a.vel[0], a.vel[1], a.vel[2], a.p, a.qr, a.r, a.time,
    s.stabL, s.stabR, s.ailL, s.ailR, s.flapL, s.flapR, s.rudL, s.rudR, s.lef, a.tv[0], a.tv[1],
    L.n1, R.n1, L.n2, R.n2, L.ab, R.ab, L.nozzle, R.nozzle, L.thrust, R.thrust, L.npr, R.npr, L.egt, R.egt, L.fuelFlow, R.fuelFlow, L.abKick, R.abKick,
    g.leg[0], g.leg[1], g.leg[2], g.door[0], g.door[1], g.door[2], w[0].x, w[1].x, w[2].x, w[0].angle, w[1].angle, w[2].angle, w[0].omega, w[1].omega, w[2].omega, w[0].slip, w[1].slip, w[2].slip, w[0].load, w[1].load, w[2].load, w[0].steer,
    a.sys.canopy, a.thr[0], a.thr[1], u.pitch, u.roll, u.yaw, u.airbrake, Math.max(u.brakeL, u.brakeR, sw.pbrake ? 1 : 0), u.gearDown ? 1 : 0,
    a.alpha, a.beta, a.mach, a.qbar, a.cas, a.tas, a.nz, a.ny, a.nx, a.agl, a.groundH, a.vs, a.groundSpeed, a.air.rho, a.air.T, a.air.p, a.air.a, a.buffet, a.CL, a.fuel, a.sys.hyd, a.sys.apu,
    sw.nav_lt ? 1 : 0, sw.strobe ? 1 : 0, sw.form_lt ? 1 : 0, sw.ldg_lt ? 1 : 0, a.sys.main ? 1 : 0, a.sys.essential ? 1 : 0, (w[0].onGround ? 1 : 0) + (w[1].onGround ? 2 : 0) + (w[2].onGround ? 4 : 0), a.below, a.crashed ? (a.destroyed ? 2 : 1) : 0, a.windBody[0], a.windBody[2],
  ];
  for (let i = 0; i < SNAP_N; i++) o[i] = v[i];
  return o;
}
const _qa: Q4 = [0, 0, 0, 1], _qb: Q4 = [0, 0, 0, 1], _qo: Q4 = [0, 0, 0, 1];
export function blend(o: Snapshot, a: Snapshot, b: Snapshot, t: number) {
  for (let i = 0; i < SNAP_N; i++) o[i] = STEP.has(i) ? (t < 0.5 ? a[i] : b[i]) : lerp(a[i], b[i], t);
  for (let k = 0; k < 4; k++) { _qa[k] = a[3 + k]; _qb[k] = b[3 + k]; }
  qslerp(_qo, _qa, _qb, t);
  for (let k = 0; k < 4; k++) o[3 + k] = _qo[k];
  return o;
}
