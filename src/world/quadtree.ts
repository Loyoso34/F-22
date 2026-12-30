import * as THREE from 'three/webgpu';
import type { V3 } from '../core/math';
import type { TileResult } from './protocol';
import type { WorkerPool } from './pool';
import type { Horizon } from './horizon';
import type { TileStore } from './store';

/** Smallest tile with its own data; levels double in size from here. */
export const LEAF = 512;
const LEVELS = 11,
  R_EARTH = 6.371e6;
interface Node {
  key: number;
  lv: number;
  ix: number;
  iz: number;
  slot: number;
  lo: number;
  hi: number;
  sea: boolean;
  land: boolean;
  lakes: number;
  flat: boolean;
  rise: number;
  used: number;
  want: number;
  prio: number;
  kids: (Node | null)[];
  parent: Node | null;
  born: number;
}

/** Instance record: 16 floats. */
export const STRIDE = 16;
/** Growable list of visible patches for one draw. */
export class PatchList {
  readonly data: Float32Array;
  count = 0;
  constructor(readonly cap: number) {
    this.data = new Float32Array(cap * STRIDE);
  }
}
/** Is one of the marked sixteenths of a tile (see `Tile.lakes`) in the square of side `s` at u, v, all as shares of the tile? */
export function holds(lakes: number, u: number, v: number, s: number): boolean {
  const last = (x: number) => Math.min(3, Math.ceil((x + s) * 4 - 1e-6) - 1);
  for (let j = Math.floor(v * 4 + 1e-6); j <= last(v); j++)
    for (let i = Math.floor(u * 4 + 1e-6); i <= last(u); i++) if ((lakes >> (j * 4 + i)) & 1) return true;
  return false;
}
/** clear: height of the camera above the tops of the country around it. */
export interface ViewSpec {
  cam: V3;
  planes: THREE.Plane[];
  origin: V3;
  clear: number;
}

/**
 * Streaming quadtree over the whole planet-sized plane. Chooses detail by distance, keeps every ancestor of a drawn
 * patch resident, and falls back to an ancestor's data while a tile is still being generated.
 *
 * Neighbouring patches meet without gaps because choice of level and morphing use one measure, `far`: the horizontal
 * distance together with a height that is the same for every patch. A level hands over at R = k times its size. Finer
 * patches have taken the coarser shape completely when R is reached, and coarser ones only start to change behind the
 * farthest corner a finer patch can have.
 */
export class TileTree {
  private readonly roots: Node[] = [];
  private readonly nodes = new Map<number, Node>();
  private frame = 0;
  private inFlight = 0;
  /** detail factor: a patch splits while closer than k times its size */
  k = 2.0;
  kOut = 0.8;
  private kin = 2;
  private kout = 0.8;
  private visited = 0;
  onTile?: (lv: number, ix: number, iz: number, on: boolean) => void;
  readonly stats = { resident: 0, wanted: 0, drawn: 0, water: 0 };
  constructor(
    private readonly store: TileStore,
    private readonly pool: WorkerPool,
    private readonly horizon: Horizon,
  ) {
    // the four around the middle of the world come first
    for (const outer of [false, true])
      for (let b = -2; b < 2; b++)
        for (let a = -2; a < 2; a++)
          if ((a < -1 || a > 0 || b < -1 || b > 0) === outer) this.roots.push(this.node(LEVELS - 1, a, b, null));
  }
  private node(lv: number, ix: number, iz: number, parent: Node | null): Node {
    const key = (lv * 8192 + (ix + 4096)) * 8192 + (iz + 4096);
    let n = this.nodes.get(key);
    if (!n) {
      n = {
        key,
        lv,
        ix,
        iz,
        slot: -1,
        lo: parent ? parent.lo : -3000,
        hi: parent ? parent.hi : 4300,
        sea: true,
        land: true,
        lakes: 0,
        flat: false,
        rise: 1e4,
        used: 0,
        want: 0,
        prio: 0,
        kids: [null, null, null, null],
        parent,
        born: 0,
      };
      this.nodes.set(key, n);
    }
    return n;
  }
  /** Fraction of tiles needed for the current view that are ready. */
  progress = 0;
  /** A river or a lake may be in view. */
  lakes = false;

