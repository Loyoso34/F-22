import { clamp, lerp, sat, smooth } from '../core/math';
import { CH } from '../sim/snapshot';
import type { Snapshot } from '../sim/snapshot';
import type { Sky } from '../weather/environment';

/** How strongly each kind of condensation shows, 0..1. */
export interface Moisture {
  /** sheet over the wing */
  wing: number;
  /** cores of vortices from the forebody and wing root */
  core: number;
  /** wing tip vortices */
  tip: number;
  /** transonic cloud around the body */
  shock: number;
  /** exhaust trail at altitude and how long it lasts in seconds */
  trail: number;
  life: number;
  /** relative humidity of the air 0..1 */
  rh: number;
}
export const newMoisture = (): Moisture => ({ wing: 0, core: 0, tip: 0, shock: 0, trail: 0, life: 30, rh: 0.6 });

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
    rh = (o.rh = Math.min(1, humidity(w, v[CH.y], cloud) * (0.93 + 0.14 * patch))),
    fast = smooth(55, 95, v[CH.tas]) * smooth(0.5, 6, vapourDensity(rh, T));
  // attached flow gives way to strong vortices over the wing as the angle of attack grows
  const vort = smooth(0.14, 0.45, a),
    cpWing = -(0.3 + 1.05 * CL + 0.5 * vort * CL),
    cpCore = -(0.45 + 1.9 * CL + 1.3 * vort),
    cpTip = -(0.35 + 2.7 * CL * (1 - 0.35 * vort));
  // droplets grow with the logarithm of the supersaturation
  const lg = (cp: number) => Math.log10(Math.max(1e-3, supersaturation(rh, T, m, cp)));
  o.wing = smooth(0.75, 1.7, lg(cpWing)) * fast;
  o.core = smooth(0.9, 2.4, lg(cpCore)) * smooth(0.1, 0.25, a) * fast;
  o.tip = smooth(1.0, 2.1, lg(cpTip)) * smooth(0.25, 0.6, CL) * fast;
  // around Mach 1 the whole body carries a region of low pressure that ends in a shock; only moist air shows it, and only in patches
  o.shock =
    fast *
    smooth(11, 19, supersaturation(rh, T, m, -0.74)) *
    smooth(0.905, 0.955, m) *
    smooth(1.045, 0.995, m) *
    smooth(0.35, 0.75, patch);
  // the warm offset of a tropical surface is gone near the tropopause
  const cold = contrailLimit(v[CH.press], rh) - (T - (w.dT + 2) * smooth(4000, 10500, v[CH.y])),
    run = Math.max(v[CH.ffL], v[CH.ffR]) > 0.05 ? 1 : 0;
  o.trail = smooth(-0.5, 3.0, cold) * run;
  o.life = 14 + 110 * smooth(0.4, 0.72, rh) ** 1.5;
}
