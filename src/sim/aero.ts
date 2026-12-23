import { DEG, clamp, lerp, sat, smooth, table } from '../core/math';
import { F22 } from './config';

/**
 * Nonlinear aerodynamic model of an F-22-class fighter.
 *
 * This is an engineering estimate, not F-22 data: lift from the published planform with the
 * Helmbold/Polhamus potential + vortex method and a separated-flow (normal force) branch; drag from wetted
 * area, induced drag and transonic wave drag; stability derivatives from component build-up and published
 * wind-tunnel trends of comparable fighters. Sign convention: aero body axes (x fwd, y right, z down).
 */
export interface AeroState {
  alpha: number;
  beta: number;
  V: number;
  mach: number;
  qbar: number;
  p: number;
  q: number;
  r: number;
  /** wing height above ground in spans */
  hb: number;
  gear: number;
}
export interface Surfaces {
  stabL: number;
  stabR: number; // trailing edge down positive
  ailL: number;
  ailR: number; // trailing edge down positive
  flapL: number;
  flapR: number; // flaperons, trailing edge down positive
  rudL: number;
  rudR: number; // trailing edge left positive (yaws nose left)
  lef: number;
}
export interface Coeffs {
  CL: number;
  CD: number;
  CY: number;
  Cl: number;
  Cm: number;
  Cn: number;
  sep: number;
  buffet: number;
}
export interface Effect {
  Cm_dh: number;
  CL_dh: number;
  Cl_da: number;
  Cl_df: number;
  Cl_dh: number;
  Cn_dr: number;
  CY_dr: number;
  Cl_dr: number;
  Cn_da: number;
  Cn_dh: number;
  CL_df: number;
  CL_da: number;
  Cm_df: number;
  Cm_da: number;
}

const AR = (F22.b * F22.b) / F22.S;
const TAN_HALF = 0.296; // half-chord sweep tangent of the reference wing

const cd0Tab = table(
  [0, 0.6, 0.8, 0.88, 0.92, 0.96, 1.0, 1.05, 1.1, 1.2, 1.4, 1.6, 1.8, 2.0, 2.3, 2.6],
  [
    0.0152, 0.015, 0.0154, 0.0168, 0.0196, 0.0252, 0.0322, 0.0372, 0.0383, 0.0374, 0.0345, 0.032, 0.03, 0.0283, 0.0264,
    0.0252,
  ],
);
const kTab = table(
  [0, 0.8, 0.95, 1.1, 1.3, 1.5, 1.8, 2.1, 2.5],
  [0.15, 0.152, 0.168, 0.205, 0.246, 0.288, 0.366, 0.44, 0.54],
);
/** Aerodynamic centre aft of the CG, fraction of MAC: slightly unstable subsonic, stable supersonic. */
const smTab = table(
  [0, 0.7, 0.9, 1.0, 1.1, 1.3, 1.6, 2.0, 2.5],
  [-0.022, -0.02, -0.004, 0.055, 0.115, 0.148, 0.152, 0.14, 0.125],
);
const stabM = table([0, 0.8, 0.95, 1.05, 1.2, 1.5, 1.8, 2.1, 2.5], [1, 1.05, 1.1, 0.92, 0.76, 0.6, 0.5, 0.43, 0.36]);
const ailM = table([0, 0.8, 0.92, 1.0, 1.1, 1.4, 1.8, 2.5], [1, 1.02, 0.86, 0.6, 0.5, 0.44, 0.36, 0.28]);
const finM = table([0, 0.8, 0.95, 1.1, 1.4, 1.8, 2.2, 2.6], [1, 1.05, 1.14, 1.02, 0.82, 0.66, 0.55, 0.48]);

export function liftSlope(mach: number): number {
  // subsonic: Helmbold/DATCOM with compressibility; supersonic: 4/beta with finite-wing relief; blended through M = 1
  const sub = (M: number) => {
    const b2 = 1 - M * M;
    return (2 * Math.PI * AR) / (2 + Math.sqrt(4 + AR * AR * (b2 + TAN_HALF * TAN_HALF)));
  };
  const sup = (M: number) => {
    const b = Math.sqrt(M * M - 1);
    return (4 / b) * (1 - (1 / (2 * AR * b)) * 0.55);
  };
  if (mach < 0.9) return sub(mach) * 1.07;
  if (mach > 1.35) return Math.min(sup(mach), 3.6);
  const t = smooth(0.9, 1.35, mach);
  const peak = 0.34 * Math.exp(-(((mach - 1.02) / 0.09) ** 2));
  return lerp(sub(0.9) * 1.07, Math.min(sup(1.35), 3.6), t) + peak;
}

