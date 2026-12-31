/** The stands of Meridian International: what is painted on the ground, the aircraft, the bridges to them and everything that serves them. */
import { hyp } from '../../core/math';
import { MAT } from '../../city/mesh';
import { airliner } from '../../city/parts';
import { HUB_FIELD } from '../../world/hub';
import { hash01 } from '../../world/noise';
import type { FieldBuild } from '../build';
import type { Cluster, Ctx } from '../kit';
import { bridge } from './bridge';
import { belt, bus, cart, catering, cone, dispenser, dolly, loader, power, pushback, steps, train, tug } from './gear';
import { INK, Paint } from './paint';
import { CONCOURSES, NARROW, NOSE, ROADS, STANDS, WIDE } from './plan';
import type { Stand } from './plan';
import { letters } from './shapes';

type P2 = readonly number[];
/** tails of the airlines that call here, and the colours of the two firms that handle them */
const TAILS = [25, 24, 45, 27, 26, 13, 52, 19, 41],
  HANDLER = [27, 25];

function furnish(c: Ctx, s: Stand) {
  const { b } = c,
    q = s.wide ? WIDE : NARROW,
    cos = Math.cos(s.hdg),
    sin = Math.sin(s.hdg),
    /** x metres to the right of the nose, z metres behind it, turned to the right by `turn` */
    at = (x: number, z: number, turn = 0) => {
      const X = s.x + x * cos - z * sin,
        Z = s.z + x * sin + z * cos;
      b.frame(X - c.ox, 0, Z - c.oz, s.hdg + turn);
      return [X, Z];
    },
    r = (k: number) => hash01(s.seed, k, 517),
    col = HANDLER[r(1) < 0.6 ? 0 : 1],
    LEFT = -Math.PI / 2,
    here = s.plane >= 0,
    k = q.k,
    sill = s.wide ? 5 : 3.35;
  if (here) {
    const p = at(0, 0.45 * q.long);
    airliner(b, p[0] - c.ox, 0.02, p[1] - c.oz, s.hdg, k, TAILS[s.plane], r(2) < 0.85 ? 0 : 1);
    c.S.push({ x: p[0], z: p[1], hw: 3 * k, hd: q.long / 2, hdg: s.hdg, y0: c.y, y1: c.y + 6.5 * k });
    const w = at(0, 0.52 * q.long);
    c.S.push({ x: w[0], z: w[1], hw: q.half, hd: 4 * k, hdg: s.hdg, y0: c.y + 1, y1: c.y + 5.5 * k });
  }
  if (s.wall) {
    if (s.wide) {
      const door = (z: number): [number, number] => (here ? [-3.15, z] : [-13, z - 6]);
      bridge(c, at, [-24, -7.5], door(5.5), sill, -s.wall, s.name + 'A', col, s.seed);
      bridge(c, at, [-31, -3], here ? [-3.15, 17] : [-20, 13], sill, -s.wall, s.name + 'B', col, s.seed + 7);
    } else bridge(c, at, [-19, -8], here ? [-1.95, 5.2] : [-9.5, 0.5], sill, -s.wall, s.name, col, s.seed);
    // number and docking guidance on the wall, seen from the cockpit
    at(0, -s.wall);
    b.use(MAT.GLOSS, 30, 5);
    b.box(0, 0.35, 3, 0.5, 8.1, 10.4, true, true);
    b.more(() => {
      b.use(MAT.METAL, 28, 5, 210);
      letters(b, s.name, 1.1, (x, u) => [x, 9.65 + u, 0.62], 0.15);
      b.use(MAT.METAL, 27, 5, here ? 90 : 210);
      letters(b, here ? 'STOP' : s.wide ? 'CAT E' : 'CAT C', 0.62, (x, u) => [x, 8.6 + u, 0.62], 0.15);
    });
  }
  // ---- the turnaround: what is there depends on how far it has come
  const stage = here ? r(3) : -1;
  if (here) {
    for (const [x, z] of [
      [-q.half - 1.2, q.long * 0.66],
      [q.half + 1.2, q.long * 0.66],
      [1.4, -1.6],
      [q.half * 0.36, q.long * 0.31],
      [-q.half * 0.36, q.long * 0.31],
      [0, q.long + 1.5],
    ]) {
      at(x, z);
      cone(b, 0, 0);
    }
    if (stage < 0.8) {
      // baggage and freight go in on the right
      if (s.wide) {
        at(8.4, 14.5, LEFT);
        loader(b, col, 2.9);
        train(b, at, 19.5, 6, 0.1, 4, col, s.seed, true);
        at(7.4, 43, LEFT);
        belt(b, col, 2.7);
        train(b, at, 13.5, 38, 0.35, 3, col, s.seed + 3);
        if (r(4) < 0.7) train(b, at, 25, -2, 0.05, 3, col, s.seed + 5, true);
      } else {
        at(6.4, 9.7, LEFT);
        belt(b, col, 1.95);
        train(b, at, 12.4, 2, 0.12, 3 + (s.seed % 2), col, s.seed);
        if (r(4) < 0.45) {
          at(6.2, 26.5, LEFT);
          belt(b, col, 1.95);
        }
      }
      // fuel under the right wing
      if (r(5) < 0.65) {
        at(q.half * 0.62, q.long * (s.wide ? 0.64 : 0.7), 0.2);
        dispenser(b, [24, 45, 26][s.seed % 3]);
      }
      if (r(6) < 0.6) {
        at((s.wide ? 3.2 : 2) + 4.1, s.wide ? 6.6 : 31.5, LEFT);
        catering(b, [24, 26, 25][(s.seed >> 1) % 3], sill);
      }
    }
    if (stage > 0.7) {
      at(0, -5.2, Math.PI);
      pushback(b, 60, 5.6);
    } else {
      at(4.2, -3.4, Math.PI * 0.9);
      power(b, col);
      if (r(8) < 0.5) {
        at(9.5, -5.4, LEFT);
        pushback(b, 60);
      }
    }
  }
  if (!s.wall && here) {
    // away from the buildings passengers come by bus and climb steps
    at(-1.98 - 2.35, 5.2, Math.PI / 2);
    steps(b, col, sill);
    at(-1.98 - 2.35, 31.4, Math.PI / 2);
    steps(b, col, sill);
    if (r(9) < 0.8) {
      at(-16, 5, 0.06);
      bus(b, col);
    }
  }
  // ---- equipment that waits beside the stand
  const X = q.pitch / 2 - 2.4;
  if (s.wall && r(10) < 0.75) {
    const n = 2 + Math.floor(r(11) * 4);
    for (let i = 0; i < n; i++) {
      at(X, i * 4 - 2, r(20 + i) * 0.1);
      if (s.wide) dolly(b, col, Math.floor(r(12 + i) * 5));
      else cart(b, col, Math.floor(r(12 + i) * 9));
    }
    if (!here) {
      at(X - 4.4, 0, 0.04);
      belt(b, col, 2.2);
      at(X - 4.2, 8, -0.05);
      tug(b, 28);
    }
  }
}

