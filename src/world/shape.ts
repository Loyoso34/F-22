import type { Rdt } from '../core/rdt';
import { clamp, lerp, sat, smooth, hyp } from '../core/math';
import { SURF } from '../sim/gear';
import { AIRFIELDS, LAKES, PITS, PLAYA, SHAPES } from './design';
import type { Pt } from './design';
import { G, fbm2, gully, noise2 } from './noise';
import { BiomeRaster, HeightRaster } from './raster';
import type { RasterMeta } from './raster';
import { BlockMap, GRIDS, gridAt, toGrid, toWorld } from '../city/lattice';
import { APRON_FILLET, merge, pavings, reach, within } from './pavement';
import type { Paving } from './pavement';
import { RoadNet } from './roads';

export interface WorldData {
  macro: Rdt;
  metro: Rdt;
  canyon: Rdt;
  biome: Rdt;
  /** street-grid block map */
  blocks?: Rdt;
  rivers: Uint8Array;
  meta: Record<'macro' | 'metro' | 'canyon', RasterMeta> & {
    biome: { n: number; cell: number; x0: number; z0: number };
  };
}

/** Closed polygon in metres with fast signed distance (positive inside). */
export class Poly {
  readonly s: Float64Array;
  x0 = 1e9;
  z0 = 1e9;
  x1 = -1e9;
  z1 = -1e9;
  constructor(pts: Pt[], scale = 1000) {
    const n = pts.length;
    this.s = new Float64Array(n * 4);
    pts.forEach((p, i) => {
      const q = pts[(i + 1) % n],
        a = p[0] * scale,
        b = p[1] * scale;
      this.s.set([a, b, q[0] * scale - a, q[1] * scale - b], i * 4);
      this.x0 = Math.min(this.x0, a);
      this.x1 = Math.max(this.x1, a);
      this.z0 = Math.min(this.z0, b);
      this.z1 = Math.max(this.z1, b);
    });
  }
  near(x: number, z: number, m: number) {
    return x > this.x0 - m && x < this.x1 + m && z > this.z0 - m && z < this.z1 + m;
  }
  overlaps(x0: number, z0: number, x1: number, z1: number, m: number) {
    return x1 > this.x0 - m && x0 < this.x1 + m && z1 > this.z0 - m && z0 < this.z1 + m;
  }
  sd(x: number, z: number): number {
    const s = this.s;
    let d = 1e30,
      w = false;
    for (let i = 0; i < s.length; i += 4) {
      const px = x - s[i],
        pz = z - s[i + 1],
        ex = s[i + 2],
        ez = s[i + 3],
        t = sat((px * ex + pz * ez) / (ex * ex + ez * ez)),
        qx = px - ex * t,
        qz = pz - ez * t,
        q = qx * qx + qz * qz;
      if (q < d) d = q;
      const a = pz >= 0,
        b = pz < ez,
        c = ex * pz > ez * px;
      if ((a && b && c) || (!a && !b && !c)) w = !w;
    }
    return w ? Math.sqrt(d) : -Math.sqrt(d);
  }
}
export interface Fill {
  p: Poly;
  kind: 'fill' | 'cut' | 'pit';
  /** height of the ground, of the bed, or of the water in a pit */
  h: number;
  edge: number;
  name?: string;
}
interface Strip {
  x: number;
  z: number;
  ux: number;
  uz: number;
  hl: number;
  hw: number;
  surf: number;
}
export interface AirfieldGeo {
  id: string;
  elev: number;
  ground: Poly;
  runways: Strip[];
  taxi: Strip[];
  aprons: { p: Poly; surf: number }[];
  /** grass that takes away from the aprons */
  lawns: Poly[];
  /** the same with shoulders */
  all: { s: Paving; r: number }[];
  cx: number;
  cz: number;
  r: number;
}

/** River segments: ax az dx dz halfwidth0 halfwidth1 level0 level1 */
const RS = 10,
  CELL = 1024,
  /** the sea takes over where a river stands lower than this, in metres */
  TIDE = 0.35;
