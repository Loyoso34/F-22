/** The stands of Meridian International: what is painted on the ground, the aircraft, the bridges to them and everything that serves them. */
import { hyp } from '../../core/math';
import { MAT } from '../../city/mesh';
import { airliner } from '../../city/parts';
import { HUB, HUB_FIELD } from '../../world/hub';
import { hash01 } from '../../world/noise';
import { Poly } from '../../world/shape';
import type { FieldBuild } from '../build';
import type { Cluster, Ctx } from '../kit';
import { bridge, feet, wheels } from './bridge';
import {
  belt,
  bus,
  cart,
  catering,
  cone,
  dispenser,
  dolly,
  loader,
  power,
  pushback,
  SIZE,
  steps,
  stepsSize,
  trail,
  train,
  tug,
} from './gear';
import { lanes, LEAD, traces } from './lanes';
import { INK, Paint, runs } from './paint';
import { NARROW, STANDS, WIDE } from './plan';
import type { Stand } from './plan';
import { besideRoad, clear, rim, roads, toRoad } from './roads';
import { rect, Room } from './room';
import type { Rect, Size } from './room';
import { letters } from './shapes';

type P2 = readonly [x: number, z: number];
type Place = readonly [x: number, z: number, turn: number];
/** tails of the airlines that call here, and the colours of the two firms that handle them */
const TAILS = [25, 24, 45, 27, 26, 13, 52, 19, 41],
  HANDLER = [27, 25],
  /** turned so that the front points at an aircraft from its right */
  LEFT = -Math.PI / 2,
  /** radius of the cabin and height of its doors, by size */
  CABIN = [1.98, 3.2],
  SILL = [3.35, 5];
/** Does the road along the heads of the stands turn off beside the bridge of this one? */
const bend = (s: Stand) => toRoad(...spot(s, -19, -4.4)) < 4.6;
/** The bridges of a stand: its rotunda, the door of the aircraft and where the cab waits for one; metres to the right of the nose and behind it. */
export const bridges = (s: Stand): [post: P2, door: P2, rest: P2][] =>
  !s.wall
    ? []
    : s.wide
      ? [
          [
            [-24, -4.4],
            [-3.15, 5.5],
            [-13, -0.5],
          ],
          [
            [-31, -3],
            [-3.15, 17],
            [-20, 13],
          ],
        ]
      : [
          [
            // the first one of a pier leaves room for the bend of the road
            [bend(s) ? -16.8 : -19, -4.4],
            [-1.95, 5.2],
            [-9.5, 0.5],
          ],
        ];
/** From x metres to the right of the nose of a stand and z metres behind it to the ground of the field. */
const spot = (s: Stand, x: number, z: number): P2 => [
  s.x + x * Math.cos(s.hdg) - z * Math.sin(s.hdg),
  s.z + x * Math.sin(s.hdg) + z * Math.cos(s.hdg),
];
const ground = (s: Stand, [x, z, turn]: Place, size: Size) => rect(...spot(s, x, z), s.hdg + turn, size);
/** What was there first: cabin, engines and wheels of the aircraft, as far as vehicles would touch them, and the feet of the bridges. */
export function fixed(s: Stand): Rect[] {
  const l: Rect[] = [],
    { k, long } = s.wide ? WIDE : NARROW,
    r = CABIN[+s.wide];
  if (s.plane >= 0) {
    l.push(ground(s, [0, 0, 0], [r, r, 0, long * 0.76]));
    for (const e of [-1, 1])
      l.push(
        ground(s, [e * 5.87 * k, long * 0.34, 0], [1.2 * k, 1.2 * k, 0, 5 * k]),
        ground(s, [e * 3.8 * Math.sqrt(k), long * 0.34 + 6.6 * k, 0], [0.65, 0.65, 0.6, 0.6]),
      );
  }
  for (const [post, door, rest] of bridges(s))
    for (const [x, z, turn, size] of feet(post, s.plane >= 0 ? door : rest, SILL[+s.wide]))
      l.push(ground(s, [x, z, turn], size));
  return l;
}

