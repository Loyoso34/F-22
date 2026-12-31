/**
 * Meridian International, the large airport of the city, just west of midtown: where its runways, taxiways, aprons, buildings and roads lie.
 * All of it in metres (x east, z south); the runways run from west to east. What stands on it: src/airfield/hub/.
 */
import type { Airfield, Pt, Road } from './design';

/** The terminal: a hall bent round a court that is open to the east, five piers around the bend and a concourse along each of its arms. */
export const HUB = {
  id: 'meridian',
  elev: 5,
  /** centre of the bend, radius of the middle line of the hall, its depth, and where its arms end */
  x: -4050,
  z: -5950,
  r: 170,
  deep: 70,
  arm: -3750,
  /** the concourses that go on from the arms along the apron: where they end, how deep they are */
  wing: -3350,
  slim: 36,
  /** piers: directions in degrees from north, counted clockwise, length, half their width */
  piers: [0, 315, 270, 225, 180],
  pier: 330,
  half: 20,
  /** height of the upper road and of the floor of the departures hall above the ground */
  deck: 8.4,
  /** distance of the middle of the upper and of the lower road from the centre of the bend */
  upper: 114.35,
  lower: 99.1,
  /** end of the airport's freeway */
  gate: -2950,
  /** the control tower */
  tower: [-3590, -5950] as Pt,
  /** where the garden between the arms of the road begins; it ends at the tower */
  garden: -3180,
} as const;
/** The basins of the garden: from, to (metres west of its beginning), half their width. */
export const BASINS = [
  [36, 108, 6],
  [120, 204, 8],
  [216, 316, 10],
] as const;
/** Half the width of the garden, `t` metres west of its beginning. */
export const verge = (t: number) => Math.min(91, 29.5 + t * 0.2506);

/** Middle lines of the runways and of the taxiways beside them. */
export const LANES = {
  n: -7160,
  c: -6900,
  s: -5000,
  K: -7030,
  M: -6770,
  L: -6685,
  B: -5215,
  A: -5130,
  C: -4870,
  P: -5250,
  Q: -5350,
} as const;
/**
 * The ground between the terminal and the city, on both sides of the freeway. Two streets lead into it from crossings of the city's own grid
 * and end in a turning circle; along them lie car parks, the hall of the rental cars, a hotel, offices, a bus station and two ponds.
 */
