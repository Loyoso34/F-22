/**
 * Golf courses. Hole follows hole with a short walk between green and next tee, mostly side by side, each with its own
 * bend. The painter draws them into the ground, the trees keep off them, and the club house stands by the street.
 */
import { DISTRICTS } from '../world/design';
import { hash01 } from '../world/noise';
import { Poly } from '../world/shape';
import type { WorldShape } from '../world/shape';
import { clamp, hyp, smooth } from '../core/math';
import { corridor } from './corridor';
import { K, gridAt, inStreet, toGrid } from './lattice';
import type { BlockMap } from './lattice';

const N = 8;
export interface Hole {
  /** middle line from tee to green: x and z in turn, N + 1 points */
  line: number[];
  len: number;
  /** half width of the fairway */
  w: number;
  /** direction of play at the tee and at the green */
  a0: number;
  a1: number;
  /** half axes of the green */
  g: [number, number];
  /** bunkers: x, z, radius in turn */
  sand: number[];
  /** side of the path for the carts */
  side: number;
  box: [number, number, number, number];
}
interface Route {
  holes: Hole[];
  /** the club house: position and the way its front faces */
  club: { x: number; z: number; a: number } | null;
}
/** One course. It is laid out when somebody first comes near it. */
export class Course {
  private r?: Route;
  constructor(
    readonly p: Poly,
    private readonly make: (p: Poly) => Route,
  ) {}
  get route(): Route {
    return (this.r ??= this.make(this.p));
  }
}
/** Room between the club house and the nearest hole, and what the painter and the trees leave to it. */
export const CLUB_R = 74;

const cache = new WeakMap<WorldShape, Course[]>(),
  W = [0, 0];
/** Lengths of the holes in the order of play, metres. */
const PLAN = [365, 170, 410, 345, 490, 385, 155, 425, 375, 395, 505, 185, 350, 405, 160, 430, 370, 480];

export function courses(S: WorldShape, map: BlockMap): Course[] {
  let o = cache.get(S);
  if (!o) {
    o = DISTRICTS.filter((d) => d.kind === 'golf').map(
      (d, n) => new Course(new Poly(d.pts), (p) => route(S, map, p, 700 + n)),
    );
    cache.set(S, o);
  }
  return o;
}

