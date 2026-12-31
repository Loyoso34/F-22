/**
 * Hand-drawn geography of the inhabited world, in kilometres (x east, z south, origin downtown).
 * Natural relief comes from the rasters; everything built by people starts here.
 */
import { DESOLATION, MIRAGE, SIERRA } from './routes';
import { HUB_FIELD, HUB_ROADS } from './hub';
import { hyp, smooth } from '../core/math';

export type Pt = [number, number];
export interface Shape {
  kind: 'fill' | 'cut';
  pts: Pt[];
  h: number;
  edge: number;
  name?: string;
}
export interface Runway {
  id: string;
  x: number;
  z: number;
  hdg: number;
  len: number;
  wid: number;
  names: [string, string];
  surface: 'concrete' | 'asphalt';
  /** how far down the runway the thresholds of its two names lie where they are displaced */
  shift?: [number, number];
}
export interface Airfield {
  id: string;
  name: string;
  icao: string;
  elev: number;
  runways: Runway[];
  ground: Pt[];
  /** where slabs, stains and puddles are counted from. Without it that is the corner of the ground, and all of them move with its outline. */
  joints?: Pt;
  aprons: { pts: Pt[]; kind: 'concrete' | 'asphalt' }[];
  /** grass inside or along the aprons: it takes away from them, and never touches a taxiway or a runway */
  lawns?: Pt[][];
  /** `name` as on the signs; `rapid` marks fast exits, whose middle line already leaves the runway in a curve */
  taxiways: { pts: Pt[]; w: number; name?: string; rapid?: boolean }[];
  /** areas in metres (x0, z0, x1, z1) where pavement is road or car park and has no yellow edge lines */
  /** its fence where the public may come onto its ground: an open line in the direction of `ground`, which the fence follows otherwise */
  fence?: Pt[];
  plain?: [number, number, number, number][];
  tower: Pt;
  socks: Pt[];
}
/** Where landings on a runway begin, in metres: at its end or, displaced, farther down. `e` 0 for the first of its names, 1 for the other one. */
export function threshold(r: Runway, e: 0 | 1): [number, number] {
  const t = (r.hdg * Math.PI) / 180,
    k = (e ? -1 : 1) * (r.len / 2 - (r.shift?.[e] ?? 0));
  return [r.x * 1000 - Math.sin(t) * k, r.z * 1000 + Math.cos(t) * k];
}

const rect = (x0: number, z0: number, x1: number, z1: number): Pt[] => [
  [x0, z0],
  [x1, z0],
  [x1, z1],
  [x0, z1],
];
/** Support area of the air base, in metres: the street of the quarters with parking on both sides, the road that links it to the flight line and the one behind the hangars. Buildings: src/airfield/support.ts */
export const SUPPORT = {
  x: 12100,
  z: -13900,
  street: { x0: 12225, x1: 12660, z: -13315, hw: 9.5 },
  link: 12900,
  back: -13720,
  hangar: (i: number) => 13060 + i * 330,
};
/** The quarters at that street, in metres: middles of the houses and of the last pair, distance of the rows from the street, running track. */
export const QUARTERS = {
  houses: [12262, 12346, 12430, 12514],
  end: 12612,
  row: 33,
  track: { x: 12430, z: -13212, straight: 42, r0: 29, r1: 37 },
};
/** Trees of the support area: x, z, size, kind (0 oak, 1 tall, 2 coconut, 3 royal palm). */
export const SUPPORT_TREES: [number, number, number, number][] = (() => {
  const o: [number, number, number, number][] = [],
    { street, link } = SUPPORT,
    { houses, end, track } = QUARTERS;
  let n = 7;
  const h = () => (n = (n * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const clear = (x: number, m: number) => [...houses, end].every((q) => Math.abs(x - q) > m),
    shade = (x: number, z: number, s = 1) => {
      o.push([x + (h() - 0.5) * 7, z + (h() - 0.5) * 7, (0.55 + 0.4 * h()) * s, h() < 0.6 ? 0 : h() < 0.6 ? 1 : 2]);
    };
  for (let x = street.x0 + 10; x < street.x1 - 8; x += 14)
    for (const s of [-1, 1]) if (clear(x, 4)) o.push([x, street.z + s * 14.8, 0.5 + 0.16 * h(), 3]); // along the pavement
  for (const s of [-1, 1])
    for (let x = street.x0 - 14; x < street.x1 + 24; x += 11) {
      if (clear(x, 35)) for (const d of [28, 42]) shade(x, street.z + s * d, 0.8);
      if (h() < 0.7) shade(x, street.z + s * (s < 0 ? 58 : 54), s < 0 ? 1 : 0.7);
    }
  for (let x = track.x - 100; x < track.x + 104; x += 12) {
    if (h() < 0.8) shade(x, track.z + 50);
    if (h() < 0.4) shade(x, track.z + 62);
  }
  for (let z = street.z - 34; z > -13700; z -= 24)
    if (z > -13490 || z < -13552) for (const s of [-1, 1]) if (h() < 0.85) shade(link + s * 15, z);
  for (let i = 0; i < 9; i++) {
    shade(13988 + i * 9, -13598);
    if (i < 4) shade(14066, -13606 - i * 11);
  }
  for (let i = 0; i < 5; i++) shade(13938 + i * 11, -13581, 0.8);
  return o;
})();
/** Main gate of the air base, where the Cape Highway ends, in km; the fence runs north and south of it. */
export const GATE = { x: 10.32, z: -13.315 };
const supportPaving = [
  [10390, -13320.5, 12235, -13309.5],
  [10336, -13344, 10342, -13286],
  [12225, -13324.5, 12660, -13305.5],
  [12650, -13318.7, 12903.7, -13311.3],
  [12896.3, -13880, 12903.7, -13311.3],
  [12896.3, -13880, 12960, -13872.6],
  [12896.3, -13723.7, 14780, -13716.3],
  [12816, -13537, 12900, -13503],
  ...[0, 1, 2, 3, 4, 5].map((i) => [SUPPORT.hangar(i) + 34, -13730.5, SUPPORT.hangar(i) + 90, -13720]),
  [14016.3, -13720, 14023.7, -13640],
  [13990, -13645, 14056, -13609],
  [13856.3, -13720, 13863.7, -13545],
  [13800, -13577, 13860, -13545],
].map((q) => ({ pts: rect(q[0] / 1000, q[1] / 1000, q[2] / 1000, q[3] / 1000), kind: 'asphalt' as const }));
/** Rounded capsule from a to b. */
export function capsule(a: Pt, b: Pt, r: number, n = 9): Pt[] {
  const t = Math.atan2(b[1] - a[1], b[0] - a[0]),
    o: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const q = t - Math.PI / 2 + (Math.PI * i) / (n - 1);
    o.push([b[0] + r * Math.cos(q), b[1] + r * Math.sin(q)]);
  }
  for (let i = 0; i < n; i++) {
    const q = t + Math.PI / 2 + (Math.PI * i) / (n - 1);
    o.push([a[0] + r * Math.cos(q), a[1] + r * Math.sin(q)]);
  }
  return o;
}
/** Closed smooth outline through some points, with k corners from one to the next. */
export function outline(p: Pt[], k = 4): Pt[] {
  const n = p.length,
    o: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const [a, b, c, d] = [n - 1, 0, 1, 2].map((q) => p[(i + q) % n]);
    for (let j = 0; j < k; j++) {
      const t = j / k,
        f = (u: 0 | 1) =>
          b[u] +
          (t / 2) * (c[u] - a[u] + t * (2 * a[u] - 5 * b[u] + 4 * c[u] - d[u] + t * (3 * (b[u] - c[u]) + d[u] - a[u])));
      o.push([f(0), f(1)]);
    }
  }
  return o;
}
/** Offset a polyline into a ribbon polygon. */
export function ribbon(p: Pt[], w: number, w1 = w): Pt[] {
  const L: Pt[] = [],
    R: Pt[] = [];
  p.forEach((q, i) => {
    const a = p[Math.max(0, i - 1)],
      b = p[Math.min(p.length - 1, i + 1)],
      l = hyp(b[0] - a[0], b[1] - a[1]) || 1,
      h = (w + ((w1 - w) * i) / (p.length - 1)) / 2;
    const nx = -(b[1] - a[1]) / l,
      nz = (b[0] - a[0]) / l;
    L.push([q[0] + nx * h, q[1] + nz * h]);
    R.push([q[0] - nx * h, q[1] - nz * h]);
  });
  return [...L, ...R.reverse()];
}