function furnish(c: Ctx, s: Stand, room: Room) {
  const { b } = c,
    q = s.wide ? WIDE : NARROW,
    /** x metres to the right of the nose, z metres behind it, turned to the right by `turn` */
    at = (x: number, z: number, turn = 0) => {
      const p = spot(s, x, z);
      b.frame(p[0] - c.ox, 0, p[1] - c.oz, s.hdg + turn);
      return [...p];
    },
    r = (k: number) => hash01(s.seed, k, 517),
    col = HANDLER[r(1) < 0.6 ? 0 : 1],
    here = s.plane >= 0,
    { k, half, long } = q,
    cabin = CABIN[+s.wide],
    sill = SILL[+s.wide],
    /** Goes to the first of these places with room for a thing; without any it stays away. */
    put = (size: Size, gap: number, ...places: Place[]) =>
      places.some((p) => {
        const g = [ground(s, p, size)];
        if (!room.free(g, gap)) return false;
        room.take(g);
        at(...p);
        return true;
      }),
    /** The same for a tractor with `n` things behind it: it bends as far as there is room, or pulls fewer. */
    haul = (x: number, z: number, turn: number, n: number, seed: number, heavy = false) => {
      const own = (((seed * 13) % 7) - 3) * 0.05;
      for (let m = n; m > 0; m--)
        for (const f of [1, 0.5, 0, -0.5, -1]) {
          const l = trail(x, z, turn, m, own * f, heavy),
            g = l.map((p, i) => ground(s, p, !i ? SIZE.tug : heavy ? SIZE.dolly : SIZE.cart));
          if (!room.free(g, 0.4)) continue;
          room.take(g);
          train(b, at, l, col, seed, heavy);
          return;
        }
    };
  if (here) {
    const p = at(0, 0.45 * long);
    airliner(b, p[0] - c.ox, 0.02, p[1] - c.oz, s.hdg, k, TAILS[s.plane], r(2) < 0.85 ? 0 : 1);
    c.S.push({ x: p[0], z: p[1], hw: 3 * k, hd: long / 2, hdg: s.hdg, y0: c.y, y1: c.y + 6.5 * k });
    const w = at(0, 0.52 * long);
    c.S.push({ x: w[0], z: w[1], hw: half, hd: 4 * k, hdg: s.hdg, y0: c.y + 1, y1: c.y + 5.5 * k });
  }
  if (s.wall) {
    bridges(s).forEach(([post, door, rest], i, all) =>
      bridge(c, at, post, here ? door : rest, sill, -s.wall, s.name + (all[1] ? 'AB'[i] : ''), col, s.seed + i * 7),
    );
    // number and docking guidance on the wall, seen from the cockpit
    at(0, -s.wall);
    b.use(MAT.GLOSS, 30, 5);
    b.box(0, 0.35, 3, 0.5, 8.1, 10.4, true, true);
    b.more(() => {
      b.use(MAT.METAL, 28, 5, 210);
      letters(b, s.name, 1.1, (x, u) => [x, 9.65 + u, 0.65], 0.15);
      b.use(MAT.METAL, 27, 5, here ? 90 : 210);
      letters(b, here ? 'STOP' : s.wide ? 'CAT E' : 'CAT C', 0.62, (x, u) => [x, 8.6 + u, 0.65], 0.15);
    });
  }
  // ---- the turnaround: what is there depends on how far it has come. First what docks at the aircraft, then the trains beside it
  const stage = here ? r(3) : -1;
  if (here && !s.wall) {
    // away from the buildings passengers come by bus and climb steps
    for (const z of [5.2, 31.4]) if (put(stepsSize(sill), 0, [-cabin - 2.36, z, Math.PI / 2])) steps(b, col, sill);
    if (r(9) < 0.8 && put(SIZE.bus, 0.5, [-16, 5, 0.06], [-17, 7, -0.05])) bus(b, col);
  }
  if (stage > 0.7) {
    if (put(SIZE.pushback, 0.3, [0, -5.2, Math.PI])) pushback(b, 60, 5.6);
  } else if (here) {
    if (put(SIZE.power, 0.3, [4.2, -3, Math.PI * 0.9])) power(b, col);
    if (r(8) < 0.5 && put(SIZE.pushback, 0.3, [11.4, -4, LEFT])) pushback(b, 60);
  }
  if (here && stage < 0.8) {
    // fuel under the right wing
    if (r(5) < 0.65 && put(SIZE.dispenser, 0.4, s.wide ? [15.5, 31, 0.2] : [10.6, 19.6, 0.14]))
      dispenser(b, [24, 45, 26][s.seed % 3]);
    if (r(6) < 0.6 && put(SIZE.catering, 0, [cabin + 4.12, s.wide ? 6.6 : 31.5, LEFT]))
      catering(b, [24, 26, 25][(s.seed >> 1) % 3], sill);
    // baggage and freight go in on the right
    if (s.wide) {
      if (put(SIZE.loader, 0, [8.4, 14.5, LEFT])) loader(b, col, 2.9);
      if (put(SIZE.belt, 0, [7.4, 43, LEFT])) belt(b, col, 2.7);
      haul(19.5, 5, 0.06, 4, s.seed, true);
      haul(14.6, 37.6, 0.1, 3, s.seed + 3);
      if (r(4) < 0.7) haul(24.6, -1.6, 0.05, 3, s.seed + 5, true);
    } else {
      if (put(SIZE.belt, 0, [6.4, 9.7, LEFT])) belt(b, col, 1.95);
      if (r(4) < 0.45 && put(SIZE.belt, 0, [6.2, 26.5, LEFT])) belt(b, col, 1.95);
      haul(13, 2, 0.07, 3 + (s.seed % 2), s.seed);
    }
  }
  // ---- equipment that waits beside the stand, and what marks the tips of the aircraft
  const X = q.pitch / 2 - 2.4;
  if (s.wall && r(10) < 0.75) {
    const n = 2 + Math.floor(r(11) * 4);
    for (let i = 0; i < n; i++) {
      const load = r(12 + i);
      if (!put(s.wide ? SIZE.dolly : SIZE.cart, 0.3, [X, i * 4 - 2, r(20 + i) * 0.1])) continue;
      if (s.wide) dolly(b, col, Math.floor(load * 5));
      else cart(b, col, Math.floor(load * 9));
    }
    if (!here) {
      if (put(SIZE.belt, 0.3, [X - 4.4, 0.5, 0.04])) belt(b, col, 2.2);
      if (put(SIZE.tug, 0.3, [X - 4.2, 8, -0.05])) tug(b, 28);
    }
  }
  if (here)
    for (const [x, z] of [
      [-half - 1.2, long * 0.66],
      [half + 1.2, long * 0.66],
      [1.4, -1.6],
      [half * 0.36, long * 0.31],
      [-half * 0.36, long * 0.31],
      [0, long + 1.5],
    ])
      if (put(SIZE.cone, 0.1, [x, z, 0])) cone(b, 0, 0);
}