/** Water level a share t along a segment, following the slopes at both of its ends. */
const riverLevel = (R: Float64Array, i: number, t: number) => {
  const u = 1 - t;
  return u * u * ((1 + 2 * t) * R[i + 6] + t * R[i + 8]) + t * t * ((3 - 2 * t) * R[i + 7] - u * R[i + 9]);
};

/** Shore of a flooded pit between four lines of the street grid: straight sides, round corners, edges worn by the years. */
function shoreline([i0, j0, i1, j1]: readonly number[]): Poly {
  const g = GRIDS[0],
    n = 48,
    o = [0, 0],
    hu = ((i1 - i0) * g.cu) / 2 - 28,
    hv = ((j1 - j0) * g.cv) / 2 - 58;
  return new Poly(
    Array.from({ length: n }, (_, k) => {
      const a = (k / n) * 2 * Math.PI,
        c = Math.cos(a),
        s = Math.sin(a),
        m = (0.95 + 0.09 * noise2(c * 1.7 + i0 * 5.3, s * 1.7 + j0 * 3.7, 87)) / (c ** 6 + s ** 6) ** (1 / 6);
      toWorld(g, ((i0 + i1) / 2) * g.cu + c * m * hu, ((j0 + j1) / 2) * g.cv + s * m * hv, o);
      return [o[0], o[1]] as Pt;
    }),
    1,
  );
}

