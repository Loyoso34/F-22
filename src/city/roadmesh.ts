/** Geometry of main roads: decks, barriers, columns, tunnels, lamps, and the big bridges. Runs in workers. */
import { LC, LM, LightList } from '../render/lights';
import type { WorldShape } from '../world/shape';
import { SEC, STEP, hung } from '../world/roads';
import type { Bridge, Path } from '../world/roads';
import { strip } from './chunk';
import { CLS, SLOT_LEN, Slots } from './slots';
import { MAT, MeshBuf, baseFor } from './mesh';
import type { MeshData } from './mesh';
import { hyp } from '../core/math';

export interface RoadOut {
  m: MeshData | null;
  lights: Float32Array;
  wires: Float32Array;
  solids: Float32Array;
  cars: Float32Array;
  /** see `WorldShape.inlandOnly` */
  dry?: boolean;
}
/** Positions of the towers as fractions of the bridge length. */
export const TOWERS = { suspension: [0.27, 0.73], cable: [0.3, 0.7] } as const;

/** Metres per unit of the positions in several stretches of road that share a mesh. */
export const LONG_K = 8;
/** One streamed stretch of road, or `count` of them in one mesh, relative to its middle sample. */
export function buildRoad(S: WorldShape, id: number, sec: number, lod: number, count = 1): RoadOut {
  const p = S.roads.paths[id],
    i0 = sec * SEC,
    i1 = Math.min(p.n - 1, i0 + SEC * count),
    c = Math.min(p.n - 1, i0 + (SEC * count) / 2),
    cx = p.x[c],
    cz = p.z[c],
    b = new MeshBuf(count > 1 ? LONG_K : 1),
    lights = new LightList(),
    st = [1, 2, 4][lod],
    h = p.w / 2,
    dual = p.lanes >= 4 && p.kind !== 'loop',
    e = 0.4;
  b.base = baseFor(p.y[c]);
  const P = (i: number, o: number, dy: number) => [p.x[i] + p.rx[i] * o - cx, p.y[i] + dy, p.z[i] + p.rz[i] * o - cz],
    rib = (i: number, j: number, A: number[], B: number[]) =>
      b.quad(P(i, A[0], A[1]), P(i, B[0], B[1]), P(j, B[0], B[1]), P(j, A[0], A[1]));
  /** The shares of a stretch along which the barrier on one side stands: all of it, unless something joins the road there. */
  const stands = (i: number, j: number, side: number) => {
      let o: number[][] = [[0, 1]];
      const a = p.s[i],
        l = p.s[j] - a;
      for (const [s0, s1, q] of p.gaps)
        if (q === side && s1 > a && s0 < a + l)
          o = o
            .flatMap(([u, v]) => [
              [u, Math.min(v, (s0 - a) / l)],
              [Math.max(u, (s1 - a) / l), v],
            ])
            .filter(([u, v]) => v - u > 1e-3);
      return o;
    },
    at = (i: number, j: number, t: number, q: number[]) => {
      const a = P(i, q[0], q[1]),
        c = P(j, q[0], q[1]);
      return [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t, a[2] + (c[2] - a[2]) * t];
    },
    /** like `rib`, along a part of the stretch */
    part = (i: number, j: number, [u, v]: number[], A: number[], B: number[]) =>
      b.quad(at(i, j, u, A), at(i, j, u, B), at(i, j, v, B), at(i, j, v, A));
  const road = (i: number, j: number, a: number, w: number, ext: number, up: boolean) => {
    b.use(MAT.ROAD, p.kind === 'rural' ? 40 : 3, id * 7, ext | (up ? 0 : 64));
    strip(b, P(i, a, 0), P(i, a + w, 0), P(j, a + w, 0), P(j, a, 0), w, p.s[i], p.s[j]);
  };
  for (let i = i0; i < i1; i += st) {
    let j = Math.min(i1, i + st);
    const up = p.mode[i] === 1;
    if (p.deep[i] && p.deep[j]) continue;
    if (lod === 2 && !up) continue;
    while (p.deep[i] && p.deep[i + 1]) i++;
    while (p.deep[j] && p.deep[j - 1]) j--; // a coarse step may reach into a tunnel
    b.frame(0, 0, 0);
    // carriageways
    if (dual) {
      const n = p.lanes / 2,
        w = n * 3.5 + 2,
        in0 = 0.35,
        rest = h - e - in0 - w;
      road(i, j, -in0 - w, w, n, up);
      road(i, j, in0, w, n, up);
      if (rest > 0.1) {
        road(i, j, -h + e, rest, 32, up);
        road(i, j, in0 + w, rest, 32, up);
      }
    } else {
      const n = p.kind === 'ramp' ? 1 : p.kind === 'loop' ? p.lanes : 2,
        w = n * 3.5 + 2,
        side = h - (up ? e : 0) - w / 2;
      road(i, j, -w / 2, w, n | (n === 2 && p.kind !== 'loop' ? 16 : 0), up);
      if (side > 0.1 && lod < 2) {
        road(i, j, -w / 2 - side, side, 32, up);
        road(i, j, w / 2, side, 32, up);
      }
    }
    b.use(MAT.CONCRETE, 1, id);
    if (up) {
      const T = hung(p, i) ? 3.2 : p.w > 20 ? 1.9 : 1.6,
        k = hung(p, i) ? 0.72 : 0.55,
        under: [number[], number[]][] = [
          [
            [h, -0.5],
            [h * k, -T],
          ],
          [
            [h * k, -T],
            [-h * k, -T],
          ],
          [
            [-h * k, -T],
            [-h, -0.5],
          ],
        ];
      if (lod === 2) {
        rib(i, j, [h, 0.95], [h, -T]);
        rib(i, j, [h, -T], [-h, -T]);
        rib(i, j, [-h, -T], [-h, 0.95]);
      } else {
        for (const [A, B] of under) rib(i, j, A, B);
        for (const s of [1, -1]) {
          const runs = stands(i, j, s),
            whole = runs.length === 1 && runs[0][1] - runs[0][0] === 1,
            face = (t: number[], a: number, ya: number, c: number, yc: number) =>
              s > 0 ? part(i, j, t, [a, ya], [c, yc]) : part(i, j, t, [-c, yc], [-a, ya]);
          face([0, 1], h, whole ? 0.95 : 0, h, -0.5);
          for (const t of runs) {
            face(t, h - e, 0, h - e, 0.95);
            face(t, h - e, 0.95, h, 0.95);
            if (whole) continue;
            face(t, h, 0.95, h, 0);
            // the ends beside the opening
            for (const c of [0, 1]) {
              if (t[c] === c) continue;
              const x = s > 0 ? h - e : -h,
                q = [
                  [x, 0],
                  [x + e, 0],
                  [x + e, 0.95],
                  [x, 0.95],
                ].map((v) => at(i, j, t[c], v));
              if (c) b.quad(q[1], q[0], q[3], q[2]);
              else b.quad(q[0], q[1], q[2], q[3]);
            }
          }
        }
      }
    } else if (p.kind !== 'rural') {
      rib(i, j, [h, 0], [h, -2.4]);
      rib(i, j, [-h, -2.4], [-h, 0]);
      if (lod === 0) {
        b.use(MAT.STEEL, 1, id);
        for (const s of [-1, 1])
          for (const t of stands(i, j, s)) {
            part(i, j, t, [s * h, 0.45], [s * h, 0.78]);
            part(i, j, t, [s * h, 0.78], [s * h, 0.45]);
          }
      }
    }
    if (dual && lod < 2) {
      b.use(MAT.CONCRETE, 1, id);
      rib(i, j, [-0.3, 0], [-0.12, 0.9]);
      rib(i, j, [-0.12, 0.9], [0.12, 0.9]);
      rib(i, j, [0.12, 0.9], [0.3, 0]);
    }
    for (let q = i; q < j; q++) {
      if (p.mode[q] === 1 && q % 2 === 0 && lod < 2 && !hung(p, q)) column(b, p, q, cx, cz, lod);
      if (p.kind === 'rural' || lod === 2) continue;
      if (lit(p, q)) lamp(b, lights, p, q, cx, cz, lod);
      if (lod === 0 && p.kind === 'freeway' && q % 76 === 38) gantry(b, p, q, cx, cz, (q / 76) & 1 ? 1 : -1);
    }
  }
  for (let i = Math.max(1, i0); i < i1; i++)
    if (p.mode[i] === 2) for (const d of [1, -1]) if (p.mode[i - d] !== 2) portal(b, lights, p, i, d, cx, cz, lod);
  const cars = new Slots();
  if (lod < 2) laneSlots(cars, p, p.s[i0], i1 === p.n - 1 ? p.len : p.s[i1], cx, cz);
  let [x0, x1, z0, z1, high] = [1e9, -1e9, 1e9, -1e9, 0];
  for (let i = i0; i <= i1; i++) {
    x0 = Math.min(x0, p.x[i]);
    x1 = Math.max(x1, p.x[i]);
    z0 = Math.min(z0, p.z[i]);
    z1 = Math.max(z1, p.z[i]);
    high = Math.max(high, p.y[i] - p.g[i]);
  }
  return {
    m: b.empty ? null : b.done(),
    lights: lights.done(),
    wires: new Float32Array(0),
    solids: new Float32Array(0),
    cars: cars.done(),
    dry: S.inlandOnly(x0, z0, x1, z1, high + 2),
  };
}
/** Traffic lanes whose slots start between two distances along a road. `far`: a thin selection for distant lights. */
export function laneSlots(o: Slots, p: Path, s0: number, s1: number, cx: number, cz: number, far = false) {
  const at = (s: number, off: number) => {
    const f = Math.max(0, Math.min(p.n - 1.001, (s / p.len) * (p.n - 1))),
      i = Math.floor(f),
      t = f - i,
      m = (v: Float64Array) => v[i] + (v[i + 1] - v[i]) * t;
    return [m(p.x) + m(p.rx) * off - cx, m(p.y) + 0.02, m(p.z) + m(p.rz) * off - cz, m(p.rz), -m(p.rx), p.mode[i]];
  };
  const lane = (off: number, dir: number, cls: number, dens: number, seed: number) => {
    const L = SLOT_LEN[cls];
    for (let k = Math.ceil(s0 / L - 1e-6); k * L < s1 && (k + 1) * L <= p.len; k++) {
      const a = at(k * L, off),
        b = at((k + 1) * L, off);
      if (a[5] === 2 && b[5] === 2) continue;
      const pull = a[5] === 0 ? 0.0024 : 0.0004;
      if (dir > 0) o.add(a, b, [a[3], a[4]], [b[3], b[4]], cls, dens, k, p.id * 16 + seed, -1, pull);
      else o.add(b, a, [-b[3], -b[4]], [-a[3], -a[4]], cls, dens, 4096 - k, p.id * 16 + seed + 8, -1, pull);
    }
  };
  const mid = p.n >> 1,
    core = Math.exp(-((hyp(p.x[mid], p.z[mid]) / 14000) ** 2)),
    dens = ((p.kind === 'freeway' ? 0.34 : p.kind === 'rural' ? 0.36 : 0.32) + 0.38 * core) * p.flow;
  if (p.kind === 'ramp') {
    lane(0, 1, CLS.RAMP, dens, 0);
    return;
  }
  if (p.kind === 'loop') {
    for (let l = 0; l < p.lanes; l++) lane((l - (p.lanes - 1) / 2) * 3.5, 1, CLS.RAMP, dens, l);
    return;
  }
  if (p.lanes < 4) {
    for (const d of [1, -1]) lane(d * 1.75, d, far ? CLS.FAR : p.kind === 'rural' ? CLS.RURAL : CLS.CAUSEWAY, dens, 0);
    return;
  }
  const n = p.lanes / 2;
  for (let l = 0; l < n; l += far ? 2 : 1)
    for (const d of [1, -1])
      lane(
        d * (1.35 + 3.5 * (l + 0.5)),
        d,
        far ? CLS.FAR : p.kind === 'freeway' ? Math.min(3, l) : l ? 3 : CLS.CAUSEWAY,
        far ? Math.min(0.95, dens * 1.4) : dens,
        l,
      );
}
/** Frame aligned with the road: local x to the right, local z against the direction of travel. */
const place = (b: MeshBuf, p: Path, i: number, cx: number, cz: number) =>
  b.frame(p.x[i] - cx, p.y[i], p.z[i] - cz, Math.atan2(p.rz[i], p.rx[i]));
