import { hyp } from '../core/math';
import { LC, LM, LightList } from '../render/lights';
import { hash01 } from '../world/noise';
import type { WorldShape } from '../world/shape';
import { midrise, shops, storage, tankFarm, warehouse } from './buildings';
import type { Build } from './buildings';
import { corridor } from './corridor';
import { Dice, dock, dwelling, villa } from './houses';
import { hoods } from './hoods';
import { estateLights, lanes } from './lanes';
import { LANDMARKS, landmark, onPlaza } from './landmarks';
import { SITES, SMALL, harbour } from './harbour';
import { GRIDS, K, isArt, toGrid, toWorld } from './lattice';
import type { BlockMap } from './lattice';
import { LOTS, ROOFS, ROOFS_DESERT, angle, blockAt, house, isHouses, isTall, lotHash, place } from './lots';
import { vacant } from './vacant';
import type { Block, House } from './lots';
import { MAT, MeshBuf, baseFor, coarse, join } from './mesh';
import { parkedCars } from './parking';
import { buildWall, rubble, seawalls } from './seawall';
import { cart, clubhouse, pin } from './clubhouse';
import { courses } from './golf';
import { CLS, CYCLE, Slots } from './slots';
import { Site, park, skyscraper, works } from './towers';
import { arcade, boutique } from './towers/low';
import { towerLot } from './towers/plan';
import { TOWN, survey } from './towers/town';
import type { MeshData } from './mesh';

/** Detail levels: 0 everything, 1 plain houses, 2 larger buildings as simple volumes, 3 skyline only; BALCONIES has nothing but their parts. */
export const BALCONIES = 4,
  CELL = [512, 512, 1024, 4096, 256] as const,
  MESH_K = [1, 1, 2, 8, 1] as const;
/** x, z, heading, half width, half depth, bottom, top; relative to the chunk centre horizontally */
export const SOLID_N = 7;
export interface ChunkOut {
  m: MeshData | null;
  solids: Float32Array;
  lights: Float32Array;
  cars: Float32Array;
  parked: Float32Array;
  /** a breakwater or the like, whose stones cost far more than what stands for them in the next coarser mesh */
  heavy?: boolean;
  /** see `WorldShape.inlandOnly` */
  dry?: boolean;
}
const W: number[] = [0, 0],
  A: number[] = [0, 0],
  H0: House = { h: 0, w: 0, d: 0, setback: 0, side: 0, roof: 0, pool: false, px: 0 };

