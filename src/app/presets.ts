import { DEG } from '../core/math';
import type { CamMode } from '../camera/rig';
import type { Waypoint } from '../hud/data';
import type { Weather, WeatherId } from '../weather/environment';
import { LINE } from '../world/design';
import { HUB } from '../world/hub';

export type PresetId =
  | 'cold'
  | 'takeoff'
  | 'free'
  | 'high'
  | 'supersonic'
  | 'canyon'
  | 'landing'
  | 'airshow'
  | 'sunset'
  | 'night'
  | 'skyline'
  | 'islands'
  | 'coastal'
  | 'arrival'
  | 'departure';
export interface Preset {
  id: PresetId;
  /** position in km, height in m (above ground when agl), heading in degrees */
  x: number;
  z: number;
  alt: number;
  agl?: boolean;
  hdg: number;
  /** calibrated airspeed in knots, or Mach when below 5 */
  speed: number;
  gamma?: number;
  throttle?: number;
  gear?: boolean;
  cold?: boolean;
  fuel: number;
  time: number;
  weather: WeatherId;
  /** where this flight differs from that weather: its wind may have to come from another side */
  air?: Partial<Weather>;
  /** only for a flight that goes on where it was left, see `cameraOf` */
  camera?: CamMode;
  route: Waypoint[];
  /** move the clouds so that sunlight reaches the starting point */
  sunlit?: boolean;
}
/** Every new flight starts with the free camera. */
export const cameraOf = (p: Preset): CamMode => p.camera ?? 'orbit';
const W = (name: string, x: number, z: number, alt?: number): Waypoint => ({ name, x: x * 1000, z: z * 1000, alt });
/** All starting points sit in the same continuous world. */
export const PRESETS: Preset[] = [
  {
    id: 'cold',
    x: (LINE.x + 2 * LINE.pitch) / 1000,
    z: LINE.z / 1000,
    alt: 0,
    agl: true,
    hdg: 180,
    speed: 0,
    gear: true,
    cold: true,
    fuel: 1,
    time: 8.4,
    weather: 'fair',
    route: [
      W('Runway 09R', 12.33, -14.5),
      W('Halcyon Gate', 8.2, -9.9),
      W('Solana Bay', 3.5, -3.5),
      W('Downtown', 0.6, 0),
      W('Cape Halcyon', 14.1, -14.6),
    ],
  },
  {
    id: 'takeoff',
    x: 12.42,
    z: -14.6,
    alt: 0,
    agl: true,
    hdg: 90,
    speed: 0,
    gear: true,
    fuel: 0.75,
    time: 17.05,
    weather: 'fair',
    sunlit: true,
    route: [
      W('Meridian Beach', 8.6, -4.5),
      W('Downtown', 0.8, 0),
      W('Key Solano', 5.8, 11),
      W('Isla Serena', 24, 3.5),
      W('Cape Halcyon', 14.1, -14.6),
    ],
  },
  {
    id: 'free',
    x: 14.5,
    z: 7.5,
    alt: 900,
    hdg: 292,
    speed: 380,
    fuel: 0.7,
    time: 10.2,
    weather: 'fair',
    sunlit: true,
    route: [
      W('Downtown', 0.6, 0),
      W('Solana Intl', -11.2, -3.7),
      W('Lake Alder', -41, -30),
      W('Halcyon Gate', 8.2, -9.9),
      W('Cape Halcyon', 14.1, -14.6),
    ],
  },
  {
    id: 'high',
    x: -8,
    z: 18,
    alt: 16200,
    hdg: 300,
    speed: 1.35,
    fuel: 0.8,
    time: 9.0,
    weather: 'fair',
    route: [
      W('Sierra Halcyon', -95, -30),
      W('Redstone', -147, -20),
      W('Mirage Flats', -168, 52),
      W('Solana Bay', 3, -3),
    ],
  },
  {
    id: 'supersonic',
    x: 40,
    z: 40,
    alt: 10800,
    hdg: 330,
    speed: 1.55,
    throttle: 1,
    fuel: 0.75,
    time: 14.2,
    weather: 'clear',
    route: [W('Harbour Reach', 14.5, -100), W('Sierra Halcyon', -95, -30), W('Mirage Flats', -168, 52)],
  },
  {
    id: 'canyon',
    x: -173.26,
    z: 6.8,
    alt: 230,
    agl: true,
    hdg: 268,
    speed: 340,
    fuel: 0.6,
    time: 15.2,
    weather: 'clear',
    route: [
      W('The Narrows', -178.5, 5.05),
      W('Raven Bend', -181.9, 1.9),
      W('Kiva Gate', -187.8, 1.9),
      W('Long Shadow', -189.1, 5.0),
      W('Redstone Mouth', -193.3, 7.1),
      W('Mirage Flats', -168, 52),
    ],
  },
  {
    id: 'landing',
    x: 0,
    z: 0,
    alt: 0,
    hdg: 90,
    speed: 162,
    gamma: -3,
    gear: true,
    fuel: 0.35,
    time: 16.6,
    weather: 'fair',
    sunlit: true,
    route: [W('Runway 09R', 12.3, -14.6)],
  },
  {
    id: 'airshow',
    x: 10.6,
    z: -14.0,
    alt: 230,
    agl: true,
    hdg: 92,
    speed: 420,
    fuel: 0.32,
    time: 15.4,
    weather: 'clear',
    route: [W('Show Centre', 14.1, -14.3), W('Cape Halcyon', 14.1, -14.6)],
  },
  {
    id: 'sunset',
    x: 15.5,
    z: 4.0,
    alt: 180,
    hdg: 248,
    speed: 340,
    fuel: 0.6,
    time: 17.0,
    weather: 'fair',
    sunlit: true,
    route: [
      W('Key Solano', 6.4, 8.4),
      W('Downtown', 0.8, 0),
      W('Halcyon Gate', 8.2, -9.9),
      W('Cape Halcyon', 14.1, -14.6),
    ],
  },
  {
    id: 'night',
    x: 7.9,
    z: 3.4,
    alt: 420,
    hdg: 292,
    speed: 320,
    fuel: 0.6,
    time: 20.6,
    weather: 'fair',
    sunlit: true,
    route: [W('Downtown', 0.6, 0), W('Solana Intl', -11.2, -3.7), W('Cape Halcyon', 14.1, -14.6)],
  },
  {
    id: 'skyline',
    x: 6.0,
    z: 1.9,
    alt: 190,
    hdg: 285,
    speed: 300,
    fuel: 0.5,
    time: 16.7,
    weather: 'clear',
    route: [W('Downtown', 0.5, 0), W('Bayline', 0.6, -3), W('Halcyon Gate', 8.2, -9.9), W('Cape Halcyon', 14.1, -14.6)],
  },
  {
    id: 'islands',
    x: 26.9,
    z: 10.0,
    alt: 300,
    hdg: 62,
    speed: 330,
    fuel: 0.7,
    time: 11.4,
    weather: 'fair',
    sunlit: true,
    route: [
      W('Palmetto Cay', 29.5, 8),
      W('Monte Azul', 36.4, 8.6),
      W('Serrano Bay', 50.8, 18.9),
      W('Isla Serena', 24, 3.5),
      W('Halcyon Key', 42, 92),
    ],
  },
  {
    id: 'coastal',
    x: 9.6,
    z: -8.8,
    alt: 75,
    hdg: 186,
    speed: 420,
    fuel: 0.6,
    time: 8.0,
    weather: 'fair',
    route: [W('Meridian South', 8.0, 3.5), W('Key Solano', 6.6, 12), W('Land\u2019s End', 9.6, 63.5)],
  },
  {
    id: 'arrival',
    x: 0,
    z: 0,
    alt: 0,
    hdg: 270,
    speed: 162,
    gamma: -3,
    gear: true,
    fuel: 0.35,
    time: 9.6,
    weather: 'fair',
    air: { from: 280, swell: 0.6 },
    sunlit: true,
    route: [W('Runway 27L', -2.7, -5.0)],
  },
  {
    id: 'departure',
    x: -6.15,
    z: -5.0,
    alt: 0,
    agl: true,
    hdg: 90,
    speed: 0,
    gear: true,
    fuel: 0.6,
    time: 17.2,
    weather: 'fair',
    sunlit: true,
    route: [
      W('Downtown', 0.8, -0.4),
      W('Meridian Beach', 8.6, -4.5),
      W('Halcyon Gate', 8.2, -9.9),
      W('Meridian Intl', -4.35, -5.0),
    ],
  },
];
// stabilised three degree approaches: 7.4 km from the threshold of runway 09R of the air base, 6.4 km from that of 27L beside the city
for (const [id, x, z, dir, elev, d] of [
  ['landing', 12.3, -14.6, 1, 3.4, 7.4],
  ['arrival', -2.7, -5.0, -1, HUB.elev, 6.4],
] as const) {
  const p = PRESETS.find((q) => q.id === id)!;
  p.x = x - dir * d;
  p.z = z;
  p.alt = elev + 1.8 + (d * 1000 + 300) * Math.tan(3 * DEG);
}
