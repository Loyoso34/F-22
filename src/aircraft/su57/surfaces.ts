import { KIND, SURFACES } from '../materials';
import type { Surf } from '../materials';

/** Classes of surface that only this aircraft has. */
export const KIND57 = { METAL: 12, DUCT: 13 } as const;
/** `x` of a painted surface: where its camouflage is found, or that it has none. */
export const PAINT = { upper: 0, lower: 1, finOuter: 2, finInner: 3, pale: 4, plain: 5 } as const;
/** `x` of bare metal, from the front of an engine to its end */
export const METAL = { rib: 0, tube: 1, ring: 2, flap: 3, hub: 4 } as const;

const s = (c: number | [number, number, number], r: number, m = 0, k: number = KIND.PLAIN, x = 0): Surf => ({
  c: typeof c === 'number' ? [c, c, c] : c,
  r,
  m,
  k,
  x,
});
const paint = (x: number, r = 0.4) => s(0.5, r, 0, KIND.SKIN, x),
  metal = (c: [number, number, number], r: number, x: number) => s(c, r, 0.9, KIND57.METAL, x);

/**
 * Surfaces of the Su-57. Linear colours: those of the paint are measured in the reference photographs against the off-white next to it,
 * the rest is estimated. What the two aircraft share, such as switches, cloth and tyres, comes from the common table.
 */
export const SURFACES57: Record<string, Surf> = {
  ...SURFACES,
  skin_u: paint(PAINT.upper),
  skin_l: paint(PAINT.lower),
  skin_fo: paint(PAINT.finOuter),
  skin_fi: paint(PAINT.finInner),
  dome: paint(PAINT.pale, 0.46),
  edge: paint(PAINT.pale, 0.46),
  frame: s([0.13, 0.185, 0.225], 0.36),
  duct: s([0.5, 0.5, 0.47], 0.42, 0, KIND57.DUCT),
  lip: s([0.022, 0.024, 0.028], 0.5),
  inner: s([0.1, 0.1, 0.1], 0.6),
  dark: s(0.012, 0.8),
  cove: s(0.016, 0.8),
  hinge: s([0.035, 0.04, 0.05], 0.6),
  grille: s([0.27, 0.235, 0.195], 0.5, 0.2),
  rib: metal([0.66, 0.52, 0.43], 0.36, METAL.rib),
  ti: metal([0.72, 0.59, 0.48], 0.32, METAL.tube),
  ring: metal([0.56, 0.45, 0.36], 0.36, METAL.ring),
  petal: metal([0.48, 0.39, 0.31], 0.4, METAL.flap),
  petal_in: s([0.085, 0.075, 0.068], 0.62, 0.35, KIND.HOT),
  flame: s([0.06, 0.053, 0.048], 0.62, 0.4, KIND.HOT),
  hot: s([0.06, 0.052, 0.046], 0.62, 0.4, KIND.HOT),
  fan: s([0.4, 0.41, 0.43], 0.32, 0.95),
  irst: s([0.075, 0.02, 0.015], 0.06, 0, KIND.GLOSS),
  glass: s(0.02, 0.05, 0, KIND.GLOSS),
  bay: s([0.56, 0.58, 0.57], 0.45),
  gear_paint: s([0.46, 0.5, 0.52], 0.34),
  hub: s([0.045, 0.105, 0.055], 0.42),
  hose: s(0.016, 0.6),
  // the pilot of the reference photograph: glossy white helmet, grey-green suit, pale mask
  helmet: s([0.74, 0.74, 0.71], 0.2, 0, KIND.GLOSS),
  visor: s([0.014, 0.014, 0.014], 0.05, 0, KIND.GLOSS),
  mask: s([0.3, 0.33, 0.29], 0.5),
  suit: s([0.062, 0.073, 0.056], 0.86, 0, KIND.FABRIC),
  gsuit: s([0.05, 0.06, 0.045], 0.84, 0, KIND.FABRIC),
  vest: s([0.04, 0.046, 0.034], 0.85, 0, KIND.FABRIC),
  glove: s([0.045, 0.043, 0.04], 0.6, 0, KIND.FABRIC),
};
