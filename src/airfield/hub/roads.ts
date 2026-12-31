/**
 * The roads of those who serve the aircraft, painted on the aprons as one net: along the heads of all stands and around the tip of every
 * concourse, to the rows of stands farther out and to the kitchen of the airlines. Where one crosses a taxi lane, its edges become a zip and
 * vehicles wait at a bar.
 */
import { DEG, hyp } from '../../core/math';
import { HUB } from '../../world/hub';
import type { Pt } from '../../world/design';
import { INK, runs } from './paint';
import type { Paint } from './paint';
import { CONCOURSES, TAXI } from './plan';
import { rect } from './room';

type P2 = readonly [x: number, z: number];
/** Middle and width of the road along the heads of the stands, from the wall. The bridges stand on the far side of it. */
export const ROAD = 3.9,
  WIDE = 6.4;
/** from the middle of a lane: where the zip begins, and the bar at which vehicles wait */
const ZIP = 29,
  BAR = 31;
const { x: X, z: Z } = HUB,
  OUT = HUB.r + HUB.deep / 2,
  /** the road along the concourses at the arms and, farther from the doors of the baggage, along the hall itself: from the middle of the bend */
  R = OUT + ROAD,
  HALL = R + 1.4;

/** Corners of more than 15 degrees become curves of the radius `r`. */
function bent(p: readonly P2[], r: number): P2[] {
  return p.flatMap((c, i): P2[] => {
    const a = p[i - 1],
      b = p[i + 1];
    if (!a || !b) return [c];
    const l = hyp(a[0] - c[0], a[1] - c[1]),
      m = hyp(b[0] - c[0], b[1] - c[1]),
      u = [(a[0] - c[0]) / l, (a[1] - c[1]) / l],
      v = [(b[0] - c[0]) / m, (b[1] - c[1]) / m];
    if (u[0] * v[0] + u[1] * v[1] < -Math.cos(15 * DEG)) return [c];
    const s = Math.min(r, l * 0.45),
      e = Math.min(r, m * 0.45);
    return Array.from({ length: 6 }, (_, k): P2 => {
      const t = k / 5,
        f = (1 - t) ** 2 * s,
        g = t * t * e;
      return [c[0] + u[0] * f + v[0] * g, c[1] + u[1] * f + v[1] * g];
    });
  });
}
/** `t` metres along a concourse or a pier, `d` to the right of its middle. */
const beside = (k: { x: number; z: number; hdg: number }, t: number, d: number): P2 => [
  k.x + Math.sin(k.hdg) * t + Math.cos(k.hdg) * d,
  k.z - Math.cos(k.hdg) * t + Math.sin(k.hdg) * d,
];
/** Around the end `t` of a concourse, from its right side to its left one if `out`, or back around its beginning. */
const tip = (k: { x: number; z: number; hdg: number }, t: number, r: number, out: boolean) =>
  Array.from({ length: 13 }, (_, i): P2 => {
    const w = (i / 12) * Math.PI;
    return out ? beside(k, t + Math.sin(w) * r, Math.cos(w) * r) : beside(k, t - Math.sin(w) * r, -Math.cos(w) * r);
  });
const mirror = (p: readonly P2[]) => p.map(([x, z]): P2 => [x, 2 * Z - z]);