/** Everything needed to know the ground anywhere. One instance per thread. */
export class WorldShape {
  readonly macro: HeightRaster;
  readonly metro: HeightRaster;
  readonly canyon: HeightRaster;
  readonly biome: BiomeRaster;
  readonly fills: Fill[];
  readonly fields: AirfieldGeo[];
  readonly river: Float64Array;
  /** share of river water at both ends of every segment that the sea reaches; none where the river stands above it */
  private readonly brown: Float32Array;
  private readonly hash = new Map<number, number[]>();
  /** outputs of the last at() / finish() call */
  h = 0;
  water = 0;
  inland = false;
  bank = 1e9;
  private readonly lakes = LAKES.map((l) => ({
    x: l.x * 1000,
    z: l.z * 1000,
    a: l.a * 1000,
    b: l.b * 1000,
    c: Math.cos((l.ang * Math.PI) / 180),
    s: Math.sin((l.ang * Math.PI) / 180),
    level: l.level,
  }));
  private readonly playa = new Poly(PLAYA.shore);
  /** kinds of city blocks, for the street grids */
  readonly blocks: Uint8Array | null;
  constructor(d: WorldData) {
    this.blocks = (d.blocks?.data as Uint8Array | undefined) ?? null;
    this.macro = new HeightRaster(d.macro as never, d.meta.macro);
    this.metro = new HeightRaster(d.metro as never, d.meta.metro);
    this.canyon = new HeightRaster(d.canyon as never, d.meta.canyon);
    this.biome = new BiomeRaster(d.biome, d.meta.biome);
    this.fills = SHAPES.map((s) => ({ p: new Poly(s.pts), kind: s.kind, h: s.h, edge: s.edge, name: s.name }));
    for (const boxes of PITS) {
      const p = boxes.map(shoreline);
      let low = 1e9;
      for (const { s } of p) for (let i = 0; i < s.length; i += 4) low = Math.min(low, this.base(s[i], s[i + 1]));
      for (const q of p) this.fills.push({ p: q, kind: 'pit', h: low - 1.2, edge: 16, name: 'lake' });
    }
    this.fields = AIRFIELDS.map((a) => {
      const strip = (p: Pt, q: Pt, w: number, surf: number, ext = 0): Strip => {
        const dx = q[0] - p[0],
          dz = q[1] - p[1],
          l = hyp(dx, dz);
        return {
          x: (p[0] + q[0]) * 500,
          z: (p[1] + q[1]) * 500,
          ux: dx / l,
          uz: dz / l,
          hl: l * 500 + ext,
          hw: w / 2,
          surf,
        };
      };
      const S = (k: 'concrete' | 'asphalt') => (k === 'concrete' ? SURF.CONCRETE : SURF.ASPHALT);
      const runways = a.runways.map((r) => {
        const t = (r.hdg * Math.PI) / 180;
        return {
          x: r.x * 1000,
          z: r.z * 1000,
          ux: Math.sin(t),
          uz: -Math.cos(t),
          hl: r.len / 2,
          hw: r.wid / 2,
          surf: S(r.surface),
        };
      });
      const ground = new Poly(a.ground),
        cx = (ground.x0 + ground.x1) / 2,
        cz = (ground.z0 + ground.z1) / 2;
      return {
        id: a.id,
        elev: a.elev,
        ground,
        runways,
        taxi: a.taxiways.flatMap((t) =>
          t.pts.slice(1).map((q, i) => strip(t.pts[i], q, t.w, SURF.ASPHALT, t.w / 2 - 1)),
        ),
        aprons: a.aprons.map((p) => ({ p: new Poly(p.pts), surf: S(p.kind) })),
        lawns: (a.lawns ?? []).map((p) => new Poly(p)),
        all: pavings(a).map((s) => ({ s, r: reach(s) })),
        cx,
        cz,
        r: hyp(ground.x1 - cx, ground.z1 - cz) + 400,
      };
    });
    // --- rivers
    const v = new DataView(d.rivers.buffer, d.rivers.byteOffset),
      n = v.getUint32(0, true),
      off = Array.from({ length: n + 1 }, (_, i) => v.getUint32(8 + i * 4, true)),
      b = 8 + (n + 1) * 4;
    const at = (i: number, k: number) => v.getFloat32(b + (i * 4 + k) * 4, true),
      out: number[] = [],
      brown: number[] = [],
      half = Float64Array.from({ length: off[n] }, (_, i) => at(i, 2) / 2);
    // a river that ends in another one must not bulge out of its far bank
    for (let r = 0; r < n; r++)
      for (let e = off[r + 1] - 1; e > off[r] + 1; e--) {
        let room = 0;
        for (let q = 0; q < n; q++)
          for (let i = q === r ? off[n] : off[q]; i < off[q + 1] - 1; i++) {
            const ex = at(i + 1, 0) - at(i, 0),
              ez = at(i + 1, 1) - at(i, 1),
              px = at(e, 0) - at(i, 0),
              pz = at(e, 1) - at(i, 1);
            if (Math.abs(px) > 1500 || Math.abs(pz) > 1500) continue;
            const t = sat((px * ex + pz * ez) / (ex * ex + ez * ez));
            room = Math.max(room, lerp(at(i, 2), at(i + 1, 2), t) / 2 - hyp(px - ex * t, pz - ez * t));
          }
        if (room <= 0) break;
        half[e] = Math.min(half[e], Math.max(3, room));
      }
    // levels run through the given points as a smooth curve that never rises: a kink in the surface would show as a line across the water
    const len = (i: number) => hyp(at(i + 1, 0) - at(i, 0), at(i + 1, 1) - at(i, 1)) || 1,
      fall = (i: number) => (at(i + 1, 3) - at(i, 3)) / len(i);
    const slope = (i: number, r: number) => {
      if (i === off[r]) return fall(i);
      if (i === off[r + 1] - 1) return fall(i - 1);
      const p = fall(i - 1),
        q = fall(i),
        a = len(i - 1),
        c = len(i);
      return p * q <= 0 ? 0 : (3 * (a + c)) / ((2 * c + a) / p + (c + 2 * a) / q);
    };
    for (let r = 0; r < n; r++)
      for (let i = off[r], tidal = 0; i < off[r + 1] - 1; i++) {
        // where the tide comes up a river, its brown water thins out on the way to the sea
        const share = () => 1 - 0.65 * smooth(0, 3000, tidal);
        brown.push(share());
        if (at(i + 1, 3) <= TIDE) tidal += len(i);
        brown.push(share());
        out.push(
          at(i, 0),
          at(i, 1),
          at(i + 1, 0) - at(i, 0),
          at(i + 1, 1) - at(i, 1),
          half[i],
          half[i + 1],
          at(i, 3),
          at(i + 1, 3),
          slope(i, r) * len(i),
          slope(i + 1, r) * len(i),
        );
      }
    this.river = new Float64Array(out);
    this.brown = new Float32Array(brown);
    for (let i = 0; i < out.length; i += RS) {
      const M = 420,
        x0 = Math.min(out[i], out[i] + out[i + 2]) - M,
        x1 = Math.max(out[i], out[i] + out[i + 2]) + M,
        z0 = Math.min(out[i + 1], out[i + 1] + out[i + 3]) - M,
        z1 = Math.max(out[i + 1], out[i + 1] + out[i + 3]) + M;
      for (let c = Math.floor(z0 / CELL); c <= Math.floor(z1 / CELL); c++)
        for (let a = Math.floor(x0 / CELL); a <= Math.floor(x1 / CELL); a++) {
          const k = c * 4096 + a;
          const l = this.hash.get(k);
          if (l) l.push(i);
          else this.hash.set(k, [i]);
        }
    }
  }
  /** River segments that can influence a rectangle. */
  riversIn(x0: number, z0: number, x1: number, z1: number): number[] {
    if (x1 - x0 > 40000) {
      const a: number[] = [];
      for (let i = 0; i < this.river.length; i += RS)
        if (
          this.river[i] > x0 - 900 &&
          this.river[i] < x1 + 900 &&
          this.river[i + 1] > z0 - 900 &&
          this.river[i + 1] < z1 + 900
        )
          a.push(i);
      return a;
    }
    const s = new Set<number>();
    for (let c = Math.floor(z0 / CELL); c <= Math.floor(z1 / CELL); c++)
      for (let a = Math.floor(x0 / CELL); a <= Math.floor(x1 / CELL); a++) {
        const l = this.hash.get(c * 4096 + a);
        if (l) for (const i of l) s.add(i);
      }
    return [...s];
  }