function column(b: MeshBuf, p: Path, i: number, cx: number, cz: number, lod: number) {
  const wet = p.wet[i],
    y0 = (wet ? p.g[i] - 6 : p.g[i] - 1.5) - p.y[i],
    top = p.w > 20 ? -1.9 : -1.6;
  if (y0 > -3) return;
  place(b, p, i, cx, cz);
  b.use(MAT.CONCRETE, 1, i);
  const tall = -y0 > 26;
  if (p.w > 20) {
    const x = p.w * 0.27;
    b.box(0, 0, p.w * 0.74, 1.9, top - 1.5, top, false, true);
    for (const s of [-1, 1])
      if (lod === 0) b.cyl(s * x, 0, tall ? 1.6 : 1.05, tall ? 1.3 : 0.95, y0, top - 1.4, 10, false);
      else b.walls(s * x, 0, tall ? 2.8 : 1.9, tall ? 2.8 : 1.9, y0, top - 1.4);
  } else {
    b.box(0, 0, p.w * 0.72, 1.7, top - 1.3, top, false, true);
    b.walls(0, 0, tall ? 4.6 : 2.6, tall ? 2.4 : 1.4, y0, top - 1.2);
  }
  if (wet && lod < 2) {
    b.use(MAT.CONCRETE, 2, i);
    b.box(0, 0, p.w * 0.62, 5, p.g[i] - 4 - p.y[i], p.g[i] + 1.1 - p.y[i]);
  }
}
/** Lamps stand on the central barrier with an arm to either side, on narrow roads at the edge: on the left where the right is a kerb. */
const LAMP_CD = { freeway: 5000, causeway: 3000, ramp: 2500, rural: 0, loop: 3000 } as const,
  LAMP_H = 11,
  LAMP_ARM = 2.6,
  foot = (p: Path) => (p.kind === 'loop' ? 0.2 - p.w / 2 : p.lanes >= 4 ? 0 : p.w / 2 - 0.2),
  arms = (p: Path) => (p.kind === 'loop' ? [1] : p.lanes >= 4 ? [-1, 1] : [-1]),
  /** one at every third section, but not inside tunnels, and great bridges have their own */
  lit = (p: Path, i: number) => i % 3 === 0 && p.kind !== 'rural' && !hung(p, i) && !(p.deep[i] && p.deep[i + 1]);