class Out implements Build {
  readonly b: MeshBuf;
  readonly lights = new LightList();
  readonly cars = new Slots();
  readonly solids: number[] = [];
  readonly parked: number[] = [];
  /** x, z, heading, half width, half depth of what stands on the block at hand */
  readonly taken: number[] = [];
  /** x, y, z, species, height of the trees on roofs, terraces and forecourts */
  readonly trees: number[] = [];
  constructor(
    readonly lod: number,
    k: number,
  ) {
    this.b = new MeshBuf(k);
  }
  private at(x: number, z: number) {
    const { b } = this,
      c = Math.cos(b.heading),
      s = Math.sin(b.heading);
    A[0] = b.ox + x * c - z * s;
    A[1] = b.oz + x * s + z * c;
  }
  solid(x: number, z: number, hw: number, hd: number, y0: number, y1: number) {
    this.at(x, z);
    this.solids.push(A[0], A[1], this.b.heading, hw, hd, this.b.oy + y0 - 1, this.b.oy + y1);
    this.taken.push(A[0], A[1], this.b.heading, hw, hd);
  }
  keep(x: number, z: number, hw: number, hd: number) {
    this.at(x, z);
    this.taken.push(A[0], A[1], this.b.heading, hw, hd);
  }
  tree(x: number, y: number, z: number, species: number, h: number) {
    this.at(x, z);
    this.trees.push(A[0], this.b.oy + y, A[1], species, h);
  }
  /** Is this spot, relative to the chunk centre, within `m` metres of something built on the current block? */
  occupied(x: number, z: number, m: number) {
    const t = this.taken;
    for (let i = 0; i < t.length; i += 5) {
      const dx = x - t[i],
        dz = z - t[i + 1],
        c = Math.cos(t[i + 2]),
        s = Math.sin(t[i + 2]);
      if (Math.abs(dx * c + dz * s) < t[i + 3] + m && Math.abs(-dx * s + dz * c) < t[i + 4] + m) return true;
    }
    return false;
  }
  /** Remember what has been built so far, to be able to take back what follows. */
  mark() {
    const { b } = this;
    return {
      nv: b.nv,
      ni: b.ni,
      s: this.solids.length,
      t: this.taken.length,
      l: this.lights.d.length,
      w: this.trees.length,
    };
  }
  undo(m: ReturnType<Out['mark']>) {
    this.b.back(m.nv, m.ni);
    this.solids.length = m.s;
    this.taken.length = m.t;
    this.lights.d.length = m.l;
    this.trees.length = m.w;
  }
  /** Does anything built since `m` reach over the edge of a main road, or into the deck of an elevated one? */
  onRoad(S: WorldShape, m: ReturnType<Out['mark']>, cx: number, cz: number) {
    const s = this.solids;
    for (let i = m.s; i < s.length; i += SOLID_N) {
      const hw = s[i + 3],
        hd = s[i + 4];
      if (corridor(cx + s[i], cz + s[i + 1]) > hyp(hw, hd)) continue;
      const c = Math.cos(s[i + 2]),
        n = Math.sin(s[i + 2]);
      for (let a = -1; a <= 1; a += 0.5)
        for (let e = -1; e <= 1; e += 0.5)
          if (
            corridor(cx + s[i] + a * hw * c - e * hd * n, cz + s[i + 1] + a * hw * n + e * hd * c, 9) < 1.5 &&
            S.roads.y - s[i + 6] < 1
          )
            return true;
    }
    return false;
  }
  light(x: number, y: number, z: number, kind: 'beacon' | 'flood' | 'lamp' | 'sweep', cd = 700) {
    if (this.lod > 2 && cd < 1000) return;
    this.at(x, z);
    if (kind === 'sweep') {
      // a lighthouse: two opposite beams that turn once in fifteen seconds
      const phase = hash01(Math.round(A[0]), Math.round(A[1]), 4) / 2;
      for (const o of [0, 0.5])
        this.lights.add(A[0], this.b.oy + y, A[1], LC.white, cd, {
          mode: LM.SWEEP,
          phase: phase + o,
          elev: 15,
          beam: 0.05,
        });
      return;
    }
    this.lights.add(
      A[0],
      this.b.oy + y,
      A[1],
      kind === 'beacon' ? LC.red : LC.white,
      cd,
      kind === 'beacon' ? { mode: LM.RED_BLINK, phase: hash01(Math.round(A[0]), Math.round(A[1]), 3) } : {},
    );
  }
}
const HEAVY = 30000;
const seedOf = (b: Block, n: number) => (b.i * 7919 + b.j * 104729 + n * 1299709 + b.g.id * 31) & 0x3fffffff;

/** Everything standing in one cell of the world. */
export function buildChunk(S: WorldShape, map: BlockMap, level: number, cx: number, cz: number): ChunkOut {
  const near = level === BALCONIES,
    q = new Out(near ? 0 : level, MESH_K[level]),
    { b } = q;
  b.base = baseFor(S.at(cx, cz));
  if (near) b.only();
  const heavy = fill(q, S, map, level, cx, cz),
    order = (['size', 'chance', 'town', 'far', undefined] as const)[level];
  let m = b.empty ? null : b.done(order);
  if (near) {
    const none = () => new Float32Array(0);
    return { m, solids: none(), lights: none(), cars: none(), parked: none() };
  }
  if (m && !level) m = withRough(m, S, map, cx, cz);
  const half = CELL[level] / 2;
  return {
    m,
    solids: new Float32Array(q.solids),
    lights: q.lights.done(),
    cars: q.cars.done(),
    parked: new Float32Array(q.parked),
    heavy,
    dry: !!m && S.inlandOnly(cx - half, cz - half, cx + half, cz + half, (m.top ?? 1e9) - Math.max(0, S.base(cx, cz))),
  };
}
/** Pieces of fewer square metres are missing in the rough shapes. */
const PLAIN = 30;
/**
 * The finest mesh with a second one at its end, for pictures as coarse as the mirror of the water: towers as the level after the next has them,
 * houses and shores as the next has them. Left out where that would save less than half of the triangles.
 */
function withRough(m: MeshData, S: WorldShape, map: BlockMap, cx: number, cz: number): MeshData {
  const q = new Out(2, 1),
    low = new Out(1, 1);
  q.b.base = low.b.base = m.y;
  fill(q, S, map, 0, cx, cz, low);
  const [a, c] = [q, low].map((o) => (o.b.empty ? null : coarse(o.b.done(), PLAIN))),
    r = a && c ? join(a, c) : (a ?? c);
  if (!r || !r.idx.length || r.idx.length * 2 > m.cuts![0]) return m;
  const { cuts, top, tris } = m;
  return { ...join(m, r), cuts, top, tris, rough: r.idx.length };
}
/**
 * Puts everything into `q` that stands in a cell, and says whether there is a breakwater of very many stones. With `low` this holds the towers
 * alone, and that one the single houses and shores.
 */