/** Along the hall, around all of its piers. From the row of stands in the north-east to the one in the south-east it is a single road. */
function terminal(): P2[] {
  const piers = HUB.piers.map((a) => ({
      x: X + Math.sin(a * DEG) * OUT,
      z: Z - Math.cos(a * DEG) * OUT,
      hdg: a * DEG,
    })),
    d = HUB.half + ROAD,
    // where the sides of a pier meet the road along the hall
    off = Math.asin(d / HALL),
    out: P2[] = [
      [-3860, -6641],
      [-3372, -6641],
      [-3372, Z - R],
      [HUB.arm + 2, Z - R],
      [HUB.arm - 14, Z - HALL],
    ];
  piers.forEach((k, i) => {
    const round = Math.sqrt(HALL * HALL - d * d) - OUT,
      t = i ? round : HALL - OUT,
      e = i < piers.length - 1 ? round : HALL - OUT;
    out.push(beside(k, t, d), ...tip(k, HUB.pier, d, true), beside(k, e, -d));
    // on to the next one; they follow each other against the clock
    if (i < piers.length - 1)
      for (let q = 1; q < 8; q++) {
        const w = k.hdg - off - (q / 8) * (45 * DEG - 2 * off);
        out.push([X + Math.sin(w) * HALL, Z - Math.cos(w) * HALL]);
      }
  });
  out.push([HUB.arm - 14, Z + HALL], [HUB.arm + 2, Z + R], [-3372, Z + R], [-3372, -5333], [-3860, -5333]);
  return out;
}
const alone = CONCOURSES.filter((k) => k.id === 'H' || k.id === 'J'),
  J = CONCOURSES.find((k) => k.id === 'J')!,
  /** from the tip of a pier to the concourse that stands by itself, and around the row of stands beyond it */
  west: P2[] = [
    [-4446, -6346],
    [-4473, -6373],
    [-4727, -6440],
    [-5013, -6440],
    [-5013, -6560],
    [-5157, -6560],
  ],
  north: P2[] = [
    [J.x, -6440],
    [J.x, J.z - J.len - J.half - ROAD],
  ];
export const NET: readonly (readonly P2[])[] = [
  bent(terminal(), 6),
  ...alone.map((k) => {
    const d = k.half + ROAD;
    return [...tip(k, k.len, d, true), ...tip(k, 0, d, false), beside(k, k.len, d)];
  }),
  bent([...west, ...mirror(west).reverse()], 9),
  north,
  mirror(north),
  [
    [-3400, -6393],
    [-3372, -6393],
  ],
  bent(
    [
      [-3860, -5522],
      [-3296, -5522],
      [-3296, -5443],
      [-3266, -5443],
    ],
    9,
  ),
];

