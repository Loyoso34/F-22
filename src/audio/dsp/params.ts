/**
 * Continuous controls of the synthesiser. The main thread writes them once per frame; the audio thread glides
 * towards them, so nothing clicks or steps.
 */
export const PARAMS = [
  'master',
  'gEngine',
  'gSystems',
  'gAmbience',
  // engines: shaft speeds, afterburner 0..1, dry jet strength 0..1
  'n1L',
  'n1R',
  'n2L',
  'n2R',
  'abL',
  'abR',
  'jetL',
  'jetR',
  // path from the engines to a listener outside: directivity, travel time s, level, air absorption Hz, direction -1..1, share from behind, echo
  'dirRoar',
  'dirWhine',
  'delay',
  'gain',
  'cut',
  'pan',
  'behind',
  'wet',
  // inside the cockpit
  'inside',
  'wind',
  'mach',
  'buffet',
  'open',
  'power',
  'breath',
  'load',
  'hyd',
  // airframe and ground
  'wash',
  'gearMove',
  'gearAir',
  'roll',
  'speed',
  'joints',
  'skid',
  'brake',
  'scrape',
  'rain',
  'apu',
  // surroundings
  'sea',
  'town',
  'birds',
  'crickets',
  'breeze',
  'music',
  // bit mask of WARN tones that are sounding
  'warn',
] as const;
export type Param = (typeof PARAMS)[number];
export const P = Object.fromEntries(PARAMS.map((n, i) => [n, i])) as Record<Param, number>;
/** Controls that jump instead of gliding. */
export const STEPPED: readonly Param[] = ['warn', 'delay'];

export const WARN = { pullup: 1, aoa: 2, overg: 4, speed: 8, gear: 16 } as const;
/** Sounds with a beginning and an end. */
export const SHOTS = [
  'tap',
  'switch',
  'detent',
  'thump',
  'clunk',
  'chirp',
  'ignite',
  'boom',
  'blast',
  'crunch',
  'caution',
  'alarm',
  'slab',
] as const;
export type ShotKind = (typeof SHOTS)[number];
/** Messages from the main thread. */
export type AudioMessage =
  | { p: Float32Array }
  | { shot: ShotKind; level: number; tone: number; /** seconds until it is heard */ wait?: number }
  | { flush: true };