export const LAND = {
  /** middle lines of the streets, half their width, where they turn, and where they meet the city */
  north: -6270,
  south: -5605,
  half: 7,
  turn: -3222,
  city: [-2009, -2047],
  /** car parks: x0, z0, x1, z1, how much of them lies under solar cells, how full they are */
  parks: [
    [-2650, -6612, -2262, -6296, 0.72, 0.4],
    [-2990, -6352, -2690, -6300, 0, 0.8],
    [-2985, -5582, -2475, -5302, 0.7, 0.42],
    [-3232, -5706, -3010, -5630, 0.4, 0.6],
    [-2920, -5706, -2580, -5630, 0.3, 0.55],
    [-3232, -6352, -3030, -6296, 0.4, 0.6],
    // the west: those who work in the two large halls; guests of the private aviation
    [-6380, -6046, -6190, -6010, 0.5, 0.45],
    [-6380, -5934, -6190, -5898, 0, 0.5],
    [-3905, -4664, -3785, -4629, 0, 0.35],
  ],
  /** ponds: middle and half axes */
  ponds: [
    [-2290, -6118, 150, 62],
    [-2270, -5440, 128, 74],
  ],
  /** drive of the hotel, half an ellipse from the northern street and back to it: its middle, half axes, half its width */
  drive: [-2760, -6270, 114, 96, 6.5],
  paved: [] as [number, number, number, number][],
};
LAND.paved.push(
  [LAND.turn, LAND.north - LAND.half, -2030, LAND.north + LAND.half],
  [LAND.turn, LAND.south - LAND.half, -2068, LAND.south + LAND.half],
  ...LAND.parks.map(([x0, z0, x1, z1]) => [x0, z0, x1, z1] as [number, number, number, number]),
  // from the streets into the car parks, to the doors of hotel, bus station and offices
  [-2462, -6300, -2450, -6274],
  [-2846, -6304, -2834, -6274],
  [-3136, -6300, -3124, -6274],
  [-2736, -5600, -2724, -5578],
  [-3126, -5634, -3114, -5610],
  [-2756, -5634, -2744, -5610],
  [-3230, -6262, -3010, -6080],
  [-2883, -6266, -2865, -6259],
  [-2655, -6266, -2637, -6259],
  // fuel station, kitchen of the airlines with its yards
  [-2420, -5662, -2330, LAND.south],
  [-3272, -5556, -3206, -5324],
  [-3284, -5450, -3266, -5436],
  [-3058, -5556, -3014, -5324],
  [-3040, LAND.south, -3028, -5550],
  // garages
  [-3638, HUB.z - 94, -3612, HUB.z + 94],
  // under the wave of the rental cars, and from the street to their ramp
  [-2990, -6380, -2690, -6351],
  [-3002, -6430, -2988, -6276],
  // ---- the west, where freight is handled. The street that ends at its gate, and the one across it down to the plant
  [-6588, -5968, -6540, -5952],
  [-6548, -5972, -5800, -5948],
  [-6034, -6460, -5986, -5382],
  // yards behind the freight sheds, docks and forecourts of the stores
  [-5800, -6590, -5706, -5310],
  ...[-6340, -6112, -5820, -5572].flatMap((z): [number, number, number, number][] => [
    [-5821, z - 101, -5799, z + 101],
    [-5987, z - 101, -5968, z + 101],
  ]),
  // the two halls: docks on one side, a forecourt with its drive on the other
  [-6402, -6342, -6033, -6289],
  [-6402, -6111, -6058, -6087],
  [-6190, -6088, -6176, -5971],
  [-6392, -5676, -6033, -5624],
  [-6392, -5868, -6088, -5844],
  [-6190, -5949, -6176, -5867],
  // around the plant, and to the fuel farm
  [-6092, -5398, -5972, -5381],
  [-6092, -5398, -6071, -5316],
  [-6100, -5342, -6052, -5316],
  [-6284, -5438, -6033, -5424],
  [-6286, -5438, -6214, -5370],
  // ---- private aviation: in front of its lounge, and the way to the city
  [-3895, -4679, -3795, -4663],
  [-3852, -4630, -3838, -4573],
  // behind the fire stations
  [-4540, -4730, -4460, -4702],
  [-4507, -4703, -4493, -4597],
  [-4034, -7354, -3956, -7330],
  [-4002, -7562, -3988, -7353],
);
const { n: N, c: C, s: S, K, M, L, B, A, P, Q } = LANES,
  south = LANES.C;

const km = (p: readonly (readonly number[])[]): Pt[] => p.map(([x, z]) => [x / 1000, z / 1000]),
  box = (x0: number, z0: number, x1: number, z1: number) =>
    km([
      [x0, z0],
      [x1, z0],
      [x1, z1],
      [x0, z1],
    ]);
/** A polygon with a curve in place of each corner, that begins and ends `r` metres before it or a little less than half way to the next one. */
const rounded = (p: readonly (readonly number[])[], r: number) =>
  p.flatMap((c, i) => {
    const to = (q: readonly number[]) => {
        const l = Math.hypot(q[0] - c[0], q[1] - c[1]),
          t = Math.min(r, l * 0.45) / l;
        return [c[0] + (q[0] - c[0]) * t, c[1] + (q[1] - c[1]) * t];
      },
      a = to(p[(i + p.length - 1) % p.length]),
      b = to(p[(i + 1) % p.length]);
    return Array.from({ length: 7 }, (_, k) => {
      const t = k / 6;
      return [0, 1].map((n) => (1 - t) ** 2 * a[n] + 2 * t * (1 - t) * c[n] + t * t * b[n]);
    });
  });