function shine(L: LightList, p: Path, i: number, cx: number, cz: number, mode: number) {
  for (const s of arms(p)) {
    const X = foot(p) + s * LAMP_ARM;
    L.add(p.x[i] + p.rx[i] * X - cx, p.y[i] + LAMP_H, p.z[i] + p.rz[i] * X - cz, LC.sodium, LAMP_CD[p.kind], { mode });
  }
}
/** The lamps of all main roads in world coordinates, for the distance in which roads are drawn without them. */
export function roadLamps(paths: Path[]): Float32Array {
  const L = new LightList();
  for (const p of paths) for (let i = 0; i < p.n - 1; i++) if (lit(p, i)) shine(L, p, i, 0, 0, LM.ROAD_FAR);
  return L.done();
}
function lamp(b: MeshBuf, L: LightList, p: Path, i: number, cx: number, cz: number, lod: number) {
  const H = LAMP_H,
    x = foot(p);
  place(b, p, i, cx, cz);
  shine(L, p, i, cx, cz, LM.ROAD);
  for (const s of arms(p)) {
    const X = x + s * LAMP_ARM;
    if (lod === 0) {
      b.use(MAT.STEEL, 29, 1);
      b.beam([x, H - 0.4, 0], [X, H + 0.1, 0], 0.12);
      b.flat(X - 0.4, -0.15, X + 0.4, 0.15, H + 0.08);
      b.use(MAT.LAMP, 10, 1, 60);
      b.box(X, 0, 0.8, 0.3, H - 0.02, H + 0.08, false, true);
    }
  }
  if (lod === 0) {
    b.use(MAT.STEEL, 29, 1);
    b.beam([x, 0.5, 0], [x, H - 0.3, 0], 0.2);
  }
}
function gantry(b: MeshBuf, p: Path, i: number, cx: number, cz: number, s: number) {
  place(b, p, i, cx, cz);
  const h = p.w / 2 - 0.2,
    H = 7.2;
  b.use(MAT.STEEL, 29, 3);
  b.beam([0, 0, 0], [0, H, 0], 0.35);
  b.beam([s * h, 0, 0], [s * h, H, 0], 0.35);
  for (const y of [H - 1.2, H]) b.beam([0, y, 0], [s * h, y, 0], 0.22);
  for (const f of [0.28, 0.72]) {
    const x = s * h * f,
      w = 2.7,
      z = s * 0.25;
    b.use(MAT.GLOSS, 26, i);
    if (s > 0) b.quad([x - w, H - 1.9, z], [x + w, H - 1.9, z], [x + w, H + 0.9, z], [x - w, H + 0.9, z]);
    else b.quad([x + w, H - 1.9, z], [x - w, H - 1.9, z], [x - w, H + 0.9, z], [x + w, H + 0.9, z]);
    b.use(MAT.GLOSS, 0, i);
    const zz = z + s * 0.03;
    for (const [y0, y1, k] of [
      [H + 0.1, H + 0.5, 0.7],
      [H - 0.8, H - 0.4, 0.5],
      [H - 1.5, H - 1.2, 0.3],
    ]) {
      const a = [x - w * k, y0, zz],
        c = [x + w * k, y0, zz],
        d = [x + w * k, y1, zz],
        e = [x - w * k, y1, zz];
      if (s > 0) b.quad(a, c, d, e);
      else b.quad(c, a, e, d);
    }
  }
}
/**
 * Tunnel mouth at a sample; `d` is +1 where the tunnel lies ahead along the path. Local z points out of it. The headwall
 * holds back a level fill that runs into the hillside, so that nothing shows of the hole behind.
 */
