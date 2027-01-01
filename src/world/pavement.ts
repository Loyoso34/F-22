/**
 * Everything paved on an airfield as it is drawn: runways with their shoulders, taxiways that join in rounded corners, aprons. The picture
 * (src/airfield/surface.ts) and the wheels (`WorldShape.shoulder`) go by the same numbers. No three.js here.
 */
import { DEG, hyp } from '../core/math';
import type { Airfield } from './design';

/** A strip of pavement: its middle and direction, half its length and width in metres, and how softly it merges with what is there already. */
export interface Paving {
  x: number;
  z: number;
  ux: number;
  uz: number;
  hl: number;
  hw: number;
  soft: number;
}
/** Paved ground beside the marked width: along runways, beyond their ends, along taxiways. */
const BESIDE = 8,
  BEYOND = 62,
  EDGE = 3;
/** Width of the rounding where taxiways and where aprons meet the rest. */
const FILLET = 22;
export const APRON_FILLET = 14;

export function pavings(a: Airfield): Paving[] {
  const strip = (ax: number, az: number, bx: number, bz: number, hw: number, ext: number, soft: number): Paving => {
    const l = hyp(bx - ax, bz - az);
    return { x: (ax + bx) / 2, z: (az + bz) / 2, ux: (bx - ax) / l, uz: (bz - az) / l, hl: l / 2 + ext, hw, soft };
  };
  return [
    ...a.runways.map((r) => {
      const t = r.hdg * DEG,
        [x, z, s, c] = [r.x * 1000, r.z * 1000, (Math.sin(t) * r.len) / 2, (-Math.cos(t) * r.len) / 2];
      return strip(x - s, z - c, x + s, z + c, r.wid / 2 + BESIDE, BEYOND, 0);
    }),
    // taxiways join with rounded fillets, like real ones built for long wheelbases
    ...a.taxiways.flatMap((t) =>
      t.pts.slice(1).map((q, i) => {
        const p = t.pts[i];
        return strip(p[0] * 1000, p[1] * 1000, q[0] * 1000, q[1] * 1000, t.w / 2 + EDGE, t.w / 2, FILLET);
      }),
    ),
  ];
}
/** Strips farther away than this do not count. */
export const reach = (s: Paving) => hyp(s.hl, s.hw) + 40;
/** Distance to the edge of a strip, positive on it. */
export function within(s: Paving, x: number, z: number) {
  const px = x - s.x,
    pz = z - s.z,
    u = Math.abs(px * s.ux + pz * s.uz) - s.hl,
    w = Math.abs(-px * s.uz + pz * s.ux) - s.hw;
  return -(hyp(Math.max(u, 0), Math.max(w, 0)) + Math.min(Math.max(u, w), 0));
}
/** The larger of two distances, with a rounded corner where they are alike. */
export function merge(a: number, b: number, k: number) {
  if (!k) return Math.max(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.max(a, b) + (h * h * k) / 4;
}