/** Lines, letters and fields of one stand. */
function paint(g: Paint, s: Stand, room: Room) {
  const q = s.wide ? WIDE : NARROW,
    cos = Math.cos(s.hdg),
    sin = Math.sin(s.hdg),
    P = (x: number, z: number) => spot(s, x, z),
    Y = INK.yellow,
    R = LEAD,
    half = q.pitch / 2 - 1,
    back = q.long + 3;
  // where the nose wheel stops, for three sizes, and the line that leads there
  const stop = 5.1;
  if (s.lane < 300) {
    g.line(P(0, 2.4), P(0, s.lane - R), 0.24, Y);
    for (const [x, z, l] of s.ways) {
      const o = P(0, s.lane),
        e = Math.min(R, l);
      g.bend(P(0, s.lane - R), o, [o[0] + x * e, o[1] + z * e], 0.24, Y);
    }
    // its name in front of the turn
    const p = P(s.name.length * 1.3 + 2.4, s.lane - R - 3);
    g.text(s.name, p[0], p[1], sin, -cos, 3, 2.1, INK.black, Y);
  }
  for (const d of [0, 2.6, 5.4]) g.line(P(-1.6, stop + d), P(1.6, stop + d), 0.3, Y);
  g.line(P(-0.9, stop - 1.4), P(0.9, stop - 1.4), 0.3, INK.white);
  // red limits: nothing may stand between them while the aircraft moves
  g.path(
    [P(-half, back - 6), P(-half, 4), P(-half + 5, -2.6), P(half - 5, -2.6), P(half, 4), P(half, back - 6)],
    0.18,
    INK.red,
  );
  if (s.wall) {
    // where the wheels of a bridge roll on their way to the door
    for (const [post, door, rest] of bridges(s)) {
      const a = wheels(post, rest),
        e = wheels(post, door),
        l = hyp(e[0] - a[0], e[1] - a[1]),
        [ux, uz] = [(e[0] - a[0]) / l, (e[1] - a[1]) / l],
        Q = (t: number, w: number) => P(a[0] + ux * t - uz * w, a[1] + uz * t + ux * w),
        n = Math.round(l / 2.2);
      g.path([Q(-2, -2.5), Q(l + 2, -2.5), Q(l + 2, 2.5), Q(-2, 2.5), Q(-2, -2.5)], 0.14, INK.white);
      for (let i = 0; i <= n; i++) g.line(Q((l * i) / n - 1.3, -2.5), Q((l * i) / n + 1.3, 2.5), 0.16, INK.white);
    }
    // a box for equipment beside the stand, shorter where a bridge of the next one takes the room
    const u = q.pitch / 2 - 0.9,
      front = room.free([ground(s, [u - 1.6, 0, 0], [1.6, 1.6, 4.4, -0.4])], 0) ? -4.4 : -0.4;
    g.path([P(u - 3.2, 18), P(u - 3.2, front), P(u + 0.1, front)], 0.14, INK.white);
  }
}
/**
 * Edges of the aprons along taxiways, where the ground of the control tower begins: a line that is unbroken on the side of the stands and
 * broken on the other. Apron, first corner of the edge, and how far inside of it the line lies.
 */
