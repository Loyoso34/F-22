/** Light that inhabited land sends up at night: centre x, z and radius in km, and lumens per square metre of ground. */
import { dot, exp, float, vec2 } from '../tsl';
import type { N } from '../tsl';

export const TOWNS = [
  [-5, -1.5, 9.5, 4.0],
  [0.4, -0.2, 3.2, 10],
  [7.4, -2.2, 2.8, 5],
  [-11, -4, 3.4, 4],
] as const;
/** Colour of a mix of warm street lamps and white windows. */
export const TOWN_COLOR = [1.0, 0.66, 0.36] as const;
/** Upward light at a place given in world kilometres. */
export const townLux = (km: N): N =>
  TOWNS.reduce((s: N, [x, z, r, lux]) => {
    const q = km.sub(vec2(x, z));
    return s.add(exp(dot(q, q).div(-r * r)).mul(lux));
  }, float(0));
export const townLuxAt = (x: number, z: number) =>
  TOWNS.reduce((s, [cx, cz, r, lux]) => s + lux * Math.exp(-((x - cx) ** 2 + (z - cz) ** 2) / (r * r)), 0);