/** Lines, letters and fields of one stand. */
function paint(g: Paint, s: Stand) {
  const q = s.wide ? WIDE : NARROW,
    cos = Math.cos(s.hdg),
    sin = Math.sin(s.hdg),
    P = (x: number, z: number): P2 => [s.x + x * cos - z * sin, s.z + x * sin + z * cos],
    Y = INK.yellow,
    R = 34,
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
    // where the wheels of the bridge roll
    const [x, z] = s.wide ? [-14, 2] : [-10.5, 0.5];
    for (let i = -3; i <= 3; i++) g.line(P(x + i * 1.6 - 1.8, z + 3), P(x + i * 1.6 + 1.8, z - 2.4), 0.16, INK.white);
    g.path([P(x - 7, z + 3), P(x + 7, z + 3), P(x + 7, z - 2.4), P(x - 7, z - 2.4), P(x - 7, z + 3)], 0.14, INK.white);
    // a box for equipment beside the stand
    const u = q.pitch / 2 - 0.9;
    g.path([P(u - 3.2, 18), P(u - 3.2, -4.4), P(u + 0.1, -4.4)], 0.14, INK.white);
  }
}
/** White edges and a broken middle line. */
function road(g: Paint, a: P2, e: P2, w = 7) {
  const l = hyp(e[0] - a[0], e[1] - a[1]),
    nx = (-(e[1] - a[1]) / l) * (w / 2),
    nz = ((e[0] - a[0]) / l) * (w / 2);
  for (const s of [-1, 1]) g.line([a[0] + nx * s, a[1] + nz * s], [e[0] + nx * s, e[1] + nz * s], 0.16, INK.white);
  g.line(a, e, 0.14, INK.white, 60);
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
export function stands(cluster: Cluster, decals: FieldBuild['decals']) {
  const groups = new Map<string, Stand[]>(),
    g = new Paint();
  for (const s of STANDS) {
    const l = groups.get(s.group);
    if (l) l.push(s);
    else groups.set(s.group, [s]);
    paint(g, s);
  }
  for (const l of groups.values()) {
    const mean = (k: 'x' | 'z') => Math.round((Math.min(...l.map((s) => s[k])) + Math.max(...l.map((s) => s[k]))) / 2);
    cluster(mean('x'), mean('z'), (c) => l.forEach((s) => furnish(c, s)));
  }
  // the road along the heads of the stands at every concourse, and those between the rows of the others
  for (const k of CONCOURSES)
    for (const e of [-1, 1]) {
      const own = k.gates.filter((v) => v[0] === e);
      if (!own.length) continue;
      const d = e * (k.half + NOSE / 2 - 1.6),
        P = (t: number): P2 => [
          k.x + Math.sin(k.hdg) * t + Math.cos(k.hdg) * d,
          k.z - Math.cos(k.hdg) * t + Math.sin(k.hdg) * d,
        ];
      road(g, P(0), P(Math.min(k.len, own[own.length - 1][1] + 30)));
    }
  for (const [a, e] of ROADS) road(g, a, e);
  for (const [i, k, inn] of LIMITS) {
    const p = HUB_FIELD.aprons[i].pts,
      [a, e] = [p[k], p[(k + 1) % p.length]].map((v) => [v[0] * 1000 + inn[0], v[1] * 1000 + inn[1]]);
    g.line(a, e, 0.15, INK.yellow);
    g.line([a[0] - Math.sign(inn[0]) * 0.32, a[1] - Math.sign(inn[1]) * 0.32], [e[0] - Math.sign(inn[0]) * 0.32, e[1] - Math.sign(inn[1]) * 0.32], 0.15, INK.yellow, 18); // prettier-ignore
  }
  decals.push(...g.done());
}