// ------------------------------------------------------------------ The Nautilus: a residential island shaped like a shell
export const NAUTILUS = { c: [5.0, -5.78] as Pt, a: 0.115, b: 0.3, turns: 2.15 };
export function nautilusCurve(n = 72): Pt[] {
  const { c, a, b, turns } = NAUTILUS;
  return Array.from({ length: n }, (_, i) => {
    const t = (i / (n - 1)) * turns * Math.PI * 2,
      r = a * Math.exp(b * t * 0.52);
    return [c[0] + r * Math.cos(t + 2.6), c[1] + r * Math.sin(t + 2.6)] as Pt;
  });
}

const F = (pts: Pt[], h = 2.2, edge = 3, name?: string): Shape => ({ kind: 'fill', pts, h, edge, name });
const C = (pts: Pt[], d = 3.2, edge = 3, name?: string): Shape => ({ kind: 'cut', pts, h: -d, edge, name });

/** An estate of side canals that open into a channel, through which the boats reach the bay. Lanes with houses run between them. */
export interface CanalSet {
  name: string;
  /** main channel: line, width, depth and half the width of its sloping sides. Walls stand along steep ones only */
  channel: { p: Pt[]; w: number; d: number; edge: number }[];
  /** width of the side canals */
  fw: number;
  sides: {
    /** neighbouring side canals, each from the middle of the channel to its closed end */
    fingers: [Pt, Pt][];
    /** from the middle of the channel to the place where a lane may begin, km */
    start: number;
    /** line of the street grid at which the lanes end */
    street: { col?: number; row?: number };
  }[];
}
const canals = (n: number, f: (i: number) => [Pt, Pt]) => Array.from({ length: n }, (_, i) => f(i));
export const CANALS: CanalSet[] = [
  {
    // between two streets of the northern city, whose cross streets run on as its lanes
    name: 'Canal Haven',
    channel: [
      {
        p: [
          [2.45, -7.72],
          [-1.27, -7.72],
        ],
        w: 0.052,
        d: 3.2,
        edge: 3,
      },
      {
        p: [
          [2.38, -7.72],
          [2.62, -7.725],
          [2.95, -7.76],
        ],
        w: 0.05,
        d: 2.9,
        edge: 13,
      },
    ],
    fw: 0.036,
    sides: [
      {
        fingers: canals(16, (i) => [
          [1.837 - i * 0.19, -7.72],
          [1.837 - i * 0.19, -8.49 + (i % 3) * 0.035],
        ]),
        start: 0.05,
        street: { row: -90 },
      },
      {
        fingers: canals(16, (i) => [
          [1.776 - i * 0.19, -7.72],
          [1.776 - i * 0.19, -7.472],
        ]),
        start: 0.05,
        street: { row: -78 },
      },
    ],
  },
  {
    // the canals open to the bay itself; their channel runs along the beach
    name: 'Coral Fingers',
    channel: [
      {
        p: [
          [-0.75, 6.98],
          [-0.82, 7.125],
          [-0.885, 7.315],
          [-0.95, 7.505],
          [-0.997, 7.695],
          [-1.038, 7.885],
          [-1.082, 8.075],
          [-1.13, 8.265],
          [-1.175, 8.455],
          [-1.198, 8.645],
          [-1.204, 8.835],
          [-1.22, 9.025],
          [-1.238, 9.215],
          [-1.243, 9.33],
        ],
        w: 0.044,
        d: 2.9,
        edge: 14,
      },
      {
        p: [
          [-1.04, 7.885],
          [-0.86, 7.95],
          [-0.55, 7.93],
          [-0.2, 7.99],
          [0.12, 8.13],
          [0.62, 8.3],
        ],
        w: 0.05,
        d: 2.8,
        edge: 14,
      },
    ],
    fw: 0.034,
    sides: [
      {
        fingers: canals(12, (i) => {
          const m = [820, 885, 950, 997, 1038, 1082, 1130, 1175, 1198, 1204, 1220, 1238][i] / 1000,
            z = 7.125 + i * 0.19;
          return [
            [-m, z],
            [-2.283 - 0.034 * smooth(0, 11, i) - (i % 2) * 0.02, z],
          ];
        }),
        start: 0.2,
        street: { col: -12 },
      },
    ],
  },
  {
    // from the shore to the freeway
    name: 'South Canals',
    channel: [
      {
        p: [
          [-1.29, 13.0625],
          [-3.33, 13.0625],
        ],
        w: 0.05,
        d: 3.2,
        edge: 3,
      },
      {
        p: [
          [-1.36, 13.0625],
          [-1.24, 13.075],
          [-1.1, 13.17],
          [-0.98, 13.38],
        ],
        w: 0.05,
        d: 2.9,
        edge: 13,
      },
    ],
    fw: 0.036,
    sides: [
      {
        fingers: canals(8, (i) => [
          [-1.841 - i * 0.19, 13.0625],
          [-1.841 - i * 0.19, 13.99 - (i % 2) * 0.03],
        ]),
        start: 0.05,
        street: { row: 148 },
      },
      {
        fingers: canals(10, (i) => [
          [-1.512 - i * 0.19, 13.0625],
          [-1.512 - i * 0.19, 12.702],
        ]),
        start: 0.05,
        street: { row: 133 },
      },
    ],
  },
];

/** Distance of the ring road from the middle line of a lantern island, km. */
export const LANTERN_RING = 0.072;
export const LANTERNS: Pt[] = [2.12, 2.87, 3.62, 4.37, 5.12, 5.87].map((x, i) => [x, -2.42 - 0.02 * i]);
export const STARS: [Pt, Pt][] = [
  [
    [3.05, -1.02],
    [3.95, -0.9],
  ],
  [
    [4.86, -1.19],
    [4.92, -0.62],
  ],
  [
    [5.45, -1.0],
    [5.62, -0.42],
  ],
];