  base(x: number, z: number): number {
    let h = this.macro.sample(x, z);
    const a = this.metro.inside(x, z);
    if (a > 200) h += (this.metro.sample(x, z) - h) * smooth(200, 1400, a);
    const c = this.canyon.inside(x, z);
    if (c > 200) h += (this.canyon.sample(x, z) - h) * smooth(200, 1400, c);
    return h;
  }
  private net: RoadNet | null = null;
  private making = false;
  /** Main roads; built on first use because their profiles follow the ground. */
  get roads(): RoadNet {
    if (!this.net) {
      this.making = true;
      const map = this.blocks ? new BlockMap(this.blocks) : null,
        w = [0, 0];
      const town = (x: number, z: number) => {
        const g = gridAt(x, z);
        if (!g || !map) return false;
        toGrid(g, x, z, w);
        const q = map.index(g, Math.floor(w[0] / g.cu), Math.floor(w[1] / g.cv));
        return q >= 0 && map.d[q] > 0;
      };
      this.net = new RoadNet((x, z) => {
        const h = this.at(x, z),
          l = this.inland ? this.water : 0,
          wet = h < l + 0.05;
        return { h: wet ? l : h, water: wet, town: town(x, z) };
      });
      this.making = false;
      this.cells.clear();
    }
    return this.net;
  }
  private readonly cells = new Map<number, { r: number[]; f: Fill[]; a: AirfieldGeo[]; road: number[] }>();
  /** Ground height at a point, with the same function the terrain tiles use for corners `spacing` apart. Allocation-free after the first visit to a cell. */
  at(x: number, z: number, spacing = 4): number {
    const e = 24,
      h = this.base(x, z),
      sx = (this.base(x + e, z) - this.base(x - e, z)) / (2 * e),
      sz = (this.base(x, z + e) - this.base(x, z - e)) / (2 * e);
    const i = Math.floor(x / CELL),
      j = Math.floor(z / CELL),
      k = j * 4096 + i;
    let c = this.cells.get(k);
    if (!c) {
      if (this.cells.size > 4000) this.cells.clear();
      c = { r: this.hash.get(k) ?? NONE, ...this.shapesIn(i * CELL, j * CELL, (i + 1) * CELL, (j + 1) * CELL) };
      this.cells.set(k, c);
    }
    this.nearRiver(x, z, c.r, spacing);
    return this.finish(x, z, h, sx, sz, spacing, this.rb, this.rh, this.rl, c.f, c.a, c.road);
  }
  /**
   * Can things in a rectangle that rise to `h` metres be left out of what water mirrors? The view down to the edge of the water goes up as
   * steeply behind it, and passes over what is lower and stands far back; the little that remains hides behind the first houses, and waves
   * blur it away.
   */
  inlandOnly(x0: number, z0: number, x1: number, z1: number, h: number): boolean {
    if (h > 120) return false;
    const m = 300 + 15 * h,
      s = Math.max(64, (x1 - x0) / 32);
    for (let z = z0 - m; z <= z1 + m; z += s)
      for (let x = x0 - m; x <= x1 + m; x += s) if (this.at(x, z, s) < (this.inland ? this.water : 0)) return false;
    return true;
  }
  /** Level of the nearest river or lake within `reach` metres of a point, or 0 where there is only the sea. */
  freshWater(x: number, z: number, reach: number): number {
    let b = reach,
      level = 0;
    if (this.base(x, z) < 0) return 0;
    for (const l of this.lakes) {
      const dx = x - l.x,
        dz = z - l.z,
        d = (hyp((dx * l.c + dz * l.s) / l.a, (-dx * l.s + dz * l.c) / l.b) - 1) * Math.min(l.a, l.b);
      if (d < b) {
        b = d;
        level = l.level;
      }
    }
    for (const f of this.fills)
      if (f.kind === 'pit' && f.p.near(x, z, b)) {
        const d = -f.p.sd(x, z);
        if (d < b) {
          b = d;
          level = f.h;
        }
      }
    this.nearRiver(x, z, this.riversIn(x - reach, z - reach, x + reach, z + reach));
    return this.rb < b ? this.rl : level;
  }
  /** Metres from the shore of the dry lake, positive on its floor; far below zero anywhere else. */
  clay(x: number, z: number): number {
    const p = this.playa;
    return p.near(x, z, 1200) ? p.sd(x, z) + 340 * fbm2(x / 1500, z / 1500, 5, 83) : -1e9;
  }
  private rb = 1e9;
  private rh = 0;
  private rl = 0;
  private nearRiver(x: number, z: number, riv: number[], cell = 0) {
    const R = this.river;
    let b = 1e9;
    for (let q = 0; q < riv.length; q++) {
      const i = riv[q];
      if (Math.max(R[i + 4], R[i + 5]) < cell * 0.22) continue;
      const px = x - R[i],
        pz = z - R[i + 1],
        ex = R[i + 2],
        ez = R[i + 3],
        t = sat((px * ex + pz * ez) / (ex * ex + ez * ez)),
        d = hyp(px - ex * t, pz - ez * t) - R[i + 4] - (R[i + 5] - R[i + 4]) * t;
      if (d < b) {
        b = d;
        this.rh = R[i + 4] + (R[i + 5] - R[i + 4]) * t;
        this.rl = riverLevel(R, i, t);
      }
    }
    this.rb = b;
  }
  /**
   * Rasterise river distance, half width, level and the share of river water in the sea onto a grid; far cheaper than
   * per-sample searches on large tiles.
   */
  riverGrid(
    x0: number,
    z0: number,
    cell: number,
    n: number,
    rb: Float32Array,
    rh: Float32Array,
    rl: Float32Array,
    rf: Float32Array,
  ) {
    rb.fill(1e9);
    rf.fill(0);
    const x1 = x0 + n * cell,
      z1 = z0 + n * cell,
      R = this.river,
      M = cell > 200 ? 0 : 420;
    for (const i of this.riversIn(x0, z0, x1, z1)) {
      const ax = R[i],
        az = R[i + 1],
        ex = R[i + 2],
        ez = R[i + 3],
        w0 = R[i + 4],
        w1 = R[i + 5],
        m = M + Math.max(w0, w1) + cell,
        q = 1 / (ex * ex + ez * ez);
      if (Math.max(w0, w1) < cell * 0.22) continue;
      const i0 = Math.max(0, Math.ceil((Math.min(ax, ax + ex) - m - x0) / cell)),
        i1 = Math.min(n - 1, Math.floor((Math.max(ax, ax + ex) + m - x0) / cell)),
        j0 = Math.max(0, Math.ceil((Math.min(az, az + ez) - m - z0) / cell)),
        j1 = Math.min(n - 1, Math.floor((Math.max(az, az + ez) + m - z0) / cell));
      for (let j = j0; j <= j1; j++)
        for (let k = i0; k <= i1; k++) {
          const px = x0 + k * cell - ax,
            pz = z0 + j * cell - az,
            t = sat((px * ex + pz * ez) * q),
            dx = px - ex * t,
            dz = pz - ez * t,
            w = w0 + (w1 - w0) * t,
            d = Math.sqrt(dx * dx + dz * dz) - w,
            o = j * n + k;
          if (d < rb[o]) {
            rb[o] = d;
            rh[o] = w;
            rl[o] = riverLevel(R, i, t);
            rf[o] = rl[o] > TIDE ? 0 : lerp(this.brown[(i / RS) * 2], this.brown[(i / RS) * 2 + 1], t);
          }
        }
    }
  }
  shapesIn(x0: number, z0: number, x1: number, z1: number, m = 220): { f: Fill[]; a: AirfieldGeo[]; road: number[] } {
    return {
      road: this.making ? NONE : this.roads.within(x0, z0, x1, z1, true),
      f: this.fills.filter((f) => f.p.overlaps(x0, z0, x1, z1, m)),
      a: this.fields.filter((f) => f.ground.overlaps(x0, z0, x1, z1, m)),
    };
  }