function portal(b: MeshBuf, L: LightList, p: Path, i: number, d: number, cx: number, cz: number, lod: number) {
  const X = p.x[i] - cx,
    Y = p.y[i],
    Z = p.z[i] - cz,
    a = Math.atan2(p.rz[i] * d, p.rx[i] * d),
    h = p.w / 2,
    W = h + 1.2,
    H = 6.2,
    T = 9.6,
    E = h + 11,
    D = 10,
    g = (p.y[i + d] - Y) / STEP,
    stone = p.id & 1 ? 44 : 1;
  b.frame(X, Y, Z, a);
  // walls, ceiling, carriageway and lamps, getting darker inwards
  const far = 0.02,
    near = 0.55,
    face = (A: number[], B: number[], C: number[], G: number[], n: number[], w: number, v: number, ao: number[]) => {
      const q = [
          [0, 0],
          [w, 0],
          [w, v],
          [0, v],
        ],
        k = [A, B, C, G].map((c, m) => b.v(c[0], c[1], c[2], n[0], n[1], n[2], q[m][0], q[m][1], ao[m]));
      b.tri(k[0], k[1], k[2]);
      b.tri(k[0], k[2], k[3]);
    };
  b.use(MAT.CONCRETE, 1, i);
  face([-W, -1, -0.6], [-W, -1, -D], [-W, H, -D], [-W, H, -0.6], [1, 0, 0], D, H + 1, [near, far, far, near]);
  face([W, -1, -D], [W, -1, -0.6], [W, H, -0.6], [W, H, -D], [-1, 0, 0], D, H + 1, [far, near, near, far]);
  b.use(MAT.CONCRETE, 2, i);
  face([-W, H, -D], [W, H, -D], [W, H, -0.6], [-W, H, -0.6], [0, -1, 0], 2 * W, D, [far, far, near, near]);
  b.use(MAT.ROAD, p.kind === 'rural' ? 40 : 3, p.id * 7, 32);
  face([-W, 0, 0], [W, 0, 0], [W, g * D, -D], [-W, g * D, -D], [0, 1, 0], 2 * W, D, [near, near, far, far]);
  b.use(MAT.CONCRETE, 30, i);
  face([-W, -1, -D], [W, -1, -D], [W, H, -D], [-W, H, -D], [0, 0, 1], 2 * W, H, [0, 0, 0, 0]);
  if (lod < 2) {
    b.use(MAT.LAMP, 10, 1, 90);
    for (const z of [-2.5, -5.5, -8.5])
      for (const s of [-1, 1])
        b.quad(
          [s * h * 0.62 - 0.7, H - 0.06, z - 0.16],
          [s * h * 0.62 + 0.7, H - 0.06, z - 0.16],
          [s * h * 0.62 + 0.7, H - 0.06, z + 0.16],
          [s * h * 0.62 - 0.7, H - 0.06, z + 0.16],
        );
  }
  // headwall with coping and buttresses beside the opening
  b.use(MAT.CONCRETE, stone, i);
  for (const s of [-1, 1]) {
    b.box((s * (W + E)) / 2, 0, E - W, 1.2, -3, T);
    if (lod < 2) b.box(s * (W + 0.9), 0.95, 1.3, 0.9, -3, T - 1.4);
  }
  b.box(0, 0, 2 * W, 1.2, H, T, false, true);
  b.use(MAT.CONCRETE, 1, i);
  b.box(0, 0, 2 * E + 0.6, 1.9, T, T + 0.6, true, true);
  if (lod < 2) b.box(0, 0.75, 2 * W + 0.8, 0.5, H - 0.02, H + 0.7, true, true);
  // fill behind it
  b.use(MAT.SAND, 17, i);
  b.flat(-E, -32, E, -0.5, T - 0.5);
  b.use(MAT.CONCRETE, 2, i);
  b.quad([E, -3, -0.6], [E, -3, -32], [E, T - 0.5, -32], [E, T - 0.5, -0.6]);
  b.quad([-E, -3, -32], [-E, -3, -0.6], [-E, T - 0.5, -0.6], [-E, T - 0.5, -32]);
  for (const s of [-1, 1])
    L.add(
      X + p.rx[i] * s * h * 0.62 - p.rz[i] * d * 1.1,
      Y + H + 0.5,
      Z + p.rz[i] * s * h * 0.62 + p.rx[i] * d * 1.1,
      LC.sodium,
      700,
    );
}

