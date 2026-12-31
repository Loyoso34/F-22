/**
 * Where aircraft stand and roll on the aprons of Meridian International: concourses with their gates, stands out on the apron, and the middle
 * lines of the taxi lanes that lead to them. Nothing here is drawn; the parts that build, paint and furnish the airport read it, and so can
 * anything that one day sends traffic through it.
 */
import { DEG, hyp } from '../../core/math';
import { hash01 } from '../../world/noise';
import { HUB, LANES } from '../../world/hub';

type P2 = readonly number[];
/** Narrow and wide aircraft: length, half the wing span, size of `airliner` in parts.ts, and how far apart two of them stand. */
export const NARROW = { long: 37.6, half: 17.4, k: 1, pitch: 42 } as const,
  WIDE = { long: 58.3, half: 26.4, k: 1.55, pitch: 63 } as const,
  /** from the wall of a concourse to the nose */
  NOSE = 13;

/** A building with gates along it: from x, z it runs `len` metres in the direction `hdg`, `half` metres to either side. */
export interface Concourse {
  id: string;
  x: number;
  z: number;
  hdg: number;
  len: number;
  half: number;
  /** its gates on the left (-1) and on the right (1) as seen in that direction: distance along it, wide or not */
  gates: readonly (readonly [side: 1 | -1, at: number, wide: boolean])[];
}
export interface Stand {
  /** where the nose is, and the direction it points in */
  x: number;
  z: number;
  hdg: number;
  wide: boolean;
  name: string;
  /** distance from the nose back to the taxi lane, and the directions in which the line turns into it */
  lane: number;
  ways: readonly P2[];
  /** distance from the nose to the wall with the passenger bridge, 0 for one out on the apron */
  wall: number;
  /** a number for everything about it that chance decides, and the livery of the aircraft that stands there, -1 for none */
  seed: number;
  plane: number;
  /** stands with the same name belong together: along one part of a concourse, or in one row */
  group: string;
}
const row = (side: 1 | -1, from: number, n: number, wide: boolean) =>
  Array.from({ length: n }, (_, i) => [side, from + (i + 0.5) * (wide ? WIDE : NARROW).pitch, wide] as const);
/** three narrow and three wide aircraft on either side of a pier */
const both = ([-1, 1] as const).flatMap((s) => [...row(s, 3, 3, false), ...row(s, 126.5, 3, true)]),
  OUT = HUB.r + HUB.deep / 2,
  SLIM = OUT - HUB.slim / 2,
  /** without its rounded end */
  WING = HUB.wing - HUB.arm - 16;

/** The piers from the north round to the south, then the concourses on the arms, then the two that stand by themselves. */
export const CONCOURSES: readonly Concourse[] = [
  ...HUB.piers.map((a, i): Concourse => {
    const h = a * DEG;
    return {
      id: 'BCDEF'[i],
      x: HUB.x + Math.sin(h) * OUT,
      z: HUB.z - Math.cos(h) * OUT,
      hdg: h,
      len: HUB.pier,
      half: HUB.half,
      gates: both,
    };
  }),
  {
    id: 'A',
    x: HUB.arm,
    z: HUB.z - SLIM,
    hdg: 90 * DEG,
    len: WING,
    half: HUB.slim / 2,
    gates: [...row(-1, 2, 3, true), ...row(-1, 191, 4, false)],
  },
  {
    id: 'G',
    x: HUB.arm,
    z: HUB.z + SLIM,
    hdg: 90 * DEG,
    len: WING,
    half: HUB.slim / 2,
    gates: [...row(1, 2, 3, true), ...row(1, 191, 4, false)],
  },
  {
    id: 'H',
    x: -3800,
    z: -6393,
    hdg: 90 * DEG,
    len: 380,
    half: 16,
    gates: [...row(-1, 1, 6, true), ...row(1, 1, 9, false)],
  },
  {
    id: 'J',
    x: -4905,
    z: -5500,
    hdg: 0,
    len: 900,
    half: 22,
    gates: [...row(1, 9, 14, true), ...row(-1, 9, 21, false)],
  },
];
/** Middle lines of the taxi lanes: the rays between the piers, the lanes around the two concourses and those between the rows of stands. */
const ray = (deg: number, r0: number, r1: number) =>
  [r0, r1].map((r) => [HUB.x + Math.sin(deg * DEG) * r, HUB.z - Math.cos(deg * DEG) * r]);
const EAST = -4767,
  WEST = -5060,
  IN = -3905,
  END = -3330;