/** Those along the hall, between the places of the first aircraft and the doors of the baggage. */
const inHall = ([x, z]: P2) => x < HUB.arm && (x > X ? Math.abs(Z - z) : hyp(x - X, z - Z)) < HALL + 1;
const legs = NET.flatMap((p, road) => p.slice(1).map((b, i) => ({ road, a: p[i], b })));
const away = (x: number, z: number, a: P2, b: P2) => {
  const ex = b[0] - a[0],
    ez = b[1] - a[1],
    t = Math.max(0, Math.min(1, ((x - a[0]) * ex + (z - a[1]) * ez) / (ex * ex + ez * ez || 1)));
  return hyp(x - a[0] - ex * t, z - a[1] - ez * t);
};
/** Ground along the hall that has to stay free for its road. */
export const clear = () =>
  legs
    .filter((l) => inHall(l.a) && inHall(l.b))
    .map(({ a, b }) => {
      const half = hyp(b[0] - a[0], b[1] - a[1]) / 2;
      return rect((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.atan2(b[0] - a[0], a[1] - b[1]), [
        WIDE / 2,
        WIDE / 2,
        half,
        half,
      ]);
    });
/** Metres from a point to the middle of the nearest road other than `not`. */
export const toRoad = (x: number, z: number, not = -1) =>
  legs.reduce((m, l) => (l.road === not ? m : Math.min(m, away(x, z, l.a, l.b))), 1e9);
/** Whether a point between p and q lies within `d` metres of the middle of a road other than `not`: for those who ask about many of them. */
export function besideRoad(p: P2, q: P2, d: number, not = -1) {
  const near = legs.filter(
    ({ road, a, b }) =>
      road !== not &&
      [0, 1].every(
        (k) => Math.min(a[k], b[k]) - d < Math.max(p[k], q[k]) && Math.max(a[k], b[k]) + d > Math.min(p[k], q[k]),
      ),
  );
  return (x: number, z: number) => near.some(({ a, b }) => away(x, z, a, b) < d);
}

/** Where roads and lanes cross: the place, the direction of the road and of the lane, and how steeply they meet, 1 at a right angle. */
export const CROSSINGS = legs.flatMap(({ a, b, road }) =>
  TAXI.flatMap(([p, q]) => {
    const l = hyp(b[0] - a[0], b[1] - a[1]),
      m = hyp(q[0] - p[0], q[1] - p[1]),
      u: P2 = [(b[0] - a[0]) / l, (b[1] - a[1]) / l],
      v: P2 = [(q[0] - p[0]) / m, (q[1] - p[1]) / m],
      D = u[0] * v[1] - u[1] * v[0],
      s = ((p[0] - a[0]) * v[1] - (p[1] - a[1]) * v[0]) / (D || 1e-9),
      t = ((p[0] - a[0]) * u[1] - (p[1] - a[1]) * u[0]) / (D || 1e-9);
    return s >= 0 && s < l && t >= 0 && t <= m
      ? [{ road, x: a[0] + u[0] * s, z: a[1] + u[1] * s, u, v, sin: Math.abs(D) }]
      : [];
  }),
);

export function roads(g: Paint) {
  NET.forEach((road, i) => {
    const own = CROSSINGS.filter((c) => c.road === i),
      reach = (c: (typeof own)[0]) => ZIP / c.sin + WIDE;
    /** 0 inside another road, 1 on a lane, 2 elsewhere */
    const kind = (p: P2, q: P2, d: number) => {
      const inside = besideRoad(p, q, d, i),
        lanes = own.filter((c) => away(c.x, c.z, p, q) < reach(c));
      return (x: number, z: number) =>
        inside(x, z)
          ? 0
          : lanes.some(
                (c) => Math.abs((x - c.x) * c.v[1] - (z - c.z) * c.v[0]) < ZIP && hyp(x - c.x, z - c.z) < reach(c),
              )
            ? 1
            : 2;
    };
    for (const s of [-1, 0, 1]) {
      const side = s ? offset(road, (s * WIDE) / 2) : road;
      for (let k = 1; k < side.length; k++)
        for (const [a, b, what] of runs(side[k - 1], side[k], kind(side[k - 1], side[k], WIDE / 2 - (s ? 0.12 : 0)))) {
          if (what === 2) g.line(a, b, s ? 0.16 : 0.14, INK.white, s ? 0 : 60);
          else if (what === 1 && s) g.line(a, b, 0.45, INK.white, 24);
        }
    }
  });
  for (const { x, z, u, sin } of CROSSINGS)
    for (const s of [-1, 1]) {
      // for those who come along s * u: across the right half of the road
      const d = [u[0] * s, u[1] * s],
        at = (w: number): P2 => [x - (d[0] * BAR) / sin - d[1] * w, z - (d[1] * BAR) / sin + d[0] * w];
      g.line(at(0.2), at(WIDE / 2 - 0.2), 0.5, INK.white);
    }
}

/** The same line `d` metres to the right of itself; one that ends where it began stays closed. */
export function offset(p: readonly P2[], d: number): P2[] {
  const n = p.length,
    closed = hyp(p[0][0] - p[n - 1][0], p[0][1] - p[n - 1][1]) < 0.01;
  return p.map((c, i) => {
    const a = i ? p[i - 1] : closed ? p[n - 2] : null,
      b = i < n - 1 ? p[i + 1] : closed ? p[1] : null,
      // directions to the right of the pieces before and after the point
      m = [a && [c[1] - a[1], a[0] - c[0]], b && [b[1] - c[1], c[0] - b[0]]].flatMap((v) => {
        const l = v ? hyp(v[0], v[1]) : 0;
        return v && l > 1e-6 ? [[-v[0] / l, -v[1] / l]] : [];
      }),
      x = m.reduce((s, v) => s + v[0], 0) / m.length,
      z = m.reduce((s, v) => s + v[1], 0) / m.length,
      k = d / Math.max(0.3, x * x + z * z);
    return [c[0] + x * k, c[1] + z * k];
  });
}
/** The outline of a piece of grass, `d` metres outside of it: a closed line in metres. */
export function rim(lawn: readonly Pt[], d: number): P2[] {
  const p = lawn.map(([x, z]): P2 => [x * 1000, z * 1000]),
    area = p.reduce((s, a, i) => {
      const b = p[(i + 1) % p.length];
      return s + a[0] * b[1] - a[1] * b[0];
    }, 0);
  return offset([...p, p[0]], area > 0 ? -d : d);
}
