import { DEG } from '../core/math';
/**
 * Aircraft constants. PUBLISHED values come from manufacturer/USAF public documents; everything tagged
 * ESTIMATE is an engineering estimate for a fighter of this size and layout (see docs/SOURCES.md).
 * Positions are metres in model axes (X right, Y up, Z aft) relative to the nominal centre of gravity.
 */
export const F22 = {
  // PUBLISHED geometry
  S: 78.04,
  b: 13.56,
  length: 18.9,
  // derived from the planform
  c: 6.726,
  // PUBLISHED class figures: empty weight 43,340 lb, internal fuel 18,000 lb
  emptyMass: 19700,
  crewMass: 260,
  fuelMax: 8200,
  /** ESTIMATE radii of gyration squared (m^2), consistent with published data for similar fighters. */
  kxx: 2.05,
  kyy: 11.6,
  kzz: 13.1,
  kxz: 0.09,
  /** PUBLISHED: 35,000 lbf thrust class per engine. */
  thrustAB: 155700,
  /** ESTIMATE of dry share at sea level static. */
  dryRatio: 0.72,
  engineY: 0.6725,
  nozzleZ: 5.6,
  nozzleYUp: 0.04,
  /** PUBLISHED: two-dimensional nozzles vector +/-20 deg in pitch. */
  tvMax: 20 * DEG,
  // limits
  gMax: 9,
  gMin: -3,
  vneCas: 411,
  machMax: 2.25,
  /** ESTIMATE: angle of attack limit in degrees while the landing gear is out. */
  alphaGear: 21,
} as const;

/** Surface travel (rad) and no-load rate (rad/s). ESTIMATES typical of electro-hydraulic fighter actuators. */
export const ACT = {
  stab: { min: -25 * DEG, max: 22 * DEG, rate: 60 * DEG, w: 22 },
  aileron: { min: -25 * DEG, max: 25 * DEG, rate: 100 * DEG, w: 28 },
  flaperon: { min: -20 * DEG, max: 35 * DEG, rate: 80 * DEG, w: 24 },
  rudder: { min: -30 * DEG, max: 30 * DEG, rate: 100 * DEG, w: 28 },
  lef: { min: -3 * DEG, max: 35 * DEG, rate: 38 * DEG, w: 14 },
  tv: { min: -20 * DEG, max: 20 * DEG, rate: 45 * DEG, w: 16 },
} as const;

/** Landing gear: positions of the axle at static ride height, model axes about the CG. */
export const GEAR = {
  nose: {
    x: 0,
    z: -4.78,
    y: -1.52,
    r: 0.2985,
    travel: 0.34,
    preload: 16000,
    stat: 56000,
    statX: 0.19,
    muMax: 0.72,
    brake: 0,
  },
  main: {
    x: 1.615,
    z: 1.27,
    y: -1.36,
    r: 0.47,
    travel: 0.38,
    preload: 26000,
    stat: 104000,
    statX: 0.21,
    muMax: 0.8,
    brake: 42000,
  },
} as const;