/** Fraction of the wing in separated flow for the nominal leading-edge flap schedule. */
export function separation(alpha: number, mach: number): number {
  const a = Math.abs(alpha) / DEG;
  const on = lerp(27, 19, sat((mach - 0.3) / 0.6));
  return smooth(on, on + 21, a);
}

/** Coefficients with all controls at zero. */
export function aeroBase(s: AeroState, o: Coeffs): Coeffs {
  const { alpha, beta, mach } = s;
  const V = Math.max(s.V, 12);
  const sa = Math.sin(alpha),
    ca = Math.cos(alpha),
    abs = Math.abs(alpha);
  const sep = separation(alpha, mach);
  o.sep = sep;
  const vort = 1 - smooth(0.9, 1.4, mach);
  const cla = liftSlope(mach);
  // --- lift ---------------------------------------------------------------
  const cosp = Math.max(0, ca);
  const pot = cla * sa * cosp * cosp;
  const vor = 2.35 * vort * cosp * sa * Math.abs(sa);
  const att = pot + vor;
  const cnS = (1.95 * sa) / (0.65 + 0.35 * Math.abs(sa));
  let CL = lerp(att, cnS * ca, sep);
  const qh = (s.q * F22.c) / (2 * V);
  CL += 3.0 * qh * (1 - sep);
  // ground effect: image vortex relief on lift and induced drag
  const h16 = 16 * Math.max(0.03, s.hb),
    ge = (h16 * h16) / (1 + h16 * h16);
  CL *= 1 + 0.13 * (1 - ge) * (1 - sep);
  // --- drag ---------------------------------------------------------------
  const k = kTab(mach) * (1 + 0.55 * smooth(0.55, 1.3, Math.abs(att))) * lerp(0.35, 1, ge);
  const cdA = cd0Tab(mach) + k * att * att;
  const cdS = cd0Tab(mach) + cnS * sa;
  let CD = lerp(cdA, cdS, sep) + 0.021 * s.gear + 0.45 * Math.sin(beta) ** 2;
  if (abs > Math.PI / 2) CD = Math.max(CD, 0.05 + 1.9 * sa * sa);
  // --- pitch --------------------------------------------------------------
  const sm = smTab(mach);
  const cmBreak = 0.055 * Math.sin(Math.PI * sat((abs / DEG - 14) / 34)) * (1 - smooth(0.9, 1.2, mach)); // strake vortex pitch-up
  const cmDeep = -0.62 * smooth(42 * DEG, 85 * DEG, abs); // centre of pressure moves aft
  o.Cm =
    -(CL * ca + CD * sa) * sm +
    Math.sign(alpha) * (cmBreak + cmDeep) -
    lerp(5.2, 3.4, sat(mach - 1)) * qh * (1 - 0.35 * sep) -
    0.004 * s.gear;
  // --- lateral / directional ----------------------------------------------
  const fm = finM(mach),
    aDeg = abs / DEG;
  const finA = 1 - 0.8 * smooth(18, 46, aDeg);
  const sb = Math.sin(beta) * Math.cos(beta);
  const bh = F22.b / (2 * V),
    ph = s.p * bh,
    rh = s.r * bh;
  o.CY = -0.95 * (0.35 + 0.65 * fm * finA) * sb + 0.35 * rh * fm * finA;
  const clb = -(0.075 + 0.22 * Math.min(abs, 0.42) * Math.sign(alpha) * vort) * (1 - 0.65 * smooth(24, 45, aDeg));
  const clp = -lerp(0.29, 0.22, sat((mach - 0.9) / 0.8)) * (1 - 0.82 * smooth(24, 44, aDeg));
  o.Cl = clb * sb + clp * ph + (0.06 + 0.25 * clamp(CL, -1, 1.6)) * rh;
  o.Cn = (0.15 * fm * finA - 0.012) * sb - 0.36 * (0.3 + 0.7 * fm * finA) * rh - (0.02 + 0.045 * CL * (1 - sep)) * ph;
  o.CL = CL;
  o.CD = CD;
  // buffet onset falls with Mach number; used for vibration, sound and vapour
  const on = lerp(15, 7.5, sat((mach - 0.4) / 0.55));
  o.buffet = smooth(on, on + 14, aDeg) * (mach > 1.15 ? 0.3 : 1);
  return o;
}