/**
 * Grass on the main apron where no aircraft ever rolls: corners in metres. Every piece keeps 40 m from the middle of a lane and 50 m from the
 * end of a pier, and reaches to the pavement of the taxiway. What lies north of the terminal is mirrored in the south. Between the first two
 * a road leads from a pier to the concourse that stands by itself (`NET` in src/airfield/hub/roads.ts).
 */
const GRASS = [
    [[-4727, -6274], [-4727, -6434], [-4476, -6368], [-4467, -6360], [-4604, -6223]],
    [[-4727, -6446], [-4727, -6669], [-4391, -6669], [-4323, -6504], [-4454, -6374]],
    [[-3945, -6669], [-3945, -6535], [-4249, -6535], [-4305, -6669]],
    [[-5004, -6669], [-4807, -6669], [-4807, -6450], [-5004, -6450]],
  ], // prettier-ignore
  /** in front of the western pier, and behind the last row of stands in the south-east */
  SINGLE = [
    [[-4727, -5713], [-4727, -6187], [-4635, -6149], [-4635, -5751]],
    [[-3865, -5231], [-3865, -5318], [-3370, -5318], [-3370, -5231]],
  ]; // prettier-ignore
const LAWNS = [...GRASS, ...GRASS.map((p) => p.map(([x, z]) => [x, 2 * HUB.z - z]).reverse()), ...SINGLE].map((p) =>
  km(rounded(p, 30)),
);

type Way = Airfield['taxiways'][number];
const way = (name: string, w: number, ...p: number[][]): Way => ({ name, w, pts: km(p) });
/** A fast exit: leaves the middle of the runway at z0 in small steps until it runs at 30 degrees to it, and ends on the taxiway at z1. `d` 1 to the east. */
const rapid = (name: string, x: number, z0: number, z1: number, d: 1 | -1): Way => {
  const p = [[x, z0]],
    s = Math.sign(z1 - z0);
  for (const a of [10, 20]) {
    const q = p[p.length - 1],
      t = (a * Math.PI) / 180;
    p.push([q[0] + d * 60 * Math.cos(t), q[1] + s * 60 * Math.sin(t)]);
  }
  const q = p[p.length - 1];
  p.push([q[0] + (d * Math.abs(z1 - q[1])) / Math.tan(Math.PI / 6), z1]);
  return { name, w: 27, pts: km(p), rapid: true };
};
/** Middle line of the hall or of a road parallel to it, `r` from the centre of the bend, from the northern arm to the southern one. */
export function round(r: number, east: number, step = 10): number[][] {
  const o = [[east, HUB.z - r]];
  for (let a = 0; a <= 180; a += step) {
    const t = (a * Math.PI) / 180;
    o.push([HUB.x - r * Math.sin(t), HUB.z - r * Math.cos(t)]);
  }
  o.push([east, HUB.z + r]);
  return o;
}

