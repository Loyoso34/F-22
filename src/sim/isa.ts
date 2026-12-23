/** International Standard Atmosphere (1976) to 32 km, with temperature offset. */
export interface Air {
  T: number;
  p: number;
  rho: number;
  a: number;
  mu: number;
}
const G = 9.80665,
  R = 287.05287,
  GAMMA = 1.4;
const BASE = [
  { h: 0, T: 288.15, L: -0.0065, p: 101325 },
  { h: 11000, T: 216.65, L: 0, p: 22632.06 },
  { h: 20000, T: 216.65, L: 0.001, p: 5474.889 },
  { h: 32000, T: 228.65, L: 0.0028, p: 868.0187 },
];
export const RHO0 = 1.225,
  P0 = 101325,
  T0 = 288.15,
  A0 = 340.294;

export function isa(alt: number, out: Air = { T: 0, p: 0, rho: 0, a: 0, mu: 0 }, dT = 0): Air {
  const h = Math.max(-500, Math.min(45000, (6356766 * alt) / (6356766 + alt)));
  let b = BASE[0];
  for (const c of BASE) if (h >= c.h) b = c;
  const T = b.T + b.L * (h - b.h);
  const p = b.L !== 0 ? b.p * Math.pow(b.T / T, G / (R * b.L)) : b.p * Math.exp((-G * (h - b.h)) / (R * b.T));
  out.T = T + dT;
  out.p = p;
  out.rho = p / (R * out.T);
  out.a = Math.sqrt(GAMMA * R * out.T);
  out.mu = (1.458e-6 * Math.pow(out.T, 1.5)) / (out.T + 110.4);
  return out;
}
/** Impact pressure qc for subsonic and supersonic (Rayleigh pitot) flow. */
export function impactPressure(mach: number, p: number): number {
  if (mach <= 1) return p * (Math.pow(1 + 0.2 * mach * mach, 3.5) - 1);
  const m2 = mach * mach;
  return p * ((166.9215801 * Math.pow(m2, 3.5)) / Math.pow(7 * m2 - 1, 2.5) - 1);
}
/** Calibrated airspeed (m/s) from impact pressure. */
export function casFromQc(qc: number): number {
  let v = A0 * Math.sqrt(5 * (Math.pow(qc / P0 + 1, 2 / 7) - 1));
  if (v > A0) {
    for (let i = 0; i < 12; i++) {
      const r = v / A0;
      v = A0 * 0.88128485 * Math.sqrt((qc / P0 + 1) * Math.pow(1 - 1 / (7 * r * r), 2.5));
    }
  }
  return v;
}
/** Indicated Mach / TAS for a calibrated airspeed at altitude, by bisection. */
export function machFromCas(cas: number, p: number): number {
  const qc = impactPressure(cas / A0, P0);
  let lo = 0,
    hi = 4;
  for (let i = 0; i < 40; i++) {
    const m = 0.5 * (lo + hi);
    if (impactPressure(m, p) < qc) lo = m;
    else hi = m;
  }
  return 0.5 * (lo + hi);
}