function fill(q: Out, S: WorldShape, map: BlockMap, level: number, cx: number, cz: number, low?: Out): boolean {
  const size = CELL[level],
    x0 = cx - size / 2,
    z0 = cz - size / 2,
    near = level === BALCONIES,
    { b } = q;
  let heavy = false;
  for (const g of GRIDS) {
    const R = Math.max(g.ni * g.cu, g.nj * g.cv);
    if (
      Math.abs(g.ox + (g.i0 + g.ni / 2) * g.cu * g.c - cx) > R + size ||
      Math.abs(g.oz + (g.j0 + g.nj / 2) * g.cv - cz) > R + size
    )
      continue;
    let i0 = 1e9,
      i1 = -1e9,
      j0 = 1e9,
      j1 = -1e9;
    for (let k = 0; k < 9; k++) {
      toGrid(g, x0 + ((k % 3) * size) / 2, z0 + (Math.floor(k / 3) * size) / 2, W);
      i0 = Math.min(i0, W[0]);
      i1 = Math.max(i1, W[0]);
      j0 = Math.min(j0, W[1]);
      j1 = Math.max(j1, W[1]);
    }
    i0 = Math.max(g.i0, Math.floor(i0 / g.cu) - 1);
    i1 = Math.min(g.i0 + g.ni - 1, Math.ceil(i1 / g.cu) + 1);
    j0 = Math.max(g.j0, Math.floor(j0 / g.cv) - 1);
    j1 = Math.min(g.j0 + g.nj - 1, Math.ceil(j1 / g.cv) + 1);
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        toWorld(g, (i + 0.5) * g.cu, (j + 0.5) * g.cv, W);
        if (W[0] < x0 || W[0] >= x0 + size || W[1] < z0 || W[1] >= z0 + size) continue;
        const k = blockAt(g, map, i, j);
        if (!k || (near && !isTall(k.k))) continue;
        q.taken.length = 0;
        if (low) {
          lots(isHouses(k.k) ? low : q, S, k, cx, cz);
          continue;
        }
        block(q, S, k, cx, cz);
        if (level < 2)
          parkedCars(S, k, cx, cz, (x, z) => q.occupied(x - cx, z - cz, 1.1) || onPlaza(x, z, 1.1), q.parked);
      }
  }
  if (near) return false;
  if (level < 2)
    for (const h of hoods(S))
      for (const l of h.lots)
        if (l.x >= x0 && l.x < x0 + size && l.z >= z0 && l.z < z0 + size) villaLot(low ?? q, S, l, cx, cz);
  if (level < 2) {
    // the next coarser mesh has none of this
    const shores = () => {
      if (!low) lanes(q, S, x0, z0, size, cx, cz);
      const to = (low ?? q).b,
        full = !level && !low,
        n = to.ni;
      to.always(() => rubble(to, cx, cz, size, full));
      heavy = to.ni - n > HEAVY;
      for (const w of seawalls(S)) {
        const x = (w.ax + w.bx) / 2,
          z = (w.az + w.bz) / 2;
        if (x >= x0 && x < x0 + size && z >= z0 && z < z0 + size && w.name !== 'ramp') buildWall(to, w, cx, cz, full);
      }
    };
    if (level) b.more(shores);
    else shores();
  } else estateLights(q, S, x0, z0, size, cx, cz);
  const here = (x: number, z: number) => x >= x0 && x < x0 + size && z >= z0 && z < z0 + size;
  if (level < 3)
    for (const c of courses(S, map)) {
      if (!c.p.overlaps(x0, z0, x0 + size, z0 + size, 0)) continue;
      const { holes, club } = c.route;
      if (club && here(club.x, club.z)) {
        b.frame(club.x - cx, S.at(club.x, club.z), club.z - cz, club.a);
        const house = () => clubhouse(q, Math.round(Math.abs(club.x)));
        if (level > 1) extra(b, house);
        else house();
        if (!level && !low) for (let i = 0; i < 7; i++) cart(q, 25 + i * 1.9, -14.4, i);
      }
      if (level || low) continue;
      holes.forEach((h, i) => {
        const n = h.line.length,
          x = h.line[n - 2],
          z = h.line[n - 1],
          at = 2 * (2 + (i % 5)),
          X = h.line[at],
          Z = h.line[at + 1];
        if (here(x, z)) {
          b.frame(x - cx + 2 * hash01(i, 1, 90), S.at(x, z), z - cz, 0.4);
          pin(q, i);
        }
        if (i % 2 || !here(X, Z)) return;
        b.frame(X - cx, S.at(X, Z), Z - cz, (h.a0 + h.a1) / 2);
        cart(q, h.side * (h.w - 3), 0, i);
      });
    }
  for (const l of LANDMARKS)
    if (l.x >= x0 && l.x < x0 + size && l.z >= z0 && l.z < z0 + size) {
      b.frame(l.x - cx, S.at(l.x, l.z), l.z - cz, l.a);
      landmark(q, l.kind, 77 + l.x);
    }
  for (const l of SITES)
    if (l.x >= x0 && l.x < x0 + size && l.z >= z0 && l.z < z0 + size) {
      b.frame(l.x - cx, l.h, l.z - cz, l.a);
      if (level < 2 || !SMALL.has(l.kind)) harbour(q, l);
      else if (level === 2) b.more(() => harbour(q, l));
    }
  return heavy;
}