/** Trees that are planted along its roads and around its buildings: x, z, height, kind (0 oak, 1 tall, 2 coconut, 3 royal palm). */
export const HUB_TREES: [number, number, number, number][] = (() => {
  const o: [number, number, number, number][] = [],
    rnd = (k: number) => {
      const s = Math.sin(k * 127.1 + 11.7) * 43758.5453;
      return s - Math.floor(s);
    },
    add = (x: number, z: number, kind: number, lo: number, hi: number) =>
      o.push([Math.round(x * 10) / 10, Math.round(z * 10) / 10, lo + (hi - lo) * rnd(x * 0.37 + z * 1.91), kind]);
  // boulevard between the garages, except in front of their stair towers, and the ring around the station
  for (let x = -3976; x < -3652; x += 13.5)
    if (Math.abs(x - HUB.x - 145) > 7) for (const s of [-1, 1]) add(x, HUB.z + s * 13, 3, 14, 17);
  for (let a = 186; a <= 354; a += 6) {
    const near = Math.min(...[180, 225, 270, 315, 360].map((v) => Math.abs(v - a)));
    if (near < 4) continue;
    const t = (a * Math.PI) / 180;
    add(HUB.x + Math.sin(t) * 75, HUB.z - Math.cos(t) * 75, 3, 13, 16);
  }
  // both sides of the freeway and its median rows, both streets
  for (let x = -2920; x < -2075; x += 17)
    for (const s of [-1, 1]) for (const d of [27, 36]) add(x + (d > 30 ? 8.5 : 0), HUB.z + s * d, 3, 15, 19);
  for (const z of [LAND.north, LAND.south])
    for (let x = LAND.turn + 30; x < -2090; x += 24)
      for (const s of [-1, 1]) add(x, z + s * 11.5, x % 48 ? 3 : 2, 11, 15);
  // garden: royal palms beside the basins, others between its beds and along the road
  for (const s of [-1, 1]) {
    for (const [a, e, w] of BASINS)
      for (let t = a + 5; t < e; t += 12) add(HUB.garden - t, HUB.z + s * (w + 10.6), 3, 13 + w / 4, 14.5 + w / 4);
    for (let i = 0; i < 9; i++) {
      const t = 76.7 + i * 29.5,
        far = verge(t) - 9;
      for (let k = 0; k < Math.floor((far - 24) / 11); k++)
        add(HUB.garden - t + 5 * rnd(i * 7 + k + s), HUB.z + s * (29 + k * 11), (i + k) % 4 ? 2 : 0, 8, 13);
    }
    for (let t = -20; t < 380; t += 14) {
      if (t > 20) add(HUB.garden - t, HUB.z + s * (verge(t) - 5.5), 3, 11, 13);
      // and outside of its upper arm
      add(HUB.garden - t, HUB.z + s * Math.min(127, 63 + t * 0.2624), 3, 13, 16);
    }
  }
  // along the street of the freight, and between its halls and their car parks
  for (let x = -6528; x < -5830; x += 24) for (const s of [-1, 1]) add(x, -5960 + s * 17.5, x % 48 ? 3 : 2, 10, 14);
  for (let x = -6370; x < -6195; x += 16) for (const [z, k] of [[-6066, 0], [-5883, 2]]) add(x, z, k, 9, 13); // prettier-ignore
  // around the ponds, hotel, offices; a grove at the edge of the city
  for (const [x, z, a, b] of LAND.ponds)
    for (let i = 0; i < 44; i++) {
      const t = i * 2.399,
        k = 1.14 + rnd(i + x) * 0.45;
      add(x + Math.cos(t) * a * k, z + Math.sin(t) * b * k, [2, 0, 3, 2, 0][i % 5], 9, 15);
    }
  for (let i = 0; i < 90; i++) add(-2235 + rnd(i + 300) * 150, -6600 + rnd(i + 400) * 300, i % 3 ? 0 : 2, 9, 15);
  for (let i = 0; i < 34; i++) add(-2968 + rnd(i + 500) * 412, -6066 + rnd(i + 600) * 60, [2, 3, 0][i % 3], 10, 16);
  for (let i = 0; i < 44; i++) add(-3236 + rnd(i + 700) * 690, -5905 + rnd(i + 800) * 44, [2, 0, 3][i % 3], 9, 15);
  // between the garages and the lower road, and in front of the slim concourses
  for (const s of [-1, 1]) {
    for (let x = -3944; x < -3645; x += 14)
      if (Math.min(Math.abs(x + 3959), Math.abs(x + 3819)) > 8) add(x, HUB.z + s * 88.5, 3, 11, 14);
    for (let i = 0; i < 20; i++) add(-3736 + i * 19.5, HUB.z + s * (150 + 6 * rnd(i * 3 + s)), i % 3 ? 0 : 2, 8, 12);
  }
  // groves on the lawns: middle, half their size, how many
  for (const [x, z, a, b, n] of [
    [-2946, -6170, 52, 82, 26],
    [-2560, -6160, 70, 88, 34],
    [-2955, -5780, 84, 62, 34],
    [-2545, -5790, 92, 76, 42],
    [-2290, -5786, 160, 84, 64],
    [-2160, -5650, 60, 34, 12],
    // in the west, and beside the private aviation
    [-6116, -6028, 40, 34, 14],
    [-6116, -5902, 40, 26, 12],
    [-6470, -6190, 42, 118, 28],
    [-6472, -5740, 46, 110, 26],
    [-6200, -5545, 120, 40, 22],
    [-5890, -5362, 60, 36, 14],
    [-3952, -4642, 26, 26, 8],
    [-3738, -4642, 26, 26, 8],
  ])
    for (let i = 0; i < n; i++) {
      // in groups of four with a glade between them
      const g = Math.floor(i / 4) * 2.399 + x,
        r = Math.sqrt((Math.floor(i / 4) + 0.6) / (n / 4));
      add(
        x + Math.cos(g) * a * r * 0.86 + (rnd(i + x) - 0.5) * 26,
        z + Math.sin(g) * b * r * 0.86 + (rnd(i + z) - 0.5) * 26,
        [0, 0, 2, 0, 1, 3, 0][i % 7],
        9,
        16,
      );
    }
  // along the hotel's drive and in the corners beside it, and next to the large car parks
  const [X, Z, a, d, w] = LAND.drive;
  for (let i = 0; i < 13; i++) {
    const t = 0.32 + (i / 12) * (Math.PI - 0.64);
    add(X + Math.cos(t) * (a - 14), Z + Math.sin(t) * (d - 14), 3, 11, 13);
  }
  for (const s of [-1, 1])
    for (let i = 0; i < 9; i++)
      add(X + s * (88 + 34 * rnd(i + s + 900)), -6248 + 58 * rnd(i + s + 950), i % 3 ? 0 : 2, 8, 13);
  for (let z = -6600; z < -6310; z += 18) for (const x of [-2657, -2255]) add(x, z, 0, 8, 12);
  for (let z = -5570; z < -5310; z += 18) add(-2467, z, 0, 8, 12);
  // none in the ways in and in the yards that open to a street
  return o.filter(
    ([x, z]) =>
      !LAND.paved.some((p) => x > p[0] - 1.5 && z > p[1] - 1.5 && x < p[2] + 1.5 && z < p[3] + 1.5) &&
      Math.abs(Math.hypot((x - X) / a, (z - Z) / d) - 1) * d > w + 3,
  );
})();