export const SHAPES: Shape[] = [
  // downtown bulkheads, park peninsula and basin
  F(
    [
      [0.6, -3.5],
      [1.68, -3.5],
      [1.62, -2.7],
      [1.56, -1.9],
      [1.52, -1.12],
      [1.66, -1.0],
      [1.7, -0.52],
      [1.66, -0.12],
      [1.5, -0.04],
      [1.46, 0.47],
      [0.6, 0.45],
    ],
    2.6,
    2.5,
    'downtown',
  ),
  F(
    [
      [0.3, 0.78],
      [1.4, 0.76],
      [1.33, 1.6],
      [1.26, 2.6],
      [1.02, 3.3],
      [0.2, 3.3],
    ],
    2.6,
    2.5,
    'brickyard',
  ),
  F(
    [
      [1.54, 0.8],
      [1.9, 0.9],
      [1.88, 1.1],
      [1.7, 1.28],
      [1.52, 1.2],
    ],
    2.8,
    2.5,
    'anchor',
  ),
  // yacht harbour in Bayfront Park behind a mole, open to the bay at its southern end
  C(rect(1.44, -0.92, 1.6, -0.62), 3.5, 2.5, 'marina'),
  C(rect(1.594, -0.6716, 1.78, -0.6211), 3.5, 2.5, 'marina'),
  // harbour basin south of the Solano Causeway with a breakwater in front
  C(rect(-0.5, 5.5, -0.24, 5.84), 3, 2.5, 'marina'),
  C(
    ribbon(
      [
        [-0.3, 5.79],
        [0.12, 5.87],
      ],
      0.07,
    ),
    3,
    16,
  ),
  F(
    ribbon(
      [
        [-0.215, 5.475],
        [-0.2, 5.6],
        [-0.21, 5.735],
      ],
      0.014,
    ),
    1.6,
    5,
    'jetty',
  ),
  // port of Solana
  F(
    [
      [1.95, 1.7],
      [4.35, 1.9],
      [4.72, 2.28],
      [4.52, 2.7],
      [3.4, 2.74],
      [1.95, 2.52],
    ],
    2.9,
    2.5,
    'port',
  ),
  // residential islands along the causeways
  ...LANTERNS.map(([x, z]) => F(capsule([x, z - 0.37], [x, z + 0.37], 0.135), 2.0, 2.5, 'lantern')),
  ...STARS.map(([a, b]) => F(capsule(a, b, 0.15), 2.1, 2.5, 'star')),
  F(ribbon(nautilusCurve(), 0.075, 0.19), 2.1, 2.5, 'nautilus'),
  F(
    capsule([NAUTILUS.c[0] - 0.05, NAUTILUS.c[1]], [NAUTILUS.c[0] + 0.05, NAUTILUS.c[1]], 0.075),
    2.4,
    2.5,
    'nautilus-core',
  ),
  F(capsule([4.25, -7.42], [4.75, -7.3], 0.2), 2.1, 2.5, 'north-bay'),
  F(capsule([5.35, -7.22], [5.85, -7.12], 0.19), 2.1, 2.5, 'north-bay'),
  // the bank beside the next island tapers off into the bay instead of ending along straight lines
  C(
    [
      [6.72, 5.78],
      [6.46, 5.77],
      [6.4, 5.82],
      [6.27, 5.86],
      [6.22, 5.97],
      [6.08, 6.02],
      [6.04, 6.12],
      [6.12, 6.2],
      [6.45, 6.18],
      [6.72, 6.02],
    ],
    2.1,
    55,
  ),
  F(
    [
      [5.35, 5.72],
      [5.75, 5.62],
      [6.0, 5.84],
      [5.95, 6.2],
      [5.6, 6.34],
      [5.28, 6.12],
    ],
    2.4,
    2.5,
    'dorada',
  ),
  F(
    outline([
      [3.0, 6.56],
      [3.06, 6.33],
      [3.27, 6.21],
      [3.53, 6.31],
      [3.79, 6.35],
      [4.0, 6.46],
      [4.13, 6.66],
      [4.21, 6.87],
      [4.31, 7.08],
      [4.25, 7.25],
      [4.04, 7.24],
      [3.87, 7.13],
      [3.71, 7.2],
      [3.54, 7.29],
      [3.38, 7.19],
      [3.3, 7.0],
      [3.13, 6.9],
      [2.99, 6.77],
    ]),
    2.2,
    22,
    'virginia',
  ),
  // meridian causeway embankments
  F(
    ribbon(
      [
        [1.7, -4.62],
        [3.4, -4.6],
      ],
      0.11,
    ),
    2.4,
    6,
  ),
  F(
    ribbon(
      [
        [4.2, -4.58],
        [6.2, -4.5],
      ],
      0.11,
    ),
    2.4,
    6,
  ),
  // yacht basins on the bay side of the barrier island: one dug into the shore, one dredged beside the causeway, one long inlet
  C(rect(6.2, 3.05, 6.5, 3.42), 3.4, 2.5, 'marina'),
  C(
    ribbon(
      [
        [6.3, 3.235],
        [5.8, 3.225],
        [4.95, 3.19],
      ],
      0.07,
    ),
    3.3,
    16,
  ),
  C(rect(6.98, -4.39, 7.3, -4.08), 3.2, 14),
  C(rect(1.67, -2.99, 1.8, -2.68), 3, 14),
  F(rect(7.244, -4.395, 7.33, -4.075), 2.3, 2.5, 'marina'),
  C(
    ribbon(
      [
        [7.05, -5.96],
        [7.66, -6.077],
      ],
      0.1,
    ),
    3,
    20,
  ),
  C(
    [
      [7.62, -6.127],
      [7.95, -6.18],
      [7.95, -6.08],
      [7.62, -6.014],
    ],
    3,
    2.5,
  ),
  // headland with its lighthouse at the southern end of the long peninsula
  F(
    outline([
      [1.74, 20.1],
      [1.5, 20.44],
      [1.52, 20.71],
      [1.66, 20.93],
      [1.9, 21.06],
      [2.12, 21.09],
      [2.32, 21.2],
      [2.55, 21.31],
      [2.79, 21.3],
      [2.98, 21.17],
      [3.08, 20.96],
      [3.2, 20.76],
      [3.21, 20.5],
      [3.02, 20.2],
    ]),
    1.9,
    110,
  ),
  // jetties of the main inlet
  F(
    ribbon(
      [
        [7.3, 5.16],
        [8.35, 5.24],
      ],
      0.02,
    ),
    1.7,
    4,
    'jetty',
  ),
  F(
    ribbon(
      [
        [6.9, 5.86],
        [8.2, 5.92],
      ],
      0.02,
    ),
    1.7,
    4,
    'jetty',
  ),
  // cove and made ground of the Raptor ramp on the bay side of the air base
  C(
    [
      [8.7, -10.5],
      [8.93, -10.69],
      [9.14, -10.76],
      [9.31, -10.9],
      [9.44, -11.05],
      [9.62, -11.12],
      [9.73, -11.26],
      [9.8, -11.42],
      [9.95, -11.51],
      [10.03, -11.65],
      [10.16, -11.77],
      [10.5, -11.8],
      [10.7, -11.3],
      [11.3, -10.93],
      [11.95, -10.88],
      [12.1, -10.5],
      [10.6, -10.3],
      [9.4, -10.2],
    ],
    3.4,
    42,
    'cove',
  ),
  F(
    [
      [10.3, -12.6],
      [12.35, -12.6],
      [12.35, -11.35],
      [11.95, -11.02],
      [10.62, -10.98],
      [10.3, -11.25],
    ],
    3.2,
    2.5,
    'ramp',
  ),
  ...CANALS.flatMap((c) => [
    ...c.channel.map((q) => C(ribbon(q.p, q.w), q.d, q.edge)),
    ...c.sides.flatMap((q) => q.fingers.map(([a, b]) => C(capsule(a, b, c.fw / 2, 5)))),
  ]),
];

