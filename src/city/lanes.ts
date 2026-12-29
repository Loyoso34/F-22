/** Private roads of the waterfront estates: carriageways, pavements that open where another road joins, turning places and lamps. */
import { hyp, lerp, smooth } from '../core/math';
import { LC } from '../render/lights';
import { hash01 } from '../world/noise';
import type { WorldShape } from '../world/shape';
import type { Build } from './buildings';
import { lampPost, strip } from './chunk';
import { TURN, hoods, walk } from './hoods';
import type { Lane } from './hoods';
import { CAR_LOC, ROW_LOC } from './lattice';
import { MAT } from './mesh';

/** A lane made ready for drawing. */
export interface Band {
  w: number;
  /** cross sections: x, z, normal to the right x and z, metres along the lane, height */
  p: number[][];
  /** what there is between a section and the next one: 1 carriageway, 2 pavement on the left, 4 pavement on the right */
  show: Uint8Array;
  /** turning places: x, z, direction in which the lane leaves */
  turns: number[][];
  /** x, z, direction of the arm */
  lamps: number[][];
}
/** The kerb: gap to the carriageway, width of the pavement and its height above the lane. */
const KERB = 0.1,
  PAVE = 1.6,
  STEP = 0.12;
/** Height of the surface at a point: just above the ground, and led up to the level of a main road beside it. */
function level(S: WorldShape, x: number, z: number): number {
  const y = S.at(x, z) + 0.14,
    n = S.roads;
  if (!n.near(x, z) || n.d > 12 || Math.abs(n.y - y) > 1.5) return y;
  return lerp(n.y - 0.04, y, smooth(0, 12, n.d));
}
function prepare(S: WorldShape, l: Lane): Band {
  const net = S.roads,
    f = walk(l.p, 2),
    n = f.length,
    len = f[n - 1][4],
    hw = l.w / 2,
    at = (s: number) => {
      const k = Math.min(n - 2, Math.max(0, Math.floor((s / len) * (n - 1)))),
        t = (s - f[k][4]) / Math.max(1e-6, f[k + 1][4] - f[k][4]),
        a = f[Math.max(0, k - 1)],
        b = f[Math.min(n - 1, k + 2)],
        d = hyp(b[0] - a[0], b[1] - a[1]) || 1;
      return [lerp(f[k][0], f[k + 1][0], t), lerp(f[k][1], f[k + 1][1], t), -(b[1] - a[1]) / d, (b[0] - a[0]) / d, s];
    },
    /** metres to the edge of a main road at this height */
    main = (x: number, z: number, y: number) => (net.near(x, z) && Math.abs(net.y - y) < 1.5 ? net.d : 1e9);
  // --- where cross sections are needed: at even distances, closer together beside main roads, and where something begins or ends
  const rim = Math.sqrt((TURN + KERB + PAVE) ** 2 - (hw + 0.9) ** 2),
    [e0, e1] = l.ends,
    from = e0 === 'turn' ? TURN - 0.5 : 0,
    to = e1 === 'turn' ? len - TURN + 0.5 : len,
    open = e0 === 'turn' ? rim : 0,
    close = e1 === 'turn' ? len - rim : e1 === 'street' ? len - (ROW_LOC - CAR_LOC) : len,
    marks = [from, to, open, close];
  if (e1 === 'street') marks.push(len - 12);
  const cuts = [...marks];
  f.forEach(([x, z, , , s], k) => {
    const d = net.near(x, z) ? net.d : 1e9;
    if (s < from || s > to || !(k % 8 === 0 || d < 8 || (d < 26 && k % 2 === 0))) return;
    if (marks.every((m) => Math.abs(m - s) > 0.7)) cuts.push(s);
  });
  cuts.sort((a, b) => a - b);
  const p = cuts
    .filter((s, k) => !k || s - cuts[k - 1] > 1e-3)
    .map((s) => {
      const q = at(s);
      let y = level(S, q[0], q[1]);
      if (e1 === 'street') y -= 0.11 * smooth(12, 0, len - s); // runs out level with the street
      if (s < TURN - 0.2 && e0 === 'turn') y -= 0.03;
      if (s > len - TURN + 0.2 && e1 === 'turn') y -= 0.03;
      return [...q, y];
    });
  const show = new Uint8Array(p.length - 1);
  for (let k = 0; k < show.length; k++) {
    const a = p[k],
      b = p[k + 1],
      under = (q: number[]) => net.deck(q[0], q[1], q[5] + 1.5) > q[5] - 1.5;
    if (!(under(a) && under(b))) show[k] |= 1;
    if (a[4] < open - 1e-3 || b[4] > close + 1e-3) continue;
    for (const s of [-1, 1]) {
      const o = s * (hw + KERB + PAVE / 2);
      if ([a, b].every((q) => main(q[0] + q[2] * o, q[1] + q[3] * o, q[5]) > 0.2)) show[k] |= s < 0 ? 2 : 4;
    }
  }
  const turns: number[][] = [];
  if (e0 === 'turn') turns.push([f[0][0], f[0][1], Math.atan2(f[1][1] - f[0][1], f[1][0] - f[0][0])]);
  if (e1 === 'turn')
    turns.push([f[n - 1][0], f[n - 1][1], Math.atan2(f[n - 2][1] - f[n - 1][1], f[n - 2][0] - f[n - 1][0])]);
  // --- lamps on the right, their arms over the carriageway, and one behind every turning place
  const lamps: number[][] = [];
  for (let s = open + 16; s < close - 8; s += 32) {
    const [x, z, nx, nz] = at(s),
      o = hw + 1.2;
    if (main(x + nx * o, z + nz * o, S.at(x, z)) > 2) lamps.push([x + nx * o, z + nz * o, Math.atan2(-nz, -nx)]);
  }
  for (const [x, z, a] of turns) lamps.push([x - Math.cos(a) * (TURN + 1.2), z - Math.sin(a) * (TURN + 1.2), a]);
  return { w: l.w, p, show, turns, lamps };
}
const cache = new WeakMap<WorldShape, Band[]>();
export function bands(S: WorldShape): Band[] {
  let o = cache.get(S);
  if (!o) cache.set(S, (o = hoods(S).flatMap((h) => h.lanes.map((l) => prepare(S, l)))));
  return o;
}