/** What stands on one block, for trees that have to keep clear of it, and those that belong to its buildings. Positions are relative to (cx, cz). */
export function footprints(
  S: WorldShape,
  k: Block,
  cx: number,
  cz: number,
): { occupied(x: number, z: number, m: number): boolean; readonly trees: readonly number[] } {
  const towers = isTall(k.k),
    q = new Out(towers ? 0 : 2, towers ? 1 : 2);
  q.b.mute = true;
  lots(q, S, k, cx, cz);
  return q;
}

function block(q: Out, S: WorldShape, k: Block, cx: number, cz: number) {
  if (q.lod < 2 && !q.b.mute) {
    streetLamps(q, S, k, cx, cz);
    traffic(q, S, k, cx, cz);
  }
  lots(q, S, k, cx, cz);
}
/** `each` is called after every larger building, with the state before it. */
function lots(
  q: Out,
  S: WorldShape,
  k: Block,
  cx: number,
  cz: number,
  each?: (before: ReturnType<Out['mark']>) => void,
) {
  const { b, lod } = q,
    spec = LOTS[k.k],
    big = !isHouses(k.k);
  if (!spec || (lod >= 2 && !big)) return;
  const [n, rows] = spec,
    L = k.P - k.p0 - k.p1,
    Q = k.Q - k.q0 - k.q1,
    LW = L / n,
    D = Q / rows;
  for (let row = 0; row < rows; row++)
    for (let i = 0; i < n; i++) {
      const s = seedOf(k, row * 16 + i),
        pc = k.p0 + (i + 0.5) * LW,
        qc = k.q0 + (row + 0.5) * D;
      if (vacant(S, k, i, row)) continue;
      place(k, pc, qc, W);
      const x = W[0],
        z = W[1],
        h = S.at(x, z);
      const a = angle(k, pc, qc) + (row ? Math.PI : 0);
      if (isHouses(k.k)) {
        place(k, row ? pc + LW / 2 : pc - LW / 2, row ? k.Q - k.q1 : k.q0, W);
        const hh = lotHash(k.seed, i, row);
        b.frame(W[0] - cx, h, W[1] - cz, a);
        if (k.k === K.RESORT) {
          const c = Math.cos(a),
            t = Math.sin(a);
          b.frame(W[0] - cx + (LW / 2) * c, h, W[1] - cz + (LW / 2) * t, a);
          estate(b, LW - 1, D, s & 65535, lod, { water: false, big: false });
          q.solid(0, D * 0.42, 10, 7, 0, 7);
          continue;
        }
        house(hh, LW, H0);
        const R = k.k === K.DESERT ? ROOFS_DESERT : ROOFS,
          H = dwelling(b, H0, LW, D, R[H0.roof], k.seed, lod);
        q.solid(LW / 2, H0.setback + H0.d / 2, H0.w / 2, H0.d / 2, 0, H + 2.4);
        continue;
      }
      // larger lots: origin in the middle, front at local -z
      const frame = (p: number, r: number, turn = 0) => {
        place(k, pc + p, qc + r, W);
        b.frame(W[0] - cx, h, W[1] - cz, a + turn);
      };
      frame(0, 0);
      const back = q.mark();
      lot(q, k, i, row, s, LW, D, x, z, frame);
      if (q.onRoad(S, back, cx, cz)) q.undo(back);
      else each?.(back);
    }
}
/** Which towers stand where downtown and along the ocean, for the glass that mirrors them; see towers/town.ts. */
export function buildTown(S: WorldShape, map: BlockMap): Uint8Array {
  const to = new Uint8Array(TOWN.nx * TOWN.nz * 8),
    q = new Out(3, 1),
    x1 = TOWN.x + TOWN.nx * TOWN.cell,
    z1 = TOWN.z + TOWN.nz * TOWN.cell,
    inside = (x: number, z: number) => x > TOWN.x && x < x1 && z > TOWN.z && z < z1,
    measure = (x: number, z: number, make: (done: (m: { ni: number }) => void) => void) => {
      const start = q.mark();
      make((m) => survey(q.b, m.ni, x, z, q.b.oy, to));
      q.undo(start);
    };
  for (const g of GRIDS.slice(0, 2))
    for (let j = g.j0; j < g.j0 + g.nj; j++)
      for (let i = g.i0; i < g.i0 + g.ni; i++) {
        if (!isTall(map.kind(g, i, j))) continue;
        toWorld(g, (i + 0.5) * g.cu, (j + 0.5) * g.cv, W);
        const [x, z] = W;
        if (inside(x, z)) measure(x, z, (done) => lots(q, S, blockAt(g, map, i, j)!, x, z, done));
      }
  for (const l of LANDMARKS)
    if (inside(l.x, l.z))
      measure(l.x, l.z, (done) => {
        const m = q.mark();
        q.b.frame(0, S.at(l.x, l.z), 0, l.a);
        landmark(q, l.kind, 77 + l.x);
        q.b.frame(0, S.at(l.x, l.z), 0);
        done(m);
      });
  return to;
}
type Frame = (p: number, r: number, turn?: number) => void;
/** What the mesh of larger buildings has and the coarsest one lacks: it comes and goes as a whole. */
const extra = (b: MeshBuf, make: () => void) => b.more(() => b.whole(make));
function lot(
  q: Out,
  k: Block,
  i: number,
  row: number,
  s: number,
  w: number,
  d: number,
  x: number,
  z: number,
  frame: Frame,
) {
  const { b, lod } = q,
    t = isTall(k.k) ? towerLot(k, i, w, d, x, z) : null,
    make = () => (t ? tall(q, k, s, d, z, t, frame) : flat(q, k, i, row, s, w, d, frame));
  // seen from afar the city consists of its towers, but a small town would be gone without its hotels and shops
  if (lod < 2 || k.g.id > 1 || ((t?.kind === 'tower' || t?.kind === 'site') && t.H >= 25)) make();
  else if (lod === 2) extra(b, make);
}
function tall(q: Out, k: Block, s: number, d: number, z: number, t: ReturnType<typeof towerLot>, frame: Frame) {
  const r = new Dice(s, 12),
    beach = k.k === K.BEACH;
  frame(t.p, t.r);
  if (t.kind === 'park') park(new Site(q, s), t.W, t.D);
  else if (t.kind === 'site') works(new Site(q, s), t.W, t.D, t.H * 0.8);
  else if (t.kind === 'shops') arcade(new Site(q, s), { w: t.W, d: t.D });
  else if (t.kind === 'mid')
    // the old hotels at the south end of the beach stay
    if (beach && z > 0 && r.chance(0.6)) midrise(q, s, t.W * 0.86, d * 0.62, 3 + r.int(6), { deco: true });
    else boutique(new Site(q, s), { w: t.W, d: t.D }, t.H);
  else skyscraper(q, s, t.W, t.D, t);
}
function flat(q: Out, k: Block, i: number, row: number, s: number, w: number, d: number, frame: Frame) {
  const r = new Dice(s, 12),
    kd = k.k,
    sg = row ? -1 : 1;
  if (kd === K.DECO) {
    if (r.chance(0.06)) return;
    frame(0, -sg * (d * 0.5 - 3 - d * 0.33));
    midrise(q, s, w * 0.84, d * 0.66, 2 + r.int(4), { deco: true });
    return;
  }
  if (kd === K.MIXED) {
    const u = r.next();
    if (u < 0.13) return;
    frame(0, -sg * d * 0.04);
    if (u < 0.3) shops(q, s, w * 0.8, d * 0.46, false);
    else
      midrise(q, s, w * r.range(0.62, 0.84), d * r.range(0.45, 0.62), 2 + r.int(u > 0.86 ? 10 : 4), {
        office: u > 0.76,
      });
    return;
  }
  if (kd === K.STRIP) {
    const t = k.seed & 3,
      f = k.seed & 4 ? 1 : -1,
      turn = f > 0 ? Math.PI : 0; // f: side of the lot the shops stand on
    if (t === 0) {
      frame(-w * 0.14, f * d * 0.22 * -1, turn + Math.PI);
      shops(q, s, w * 0.52, d * 0.5, true);
      frame(w * 0.33, f * d * 0.26, turn);
      shops(q, s + 1, 17, 12, false);
    } else if (t === 1) {
      frame(0, -f * d * 0.34, turn + Math.PI);
      shops(q, s, w * 0.9, d * 0.26, false);
      for (const e of [-0.32, 0.3]) {
        frame(w * e, f * d * 0.36, turn);
        shops(q, s + 3, 18, 12, false);
      }
    } else if (t === 2) {
      frame(w * 0.04, -f * d * 0.34, turn + Math.PI);
      shops(q, s, w * 0.72, d * 0.26, false);
      frame(-w * 0.4, f * d * 0.02, (f * Math.PI) / 2 + Math.PI);
      shops(q, s + 1, d * 0.62, w * 0.12, false);
    } else {
      frame(-w * 0.24, 0, turn);
      midrise(q, s, w * 0.3, d * 0.5, 3 + r.int(5), { office: true });
      frame(w * 0.24, -f * d * 0.26, turn + Math.PI);
      shops(q, s + 1, w * 0.36, d * 0.36, r.chance(0.5));
    }
    return;
  }
  if (kd === K.INDUSTRIAL) {
    // one use for the whole block, so that neighbouring blocks differ: pairs of halls, one long hall, workshops, storage, tanks
    const t = hash01(k.i, k.j, 611),
      yard = i === (k.seed & 1);
    if (t < 0.18) {
      if (i) return;
      const dd = d * r.range(0.45, 0.68);
      frame(w / 2, (d - dd) * r.range(0, 0.25), r.chance(0.4) ? Math.PI : 0);
      warehouse(q, s, w * r.range(1.45, 1.86), dd);
      return;
    }
    if (t < 0.4) {
      const n = 2 + r.int(3),
        uw = w / n;
      for (let e = 0; e < n * 2; e++) {
        if (r.chance(0.15)) continue;
        const f = e & 1 ? 1 : -1,
          dd = d * r.range(0.24, 0.35);
        frame(((e >> 1) + 0.5) * uw - w / 2, f * (d / 2 - 9 - dd / 2), f < 0 ? 0 : Math.PI);
        warehouse(q, s + e * 5, uw - 4.5, dd, true);
      }
      return;
    }
    if (t < 0.54 && yard) {
      frame(0, 0);
      storage(q, s, w, d);
      return;
    }
    if (t > 0.95 && yard) {
      frame(0, 0);
      tankFarm(q, s, w, d);
      return;
    }
    if (r.chance(0.07)) return;
    const ww = w * r.range(0.55, 0.92),
      dd = d * r.range(0.4, 0.72);
    frame((w - ww) * r.range(-0.4, 0.4), (d - dd) * r.range(-0.06, 0.28), r.chance(0.25) ? Math.PI : 0);
    warehouse(q, s, ww, dd);
    return;
  }
  if (kd === K.CAMPUS) {
    frame(0, 0, r.chance(0.5) ? 0 : Math.PI / 2);
    midrise(q, s, 46 * r.range(0.7, 1), 22, 2 + r.int(4), { office: true });
  }
}
/** A villa; houses stand only in the two finest meshes, so in the plainer one it is an extra as a whole. */
function estate(...a: Parameters<typeof villa>): number {
  let h = 0;
  const [b, , , , lod] = a,
    make = () => void (h = villa(...a));
  if (lod) b.more(() => b.whole(make));
  else make();
  return h;
}
function villaLot(
  q: Out,
  S: WorldShape,
  l: { x: number; z: number; hdg: number; w: number; d: number; seed: number; water: boolean; big: boolean },
  cx: number,
  cz: number,
) {
  const { b } = q,
    y = S.at(l.x, l.z);
  b.frame(l.x - cx, y, l.z - cz, l.hdg);
  const h = estate(b, l.w, l.d, l.seed, q.lod, l);
  q.solid(0, l.d * 0.45, Math.min(l.w - 7, l.big ? 30 : 20) / 2, l.d * 0.17, 0, h + 1);
  if (l.water && hash01(l.seed, 3, 9) < 0.8) {
    const e = l.d + 4.5,
      off = (hash01(l.seed, 4, 9) - 0.5) * l.w * 0.4;
    b.frame(
      l.x - cx - Math.sin(l.hdg) * e + Math.cos(l.hdg) * off,
      0,
      l.z - cz + Math.cos(l.hdg) * e + Math.sin(l.hdg) * off,
      l.hdg,
    );
    const big = l.big && hash01(l.seed, 5, 9) < 0.7;
    dock(
      b,
      big ? 20 : 11,
      l.seed,
      q.lod,
      hash01(l.seed, 6, 9) < 0.78 ? (big ? 22 + 16 * hash01(l.seed, 7, 9) : 7 + 8 * hash01(l.seed, 7, 9)) : 0,
      1.5,
    );
  }
}
/** Upward-facing ribbon quad: left/right at the start, right/left at the end; u across, v along. */
export function strip(
  b: MeshBuf,
  l0: number[],
  r0: number[],
  r1: number[],
  l1: number[],
  w: number,
  v0: number,
  v1: number,
) {
  const m = Math.floor(v0 / 1000) * 1000,
    k = b.v(l0[0], l0[1], l0[2], 0, 1, 0, 0, v0 - m);
  b.v(r0[0], r0[1], r0[2], 0, 1, 0, w, v0 - m);
  b.v(r1[0], r1[1], r1[2], 0, 1, 0, w, v1 - m);
  b.v(l1[0], l1[1], l1[2], 0, 1, 0, 0, v1 - m);
  b.tri(k, k + 1, k + 2);
  b.tri(k, k + 2, k + 3);
  const p = [l0, r0, r1].map((q) => q),
    ny = (p[1][2] - p[0][2]) * (p[2][0] - p[0][0]) - (p[1][0] - p[0][0]) * (p[2][2] - p[0][2]);
  if (ny < 0) {
    b.swap(6);
  }
}