/** Control effectiveness (per radian) at the current condition. */
export function controlEffect(s: AeroState, o: Effect): Effect {
  const aDeg = Math.abs(s.alpha) / DEG;
  const flex = 1 / (1 + (s.qbar / 135000) ** 2); // aeroelastic relief at high dynamic pressure
  const st = stabM(s.mach) * flex * (1 - 0.52 * smooth(18, 60, aDeg));
  const al = ailM(s.mach) * flex * (1 - 0.86 * smooth(16, 42, aDeg));
  const fl = ailM(s.mach) * flex * (1 - 0.7 * smooth(18, 48, aDeg));
  const rd = finM(s.mach) * flex * (1 - 0.68 * smooth(20, 55, aDeg));
  o.Cm_dh = -0.64 * st;
  o.CL_dh = 0.66 * st;
  o.Cl_dh = -0.07 * st;
  o.Cl_da = -0.056 * al;
  o.Cl_df = -0.054 * fl;
  o.Cn_dr = -0.088 * rd;
  o.CY_dr = 0.165 * rd;
  o.Cl_dr = 0.011 * rd;
  o.Cn_da = 0.0045 * al;
  o.Cn_dh = 0.012 * st;
  o.CL_df = 0.52 * fl;
  o.CL_da = 0.36 * al;
  o.Cm_df = -0.075 * fl;
  o.Cm_da = -0.085 * al;
  return o;
}

const _e = {} as Effect;
/** Full coefficients including deflected surfaces. */
export function aeroTotal(s: AeroState, d: Surfaces, o: Coeffs): Coeffs {
  aeroBase(s, o);
  const e = controlEffect(s, _e);
  const hS = 0.5 * (d.stabL + d.stabR),
    hD = 0.5 * (d.stabR - d.stabL);
  const aS = 0.5 * (d.ailL + d.ailR),
    aD = 0.5 * (d.ailR - d.ailL);
  const fS = 0.5 * (d.flapL + d.flapR),
    fD = 0.5 * (d.flapR - d.flapL);
  const rS = 0.5 * (d.rudL + d.rudR),
    rD = 0.5 * (d.rudL - d.rudR);
  o.CL += e.CL_dh * hS + e.CL_df * fS + e.CL_da * aS;
  o.Cm += e.Cm_dh * hS + e.Cm_df * fS + e.Cm_da * aS;
  // trailing edge down on the right wing raises it: rolls left (negative)
  o.Cl += e.Cl_dh * hD * 2 + e.Cl_da * aD * 2 + e.Cl_df * fD * 2 + e.Cl_dr * rS;
  o.Cn += e.Cn_dr * rS + e.Cn_da * aD * 2 + e.Cn_dh * hD * 2;
  o.CY += e.CY_dr * rS;
  // profile and induced drag of deflections; opposed surfaces act as the speed brake
  const dd = d.ailL ** 2 + d.ailR ** 2,
    ff = d.flapL ** 2 + d.flapR ** 2,
    hh = d.stabL ** 2 + d.stabR ** 2;
  o.CD += 0.06 * dd + 0.075 * ff + 0.055 * hh + 0.03 * rS * rS + 0.2 * rD * rD;
  // spoiled lift when ailerons go up against flaperons down
  return o;
}
export const newCoeffs = (): Coeffs => ({ CL: 0, CD: 0, CY: 0, Cl: 0, Cm: 0, Cn: 0, sep: 0, buffet: 0 });
export const newSurfaces = (): Surfaces => ({
  stabL: 0,
  stabR: 0,
  ailL: 0,
  ailR: 0,
  flapL: 0,
  flapR: 0,
  rudL: 0,
  rudR: 0,
  lef: 0,
});

/** Inverse of the clean lift curve in the attached range (Newton), used by the flight control laws. */
export function alphaForCL(cl: number, mach: number): number {
  const k = liftSlope(mach),
    kv = 2.35 * (1 - smooth(0.9, 1.4, mach));
  let a = cl / k;
  for (let i = 0; i < 4; i++) {
    const s = Math.sin(a),
      c = Math.cos(a);
    const f = k * s * c * c + kv * c * s * Math.abs(s) - cl;
    const d = k * (c * c * c - 2 * s * s * c) + kv * (2 * c * c * Math.abs(s) - s * s * Math.abs(s));
    a -= f / Math.max(0.5, d);
    a = clamp(a, -0.6, 0.65);
  }
  return a;
}