/** Yacht harbours: the foot of the first pier on its quay and the step to the next one, in km, how many there are, the way they run out, metres. */
export const PIERS: { foot: Pt; step: Pt; n: number; hdg: number; len: number }[] = [
  { foot: [1.442, -0.89], step: [0, 0.058], n: 4, hdg: 90, len: 112 },
  { foot: [1.6413, -2.95], step: [-0.0045, 0.0585], n: 5, hdg: 90, len: 100 },
  { foot: [-0.498, 5.545], step: [0, 0.0625], n: 5, hdg: 90, len: 150 },
  { foot: [6.498, 3.087], step: [0, 0.0592], n: 6, hdg: 270, len: 200 },
  { foot: [7.242, -4.355], step: [0, 0.0585], n: 5, hdg: 270, len: 180 },
];
/** Yachts moored alongside a quay: middle of the first and the last one in km, how many, their lengths in metres from and to. */
export const BERTHS: { a: Pt; b: Pt; n: number; len: [number, number] }[] = [
  { a: [7.676, -6.0339], b: [7.916, -6.0818], n: 5, len: [40, 56] },
  { a: [7.692, -6.1328], b: [7.922, -6.1698], n: 9, len: [18, 25] },
];

// ------------------------------------------------------------------ airfields
/** Point `along` metres down a heading and `right` metres to its right, from c in km. */
const off = (c: Pt, hdg: number, along: number, right: number): Pt => {
  const a = (hdg * Math.PI) / 180,
    s = Math.sin(a) / 1000,
    k = Math.cos(a) / 1000;
  return [c[0] + s * along + k * right, c[1] - k * along + s * right];
};
const SIA: Pt = [-11.2, -3.7],
  SH = 80;
const S = (al: number, r: number) => off(SIA, SH, al, r);
export const AIRFIELDS: Airfield[] = [
  {
    id: 'halcyon',
    name: 'Cape Halcyon AFB',
    icao: 'KHLC',
    elev: 3.4,
    joints: [10.04, -16.16],
    runways: [
      { id: 'main', x: 14.13, z: -14.6, hdg: 90, len: 3660, wid: 46, names: ['09R', '27L'], surface: 'concrete' },
      { id: 'north', x: 13.2, z: -15.55, hdg: 90, len: 3050, wid: 46, names: ['09L', '27R'], surface: 'asphalt' },
    ],
    ground: [
      [GATE.x, GATE.z + 0.35],
      [GATE.x, GATE.z - 0.35],
      [11.6, -16.1],
      [15.2, -16.1],
      [16.4, -15.1],
      [16.4, -13.9],
      [15.3, -13.2],
      [12.9, -13.0],
      [12.31, -12.5],
      [12.31, -11.37],
      [11.92, -11.05],
      [10.63, -11.02],
      [10.335, -11.265],
      [10.335, -12.5],
    ],
    aprons: [
      { pts: rect(12.95, -14.3, 14.85, -13.86), kind: 'concrete' },
      {
        pts: [
          [10.62, -12.3],
          [12.15, -12.3],
          [12.15, -11.42],
          [11.88, -11.16],
          [10.72, -11.05],
          [10.655, -11.045],
          [10.365, -11.285],
          [10.365, -11.62],
          [10.62, -11.74],
        ],
        kind: 'concrete',
      },
      { pts: rect(12.12, -14.72, 12.3, -14.41), kind: 'asphalt' },
      { pts: rect(15.96, -14.72, 16.14, -14.41), kind: 'asphalt' },
      ...supportPaving,
      {
        pts: [
          [10.316, -13.3295],
          [10.352, -13.3295],
          [10.4, -13.3205],
          [10.4, -13.3095],
          [10.352, -13.3005],
          [10.316, -13.3005],
        ],
        kind: 'asphalt',
      },
    ],
    taxiways: [
      {
        pts: [
          [12.2, -14.41],
          [16.05, -14.41],
        ],
        w: 23,
      },
      {
        pts: [
          [11.6, -15.25],
          [14.8, -15.25],
        ],
        w: 23,
      },
      {
        pts: [
          [12.33, -14.6],
          [12.33, -14.41],
        ],
        w: 28,
      },
      {
        pts: [
          [15.93, -14.6],
          [15.93, -14.41],
        ],
        w: 28,
      },
      {
        pts: [
          [13.2, -14.6],
          [13.36, -14.41],
        ],
        w: 24,
      },
      {
        pts: [
          [14.13, -14.6],
          [14.13, -14.41],
        ],
        w: 24,
      },
      {
        pts: [
          [15.06, -14.6],
          [14.9, -14.41],
        ],
        w: 24,
      },
      {
        pts: [
          [11.69, -15.55],
          [11.69, -15.25],
        ],
        w: 28,
      },
      {
        pts: [
          [14.71, -15.55],
          [14.71, -15.25],
        ],
        w: 28,
      },
      {
        pts: [
          [13.2, -15.55],
          [13.2, -15.25],
        ],
        w: 24,
      },
      {
        pts: [
          [12.6, -15.25],
          [12.6, -14.6],
        ],
        w: 24,
      },
      {
        pts: [
          [14.55, -15.25],
          [14.55, -14.6],
        ],
        w: 24,
      },
      {
        pts: [
          [13.4, -14.41],
          [13.4, -14.25],
        ],
        w: 23,
      },
      {
        pts: [
          [14.4, -14.41],
          [14.4, -14.25],
        ],
        w: 23,
      },
      {
        pts: [
          [12.2, -14.41],
          [11.75, -14.1],
          [11.52, -13.6],
          [11.45, -12.9],
          [11.45, -12.25],
        ],
        w: 23,
      },
    ],
    tower: [13.9, -13.62],
    socks: [
      [12.7, -14.78],
      [15.5, -14.78],
      [12.0, -15.73],
    ],
  },
  {
    id: 'solana',
    name: 'Solana International',
    icao: 'KSOL',
    elev: 5.4,
    runways: [
      { id: 'n', ...xy(S(0, -800)), hdg: SH, len: 3350, wid: 46, names: ['08L', '26R'], surface: 'asphalt' },
      { id: 's', ...xy(S(0, 800)), hdg: SH, len: 3960, wid: 60, names: ['08R', '26L'], surface: 'asphalt' },
    ],
    ground: [S(-2300, -1080), S(2300, -1080), S(2450, 1080), S(-2350, 1080)],
    aprons: [
      { pts: [S(-1100, -420), S(1150, -420), S(1150, 430), S(-1100, 430)], kind: 'concrete' },
      { pts: [S(1350, 250), S(2050, 250), S(2050, 520), S(1350, 520)], kind: 'concrete' },
    ],
    taxiways: [
      { pts: [S(-1675, -610), S(1675, -610)], w: 23 },
      { pts: [S(-1980, 610), S(1980, 610)], w: 25 },
      { pts: [S(-1100, -500), S(1200, -500)], w: 25 },
      { pts: [S(-1100, 505), S(2050, 505)], w: 25 },
      ...[-1650, -900, 0, 900, 1650].map((a) => ({ pts: [S(a, -800), S(a, -610)], w: 26 })),
      ...[-1950, -1000, 0, 1000, 1950].map((a) => ({ pts: [S(a, 800), S(a, 610)], w: 28 })),
      ...[-900, 0, 1000].flatMap((a) => [
        { pts: [S(a, -610), S(a, -400)], w: 25 },
        { pts: [S(a, 610), S(a, 400)], w: 25 },
      ]),
      { pts: [S(-1350, -610), S(-1350, 610)], w: 25 },
      { pts: [S(-1100, -500), S(-1350, -500)], w: 25 },
      { pts: [S(-1100, 505), S(-1350, 505)], w: 25 },
    ],
    tower: S(650, 0),
    socks: [S(-1450, -930), S(1450, -930), S(-1750, 940), S(1750, 940)],
  },
  {
    id: 'mirage',
    name: 'Mirage Flats Dry Lake',
    icao: 'KMRG',
    elev: 842,
    runways: [{ id: 'lake', x: -168, z: 52, hdg: 114, len: 4570, wid: 60, names: ['11', '29'], surface: 'concrete' }],
    ground: [
      [-171.2, 49.6],
      [-165.6, 52.0],
      [-164.8, 54.4],
      [-170.4, 52.0],
    ],
    aprons: [
      {
        pts: [
          off([-168, 52], 114, -500, 260),
          off([-168, 52], 114, 100, 260),
          off([-168, 52], 114, 100, 460),
          off([-168, 52], 114, -500, 460),
        ],
        kind: 'concrete',
      },
    ],
    taxiways: [{ pts: [off([-168, 52], 114, -300, 0), off([-168, 52], 114, -300, 280)], w: 23 }],
    tower: off([-168, 52], 114, 160, 420),
    socks: [off([-168, 52], 114, -700, 90)],
  },
  HUB_FIELD,
];
/** Both ends of every runway: threshold in metres, direction of the approach lights, length and shape of the zone that stays empty. */
const ENDS = AIRFIELDS.flatMap((a) =>
  a.runways.flatMap((r) =>
    [-1, 1].map((e) => {
      const t = (r.hdg * Math.PI) / 180,
        ux = Math.sin(t) * e,
        uz = -Math.cos(t) * e,
        base = a.id === 'halcyon';
      return {
        x: r.x * 1000 + (ux * r.len) / 2,
        z: r.z * 1000 + (uz * r.len) / 2,
        ux,
        uz,
        elev: a.elev,
        clear: base ? 914 : 800,
        half: base ? 457 : 0,
      };
    }),
  ),
);
/**
 * Highest altitude anything may reach in front of a runway. Nothing at all stands in the clear zone (-Infinity); beyond it a
 * surface rises 1:50 from 60 m before the threshold and widens by 15 % on each side. Infinity away from the approaches.
 */