export function lampPost(
  q: Out | Build,
  x: number,
  z: number,
  y: number,
  dir: number,
  h: number,
  cd: number,
  cx: number,
  cz: number,
  white = false,
) {
  const { b } = q;
  b.frame(x - cx, y, z - cz, dir);
  if (q.lod === 0)
    b.more(() =>
      b.whole(() => {
        b.use(MAT.STEEL, 29, 1);
        b.beam([0, 0, 0], [0, h, 0], 0.16);
        b.beam([0, h, 0], [1.8, h + 0.25, 0], 0.1);
        b.flat(1.45, -0.13, 2.15, 0.13, h + 0.22);
        b.use(MAT.LAMP, white ? 0 : 10, 1, 60);
        b.box(1.8, 0, 0.7, 0.26, h + 0.12, h + 0.22, false, true);
      }),
    );
  const c = Math.cos(dir),
    s = Math.sin(dir);
  q.lights.add(x - cx + 1.8 * c, y + h, z - cz + 1.8 * s, white ? LC.white : LC.sodium, cd);
}
function streetLamps(q: Out, S: WorldShape, k: Block, cx: number, cz: number) {
  const { g } = k,
    f = k.flags;
  for (const [bit, along, line, art] of [
    [1, 'u', k.j, isArt(k.j, g.av)],
    [4, 'v', k.i, isArt(k.i, g.au)],
    [2, 'u', k.j + 1, isArt(k.j + 1, g.av)],
    [8, 'v', k.i + 1, isArt(k.i + 1, g.au)],
  ] as const) {
    if (!(f & bit)) continue;
    if (!art && (bit === 2 || bit === 8)) continue;
    const len = along === 'u' ? g.cu : g.cv,
      s = bit === 2 || bit === 8 ? -1 : 1,
      car = art ? 10.2 : 5.2;
    for (let t = 19; t < len; t += 38) {
      const u = along === 'u' ? k.i * g.cu + t : line * g.cu + s * car,
        v = along === 'u' ? line * g.cv + s * car : k.j * g.cv + t;
      toWorld(g, u, v, W);
      const x = W[0],
        z = W[1],
        y = S.at(x, z);
      if (y < 1 || S.inland) continue;
      toWorld(g, u - (along === 'v' ? s : 0), v - (along === 'u' ? s : 0), W);
      lampPost(q, x, z, y, Math.atan2(W[1] - z, W[0] - x), art ? 10.5 : 7.5, art ? 4200 : 1500, cx, cz, art);
    }
  }
}