export const HUB_FIELD: Airfield = {
  id: HUB.id,
  name: 'Meridian International',
  icao: 'KMDI',
  elev: HUB.elev,
  runways: [
    // the approach from the east passes over the freeway: its threshold lies 300 m down the runway
    {
      id: 's',
      x: -4.35,
      z: S / 1000,
      hdg: 90,
      len: 3900,
      wid: 60,
      names: ['09R', '27L'],
      surface: 'asphalt',
      shift: [0, 300],
    },
    { id: 'c', x: -4.2, z: C / 1000, hdg: 90, len: 3300, wid: 60, names: ['09C', '27C'], surface: 'concrete' },
    { id: 'n', x: -4.0, z: N / 1000, hdg: 90, len: 2700, wid: 46, names: ['09L', '27R'], surface: 'asphalt' },
  ],
  // 22 m inside the middle lines of the streets around it, which bend here
  ground: km([[-6621, -4581], [-6609, -5033], [-6590, -5508], [-6565, -5983], [-6535, -6437], [-6345, -6438], [-6298, -7103], [-5728, -7103], [-5695, -7578], [-2129, -7578], [-2167, -7032], [-2209, -6438], [-2019, -6438], [-2048, -5986], [-2074, -5511], [-2093, -5036], [-2105, -4582]]), // prettier-ignore
  aprons: [
    // around the terminal
    {
      kind: 'concrete',
      pts: km([
        [-3280, -6664],
        [-5172, -6664],
        [-5172, -5236],
        [-3280, -5236],
        [-3280, HUB.z + HUB.r + HUB.deep / 2 - HUB.slim / 2],
        [HUB.arm, HUB.z + HUB.r + HUB.deep / 2 - HUB.slim / 2],
        ...round(HUB.r, HUB.arm).reverse(),
        [HUB.arm, HUB.z - HUB.r - HUB.deep / 2 + HUB.slim / 2],
        [-3280, HUB.z - HUB.r - HUB.deep / 2 + HUB.slim / 2],
      ]),
    },
    // freight
    {
      kind: 'concrete',
      pts: km([
        [-5362, -6610],
        [-5612, -6610],
        [-5612, -5290],
        [-5362, -5290],
      ]),
    },
    // hangars, fire station and business jets south of the southern runway
    {
      kind: 'concrete',
      pts: km([
        [-5600, -4852],
        [-4690, -4852],
        [-4690, -4700],
        [-4836, -4700],
        // up to the doors, and between the hangars to their workshops
        [-4836, -4667],
        [-5590, -4667],
        [-5590, -4700],
        [-5600, -4700],
      ]),
    },
    {
      kind: 'concrete',
      pts: km([
        [-4560, -4852],
        [-4440, -4852],
        [-4440, -4754],
        [-4560, -4754],
      ]),
    },
    {
      kind: 'concrete',
      pts: km([
        [-4290, -4852],
        [-3400, -4852],
        [-3400, -4715],
        [-3790, -4715],
        [-3790, -4706],
        [-3900, -4706],
        [-3900, -4715],
        [-4290, -4715],
      ]),
    },
    // fire station in the north
    {
      kind: 'concrete',
      pts: km([
        [-4040, -7306],
        [-3950, -7306],
        [-3950, -7250],
        [-4040, -7250],
      ]),
    },
    // streets, car parks and yards
    ...LAND.paved.map(([x0, z0, x1, z1]) => ({ kind: 'asphalt' as const, pts: box(x0, z0, x1, z1) })),
    {
      kind: 'asphalt',
      pts: km(
        [1, -1].flatMap((s) =>
          Array.from({ length: 25 }, (_, i) => {
            const [x, z, a, d, w] = LAND.drive,
              t = ((s > 0 ? i : 24 - i) / 24) * Math.PI;
            return [x + Math.cos(t) * (a + s * w), z + Math.sin(t) * (d + s * w)];
          }),
        ),
      ),
    },
    ...[LAND.north, LAND.south].map((z) => ({
      kind: 'asphalt' as const,
      pts: km(
        Array.from({ length: 20 }, (_, i) => [
          LAND.turn + 19 * Math.cos((i / 10) * Math.PI),
          z + 19 * Math.sin((i / 10) * Math.PI),
        ]),
      ),
    })),
  ],
  lawns: LAWNS,
  taxiways: [
    way('A', 25, [-6285, A], [-2415, A]),
    way('B', 25, [-5750, B], [-2960, B]),
    way('C', 23, [-5700, south], [-3300, south]),
    way('K', 25, [-5835, K], [-2565, K]),
    way('L', 25, [-5750, L], [-2960, L]),
    way('M', 25, [-5835, M], [-2565, M]),
    way('P', 25, [P, M], [P, A]),
    way('Q', 25, [Q, M], [Q, A]),
    // southern runway
    way('A1', 28, [-6285, S], [-6285, A]),
    way('A2', 28, [-6190, S], [-6190, A]),
    rapid('A3', -5500, S, A, -1),
    rapid('A4', -4950, S, A, -1),
    rapid('A5', -4890, S, A, 1),
    rapid('A6', -4250, S, A, -1),
    rapid('A7', -4190, S, A, 1),
    rapid('A8', -3500, S, A, 1),
    way('A9', 26, [-3060, S], [-3060, A]),
    way('A10', 28, [-2510, S], [-2510, A]),
    way('A11', 28, [-2415, S], [-2415, A]),
    way('C1', 26, [-5700, S], [-5700, south]),
    way('C2', 26, [-4500, S], [-4500, south]),
    way('C3', 26, [-3300, S], [-3300, south]),
    // northern pair
    way('M1', 28, [-5835, C], [-5835, M]),
    way('M2', 28, [-5740, C], [-5740, M]),
    rapid('M3', -4900, C, M, -1),
    rapid('M4', -4350, C, M, 1),
    rapid('M5', -4180, C, M, -1),
    rapid('M6', -3600, C, M, 1),
    way('M7', 28, [-2660, C], [-2660, M]),
    way('M8', 28, [-2565, C], [-2565, M]),
    way('K1', 28, [-5835, K], [-5835, C]),
    way('K2', 26, [-5050, K], [-5050, M]),
    way('K3', 26, [-3140, K], [-3140, M]),
    way('K4', 28, [-2565, K], [-2565, C]),
    way('K5', 26, [-5335, N], [-5335, K]),
    rapid('K6', -4600, N, K, -1),
    rapid('K7', -4010, N, K, -1),
    rapid('K8', -3950, N, K, 1),
    rapid('K9', -3400, N, K, 1),
    way('K10', 26, [-2665, N], [-2665, K]),
    way('F', 18, [-3995, -7255], [-3995, N]),
    // between the taxiways of each pair
    ...[-5750, -4650, -4050, -3450, -2960].flatMap((x, i) => [
      way('L' + (i + 1), 25, [x, L], [x, M]),
      way('B' + (i + 1), 25, [x, B], [x, A]),
    ]),
  ],
  // from the end of the southern concourse through the kitchen of the airlines around the whole field to the end of the northern one
  fence: km([
    [-3354, -5763],
    [-3262, -5763],
    [-3262, -5572],
    [-3130, -5572],
    [-3130, -5280],
    [-2083, -5280],
    [-2093, -5036],
    [-2105, -4582],
    [-6621, -4581],
    [-6609, -5033],
    [-6590, -5508],
    [-6565, -5983],
    [-6535, -6437],
    [-6345, -6438],
    [-6298, -7103],
    [-5728, -7103],
    [-5695, -7578],
    [-2129, -7578],
    [-2167, -7032],
    [-2194, -6650],
    [-3262, -6650],
    [-3262, -6137],
    [-3354, -6137],
  ]),
  /** no yellow edge lines on roads and car parks */
  plain: [
    [-6640, -6600, -5690, -5290],
    [-3260, -6645, -2000, -5275],
    [-3645, -6060, -3600, -5840],
    [-3910, -4684, -3780, -4560],
    [-4545, -4735, -4455, -4590],
    [-4040, -7570, -3950, -7326],
  ],
  tower: [HUB.tower[0] / 1000, HUB.tower[1] / 1000],
  socks: km([
    [-5880, S - 62],
    [-2830, S - 62],
    [-5480, C - 62],
    [-2900, C - 62],
  ]),
};

