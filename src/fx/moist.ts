import { clamp, lerp, sat, smooth } from '../core/math';
import { CH } from '../sim/snapshot';
import type { Snapshot } from '../sim/snapshot';
import type { Sky } from '../weather/environment';

/** What the air around the aircraft does with its water. The first four are suctions as multiples of `criticalSuction`: cloud stands where they exceed 1. */
export interface Moisture {
  /** over the wing as a whole */
  wing: number;
  /** right behind the leading edge */
  edge: number;
  /** cores of vortices from the forebody and wing root */
  core: number;
  /** around the body close to the speed of sound */
  shock: number;
  /** how much of the flow over the wing is that close to the speed of sound, 0..1 */
  sonic: number;
  /** vortices from the ends of the wings, and from those of fins and tailplanes, 0..1 */
  tip: number;
  fin: number;
  /** water vapour in g/m3 */
  water: number;
  /** exhaust trail at altitude and how long it lasts in seconds */
  trail: number;
  life: number;
  /** relative humidity of the air 0..1 */
  rh: number;
}
export const newMoisture = (): Moisture => ({
  wing: 0,
  edge: 0,
  core: 0,
  shock: 0,
  sonic: 0,
  tip: 0,
  fin: 0,
  water: 0,
  trail: 0,
  life: 30,
  rh: 0.6,
});

/** Relative humidity at a height: moist up to the cloud base, near saturation in the cloud layer, dry above. */
export function humidity(w: Sky, alt: number, cloud: number): number {
  const top = Math.max(w.top, w.base + 400),
    below = lerp(w.humid, Math.max(w.humid, 0.86), sat((alt - w.land) / (w.base - w.land))),
    layer = lerp(0.7, 0.99, sat(w.cover * 1.1)),
    above = 0.34 + 0.32 * w.cirrus * smooth(6500, 9500, alt);
  const h =
    alt < w.base
      ? below
      : alt < top
        ? lerp(below, layer, sat((alt - w.base) / 300))
        : lerp(layer, above, sat((alt - top) / 2200));
  return Math.max(h, cloud > 0.03 ? 1 : 0);
}
/**
 * Supersaturation reached when air at temperature `T` (K) and humidity `rh` is sucked down to pressure
 * coefficient `cp` at Mach `m`: isentropic expansion followed by the Clausius-Clapeyron relation.
 */
export function supersaturation(rh: number, T: number, m: number, cp: number): number {
  const p = clamp(1 + 0.7 * m * m * cp, 0.22, 1),
    t = T * p ** (2 / 7);
  return rh * p * Math.exp(5423 * (1 / t - 1 / T));
}
/**
 * Suction, as a multiple of the dynamic pressure, from which cloud shows around the aircraft. The air is past the aircraft again after
 * a few hundredths of a second: too little time for all of the vapour to settle on dust, so it takes more than just reaching saturation.
 */
export function criticalSuction(rh: number, T: number, m: number): number {
  const NEED = 1.8;
  let a = 0,
    b = m > 0.1 ? 0.78 / (0.7 * m * m) : 0;
  if (supersaturation(rh, T, m, -b) < NEED) return Infinity;
  for (let i = 0; i < 20; i++) {
    const c = (a + b) / 2;
    if (supersaturation(rh, T, m, -c) < NEED) a = c;
    else b = c;
  }
  return b;
}
/** Warmest air (K) in which engine exhaust still freezes into a trail, after Schmidt and Appleman. */
export function contrailLimit(p: number, rh: number): number {
  const G = (1.25 * 1004 * p) / (0.622 * 43.2e6 * 0.68),
    l = Math.log(Math.max(G - 0.053, 0.05)),
    sat100 = 273.15 - 46.46 + 9.43 * l + 0.72 * l * l;
  return sat100 - 9 * (1 - rh) ** 1.4;
}
/** Water vapour per volume of air in g/m3: cold air holds too little to be seen, whatever its relative humidity. */
export function vapourDensity(rh: number, T: number) {
  return (rh * 611 * Math.exp(5423 * (1 / 273.15 - 1 / T)) * 1000) / (461.5 * T);
}
/** `patch` is a slow random number 0..1 along the flight path: real air is not evenly moist. */
export function moisture(v: Snapshot, w: Sky, cloud: number, patch: number, o: Moisture) {
  const m = v[CH.mach],
    T = v[CH.temp],
    CL = Math.abs(v[CH.CL]),
    a = Math.abs(v[CH.alpha]),
    rh = (o.rh = Math.min(1, humidity(w, v[CH.y], cloud) * (0.91 + 0.18 * patch))),
    fast = smooth(55, 95, v[CH.tas]);
  // attached flow gives way to strong vortices over the wing as the angle of attack grows
  const vort = smooth(0.14, 0.45, a),
    k = fast / criticalSuction(rh, T, m);
  o.water = vapourDensity(rh, T);
  // close to the speed of sound the flow over a wing speeds up until a shock stops it, however little the wing carries
  o.sonic = smooth(0.86, 0.93, m) * smooth(1.25, 1.1, m);
  o.wing = lerp(0.1 + 0.85 * CL + 0.55 * vort * CL, 0.26 + 0.9 * CL, o.sonic) * k;
  o.edge = (0.05 + 1.1 * CL * (1 - 0.4 * vort)) * (1 - 0.7 * o.sonic) * k;
  o.core = (0.25 + 1.9 * CL + 3 * vort) * smooth(0.05, 0.17, a) * k;
  // in their cores all of the vapour turns into droplets; in the cold of great heights there is next to none to be seen
  const ends = (0.1 + 2.1 * CL * (1 - 0.35 * vort)) * k,
    seen = 1 - Math.exp(-o.water / 4);
  o.tip = smooth(1.1, 3.6, ends) * smooth(0.2, 0.5, CL) * seen;
  o.fin = 0.3 * smooth(2.2, 4.5, ends) * seen;
  // around Mach 1 the whole body carries a region of low pressure that ends in a shock: in level flight only very moist air shows it
  o.shock = (0.29 + 0.5 * CL) * smooth(0.92, 0.985, m) * smooth(1.07, 1.01, m) * k;
  // the warm offset of a tropical surface is gone near the tropopause
  const cold = contrailLimit(v[CH.press], rh) - (T - (w.dT + 2) * smooth(4000, 10500, v[CH.y])),
    run = Math.max(v[CH.ffL], v[CH.ffR]) > 0.05 ? 1 : 0;
  o.trail = smooth(-0.5, 3.0, cold) * run;
  o.life = 14 + 110 * smooth(0.4, 0.72, rh) ** 1.5;
}