// ---------------------------------------------------------------- long-span bridges
/** Towers, cables and anchorages of one bridge, relative to its middle sample. Scale 8. */
export function buildBridge(S: WorldShape, id: number, k: number, lod: number): RoadOut {
  const p = S.roads.paths[id],
    q = p.bridges[k],
    c = Math.round((q.i0 + q.i1) / 2),
    cx = p.x[c],
    cz = p.z[c],
    b = new MeshBuf(8),
    L = new LightList(),
    W: number[] = [],
    solids: number[] = [],
    span = q.i1 - q.i0,
    T = TOWERS[q.type as 'cable'].map((f) => Math.round(q.i0 + f * span)),
    main = (T[1] - T[0]) * STEP,
    h = p.w / 2,
    at = (i: number, o: number, y: number) => {
      const a = Math.max(0, Math.min(p.n - 1.001, i)),
        j = Math.floor(a),
        t = a - j,
        m = (v: Float64Array) => v[j] + (v[j + 1] - v[j]) * t;
      return [m(p.x) + m(p.rx) * o - cx, m(p.y) + y, m(p.z) + m(p.rz) * o - cz];
    };
  const wire = (a: number[], d: number[], r: number, s = 1) => W.push(...a, ...d, r, s),
    red = (i: number, o: number, y: number, cd = 2000) => {
      const a = at(i, o, y);
      L.add(a[0], a[1], a[2], LC.red, cd, { mode: LM.RED_BLINK, phase: 0.2 });
    };
  if (q.type === 'suspension') {
    const sag = main * 0.096,
      H = sag + 7,
      o = h + 1.4;
    for (const t of T) {
      const wet = p.g[t] - 14 - p.y[t];
      b.frame(p.x[t] - cx, p.y[t], p.z[t] - cz, Math.atan2(p.rz[t], p.rx[t]));
      b.use(MAT.CONCRETE, 6, 5);
      for (const s of [-1, 1]) {
        const x = s * (o + 2.2),
          Y = [wet, -6, H * 0.36, H * 0.7, H],
          Q = [
            [13, 16],
            [9.5, 12.5],
            [8.2, 10.8],
            [7.2, 9.4],
            [6.2, 8.2],
          ];
        for (let i = 1; i < 5; i++) {
          const d = Q[i];
          b.prism(rect(x, 0, d[0], d[1]), Y[i - 1], Y[i], 0, false, rect(x, 0, d[0], d[1]));
          b.box(x, 0, d[0] + 1.6, d[1] + 1.6, Y[i] - 2.2, Y[i] + 0.4);
        }
        b.box(x, 0, 4, 6, H, H + 6);
        const w = at(t, x, 0);
        solids.push(w[0], w[2], b.heading, 5, 6.5, p.g[t] - 5, p.y[t] + H + 6);
      }
      for (const [y, th] of [
        [-9, 6],
        [H * 0.36, 7],
        [H * 0.7, 6],
        [H - 4, 8],
      ]) {
        b.box(0, 0, 2 * o - 3, 6.4, y - th, y, true, true);
        if (lod === 0)
          for (const s of [-1, 1])
            b.quad(
              [s * (o - 1.5), y - th - 9, -2.5 * s],
              [s * (o - 1.5), y - th - 9, 2.5 * s],
              [s * (o - 11), y - th, 2.5 * s],
              [s * (o - 11), y - th, -2.5 * s],
            );
      }
      b.use(MAT.CONCRETE, 2, 5);
      b.box(0, 0, 2 * o + 26, 34, wet, p.g[t] + 3 - p.y[t]);
      for (const s of [-1, 1]) {
        red(t, s * (o + 2.2), H + 7, 4000);
        red(t, s * (o + 2.2), H * 0.52, 1200);
      }
    }
    const A = [q.i0 + 0.05 * span, q.i1 - 0.05 * span];
    for (const a of A) {
      const i = Math.round(a);
      b.frame(p.x[i] - cx, p.y[i], p.z[i] - cz, Math.atan2(p.rz[i], p.rx[i]));
      b.use(MAT.CONCRETE, 2, 3);
      for (const s of [-1, 1]) b.box(s * (o + 3), 0, 12, 46, p.g[i] - 8 - p.y[i], 5);
    }
    const cable = (i: number) => {
      if (i <= T[0]) {
        const f = (i - A[0]) / (T[0] - A[0]);
        return 3 + (H + 5 - 3) * f - 4 * main * 0.012 * f * (1 - f);
      }
      if (i >= T[1]) {
        const f = (A[1] - i) / (A[1] - T[1]);
        return 3 + (H + 5 - 3) * f - 4 * main * 0.012 * f * (1 - f);
      }
      const f = (i - T[0]) / (T[1] - T[0]);
      return H + 5 - 4 * (H - 1) * f * (1 - f);
    };
    const ds = lod ? 4 : 2;
    for (const s of [-1, 1]) {
      for (let i = Math.ceil(A[0]); i < A[1]; i += ds) {
        const j = Math.min(A[1], i + ds),
          yi = cable(i),
          yj = cable(j);
        wire(at(i, s * o, yi), at(j, s * o, yj), 0.62);
      }
      if (!lod)
        for (let i = Math.ceil(A[0]) + 2; i < A[1] - 2; i++) {
          if (Math.abs(i - T[0]) < 1 || Math.abs(i - T[1]) < 1) continue;
          const y = cable(i);
          if (y > 2) {
            wire(at(i, s * o, 0.4), at(i, s * o, y), 0.07);
          }
        }
      for (let i = Math.ceil(A[0]); i < A[1]; i += 6) {
        const a = at(i, s * o, cable(i) + 0.8);
        L.add(a[0], a[1], a[2], LC.white, 260);
      }
    }
  } else {
    const H = main * 0.25,
      n = 12,
      o = h + 0.6;
    for (const t of T) {
      const wet = p.g[t] - 10 - p.y[t];
      b.frame(p.x[t] - cx, p.y[t], p.z[t] - cz, Math.atan2(p.rz[t], p.rx[t]));
      b.use(MAT.CONCRETE, 0, 5);
      const leg = (a: number[], d: number[], w: number) => b.beam(a, d, w, w * 1.5);
      for (const s of [-1, 1]) {
        leg([s * (o + 1), wet, 0], [s * (o + 4), 2, 0], 4.2);
        leg([s * (o + 4), 0, 0], [s * 1.6, H * 0.74, 0], 3.6);
        const w = at(t, s * (o + 2), 0);
        solids.push(w[0], w[2], b.heading, 3, 4, p.g[t] - 4, p.y[t] + H * 0.45);
      }
      b.box(0, 0, 6.4, 5.4, H * 0.7, H);
      b.cyl(0, 0, 0.5, 0.1, H, H + 9, 6);
      b.box(0, 0, 2 * o + 7, 4, -5.6, -3.2, true, true);
      b.use(MAT.CONCRETE, 2, 5);
      b.box(0, 0, 2 * o + 14, 18, wet, p.g[t] + 2.4 - p.y[t]);
      red(t, 0, H + 10, 3000);
      for (let i = 1; i <= n; i++)
        for (const d of [-1, 1])
          for (const s of [-1, 1])
            wire(
              at(t + (d * i * (T[1] - T[0]) * 0.485) / n, s * o, 0.6),
              at(t, s * 2.2, H * (0.74 + 0.24 * (i / n))),
              0.11,
              1.5,
            );
    }
  }
  return {
    m: b.done(),
    lights: L.done(),
    wires: new Float32Array(W),
    solids: new Float32Array(solids),
    cars: new Float32Array(0),
  };
}
const rect = (x: number, z: number, w: number, d: number) => [
  [x - w / 2, z - d / 2],
  [x + w / 2, z - d / 2],
  [x + w / 2, z + d / 2],
  [x - w / 2, z + d / 2],
];
export type { Bridge };
