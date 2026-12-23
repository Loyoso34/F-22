import { hyp } from '../core/math';
/**
 * Moving traffic as slots: short stretches of lane that hand their vehicle on to the next one. A vehicle is the number
 * (slot index minus elapsed slots), so everything about it follows from a hash and the clock: no state, no per-car
 * updates, and workers can lay out traffic together with the road it belongs to.
 */
/** Per slot: start xyz, class + density | end minus start, index | headings at both ends | lane seed, platoon offset (-1 none), length, depth pull */
export const SLOT = 16;
/** Slots passed per second for each class: freeway lanes from the median outwards, ramp, country road, causeway, city street, distant freeway, parked. */
export const RATE = [31 / 36, 28.5 / 36, 26 / 36, 24 / 36, 16 / 40, 24 / 90, 21 / 40, 1 / 3.7, 28 / 144, 0] as const;
export const CLS = { FAST: 0, RAMP: 4, RURAL: 5, CAUSEWAY: 6, STREET: 7, FAR: 8, PARKED: 9 } as const;
/** Slot length for each class; streets use whole fractions of a block instead. */
export const SLOT_LEN = [36, 36, 36, 36, 40, 90, 40, 0, 144] as const;
/** One signal cycle of a crossing, in street slots. Vehicles pass during the first three of their half. */
export const CYCLE = 8;

export class Slots {
  readonly d: number[] = [];
  add(
    a: number[],
    b: number[],
    ha: number[],
    hb: number[],
    cls: number,
    dens: number,
    k: number,
    lane: number,
    platoon: number,
    pull: number,
  ) {
    this.d.push(
      a[0],
      a[1],
      a[2],
      cls + Math.min(0.999, dens),
      b[0] - a[0],
      b[1] - a[1],
      b[2] - a[2],
      k,
      ha[0],
      ha[1],
      hb[0],
      hb[1],
      lane & 4095,
      platoon,
      hyp(b[0] - a[0], b[2] - a[2]),
      pull,
    );
  }
  done() {
    return new Float32Array(this.d);
  }
}
/** Identical to the shader version in traffic.ts. */
export function carHash(id: number, lane: number): number {
  let h = Math.imul(id & 8191, 1597334677) ^ Math.imul(lane & 4095, 3812015801 | 0);
  h = Math.imul(h ^ (h >>> 15), 2246822519 | 0);
  h ^= h >>> 13;
  h = Math.imul(h, 3266489917 | 0);
  return (h ^ (h >>> 16)) >>> 0;
}
/** Vehicle type 0..5 (saloon, SUV, pickup, van, lorry, bus) from bits 10..15; streets carry fewer lorries. */
export const TYPES = ['car', 'suv', 'pickup', 'van', 'truck', 'bus'] as const;
/** Paint, picked by bits 16..19. */
export const COLOURS: [number, number, number][] = [
  [0.6, 0.6, 0.59],
  [0.62, 0.62, 0.61],
  [0.56, 0.57, 0.57],
  [0.33, 0.34, 0.35],
  [0.36, 0.37, 0.38],
  [0.27, 0.27, 0.27],
  [0.11, 0.115, 0.12],
  [0.09, 0.09, 0.095],
  [0.022, 0.023, 0.026],
  [0.02, 0.02, 0.022],
  [0.03, 0.032, 0.036],
  [0.3, 0.025, 0.02],
  [0.03, 0.075, 0.2],
  [0.04, 0.05, 0.075],
  [0.3, 0.25, 0.18],
  [0.05, 0.085, 0.06],
];
export const parkedType = (h: number) => {
  const q = (h >>> 10) & 63;
  return q < 31 ? 0 : q < 52 ? 1 : q < 59 ? 2 : 3;
};
export const typeOf = (h: number, street: boolean) => {
  const q = (h >>> 10) & 63;
  return q < 29 ? 0 : q < 45 ? 1 : q < 51 ? 2 : q < 57 ? 3 : q < (street ? 59 : 62) ? 4 : street && q > 61 ? 0 : 5;
};