/** The lanes inside one square of the city. */
export function lanes(q: Build, S: WorldShape, x0: number, z0: number, size: number, cx: number, cz: number) {
  const { b } = q,
    near = q.lod === 0,
    inside = (x: number, z: number) => x >= x0 && x < x0 + size && z >= z0 && z < z0 + size;
  b.frame(0, 0, 0);
  for (const l of bands(S)) {
    const { p } = l,
      hw = l.w / 2;
    for (let k = 0; k < l.show.length; k++) {
      const a = p[k],
        c = p[k + 1],
        on = l.show[k];
      if (!on || !inside((a[0] + c[0]) / 2, (a[1] + c[1]) / 2)) continue;
      const P = (o: number[], s: number, up: number) => [o[0] - cx + o[2] * s, o[5] + up, o[1] - cz + o[3] * s];
      if (on & 1) {
        b.use(MAT.ROAD, 40, 7, 32);
        strip(b, P(a, -hw, 0), P(a, hw, 0), P(c, hw, 0), P(c, -hw, 0), l.w, a[4], c[4]);
      }
      b.use(MAT.SLAB, 39, 3);
      for (const s of [-1, 1]) {
        if (!(on & (s < 0 ? 2 : 4))) continue;
        const i = s * (hw + KERB),
          o = s * (hw + KERB + PAVE),
          A = [P(a, i, STEP), P(a, o, STEP), P(c, o, STEP), P(c, i, STEP)];
        b.always(() => {
          if (s > 0) strip(b, A[0], A[1], A[2], A[3], PAVE, a[4], c[4]);
          else strip(b, A[1], A[0], A[3], A[2], PAVE, a[4], c[4]);
        });
        if (!near) continue;
        // kerb towards the lane, and the edge of the slab towards the gardens
        const L = [P(a, s * hw, 0), P(c, s * hw, 0)],
          G = [P(a, o, -0.3), P(c, o, -0.3)];
        b.more(() => {
          if (s > 0) {
            b.quad(L[1], L[0], A[0], A[3]);
            b.quad(G[0], G[1], A[2], A[1]);
          } else {
            b.quad(L[0], L[1], A[3], A[0]);
            b.quad(G[1], G[0], A[1], A[2]);
          }
        });
      }
    }
    for (const [x, z, a] of l.turns) if (inside(x, z)) b.always(() => turning(q, S, x, z, a, hw, cx, cz));
    for (const [x, z, a] of l.lamps)
      if (inside(x, z)) {
        lampPost(q, x, z, S.at(x, z), a, 5.5, 650, cx, cz);
        b.frame(0, 0, 0);
      }
  }
}
const WINDOW = [1, 0.72, 0.42] as const,
  POOL = [0.07, 0.73, 1] as const;