/**
 * Vehicles on the streets north and west of a block, and signals at its north-west corner. Long block sides hold four
 * slots and short ones two; with streets along the long side used on every second line only, platoons in both directions
 * of both axes meet every crossing in their own half of the signal cycle.
 */
const QUIET: Record<number, number> = {
  [K.SUBURB]: 0.1,
  [K.VILLAGE]: 0.1,
  [K.RESORT]: 0.1,
  [K.DESERT]: 0.06,
  [K.FARM]: 0.03,
  [K.VERGE]: 0.05,
  [K.PARK]: 0.12,
  [K.GOLF]: 0.06,
  [K.INDUSTRIAL]: 0.22,
  [K.CAMPUS]: 0.15,
};
function traffic(q: Out, S: WorldShape, k: Block, cx: number, cz: number) {
  const { g, i, j } = k,
    f = k.flags,
    longU = g.cu > g.cv,
    au = isArt(i, g.au),
    av = isArt(j, g.av),
    runs = (alongU: boolean) => (alongU ? !longU || (j & 1) === 0 || av : longU || (i & 1) === 0 || au),
    busy = QUIET[k.k] ?? 0.42,
    wrap = (n: number) => ((n % CYCLE) + CYCLE) % CYCLE;
  const P = (u: number, v: number) => {
      toWorld(g, u, v, W);
      const x = W[0],
        z = W[1],
        y = S.at(x, z);
      return y < 0.9 || S.inland ? null : [x - cx, y + 0.03, z - cz];
    },
    unit = (a: number[], b: number[]) => {
      const x = b[0] - a[0],
        z = b[2] - a[2],
        l = hyp(x, z) || 1;
      return [x / l, z / l];
    };
  for (const alongU of [true, false]) {
    if (!(f & (alongU ? 1 : 4)) || !runs(alongU)) continue;
    const art = alongU ? av : au,
      m = alongU === longU ? 4 : 2,
      L = (alongU ? g.cu : g.cv) / m,
      base = (alongU ? i : j) * m,
      dens = art ? 0.3 + busy : busy * 0.7,
      plat = alongU ? wrap(j * (longU ? 2 : 4)) : wrap(i * (longU ? 4 : 2) + 4),
      line = (alongU ? j : i) * 6 + (alongU ? 3 : 0) + g.id * 911;
    if (dens < 0.08) continue;
    for (let t = 0; t < m; t++)
      for (const o of art ? [1.78, 5.2] : [1.25])
        for (const d of [1, -1]) {
          // drive on the right: along +u the right-hand side is +v, along +v it is -u
          const s0 = (base + t) * L,
            s1 = s0 + L,
            off = alongU ? d * o : -d * o,
            a = alongU ? P(s0, j * g.cv + off) : P(i * g.cu + off, s0),
            b = alongU ? P(s1, j * g.cv + off) : P(i * g.cu + off, s1);
          if (!a || !b) continue;
          const h = unit(a, b),
            n = base + t,
            lane = line * 4 + (o > 3 ? 1 : 0) + (d > 0 ? 0 : 2);
          if (d > 0) q.cars.add(a, b, h, h, CLS.STREET, dens, n + 4096, lane, plat, 0.0012);
          else q.cars.add(b, a, [-h[0], -h[1]], [-h[0], -h[1]], CLS.STREET, dens, 4096 - n - 1, lane, plat, 0.0012);
        }
  }
  // signals where a main street meets another street with traffic
  if ((f & 5) !== 5 || !(au || av) || !runs(true) || !runs(false) || busy < 0.1) return;
  const ph = wrap(i * (longU ? 4 : 2) + j * (longU ? 2 : 4)),
    ru = au ? 9.5 : 4.6,
    rv = av ? 9.5 : 4.6;
  for (const [du, dv, along] of [
    [1, 0, 1],
    [-1, 0, 1],
    [0, 1, 0],
    [0, -1, 0],
  ] as const) {
    // the mast stands beyond the crossing on the right of oncoming drivers, its arm reaching over their lanes
    const R = along ? rv : ru,
      F = along ? ru : rv,
      su = along ? du * (F + 2.2) : -dv * (R + 1.2),
      sv = along ? du * (R + 1.2) : dv * (F + 2.2),
      p = P(i * g.cu + su, j * g.cv + sv);
    if (!p) continue;
    toWorld(g, i * g.cu + su + (along ? 0 : dv), j * g.cv + sv + (along ? -du : 0), W);
    const { b } = q,
      y = p[1],
      dir = Math.atan2(W[1] - cz - p[2], W[0] - cx - p[0]),
      arm = R * 0.72 + 1.2,
      H = 6.4;
    b.frame(p[0], y, p[2], dir);
    if (q.lod === 0)
      b.more(() =>
        b.whole(() => {
          b.use(MAT.STEEL, 29, 1);
          b.beam([0, 0, 0], [0, H + 0.3, 0], 0.24);
          b.beam([0, H, 0], [arm, H + 0.25, 0], 0.14);
          b.use(MAT.STEEL, 7, 1);
          for (const x of [arm - 0.2, arm - 3.4]) if (x > 1.5) b.box(x, 0, 0.42, 0.3, H - 0.85, H + 0.35, false, true);
        }),
      );
    const c = Math.cos(dir),
      t = Math.sin(dir),
      hd = Math.atan2(along ? -du * g.c : dv * g.s, along ? du * g.s : dv * g.c),
      phase = wrap(ph + (along ? 0 : 4)) / CYCLE;
    for (const x of [arm - 0.2, arm - 3.4])
      if (x > 1.5)
        q.lights.add(
          p[0] + x * c + Math.sin(hd) * 0.19,
          y + H - 0.25,
          p[2] + x * t - Math.cos(hd) * 0.19,
          LC.white,
          420,
          { mode: LM.SIGNAL, phase, hdg: hd, elev: 0.04, beam: 0.6 },
        );
  }
}