  /**
   * Adds everything below raster resolution to a base height. (sx, sz) is the base gradient; `spacing` is the
   * sample distance, which band-limits detail and keeps thin edges from aliasing on distant tiles.
   */
  finish(
    x: number,
    z: number,
    h: number,
    sx: number,
    sz: number,
    spacing: number,
    rb: number,
    rh: number,
    rl: number,
    fills: Fill[],
    fields: AirfieldGeo[],
    road: number[] = NONE,
  ): number {
    this.water = 0;
    this.inland = false;
    this.bank = 1e9;
    const met = this.metro.inside(x, z),
      wild = met > 0 ? smooth(3000, 0, met) : 1,
      can = this.canyon.inside(x, z) > 800;
    if (h > 0.6 && wild > 0) {
      // --- gullies and ridges aligned with the fall line, amplitude follows steepness
      const s = hyp(sx, sz),
        k = smooth(0.035, 0.36, s) * wild * smooth(2, 30, h);
      if (k > 0.004) {
        const wx = noise2(x / 330, z / 330, 21) * 90 + noise2(x / 90, z / 90, 23) * 26,
          wz = noise2(x / 330, z / 330, 22) * 90 + noise2(x / 90, z / 90, 24) * 26,
          gx = x + (can ? 0.25 : 1) * wx,
          gz = z + (can ? 0.25 : 1) * wz;
        const dx = -sz * 2.4,
          dz = sx * 2.4,
          m = 0.75 + 0.6 * noise2(x / 1700, z / 1700, 25);
        let l = can ? 58 : 430,
          a = (can ? 2.6 : 30) * k * m,
          bx = 0,
          bz = 0;
        for (let o = 0; o < 4 && l > spacing * 2.2; o++) {
          gully(gx / l + o * 7.7, gz / l - o * 3.1, dx - bz * 1.1, dz + bx * 1.1);
          h += (G.v * 0.62 + 0.1) * a;
          bx += G.dx * 0.55;
          bz += G.dz * 0.55;
          a *= 0.42;
          l *= 0.47;
        }
        // --- broken rock faces: ridged, not aligned with the slope
        if (spacing < 24) {
          const r = smooth(0.38, 0.8, s) * wild;
          if (r > 0) {
            let q = 0,
              f = 1 / 46,
              w = 3.4;
            for (let o = 0; o < 4 && 1 / f > spacing * 2.2; o++) {
              q += (0.42 - Math.abs(noise2(x * f, z * f + h * f * 0.6, 26 + o))) * w;
              f *= 2.1;
              w *= 0.5;
            }
            h += q * r * (can ? 0.5 : 1);
          }
        }
      }
      // --- broad undulation of open country and small surface relief
      const u = wild * smooth(0.6, 9, h);
      if (spacing < 160)
        h +=
          fbm2(x / 730, z / 730, spacing < 30 ? 5 : 3, 40) * u * (1.6 + 9 * smooth(0.008, 0.08, s)) * (can ? 0.4 : 1);
      if (spacing < 8) h += noise2(x / 23, z / 23, 61) * u * 0.35;
    }
    // --- irregular natural shoreline away from the surveyed city coast
    if (h > -7 && h < 7 && wild > 0 && spacing < 260)
      h += fbm2(x / 410, z / 410, spacing < 40 ? 6 : 3, 71, 0.55) * 1.5 * wild * (1 - Math.abs(h) / 7);
    // --- marshes lie barely above the water; sloughs follow the flow to the sea, ponds lie between them
    if (h > 0.05 && h < 9 && x > -76000 && x < 0 && z > 12000 && z < 80000) {
      const wet = this.biome.sample(x, z)[3],
        k = wet * smooth(9, 5, h);
      if (k > 0.02) {
        h += (0.3 + 0.16 * h - h) * k;
        const u = x * 0.49 + z * 0.872,
          v = x * 0.872 - z * 0.49,
          o = spacing < 40 ? 5 : 3;
        h -=
          1.15 *
          k *
          Math.max(
            smooth(0.15, 0.31, fbm2(u / 2300, v / 520, o, 101)),
            0.85 * smooth(0.24, 0.36, fbm2(x / 340, z / 340, o, 102)),
          );
        h += k * (h < 0 ? -0.35 : 0.12) * smooth(0, 0.07, Math.abs(h)); // peat banks: hardly any ground lies within a hand's breadth of the water
      }
    }
    // --- lakes
    for (const l of this.lakes) {
      const dx = x - l.x,
        dz = z - l.z;
      if (Math.abs(dx) > l.a * 1.8 || Math.abs(dz) > l.a * 1.8) continue;
      const r = hyp((dx * l.c + dz * l.s) / l.a, (-dx * l.s + dz * l.c) / l.b) + fbm2(x / 2100, z / 2100, 5, 81) * 0.2;
      if (r < 1.6) {
        const t = smooth(0.985, 1.6, r);
        h =
          l.level +
          (h - l.level) * t +
          (r < 1 ? -26 * smooth(1, 0.55, r) - 0.4 * smooth(1, 0.98, r) : 2.0 * smooth(1, 1.02, r) * (1 - t));
        if (r > 1) h = Math.max(h, l.level + 1.6 * smooth(1, 1.02, r) - Math.max(0, r - 1.13) * l.b * 0.45); // where the land falls away behind the shore, a low ridge holds the water back
        if (r < 1.12) {
          this.water = l.level;
          this.inland = true;
        }
      }
    }
    // --- the dry lake, as level as the water has left it
    const dry = this.clay(x, z);
    if (dry > -170) h += (PLAYA.level - h) * smooth(-170, 10, dry);
    // --- rivers
    const lake = this.inland;
    this.bank = lake ? 1e9 : rb;
    if (rb < 420) {
      const grow = Math.min(rh, Math.max(0, spacing * 0.45 - rh)),
        b = rb - grow + noise2(x / 60, z / 60, 90) * Math.min(6, rh * 0.2) * (spacing < 40 ? 1 : 0);
      if (b < 0) h = Math.min(h, rl - 0.5 - (1.2 + rh * 0.07) * (1 - (1 + b / (rh + grow)) ** 2));
      else if (h > rl - 0.2) {
        const B = clamp(Math.abs(h - rl) * 2.3, 22, 360);
        h = rl + 0.55 + (h - rl - 0.55) * smooth(0, B, b);
      }
      // where the ground beside it is lower than the water, a river runs between banks of its own
      const lip = clamp(spacing * 1.5, 12, 40);
      if (!lake && b >= 0 && b < lip && rl > TIDE) h = Math.max(h, rl + 0.45);
      if (rl > TIDE && b < Math.max(30, spacing) && (b < lip || h > rl)) {
        this.water = rl;
        this.inland = true;
      }
    }
    // --- artificial land and basins
    for (const f of fills) {
      if (f.kind === 'pit') {
        const lip = clamp(spacing * 1.5, 12, 40);
        if (!f.p.near(x, z, lip)) continue;
        const d = f.p.sd(x, z);
        if (d < -lip) continue;
        if (d >= 0) h = Math.min(h, f.h - 0.5 - 5 * smooth(0, 40, d));
        else if (h > f.h) h += (f.h + 0.6 - h) * smooth(-lip, 0, d);
        this.water = f.h;
        this.inland = true;
        continue;
      }
      const e = Math.max(f.edge, spacing * 0.6),
        m = f.kind === 'fill' && h > 0.8 ? 30 : e;
      if (!f.p.near(x, z, m)) continue;
      const d = f.p.sd(x, z);
      if (d < -m) continue;
      const t = sat((d + m) / (2 * m));
      h += (f.h - h) * t * t * (3 - 2 * t);
    }
    // --- embankments and cuttings of roads
    if (road.length && spacing < 40 && (!this.inland || h > this.water)) h = this.net!.grade(x, z, h, road);
    // --- airfields are levelled
    for (const f of fields) {
      if (!f.ground.near(x, z, 160)) continue;
      const d = f.ground.sd(x, z);
      if (d > -160) {
        h += (f.elev - h) * smooth(-160, 0, d) * (h > -0.5 || d > 0 ? 1 : 0);
        if (d > -20) this.inland = false;
      }
    }
    return (this.h = h);
  }

