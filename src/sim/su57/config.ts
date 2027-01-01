/** Landing gear of the Su-57: positions of the axles at static ride height about the centre of gravity. */
export const GEAR57 = {
  nose: { x: 0, z: -5.05, y: -1.98, r: 0.31, travel: 0.42, preload: 18000, stat: 48000, statX: 0.2, muMax: 0.72, brake: 0 },
  main: { x: 2.75, z: 0.954, y: -1.795, r: 0.515, travel: 0.4, preload: 30000, stat: 118000, statX: 0.21, muMax: 0.8, brake: 52000 },
} as const;