export function obstacleLimit(x: number, z: number): number {
  let m = Infinity;
  for (const e of ENDS) {
    const dx = x - e.x,
      dz = z - e.z,
      s = dx * e.ux + dz * e.uz;
    if (s < 0 || s > 6000) continue;
    const a = Math.abs(dz * e.ux - dx * e.uz),
      w = 150 + 0.15 * s;
    if (s < e.clear && a < Math.max(w, e.half)) return -Infinity;
    if (a < w) m = Math.min(m, e.elev + (s - 60) / 50);
  }
  return m;
}

function xy(p: Pt) {
  return { x: p[0], z: p[1] };
}

// ------------------------------------------------------------------ major roads: width in metres, `deck` marks elevated or bridge spans
export interface Road {
  name: string;
  pts: Pt[];
  w: number;
  lanes: number;
  /** `loop`: all lanes run in the direction of its points */
  kind: 'freeway' | 'arterial' | 'causeway' | 'rural' | 'loop';
  /** drawn by the street grid, listed here only for maps */
  grid?: boolean;
  bridges?: { a: number; b: number; h: number; type: 'girder' | 'suspension' | 'cable' }[];
  /** name of the road, earlier in this list, from whose edge it starts; it ends on a lane */
  from?: string;
  /** crossings with lanes, km: no barriers there */
  open?: Pt[];
  /** ends on the ground at the gate of the air base */
  gate?: boolean;
  /** share of the usual traffic */
  flow?: number;
  /** runs level on columns between two of its points, at this altitude */
  deck?: { from: Pt; to: Pt; h: number };
  /** between these points a building joins it on the right, so that no barrier stands there */
  kerb?: [Pt, Pt];
}
export const ROADS: Road[] = [
  {
    name: 'Coast Freeway',
    kind: 'freeway',
    w: 36,
    lanes: 8,
    pts: [
      [-8.2, 28],
      [-7.9, 24.6],
      [-6.9, 20.8],
      [-4.9, 16.9],
      [-3.6, 12.6],
      [-2.95, 8.4],
      [-2.3, 5.2],
      [-1.25, 2.6],
      [-0.95, 0.6],
      [-1.0, -2.2],
      [-0.95, -6.5],
      [-0.9, -9.6],
      [-0.4, -14],
      [0.2, -21],
      [2.2, -30],
      [3.6, -42],
      [-1.5, -54],
    ],
  },
  {
    name: 'Crosstown Freeway',
    kind: 'freeway',
    w: 32,
    lanes: 6,
    pts: [
      [0.92, -1.3],
      [-0.98, -1.28],
      [-4.2, -1.1],
      [-7.6, -1.35],
      [-11.8, -1.35],
      [-15.6, -1.9],
      [-21, -2.6],
      [-28, -4.2],
      [-37, -8.4],
      [-45.1, -13.8],
    ],
  },
  {
    name: 'Beltway',
    kind: 'freeway',
    w: 32,
    lanes: 6,
    pts: [
      [-4.9, 16.9],
      [-9.2, 14.8],
      [-13.2, 11.4],
      [-15.4, 6.4],
      [-15.6, -1.9],
      [-15.2, -8.6],
      [-11.8, -13.8],
      [-6.4, -16.4],
      [-0.1, -16.8],
    ],
  },
  {
    name: 'Cape Highway',
    kind: 'freeway',
    w: 28,
    lanes: 4,
    pts: [
      [-0.6, -12.2],
      [3.4, -12.6],
      [6.2, -12.75],
      [7.9, -12.7],
      [9.55, -13.08],
      [10.08, -13.3],
      [GATE.x, GATE.z],
    ],
    gate: true,
  },
  {
    name: 'Harbor Causeway',
    kind: 'causeway',
    w: 28,
    lanes: 6,
    pts: [
      [0.92, -1.3],
      [1.75, -1.32],
      [2.6, -0.62],
      [4.6, -0.3],
      [6.0, 0.3],
      [6.7, 0.5],
    ],
    bridges: [
      { a: 0.12, b: 0.34, h: 14, type: 'girder' },
      { a: 0.8, b: 0.92, h: 9, type: 'girder' },
    ],
  },
  {
    name: 'Lantern Way',
    kind: 'causeway',
    w: 14,
    lanes: 2,
    pts: [
      [1.5, -2.42],
      [2.12, -2.42],
      [3.62, -2.46],
      [5.12, -2.5],
      [5.87, -2.52],
      [7.05, -2.56],
    ],
    // comes down to the ground on every island, where it crosses both sides of the ring road
    open: LANTERNS.flatMap(([x, z]) => [-1, 1].map((e): Pt => [x + e * LANTERN_RING, z])),
  },
  {
    name: 'Meridian Causeway',
    kind: 'causeway',
    w: 30,
    lanes: 6,
    pts: [
      [-0.95, -4.7],
      [1.7, -4.62],
      [3.4, -4.6],
      [4.2, -4.58],
      [6.2, -4.5],
      [7.35, -4.42],
    ],
    bridges: [
      { a: 0.5, b: 0.63, h: 12, type: 'cable' },
      { a: 0.85, b: 0.98, h: 9, type: 'girder' },
    ],
  },
  {
    name: 'North Bay Causeway',
    kind: 'causeway',
    w: 20,
    lanes: 4,
    pts: [
      [-0.9, -7.05],
      [2.35, -7.15],
      [4.5, -7.36],
      [5.6, -7.17],
      [7.78, -6.86],
    ],
    bridges: [
      { a: 0.38, b: 0.6, h: 8, type: 'girder' },
      { a: 0.66, b: 0.72, h: 8, type: 'girder' },
      { a: 0.8, b: 0.985, h: 9, type: 'girder' },
    ],
  },
  {
    name: 'Port Bridge',
    kind: 'causeway',
    w: 22,
    lanes: 4,
    pts: [
      [0.9, 0.1],
      [1.5, 0.35],
      [2.0, 1.1],
      [2.3, 1.85],
    ],
    bridges: [{ a: 0.3, b: 0.88, h: 20, type: 'cable' }],
  },
  {
    name: 'Solano Causeway',
    kind: 'causeway',
    w: 20,
    lanes: 4,
    pts: [
      [-1.2, 4.6],
      [0.05, 5.05],
      [1.6, 5.7],
      [3.2, 6.5],
      [4.0, 6.95],
      [4.75, 7.9],
      [5.4, 8.6],
    ],
    bridges: [
      { a: 0.19, b: 0.61, h: 24, type: 'girder' },
      { a: 0.76, b: 0.9, h: 8, type: 'girder' },
    ],
  },
  {
    name: 'Halcyon Gate',
    kind: 'causeway',
    w: 28,
    lanes: 6,
    pts: [
      [7.9, -12.7],
      [8.02, -11.5],
      [8.2, -9.9],
      [8.37, -8.3],
      [8.42, -7.2],
    ],
    bridges: [{ a: 0.15, b: 0.93, h: 62, type: 'suspension' }],
  },
  {
    name: 'Ocean Drive',
    kind: 'arterial',
    w: 20,
    lanes: 4,
    grid: true,
    pts: [
      [8.62, -7.2],
      [8.27, -4.0],
      [7.89, -0.6],
      [7.66, 1.0],
      [7.5, 2.4],
      [7.32, 3.6],
      [7.1, 4.7],
    ],
  },
  {
    name: 'Keys Highway',
    kind: 'rural',
    w: 13,
    lanes: 2,
    pts: [
      [-8.2, 28],
      [-6.2, 34],
      [-1.6, 40],
      [3.4, 47],
      [8.0, 55],
      [11.2, 63],
      [12.2, 68.2],
      [13.6, 71],
      [15.8, 73.5],
      [17.6, 75.9],
      [19.6, 78],
      [21.5, 80],
      [23.4, 81.6],
      [25.7, 83.3],
      [28, 84.6],
      [30.2, 86],
      [32.4, 87.4],
      [34.9, 88.9],
      [37.4, 90.2],
      [39.6, 91.2],
      [42, 92],
    ],
    bridges: [{ a: 0.52, b: 0.985, h: 9, type: 'girder' }],
  },
  { name: 'Sierra Highway', kind: 'rural', w: 12, lanes: 2, pts: SIERRA },
  {
    name: 'Mirage Road',
    kind: 'rural',
    w: 11,
    lanes: 2,
    // the last stretch crosses the dry lake and rounds the end of the runway to the apron
    pts: [
      ...MIRAGE.slice(0, -2),
      [-164.65, 48.75],
      [-164.5, 50.2],
      [-164.3, 52.2],
      [-164.55, 53.35],
      [-165.2, 53.85],
      [-166.0, 53.42],
      [-166.95, 52.85],
      [-168.03, 52.35],
    ],
  },
  { name: 'Desolation Road', kind: 'rural', w: 11, lanes: 2, pts: DESOLATION },
  // the residents' bridges: from a causeway, at the height of its deck, down to the lane of an island
  {
    name: 'Star Bridge West',
    kind: 'causeway',
    w: 12,
    lanes: 2,
    flow: 0.35,
    from: 'Harbor Causeway',
    pts: [
      [3.43, -0.487],
      [3.4994, -0.9554],
    ],
  },
  {
    name: 'Star Bridge Middle',
    kind: 'causeway',
    w: 12,
    lanes: 2,
    flow: 0.35,
    from: 'Harbor Causeway',
    pts: [
      [4.826, -0.203],
      [4.939, -0.44],
      [4.9263, -0.5603],
    ],
  },
  {
    name: 'Star Bridge East',
    kind: 'causeway',
    w: 12,
    lanes: 2,
    flow: 0.35,
    from: 'Harbor Causeway',
    pts: [
      [5.555, 0.109],
      [5.682, -0.2],
      [5.6369, -0.3624],
    ],
  },
  {
    name: 'Nautilus Bridge',
    kind: 'causeway',
    w: 12,
    lanes: 2,
    flow: 0.35,
    from: 'North Bay Causeway',
    pts: [[4.42, -7.352], [4.3, -6.83], ...nautilusCurve(180).slice(-2).reverse()],
  },
  ...HUB_ROADS,
];