export const TAXI: readonly (readonly P2[])[] = [
  ray(337.5, 236, (HUB.z - LANES.L) / Math.cos(22.5 * DEG)),
  ray(292.5, 236, (HUB.x - EAST) / Math.cos(22.5 * DEG)),
  ray(247.5, 236, (HUB.x - EAST) / Math.cos(22.5 * DEG)),
  ray(202.5, 236, (LANES.B - HUB.z) / Math.cos(22.5 * DEG)),
  [
    [EAST, LANES.L],
    [EAST, LANES.B],
  ],
  [
    [WEST, LANES.L],
    [WEST, LANES.B],
  ],
  ...([1, -1] as const).flatMap((s) => {
    const z = (d: number) => HUB.z - s * d,
      out = s > 0 ? LANES.L : LANES.B;
    return [
      [
        [IN, z(215)],
        [IN, out],
      ],
      [
        [END, z(335)],
        [END, out],
      ],
      [
        [IN, z(335)],
        [END, z(335)],
      ],
      [
        [IN, z(s > 0 ? 580 : 525)],
        [END, z(s > 0 ? 580 : 525)],
      ],
    ];
  }),
];
/** Service roads out on the apron, between the noses of two rows of stands or in front of one. */
export const ROADS: P2[][] = [
  [
    [-3860, -5522],
    [-3385, -5522],
  ],
  [
    [-3860, -5333],
    [-3385, -5333],
  ],
  [
    [-3860, -6641],
    [-3385, -6641],
  ],
  [
    [-5157, -6560],
    [-5157, -5340],
  ],
];
/** Rows of stands away from the buildings: number of the first, its nose, the way to the next one, how many, and their heading. */
const REMOTE: readonly [first: number, x: number, z: number, dx: number, dz: number, n: number, hdg: number][] = [
  [101, -3840, -6628, NARROW.pitch, 0, 11, 0],
  [201, -3840, -5537, NARROW.pitch, 0, 11, 180],
  [221, -3840, -5507, NARROW.pitch, 0, 11, 0],
  [241, -3840, -5347, NARROW.pitch, 0, 11, 180],
  [301, -5143, -5380, 0, -NARROW.pitch, 28, 270],
];

/** Whether a lane goes on at its end, in another one or in the taxiway along the apron. Between two piers it does not. */
const open = (p: P2, own: readonly P2[]) =>
  [LANES.L, LANES.B].some((z) => Math.abs(p[1] - z) < 1) ||
  TAXI.some((t) => {
    if (t === own) return false;
    const [a, b] = t,
      ex = b[0] - a[0],
      ez = b[1] - a[1],
      s = Math.max(0, Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ez) / (ex * ex + ez * ez)));
    return hyp(p[0] - a[0] - ex * s, p[1] - a[1] - ez * s) < 1;
  });
/** The nearest point of a taxi lane straight behind a nose, and the ways from which aircraft turn in there. */
function behind(x: number, z: number, hdg: number): { lane: number; ways: P2[] } {
  const bx = -Math.sin(hdg),
    bz = Math.cos(hdg);
  let lane = 1e9,
    ways: P2[] = [];
  for (const line of TAXI) {
    const [p, q] = line,
      ex = q[0] - p[0],
      ez = q[1] - p[1],
      l = hyp(ex, ez),
      d = bx * ez - bz * ex;
    if (Math.abs(d) < l * 0.2) continue;
    const t = ((p[0] - x) * ez - (p[1] - z) * ex) / d,
      s = ((p[0] - x) * bz - (p[1] - z) * bx) / d;
    if (t < 40 || t > lane || s < -0.02 || s > 1.02) continue;
    lane = t;
    // from an end where aircraft can come from, and that is far enough away for a bend
    ways = [
      { end: q, k: 1, far: (1 - s) * l },
      { end: p, k: -1, far: s * l },
    ]
      .filter((w) => w.far > 40 && open(w.end, line))
      .map((w) => [(w.k * ex) / l, (w.k * ez) / l, w.far]);
  }
  return { lane, ways };
}
const LIVERIES = 9;
const stand = (
  x: number,
  z: number,
  hdg: number,
  wide: boolean,
  name: string,
  wall: number,
  seed: number,
  full: number,
  group: string,
): Stand => ({
  x,
  z,
  hdg,
  wide,
  name,
  ...behind(x, z, hdg),
  wall,
  seed,
  plane: hash01(seed, 5, 311) < full ? Math.floor(hash01(seed, 9, 733) * LIVERIES) : -1,
  group,
});
/** Every place where an aircraft can stand. */
export const STANDS: readonly Stand[] = [
  ...CONCOURSES.flatMap((c, k) => {
    const ux = Math.sin(c.hdg),
      uz = -Math.cos(c.hdg),
      count = { '-1': -1, '1': 0 };
    return c.gates.map(([s, at, wide]) => {
      const d = c.half + NOSE,
        // odd numbers on the left, even ones on the right
        no = (count[s] += 2);
      return stand(
        c.x + ux * at - uz * s * d,
        c.z + uz * at + ux * s * d,
        c.hdg - (s * Math.PI) / 2,
        wide,
        c.id + no,
        NOSE,
        k * 64 + no,
        0.54,
        c.id + Math.floor(at / 330),
      );
    });
  }),
  ...REMOTE.flatMap(([first, x, z, dx, dz, n, hdg]) =>
    Array.from({ length: n }, (_, i) =>
      stand(
        x + dx * i,
        z + dz * i,
        hdg * DEG,
        false,
        String(first + i),
        0,
        1000 + first + i,
        0.2,
        first + '-' + Math.floor(i / 11),
      ),
    ),
  ),
];