  /** Paved airfield surface at a point, or -1. */
  paved(x: number, z: number): number {
    for (const f of this.fields) {
      if (Math.abs(x - f.cx) > f.r || Math.abs(z - f.cz) > f.r) continue;
      const on = (s: Strip) => {
        const dx = x - s.x,
          dz = z - s.z;
        return Math.abs(dx * s.ux + dz * s.uz) <= s.hl && Math.abs(-dx * s.uz + dz * s.ux) <= s.hw;
      };
      for (const s of f.runways) if (on(s)) return s.surf;
      for (const s of f.taxi) if (on(s)) return s.surf;
      if (f.lawns.some((p) => p.near(x, z, 0) && p.sd(x, z) > 0)) return -1;
      for (const a of f.aprons) if (a.p.near(x, z, 0) && a.p.sd(x, z) > 0) return a.surf;
    }
    return -1;
  }
  /** Whether a point beside all that lies on a shoulder or in a rounded corner, as they are drawn: asphalt like them. */
  shoulder(x: number, z: number): boolean {
    for (const f of this.fields) {
      if (Math.abs(x - f.cx) > f.r || Math.abs(z - f.cz) > f.r) continue;
      let d = -99;
      for (const { s, r } of f.all)
        if (Math.abs(x - s.x) < r && Math.abs(z - s.z) < r) d = merge(d, within(s, x, z), s.soft);
      for (const a of f.aprons) if (a.p.near(x, z, 30)) d = merge(d, a.p.sd(x, z), APRON_FILLET);
      for (const p of f.lawns) if (p.near(x, z, 30)) d = Math.min(d, -p.sd(x, z));
      if (d > 0) return true;
    }
    return false;
  }
}
const NONE: number[] = [];