// ------------------------------------------------------------------ districts
export interface District {
  name: string;
  kind:
    | 'core'
    | 'finance'
    | 'midtown'
    | 'beach'
    | 'mixed'
    | 'industrial'
    | 'villa'
    | 'estate'
    | 'park'
    | 'golf'
    | 'campus'
    | 'port'
    | 'village'
    | 'resort'
    | 'marsh';
  pts: Pt[];
}
export const DISTRICTS: District[] = [
  {
    name: 'Downtown',
    kind: 'core',
    pts: [
      [-0.75, -1.2],
      [1.42, -1.2],
      [1.42, 0.42],
      [-0.7, 0.5],
    ],
  },
  {
    name: 'Brickyard',
    kind: 'finance',
    pts: [
      [-0.55, 0.85],
      [1.34, 0.82],
      [1.2, 2.5],
      [0.8, 3.1],
      [-0.5, 2.9],
    ],
  },
  {
    name: 'Anchor Key',
    kind: 'finance',
    pts: [
      [1.54, 0.8],
      [1.9, 0.9],
      [1.88, 1.1],
      [1.7, 1.28],
      [1.52, 1.2],
    ],
  },
  {
    name: 'Bayline',
    kind: 'midtown',
    pts: [
      [-0.75, -4.4],
      [1.62, -4.4],
      [1.5, -1.4],
      [-0.75, -1.4],
    ],
  },
  {
    name: 'Bayfront Park',
    kind: 'park',
    pts: [
      [1.12, -1.0],
      [1.7, -1.0],
      [1.7, 0.42],
      [1.2, 0.42],
    ],
  },
  {
    name: 'Meridian South',
    kind: 'beach',
    pts: [
      [6.4, 0.5],
      [8.05, 0.5],
      [7.3, 5.0],
      [6.4, 5.0],
    ],
  },
  {
    name: 'Meridian Central',
    kind: 'beach',
    pts: [
      [6.6, -4.2],
      [8.6, -4.2],
      [8.05, 0.5],
      [6.4, 0.5],
    ],
  },
  {
    name: 'Meridian North',
    kind: 'beach',
    pts: [
      [7.2, -7.8],
      [8.9, -7.8],
      [8.6, -4.2],
      [6.9, -4.2],
    ],
  },
  {
    name: 'Port',
    kind: 'port',
    pts: [
      [1.95, 1.7],
      [4.72, 1.7],
      [4.72, 2.75],
      [1.95, 2.75],
    ],
  },
  { name: 'Lantern Isles', kind: 'villa', pts: rect(1.95, -2.98, 6.06, -1.86) },
  { name: 'Star', kind: 'estate', pts: rect(2.85, -1.36, 5.85, -0.22) },
  { name: 'Nautilus', kind: 'estate', pts: rect(3.85, -6.95, 6.15, -4.62) },
  { name: 'Dorada', kind: 'estate', pts: rect(5.2, 5.55, 6.05, 6.4) },
  { name: 'North Bay', kind: 'mixed', pts: rect(4.0, -7.65, 6.1, -6.9) },
  {
    name: 'Canal Haven',
    kind: 'villa',
    pts: [
      [-1.5, -8.55],
      [2.2, -8.55],
      [2.3, -7.4],
      [-1.5, -7.4],
    ],
  },
  {
    name: 'Coral Fingers',
    kind: 'villa',
    pts: [
      [-2.3, 6.8],
      [-0.4, 6.8],
      [-1.2, 9.4],
      [-2.4, 9.4],
    ],
  },
  { name: 'South Canals', kind: 'villa', pts: rect(-3.45, 12.63, -1.0, 14.06) },
  // Key Solano: a golf course winds from the northern links to the park, shops at the end of the causeway, towers and villas on the ocean, small houses on the bay
  {
    name: 'Solano Links',
    kind: 'golf',
    pts: [
      [4.9, 7.6],
      [6.2, 7.6],
      [6.6, 8.4],
      [4.7, 8.4],
    ],
  },
  {
    name: 'Solano Greens',
    kind: 'golf',
    pts: [
      [5.95, 8.3],
      [6.0, 8.75],
      [5.75, 9.25],
      [5.35, 9.6],
      [5.3, 10.05],
      [5.6, 10.45],
      [5.75, 11.0],
      [6.2, 11.0],
      [6.05, 10.45],
      [5.75, 10.05],
      [5.8, 9.75],
      [6.2, 9.4],
      [6.45, 8.85],
      [6.45, 8.3],
    ],
  },
  {
    name: 'Solano Point',
    kind: 'park',
    pts: [
      [4.3, 7.2],
      [6.5, 7.2],
      [7.1, 8.4],
      [4.3, 8.4],
    ],
  },
  {
    name: 'Solano Centre',
    kind: 'mixed',
    pts: [
      [5.0, 8.4],
      [5.95, 8.4],
      [5.95, 8.8],
      [5.0, 8.8],
    ],
  },
  {
    name: 'Solano Shore',
    kind: 'beach',
    pts: [
      [6.4, 8.3],
      [6.5, 8.7],
      [6.6, 9.2],
      [6.62, 9.65],
      [7.3, 9.65],
      [7.2, 9.0],
      [7.0, 8.3],
    ],
  },
  {
    name: 'Solano Village',
    kind: 'village',
    pts: [
      [4.4, 8.4],
      [5.9, 8.4],
      [5.9, 8.8],
      [5.3, 9.6],
      [5.3, 10.1],
      [5.6, 10.5],
      [5.7, 10.8],
      [4.5, 10.8],
    ],
  },
  {
    name: 'Solano Beach',
    kind: 'resort',
    pts: [
      [4.4, 8.4],
      [7.2, 8.4],
      [7.4, 10.7],
      [4.5, 10.8],
    ],
  },
  {
    name: 'Solano Park',
    kind: 'park',
    pts: [
      [4.3, 10.8],
      [7.6, 10.7],
      [7.4, 14.0],
      [4.6, 14.0],
    ],
  },
  { name: 'Virginia', kind: 'park', pts: rect(2.9, 6.2, 4.35, 7.35) },
  { name: 'Lighthouse Point', kind: 'park', pts: rect(1.3, 20.42, 3.4, 21.5) },
  {
    name: 'Airport West',
    kind: 'industrial',
    pts: [
      [-17.5, -6.2],
      [-13.8, -6.0],
      [-13.9, -1.6],
      [-17.5, -1.8],
    ],
  },
  {
    name: 'Riverside',
    kind: 'industrial',
    pts: [
      [-7.8, 0.4],
      [-3.0, 0.4],
      [-3.0, 2.6],
      [-7.8, 2.6],
    ],
  },
  {
    name: 'Railyard',
    kind: 'industrial',
    pts: [
      [-6.6, -10.0],
      [-3.0, -10.0],
      [-3.0, -6.8],
      [-6.6, -6.8],
    ],
  },
  { name: 'University', kind: 'campus', pts: rect(-5.6, 5.4, -3.9, 7.1) },
  { name: 'Coral Golf', kind: 'golf', pts: rect(-5.8, 2.9, -4.3, 4.3) },
  { name: 'Western Greens', kind: 'golf', pts: rect(-19.2, 0.2, -17.0, 2.4) },
  {
    name: 'Meridian Links',
    kind: 'golf',
    pts: [
      [7.35, -5.6],
      [7.95, -5.6],
      [7.9, -4.75],
      [7.3, -4.75],
    ],
  },
  { name: 'North Links', kind: 'golf', pts: rect(2.0, -16.8, 4.2, -14.6) },
  { name: 'Saltgrass Park', kind: 'park', pts: rect(-11.4, 4.0, -9.7, 5.6) },
  { name: 'Linden Park', kind: 'park', pts: rect(-9.0, -12.4, -7.4, -10.6) },
  {
    name: 'Base Housing',
    kind: 'village',
    pts: [
      [9.7, -17.6],
      [11.4, -17.6],
      [11.0, -16.4],
      [9.7, -16.2],
    ],
  },
];
/** Smaller settlements away from the city: centre, radius km, character. */
export const TOWNS: {
  name: string;
  x: number;
  z: number;
  r: number;
  kind: 'beach-town' | 'desert-town' | 'mountain-town' | 'farm-town' | 'resort';
}[] = [
  { name: 'Port Alder', x: 4.2, z: -48, r: 2.2, kind: 'beach-town' },
  { name: 'Harbour Reach', x: 14.5, z: -100, r: 1.7, kind: 'beach-town' },
  { name: 'Alder Falls', x: -44.2, z: -26.5, r: 1.3, kind: 'mountain-town' },
  { name: 'Belleview', x: -36, z: -6.6, r: 1.9, kind: 'farm-town' },
  { name: 'Three Rivers', x: -58, z: -18, r: 1.2, kind: 'mountain-town' },
  { name: 'Pass Creek', x: -84, z: -23.4, r: 0.9, kind: 'mountain-town' },
  { name: 'Redstone', x: -147.5, z: -19.5, r: 1.3, kind: 'desert-town' },
  { name: 'Mirage Junction', x: -161.5, z: 47.5, r: 0.9, kind: 'desert-town' },
  { name: 'Point Desolation', x: -231, z: 14, r: 1.1, kind: 'desert-town' },
  { name: "Land's End", x: 9.6, z: 63.5, r: 1.1, kind: 'beach-town' },
  { name: 'Key Verde', x: 32.4, z: 87.4, r: 1.0, kind: 'resort' },
  { name: 'Halcyon Key', x: 42, z: 92, r: 1.4, kind: 'resort' },
  { name: 'Isla Serena', x: 24.0, z: 3.5, r: 1.3, kind: 'resort' },
  { name: 'Monte Azul', x: 36.4, z: 8.6, r: 1.1, kind: 'resort' },
  { name: 'Palmetto Cay', x: 29.5, z: 8, r: 0.8, kind: 'resort' },
  { name: 'Serrano Bay', x: 50.8, z: 18.9, r: 1.0, kind: 'resort' },
];
/** Shore of the dry lake at Mirage Flats, in km, and the height of its floor. The airfield stands on the south-west shore, its runway on the clay. */
export const PLAYA: { level: number; shore: Pt[] } = {
  level: 842,
  shore: [
    [-172.9, 47.5],
    [-171.7, 46.6],
    [-170.2, 46.2],
    [-168.6, 46.7],
    [-167.2, 47.5],
    [-165.6, 48.1],
    [-164.2, 48.9],
    [-162.6, 49.6],
    [-161.5, 50.6],
    [-160.9, 52.0],
    [-160.6, 53.6],
    [-160.5, 55.0],
    [-161.0, 56.2],
    [-162.2, 56.9],
    [-163.9, 56.8],
    [-165.2, 56.1],
    [-165.9, 55.0],
    [-165.6, 53.9],
    [-166.2, 53.25],
    [-167.3, 52.66],
    [-168.2, 52.26],
    [-169.2, 51.83],
    [-170.4, 51.3],
    [-171.5, 50.4],
    [-172.6, 49.2],
    [-173.3, 48.3],
  ],
};
/** What is marked on its floor: a runway (centre, heading, length and width in metres) and the middle of the compass rose. */
export const LAKE_RUNWAY = { x: -169200, z: 48700, hdg: 75, len: 4800, wid: 91 };
export const ROSE = { x: -166400, z: 50200 };
export const LAKES: { x: number; z: number; a: number; b: number; ang: number; level: number }[] = [
  { x: -41, z: -30, a: 5.2, b: 2.6, ang: 35, level: 16 },
  { x: -47.5, z: 16, a: 3.4, b: 1.9, ang: -20, level: 20 },
  { x: -62, z: -112, a: 4.6, b: 2.2, ang: 60, level: 960 },
];
/**
 * Lakes that lime pits have left in the suburbs: the lines of the street grid west, north, east and south of each. Two
 * boxes make one lake with an arm. No arterial road crosses them, the streets between those lines end at the water.
 */