/**
 * What is seen of the estates by night from so far away that neither lanes nor villas are drawn: the same street lamps,
 * and on most lots one light for windows and garden and one for the pool.
 */
export function estateLights(q: Build, S: WorldShape, x0: number, z0: number, size: number, cx: number, cz: number) {
  const inside = (x: number, z: number) => x >= x0 && x < x0 + size && z >= z0 && z < z0 + size;
  for (const l of bands(S))
    for (const [x, z, a] of l.lamps) if (inside(x, z)) lampPost(q, x, z, S.at(x, z), a, 5.5, 650, cx, cz);
  for (const h of hoods(S))
    for (const l of h.lots) {
      if (!inside(l.x, l.z)) continue;
      const y = S.at(l.x, l.z),
        c = Math.cos(l.hdg),
        s = Math.sin(l.hdg),
        // `u` along the lane, `v` away from it, in shares of the lot
        put = (u: number, v: number, up: number, col: readonly [number, number, number], cd: number) =>
          q.lights.add(l.x - cx + c * u * l.w - s * v * l.d, y + up, l.z - cz + s * u * l.w + c * v * l.d, col, cd),
        [a, b, e, f] = [8, 9, 10, 11].map((k) => hash01(l.seed, k, 9));
      if (a < 0.85) put((b - 0.5) * 0.6, 0.2 + 0.4 * e, 3, e < 0.6 ? WINDOW : LC.white, 80 + 620 * f * f);
      if (e < 0.55) put((f - 0.5) * 0.3, 0.66 + 0.16 * b, 0.5, POOL, 80 + 320 * a * a);
    }
}
/** A round turning place; `a` is the direction in which the lane, `hw` wide on each side, leaves it. */
function turning(q: Build, S: WorldShape, x: number, z: number, a: number, hw: number, cx: number, cz: number) {
  const { b } = q,
    N = 24,
    R = TURN,
    at = (r: number, t: number, up: number) => {
      const c = Math.cos(t),
        s = Math.sin(t);
      return [x + r * c - cx, level(S, x + Math.min(r, R) * c, z + Math.min(r, R) * s) + up, z + r * s - cz];
    };
  b.use(MAT.ROAD, 40, 7, 32);
  const m = b.v(x - cx, level(S, x, z), z - cz, 0, 1, 0, 0, 0);
  for (let i = 0; i <= N; i++) {
    const t = (i / N) * 2 * Math.PI,
      p = at(R, t, 0);
    b.v(p[0], p[1], p[2], 0, 1, 0, R * Math.cos(t), R * Math.sin(t));
  }
  for (let i = 0; i < N; i++) b.tri(m, m + i + 2, m + i + 1);
  // the pavement goes round from one side of the lane to the other
  const gap = Math.asin((hw + KERB) / (R + KERB));
  b.use(MAT.SLAB, 39, 3);
  for (let i = 0; i < N; i++) {
    const t = [0, 1].map((k) => a + gap + ((2 * Math.PI - 2 * gap) * (i + k)) / N),
      [I0, I1] = t.map((v) => at(R + KERB, v, STEP)),
      [O0, O1] = t.map((v) => at(R + KERB + PAVE, v, STEP));
    strip(b, I0, O0, O1, I1, PAVE, i * 2.6, i * 2.6 + 2.6);
    if (q.lod !== 0) continue;
    const [L0, L1] = t.map((v) => at(R, v, 0)),
      [G0, G1] = t.map((v) => at(R + KERB + PAVE, v, -0.3));
    b.more(() => {
      b.quad(L0, L1, I1, I0);
      b.quad(G1, G0, O0, O1);
    });
  }
}