const LIMITS: readonly (readonly [apron: number, corner: number, inside: P2])[] = [
  [0, 0, [0, 2.4]],
  [0, 1, [2.4, 0]],
  [0, 2, [0, -2.4]],
  [1, 3, [-2.4, 0]],
  [2, 0, [0, 2.4]],
  [3, 0, [0, 2.4]],
  [4, 0, [0, 2.4]],
];
const GRASS = (HUB_FIELD.lawns ?? []).map((p) => new Poly(p)),
  /** from the middle of the terminal to the edge of its apron along the taxiways, less the width of a line */
  EDGE = 712;
export function stands(cluster: Cluster, decals: FieldBuild['decals'], room = new Room()) {
  const groups = new Map<string, Stand[]>(),
    g = new Paint();
  room.keep(clear());
  for (const s of STANDS) room.take(fixed(s));
  traces(g);
  roads(g);
  lanes(g);
  for (const s of STANDS) {
    const l = groups.get(s.group);
    if (l) l.push(s);
    else groups.set(s.group, [s]);
    paint(g, s, room);
  }
  for (const l of groups.values()) {
    const mean = (k: 'x' | 'z') => Math.round((Math.min(...l.map((s) => s[k])) + Math.max(...l.map((s) => s[k]))) / 2);
    cluster(mean('x'), mean('z'), (c) => l.forEach((s) => furnish(c, s, room)));
  }
  for (const [i, k, inn] of LIMITS) {
    const p = HUB_FIELD.aprons[i].pts,
      [a, e] = [p[k], p[(k + 1) % p.length]].map((v) => [v[0] * 1000 + inn[0], v[1] * 1000 + inn[1]]);
    // none where grass takes the place of the apron
    for (const [p, q, what] of runs(a, e, (x, z) => +GRASS.some((l) => l.near(x, z, 3) && l.sd(x, z) > -3))) {
      if (what) continue;
      g.line(p, q, 0.15, INK.yellow);
      g.line([p[0] - Math.sign(inn[0]) * 0.32, p[1] - Math.sign(inn[1]) * 0.32], [q[0] - Math.sign(inn[0]) * 0.32, q[1] - Math.sign(inn[1]) * 0.32], 0.15, INK.yellow, 18); // prettier-ignore
    }
  }
  // two lines along the grass on the apron, except beside taxiways, that have their own, and beside a road
  for (const l of HUB_FIELD.lawns ?? []) {
    for (const d of [1.6, 1.92]) {
      const q = rim(l, d);
      for (let i = 1; i < q.length; i++) {
        const road = besideRoad(q[i - 1], q[i], 6);
        for (const [a, e, what] of runs(q[i - 1], q[i], (x, z) => +(Math.abs(z - HUB.z) < EDGE && !road(x, z))))
          if (what) g.line(a, e, 0.15, INK.yellow);
      }
    }
  }
  decals.push(...g.done());
}