/** Its freeway branches off the one along the coast; at its end it splits into the upper road to the departures and the lower one to the arrivals. */
export const HUB_ROADS: Road[] = [
  {
    name: 'Airport Expressway',
    kind: 'freeway',
    w: 36,
    lanes: 8,
    pts: km([
      [-950, -5900],
      [-1700, -5946],
      [-2100, -5950],
      [HUB.gate, HUB.z],
    ]),
  },
  ...(
    [
      ['Departures', HUB.upper, 15.9, 13.3],
      ['Arrivals', HUB.lower, 4.9, 9.8],
    ] as const
  ).map(([name, r, d, w]): Road => {
    const half = (s: 1 | -1) => [
        [HUB.gate, HUB.z + s * d],
        [HUB.gate - 110, HUB.z + s * (d + 2)],
        [HUB.gate - 470, HUB.z + s * (r - 2)],
      ],
      up = name === 'Departures';
    return {
      name,
      kind: 'loop',
      w,
      lanes: up ? 3 : 2,
      flow: 1.3,
      pts: km([...half(-1), ...round(r, HUB.gate - 570), ...half(1).reverse()]),
      ...(up && {
        deck: {
          from: [-3.64, (HUB.z - r) / 1000] as Pt,
          to: [-3.64, (HUB.z + r) / 1000] as Pt,
          h: HUB.elev + HUB.deck,
        },
      }),
      kerb: [[(HUB.arm + 6) / 1000, (HUB.z - r) / 1000] as Pt, [(HUB.arm + 6) / 1000, (HUB.z + r) / 1000] as Pt],
    };
  }),
];