export const PITS: [number, number, number, number][][] = [
  [[-111, -207, -106, -203]],
  [
    [-102, -190, -97, -187],
    [-102, -190, -100, -185],
  ],
  [[-103, -215, -97, -210]],
  [[-87, -198, -81, -195]],
  [[-62, -223, -58, -217]],
  [
    [-53, -207, -49, -204],
    [-53, -207, -51, -201],
  ],
  [[-46, -157, -41, -154]],
  [[-111, -141, -105, -137]],
  [[-102, -127, -98, -121]],
  [
    [-95, -143, -90, -140],
    [-95, -143, -93, -137],
  ],
  [[-111, -103, -107, -97]],
  [[-103, -93, -99, -89]],
  [[-62, -94, -59, -89]],
  [[-52, -71, -49, -67]],
  [[-79, -87, -76, -81]],
  [[-28, -159, -25, -153]],
  [[-23, -126, -19, -123]],
  [[-100, 66, -97, 71]],
  [[-94, 81, -89, 87]],
  [[-92, 97, -89, 103]],
  [[-103, 107, -99, 111]],
  [[-111, 121, -108, 127]],
  [[-87, 137, -82, 143]],
  [[-103, 146, -98, 149]],
  [[-94, 163, -89, 167]],
  [
    [-71, 155, -65, 158],
    [-68, 153, -65, 158],
  ],
  [[-79, 177, -75, 182]],
  [[-61, 50, -57, 55]],
  [[-46, 82, -41, 87]],
  [[-39, 130, -33, 133]],
  [[-31, 154, -27, 157]],
  [[-55, 97, -50, 103]],
];
/** Palms planted on the air base, where nothing grows by itself: x and z in metres, size, 1 for a royal palm. */
export const PALMS: [number, number, number, number][] = [
  [10429.5, -11167, 1.06, 0],
  [10434.2, -11158.5, 0.86, 0],
  [10427, -11150.5, 1.16, 0],
  [10436.5, -11142, 0.96, 0],
  [10430, -11131.5, 1.08, 0],
  [10441.5, -11149, 0.74, 0],
  ...Array.from(
    { length: 9 },
    (_, i) =>
      [10660 + i * 27 + ((i * 7) % 5), -12345 - ((i * 13) % 9), 0.74 + (i % 4) * 0.09, 1] as [
        number,
        number,
        number,
        number,
      ],
  ),
];
/** Places the presets and menu refer to. */
export const SPOTS = {
  /** where the aircraft stands behind the menu */
  stage: { x: 10.528, z: -11.195, hdg: 90 },
  /** middle of the doors of the hangar beside it, and the way they face */
  hangar: { x: 10.4535, z: -11.197, hdg: 90 },
  /** low in the pavement in front of the stage where rain water gathers: radius in metres, depth in units of the puddle noise */
  basin: { x: 10.5425, z: -11.2005, r: 15, depth: 0.17 },
};
/** First stand of the flight line on the bay ramp, distance between stands and how many there are; noses point south. Shades cover the stands from `shade` on. */
export const LINE = { x: 11588, z: -12172, pitch: 24, n: 10, shade: 4 };
/** Tankers and transports on the main apron: middle of the aircraft in metres, all with their noses to the taxi lane in the north. */
export const HEAVIES = {
  lane: -14238,
  /** nose wheels */
  stop: -14172,
  transports: [13030, 13100, 13240, 13890, 14030, 14540, 14610],
  tankers: [13520, 13578, 13694, 13752, 14136, 14194, 14734],
  /** stands that are free today */
  free: [13170, 13636, 13960, 14676],
};
/** Aircraft standing on the air base: metres east and south, heading. */
export const FLEET: { x: number; z: number; hdg: number; indoor?: boolean }[] = [
  ...[0, 1, 3, 4, 6, 7, 9].map((i) => ({
    x: LINE.x + i * LINE.pitch,
    z: LINE.z - (i >= LINE.shade ? 4 : 0),
    hdg: 180,
  })),
  { x: SPOTS.hangar.x * 1000 - 17.5, z: SPOTS.hangar.z * 1000, hdg: 90, indoor: true },
  ...[13104, 13128, 13152, 13764, 14090, 14114, 14138].map((x) => ({ x, z: -13898, hdg: 0 })),
];