  /** Walk the tree for a view and fill the terrain and ocean patch lists. */
  select(v: ViewSpec, land: PatchList, water: PatchList, minLand = LEAF / 4, minWater = LEAF / 16) {
    this.frame++;
    land.count = water.count = 0;
    this.V = v;
    this.L = land;
    this.W = water;
    this.minL = minLand;
    this.minW = minWater;
    this.need = this.have = 0;
    this.lakes = false;
    // stay inside the tile cache: first give up detail behind the camera, then everywhere
    const load = this.visited / this.store.layers;
    this.visited = 0;
    if (load > 0.9) {
      if (this.kout > 0.45) this.kout *= 0.94;
      else this.kin = Math.max(0.9, this.kin * 0.97);
    } else if (load < 0.78) {
      if (this.kin < this.k) this.kin = Math.min(this.k, this.kin * 1.01);
      else this.kout = Math.min(this.kOut, this.kout * 1.02);
    } else this.kin = Math.min(this.kin, this.k);
    const first = this.nearest(0, 0);
    for (let i = 0; i < this.roots.length; i++) this.visit(this.roots[i < 4 ? i ^ first : i]);
    this.stats.wanted = this.visited;
    this.progress = this.need ? this.have / this.need : 0;
    this.stats.drawn = land.count;
    this.stats.water = water.count;
    this.stats.resident = this.store.layers - this.store.available;
  }
  private V!: ViewSpec;
  private L!: PatchList;
  private W!: PatchList;
  private minL = 0;
  private minW = 0;
  private need = 0;
  private have = 0;