function route(S: WorldShape, map: BlockMap, p: Poly, seed: number): Route {
  const firm = (x: number, z: number) => S.at(x, z) > 1.1 && !S.inland;
  // grass that belongs to the course, metres away from the nearest street
  const turf = (x: number, z: number, m: number) => {
    if (p.sd(x, z) < m) return false;
    const g = gridAt(x, z);
    if (!g) return false;
    toGrid(g, x, z, W);
    const i = Math.floor(W[0] / g.cu),
      j = Math.floor(W[1] / g.cv),
      k = map.index(g, i, j);
    return (
      k >= 0 &&
      map.d[k] === K.GOLF &&
      !inStreet(g, i, j, W[0] - i * g.cu, W[1] - j * g.cv, map.d[k + 1], m * 0.6) &&
      corridor(x, z, 60) > m * 0.8
    );
  };
  // the club house: near the edge, with firm ground all around
  let club: Route['club'] = null,
    c0 = 1e9;
  for (let k = 0; k < 160; k++) {
    const x = p.x0 + hash01(k, 1, seed) * (p.x1 - p.x0),
      z = p.z0 + hash01(k, 2, seed) * (p.z1 - p.z0),
      d = p.sd(x, z),
      cost = Math.abs(d - 72) + 25 * hash01(k, 3, seed);
    if (cost > c0 || d < 58) continue;
    let ok = true;
    for (let q = 0; q < 12 && ok; q++) {
      const r = q % 2 ? 48 : 30,
        X = x + Math.cos(q * 0.5236) * r,
        Z = z + Math.sin(q * 0.5236) * r;
      ok = turf(X, Z, 8) && firm(X, Z);
    }
    if (!ok) continue;
    c0 = cost;
    const e = 6;
    club = { x, z, a: Math.atan2(p.sd(x - e, z) - p.sd(x + e, z), p.sd(x, z + e) - p.sd(x, z - e)) };
  }
  const holes: Hole[] = [],
    count = Math.min(36, Math.round(((p.x1 - p.x0) * (p.z1 - p.z0)) / 75000));
  /** Clearance of a point from everything laid out so far, and the direction of the nearest hole. */
  const near = { d: 1e9, a: 0 };
  /** The tee may lie closer to the hole just played than any other two do. */
  const clear = (x: number, z: number, tee: boolean) => {
    near.d = club ? hyp(x - club.x, z - club.z) - CLUB_R + 40 : 1e9;
    for (let h = 0; h < holes.length; h++) {
      const o = holes[h];
      if (x < o.box[0] - 90 || x > o.box[2] + 90 || z < o.box[1] - 90 || z > o.box[3] + 90) continue;
      const f = foot(o, x, z);
      if (tee && h === holes.length - 1) f.d += 30;
      if (f.d < near.d) {
        near.d = f.d;
        near.a = f.a;
      }
    }
    return near.d;
  };
  let from = club ? [club.x, club.z] : [(p.x0 + p.x1) / 2, (p.z0 + p.z1) / 2],
    fails = 0;
  for (let n = 0; holes.length < count && fails < 5; n++) {
    let best: Hole | null = null,
      top = -1e9;
    for (let t = 0, found = 0; t < 420 && found < 12; t++) {
      const R = (k: number) => hash01(t, n * 40 + k, seed),
        far = fails ? 1 + 5 * fails * R(9) : 1,
        w0 = R(0) * 2 * Math.PI,
        r0 = (holes.length ? 42 + 60 * R(1) : CLUB_R + 10 + 50 * R(1)) * far,
        x = from[0] + Math.cos(w0) * r0,
        z = from[1] + Math.sin(w0) * r0;
      if (!turf(x, z, 32) || clear(x, z, true) < 66) continue;
      const a = R(2) * 2 * Math.PI,
        len = PLAN[n % 18] * (0.9 + 0.2 * R(3)) * (t > 260 ? 0.62 : 1),
        bend = (R(4) - 0.5) * (len > 220 ? 0.75 : 0.15),
        line = [x, z];
      let room = 1e9,
        along = 0,
        ok = true;
      for (let k = 1; k <= N && ok; k++) {
        // the line turns most in the middle, where the first stroke lands
        const u = (k - 0.5) / N,
          h = a + bend * smooth(0.2, 0.8, u),
          X = line[2 * k - 2] + (Math.sin(h) * len) / N,
          Z = line[2 * k - 1] - (Math.cos(h) * len) / N;
        line.push(X, Z);
        ok = p.sd(X, Z) > 36 && clear(X, Z, k < 3) > (k === N ? 62 : 66) && turf(X, Z, 36);
        room = Math.min(room, near.d);
        if (near.d < 110) along += Math.abs(Math.cos(near.a - h)) ** 4;
        else if (p.sd(X, Z) < 80) along += 0.7;
      }
      if (!ok) continue;
      const score = along * 1.4 - Math.abs(room - 74) * 0.02 - r0 * 0.004 + R(5) * 1.5;
      for (let k = 0; k <= N && ok && score > top; k++) ok = firm(line[2 * k], line[2 * k + 1]);
      if (ok) found++;
      if (ok && score > top) {
        top = score;
        best = finish(line, a, a + bend, len, (k) => hash01(k, n * 40 + 77, seed + 50));
      }
    }
    if (!best) {
      fails++;
      continue;
    }
    fails = 0;
    holes.push(best);
    from = [best.line[2 * N], best.line[2 * N + 1]];
  }
  return { holes, club };
}
function finish(line: number[], a0: number, a1: number, len: number, R: (k: number) => number): Hole {
  const X = line[2 * N],
    Z = line[2 * N + 1],
    g: [number, number] = [13 + 4 * R(0), 9.5 + 3 * R(1)],
    sand: number[] = [];
  // two to four bunkers around the green, open towards the player, and some where long strokes come down
  const m = 2 + Math.floor(R(2) * 3);
  for (let k = 0; k < m; k++) {
    const q = a1 + Math.PI * (0.32 + (1.36 * (k + 0.3 + 0.4 * R(3 + k))) / m),
      r = 21 + 5 * R(10 + k);
    sand.push(X - Math.sin(q) * r, Z + Math.cos(q) * r, 4.2 + 3 * R(20 + k));
  }
  const w = 13.5 + 4 * R(30);
  if (len > 300)
    for (let k = 0; k < 1 + Math.floor(R(31) * 3); k++) {
      const i = Math.min(N - 1, Math.floor(((205 + 60 * R(32 + k)) / len) * N)),
        ex = line[2 * i + 2] - line[2 * i],
        ez = line[2 * i + 3] - line[2 * i + 1],
        l = hyp(ex, ez) || 1,
        s = (R(36 + k) < 0.5 ? -1 : 1) * (w + 2);
      sand.push(
        line[2 * i] - (ez / l) * s + ex * R(40 + k),
        line[2 * i + 1] + (ex / l) * s + ez * R(40 + k),
        5 + 3 * R(44 + k),
      );
    }
  const xs = line.filter((_, i) => !(i & 1)),
    zs = line.filter((_, i) => i & 1);
  return {
    line,
    len,
    w,
    a0,
    a1,
    g,
    sand,
    side: R(50) < 0.5 ? -1 : 1,
    box: [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)],
  };
}

const F = { d: 0, s: 0, side: 0, a: 0 };
/** Where a point lies beside a hole: distance from its middle line, metres played so far, metres to the right of the line, direction of play. */
export function foot(h: Hole, x: number, z: number) {
  const L = h.line;
  F.d = 1e9;
  for (let i = 0; i < N; i++) {
    const ax = L[2 * i],
      az = L[2 * i + 1],
      ex = L[2 * i + 2] - ax,
      ez = L[2 * i + 3] - az,
      px = x - ax,
      pz = z - az,
      l = ex * ex + ez * ez,
      t = clamp((px * ex + pz * ez) / l, 0, 1),
      d = hyp(px - ex * t, pz - ez * t);
    if (d < F.d) {
      F.d = d;
      F.s = ((i + t) / N) * h.len;
      F.side = (ex * pz - ez * px) / Math.sqrt(l);
      F.a = Math.atan2(ex, -ez);
    }
  }
  return F;
}
/** Share of the ground under trees on a course: woods as in parks, and rows between fairways that lie side by side. */
export const golfWood = (grove: number, free: number) => smooth(0.02, 0.18, grove + 0.13 * smooth(60, 20, free));
/** Distance from everything that has to stay open on the courses near a point: fairways, greens, tees and the club house. */
export function openGround(list: Course[], x: number, z: number): number {
  let d = 1e9;
  for (const c of list) {
    if (!c.p.near(x, z, 0)) continue;
    const { holes, club } = c.route;
    if (club) d = Math.min(d, hyp(x - club.x, z - club.z) - 58);
    for (const h of holes)
      if (x > h.box[0] - 60 && x < h.box[2] + 60 && z > h.box[1] - 60 && z < h.box[3] + 60)
        d = Math.min(d, foot(h, x, z).d - h.w);
  }
  return d;
}