  /**
   * Which quarter around a corner is nearest to the camera. Taken in the order of `i ^ nearest`, the quarters of every square go from near to
   * far, so what lies behind a hill or under a skirt is found hidden before its colour is worked out.
   */
  private nearest(x: number, z: number) {
    const c = this.V.cam;
    return (c[0] > x ? 1 : 0) | (c[2] > z ? 2 : 0);
  }
  /** Horizontal distance to a square. */
  private across(x0: number, z0: number, s: number) {
    const c = this.V.cam,
      dx = Math.max(x0 - c[0], 0, c[0] - x0 - s),
      dz = Math.max(z0 - c[2], 0, c[2] - z0 - s);
    return Math.sqrt(dx * dx + dz * dz);
  }
  /** Distance that decides about detail. */
  private far(x0: number, z0: number, s: number) {
    const d = this.across(x0, z0, s),
      h = this.V.clear;
    return Math.sqrt(d * d + h * h);
  }
  /** 0 outside the view, 1 potentially visible. */
  private visible(x0: number, z0: number, s: number, lo: number, hi: number) {
    const d = this.across(x0, z0, s),
      o = this.V.origin,
      c = this.V.cam,
      drop0 = (d * d) / (2 * R_EARTH),
      fx = Math.max(Math.abs(x0 - c[0]), Math.abs(x0 + s - c[0])),
      fz = Math.max(Math.abs(z0 - c[2]), Math.abs(z0 + s - c[2])),
      drop1 = (fx * fx + fz * fz) / (2 * R_EARTH);
    // beyond the horizon: compare with the tangent distance for the camera and for the patch top
    const hc = Math.sqrt(2 * R_EARTH * Math.max(2, c[1])),
      ht = Math.sqrt(2 * R_EARTH * Math.max(1, hi));
    if (d > hc + ht) return 0;
    const ax = x0 - o[0],
      az = z0 - o[2],
      y0 = lo - drop1,
      y1 = hi - drop0;
    for (const p of this.V.planes) {
      const n = p.normal;
      if (n.x * (n.x > 0 ? ax + s : ax) + n.y * (n.y > 0 ? y1 : y0) + n.z * (n.z > 0 ? az + s : az) + p.constant < 0)
        return 0;
    }
    return 1;
  }
  private visit(n: Node) {
    const s = LEAF * 2 ** n.lv,
      x0 = n.ix * s,
      z0 = n.iz * s,
      d = this.far(x0, z0, s),
      vis = this.visible(x0, z0, s, n.lo, n.hi),
      k = vis ? this.kin : this.kout;
    n.used = this.frame;
    this.visited++;
    if (n.slot < 0) {
      this.want(n, d, vis);
      if (n.lv === LEVELS - 1) return;
    }
    if (vis) {
      this.need++;
      if (n.slot >= 0) this.have++;
    }
    if (n.lv > 0 && !n.flat && d < k * s) {
      const h = s / 2,
        first = this.nearest(x0 + h, z0 + h);
      for (let i = 0; i < 4; i++) {
        const q = i ^ first,
          x = x0 + (q & 1) * h,
          z = z0 + (q >> 1) * h;
        if (this.far(x, z, h) < k * s) {
          this.visit(n.kids[q] ?? (n.kids[q] = this.node(n.lv - 1, n.ix * 2 + (q & 1), n.iz * 2 + (q >> 1), n)));
          continue;
        }
        // a quarter beyond the reach of the finer level stays with this one
        if (vis && this.visible(x, z, h, n.lo, n.hi) && !this.horizon.hides(x, z, h, n.hi)) {
          this.quarter(n, x, z, h, this.L, true);
          this.quarter(n, x, z, h, this.W, false);
        }
      }
      return;
    }
    if (vis && !this.horizon.hides(x0, z0, s, n.hi)) {
      this.emit(n, x0, z0, s, n.lv, 1, this.L, this.minL, true);
      this.emit(n, x0, z0, s, n.lv, 1, this.W, this.minW, false);
    }
  }
  /** The loaded tile whose data a patch of `n` is drawn with, or null if there is nothing of this kind to draw. */
  private source(n: Node, land: boolean): Node | null {
    let a: Node | null = n;
    while (a && a.slot < 0) a = a.parent;
    return a && (land ? a === n && !n.land && n.hi < -1.5 : a === n && !n.sea) ? null : a;
  }
  private quarter(n: Node, x0: number, z0: number, h: number, out: PatchList, land: boolean) {
    const a = this.source(n, land);
    if (a) this.write(n, a, x0, z0, h, h * 2, 1, out);
  }
  /** Emit a patch, or split it further using the same tile data where the camera is close. */
  private emit(
    n: Node,
    x0: number,
    z0: number,
    s: number,
    lv: number,
    depth: number,
    out: PatchList,
    min: number,
    land: boolean,
  ) {
    const a = this.source(n, land);
    if (!a) return;
    const d = this.far(x0, z0, s),
      h = s / 2,
      first = this.nearest(x0 + h, z0 + h);
    if (s > min && (lv <= 0 || n.flat) && d < this.kin * s) {
      for (let i = 0; i < 4; i++) {
        const q = i ^ first,
          x = x0 + (q & 1) * h,
          z = z0 + (q >> 1) * h;
        if (!this.visible(x, z, h, n.lo, n.hi)) continue;
        if (this.far(x, z, h) < this.kin * s) this.emit(n, x, z, h, lv - 1, depth + 1, out, min, land);
        else this.write(n, a, x, z, h, s, depth, out);
      }
      return;
    }
    // relief and shorelines need the full resolution of the height data, flat ground and open water do not
    const fine = land && (n.rise > Math.max(d, s) * 0.025 || (n.sea && n.land && s <= 4096));
    if (fine && s > min) {
      for (let i = 0; i < 4; i++) {
        const q = i ^ first,
          x = x0 + (q & 1) * h,
          z = z0 + (q >> 1) * h;
        if (this.visible(x, z, h, n.lo, n.hi)) this.write(n, a, x, z, h, s, depth, out);
      }
    } else this.write(n, a, x0, z0, s, fine ? s * 2 : s, depth, out); // the smallest patches already have the spacing of the next level there
  }
  /** One instance record: a square of side `s` whose detail level hands over to the next one as decided by `level`. */
  private write(n: Node, a: Node, x0: number, z0: number, s: number, level: number, depth: number, out: PatchList) {
    if (out.count >= out.cap) return;
    const o = out.count++ * STRIDE,
      D = out.data,
      A = LEAF * 2 ** a.lv,
      own = depth === 1 && a === n;
    let p: Node | null = own ? a.parent : a;
    while (p && p.slot < 0) p = p.parent;
    if (!p) p = a;
    const P = LEAF * 2 ** p.lv;
    D[o] = x0 - this.V.origin[0];
    D[o + 1] = z0 - this.V.origin[2];
    D[o + 2] = s;
    D[o + 3] = this.kin * 2 * level;
    D[o + 4] = (x0 - a.ix * A) / A;
    D[o + 5] = (z0 - a.iz * A) / A;
    D[o + 6] = s / A;
    D[o + 7] = a.slot;
    D[o + 8] = (x0 - p.ix * P) / P;
    D[o + 9] = (z0 - p.iz * P) / P;
    D[o + 10] = s / P;
    D[o + 11] = p.slot;
    D[o + 12] = own && p !== a ? 1 : 0;
    D[o + 13] = Math.min(0.5 + 0.36 / this.kin, 0.94);
    D[o + 14] = this.V.clear;
    D[o + 15] = out === this.W ? level / s : n.rise; // water has no skirts; it needs to know when a patch belongs to the next level
    if (out === this.L && a.lakes && !this.lakes) this.lakes = holds(a.lakes, D[o + 4], D[o + 5], D[o + 6]);
  }
  private want(n: Node, d: number, vis: number) {
    const s = LEAF * 2 ** n.lv;
    n.want = this.frame;
    n.prio = (n.lv === LEVELS - 1 ? 1e6 : 0) + (s / Math.max(d, s * 0.25)) * (vis ? 4 : 1) + n.lv * 0.02;
    if (n.born === -1) return;
    n.born = -1;
    this.inFlight++;
    this.pool.run<TileResult>(
      { kind: 'tile', x0: n.ix * s, z0: n.iz * s, size: s } as never,
      () => (this.frame - n.want > 20 ? -1 : n.prio),
      (t) => {
        this.inFlight--;
        this.ready.push([n, t]);
      },
      () => {
        this.inFlight--;
        n.born = 0;
      },
    );
  }
  private readonly ready: [Node, TileResult][] = [];
  /** Upload finished tiles, a few per frame. */
  pump(max: number) {
    for (let i = 0; i < max && this.ready.length; i++) {
      const [n, t] = this.ready.shift()!;
      if (this.nodes.get(n.key) !== n) continue;
      let slot = this.store.take();
      if (slot < 0) {
        const v = this.victim();
        if (!v) {
          n.born = 0;
          continue;
        }
        slot = v.slot;
        this.drop(v);
      }
      this.store.upload(slot, t);
      n.slot = slot;
      n.lo = Math.min(t.lo, 0) - 2;
      n.hi = t.hi + 2;
      n.rise = t.hi - t.lo;
      if (t.sea) n.hi = Math.max(n.hi, 1);
      n.sea = t.sea;
      n.land = t.land;
      n.lakes = t.lakes;
      n.flat = !t.land && t.hi < -45;
      n.born = 1;
      if (n.lv === 0) this.onTile?.(n.lv, n.ix, n.iz, true);
    }
  }
  /** Least recently used tile that no drawn patch depends on. */
  private victim(): Node | null {
    let b: Node | null = null;
    for (const n of this.nodes.values())
      if (
        n.slot >= 0 &&
        n.used < this.frame - 2 &&
        n.lv < LEVELS - 1 &&
        !n.kids.some((c) => c && c.slot >= 0) &&
        (!b || n.used < b.used)
      )
        b = n;
    return b;
  }
  private drop(n: Node) {
    if (n.lv === 0 && n.slot >= 0) this.onTile?.(0, n.ix, n.iz, false);
    n.slot = -1;
    n.born = 0;
    for (const c of n.kids) if (c) this.drop(c);
    if (n.parent) {
      const i = n.parent.kids.indexOf(n);
      if (i >= 0) n.parent.kids[i] = null;
    }
    this.nodes.delete(n.key);
  }
  get loading() {
    return this.inFlight + this.ready.length;
  }
}
