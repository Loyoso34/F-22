/** Paints built-up land into terrain tiles: block averages, golf courses, parks and the villa islands. */
import { clamp, lerp, smooth, hyp } from '../core/math';
import { fbm2, hash01, noise2 } from '../world/noise';
import type { WorldShape } from '../world/shape';
import type { Painter } from '../world/tilegen';
import { TURN, hoods } from './hoods';
import type { Hood } from './hoods';
import { corridor } from './corridor';
import { CLUB } from './clubhouse';
import { courses, foot, golfWood, openGround } from './golf';
import type { Course } from './golf';
import { FLAG, K, gridAt, toGrid } from './lattice';
import type { BlockMap, Grid } from './lattice';
import { LANDMARKS } from './landmarks';
import { LOTS, blockAt, grove, isHouses, isTall, place } from './lots';
import type { Block } from './lots';
import { vacant } from './vacant';
import { PALETTE } from './mesh';

type C3 = readonly [number, number, number];
/** Mean colour of a whole block, streets and roofs included. */
/** Share of the sky that buildings leave open over the streets of a district, estimated from their height and spacing. */
const OPEN: Record<number, number> = {
  [K.CORE]: 0.44,
  [K.FINANCE]: 0.4,
  [K.MIDTOWN]: 0.6,
  [K.DECO]: 0.74,
  [K.MIXED]: 0.76,
  [K.RESORT]: 0.68,
  [K.BAYSIDE]: 0.64,
  [K.BEACH]: 0.8,
  [K.CAMPUS]: 0.86,
  [K.STRIP]: 0.88,
  [K.VILLAGE]: 0.82,
  [K.INDUSTRIAL]: 0.88,
  [K.SUBURB]: 0.88,
  [K.DESERT]: 0.94,
};
const MEAN: Record<number, C3> = {
  [K.SUBURB]: [0.14, 0.135, 0.09],
  [K.VILLAGE]: [0.14, 0.135, 0.09],
  [K.RESORT]: [0.17, 0.17, 0.125],
  [K.DESERT]: [0.3, 0.245, 0.18],
  [K.FARM]: [0.12, 0.125, 0.07],
  [K.VERGE]: [0.075, 0.095, 0.038],
  [K.MIXED]: [0.19, 0.185, 0.16],
  [K.MIDTOWN]: [0.23, 0.225, 0.205],
  [K.CORE]: [0.23, 0.225, 0.21],
  [K.FINANCE]: [0.23, 0.225, 0.21],
  [K.BEACH]: [0.26, 0.25, 0.22],
  [K.DECO]: [0.25, 0.235, 0.205],
  [K.STRIP]: [0.2, 0.197, 0.187],
  [K.LOT]: [0.15, 0.15, 0.145],
  [K.INDUSTRIAL]: [0.26, 0.255, 0.245],
  [K.BAYSIDE]: [0.2, 0.2, 0.17],
  [K.CAMPUS]: [0.12, 0.13, 0.075],
  [K.PORT]: [0.19, 0.185, 0.172],
};
const LAWN: C3 = [0.062, 0.098, 0.033],
  TREE: C3 = [0.022, 0.04, 0.014],
  SAND: C3 = [0.62, 0.55, 0.43],
  ROAD: C3 = [0.12, 0.12, 0.12],
  PAVE: C3 = [0.38, 0.35, 0.31],
  WATER: C3 = [0.06, 0.3, 0.36],
  /** tees of a hole: metres in front of the first one, half length */
  TEES = [
    [0, 4.5],
    [15, 3.6],
    [31, 3.6],
  ];

/**
 * Material coordinate of lots that carry no house: still town, but the ground shader leaves out pool, drive and roof.
 * Land of that kind outside every street grid is an estate seen from afar: lit by its gardens, without streets.
 */
export const VACANT = 0.93;
/** Does a landmark stand on this block? */
const site = (k: Block, o: number[]) => {
  place(k, k.P / 2, k.Q / 2, o);
  return LANDMARKS.some((l) => hyp(l.x - o[0], l.z - o[1]) < l.r + 110);
};
export class CityPainter implements Painter {
  /** vacant lots of the block painted last */
  private readonly free = { g: null as Grid | null, i: 0, j: 0, k: null as Block | null, bits: 0 };
  private isFree(g: Grid, i: number, j: number, u: number, v: number): boolean {
    const c = this.free;
    if (c.g !== g || c.i !== i || c.j !== j) {
      c.g = g;
      c.i = i;
      c.j = j;
      c.k = blockAt(g, this.map, i, j);
      c.bits = 0;
      const o = this.o,
        road = (t: number) => {
          place(c.k!, c.k!.P * t, c.k!.Q / 2, o);
          return corridor(o[0], o[1]) < 1e8;
        };
      if (c.k && (c.k.flags & FLAG.WATER || road(0.5) || road(0.15) || road(0.85) || (isTall(c.k.k) && site(c.k, o)))) {
        const [n, rows] = LOTS[c.k.k];
        for (let r = 0; r < rows; r++)
          for (let q = 0; q < n; q++) if (vacant(this.S, c.k, q, r)) c.bits |= 1 << (r * 8 + q);
      }
    }
    if (!c.bits) return false;
    const k = c.k!,
      [n, rows] = LOTS[k.k],
      p = k.swap ? v : u,
      q = k.swap ? g.cu - u : v,
      a = Math.floor(((p - k.p0) / (k.P - k.p0 - k.p1)) * n),
      b = Math.floor(((q - k.q0) / (k.Q - k.q0 - k.q1)) * rows);
    return a >= 0 && b >= 0 && a < n && b < rows && !!(c.bits & (1 << (b * 8 + a)));
  }
  private readonly o = [0, 0];
  private readonly hd: { h: Hood; x0: number; z0: number; x1: number; z1: number }[];
  private readonly w = [0, 0];
  constructor(
    private readonly S: WorldShape,
    private readonly map: BlockMap,
  ) {
    this.hd = hoods(S).map((h) => {
      let x0 = 1e9,
        z0 = 1e9,
        x1 = -1e9,
        z1 = -1e9;
      for (const l of h.lots) {
        x0 = Math.min(x0, l.x);
        x1 = Math.max(x1, l.x);
        z0 = Math.min(z0, l.z);
        z1 = Math.max(z1, l.z);
      }
      return { h, x0: x0 - 160, z0: z0 - 160, x1: x1 + 160, z1: z1 + 160 };
    });
  }
  /** Share of the sky seen from the streets of a block, blended from the middle of one block to the next. */
  private openness(g: Grid, u: number, v: number) {
    const a = Math.floor(u - 0.5),
      b = Math.floor(v - 0.5),
      f = smooth(0.1, 0.9, u - 0.5 - a),
      e = smooth(0.1, 0.9, v - 0.5 - b),
      o = (i: number, j: number) => OPEN[this.map.kind(g, i, j)] ?? 1;
    return lerp(lerp(o(a, b), o(a + 1, b), f), lerp(o(a, b + 1), o(a + 1, b + 1), f), e);
  }
  paint(
    x0: number,
    z0: number,
    cell: number,
    n: number,
    rgb: Float32Array,
    mat: Float32Array,
    h: Float32Array,
    open: Float32Array,
  ) {
    const x1 = x0 + n * cell,
      z1 = z0 + n * cell,
      cx = (x0 + x1) / 2,
      cz = (z0 + z1) / 2,
      set = (t: number, c: C3, k: number, m: number) => {
        for (let i = 0; i < 3; i++) rgb[t * 3 + i] += (c[i] - rgb[t * 3 + i]) * k;
        mat[t] += (m - mat[t]) * k;
      };
    const any = [cx, x0, x1].some((x) => [cz, z0, z1].some((z) => gridAt(x, z))) || cell > 60;
    if (!any) {
      this.roads(x0, z0, cell, n, h, set);
      return;
    }
    const w = this.w;
    for (let j = 0, t = 0; j < n; j++)
      for (let i = 0; i < n; i++, t++) {
        if (h[t] < 1.05) continue;
        const x = x0 + (i + 0.5) * cell,
          z = z0 + (j + 0.5) * cell,
          g = gridAt(x, z);
        if (!g) continue;
        toGrid(g, x, z, w);
        const u = w[0] / g.cu,
          v = w[1] / g.cv,
          a = Math.floor(u),
          b = Math.floor(v),
          q = this.map.index(g, a, b);
        if (q < 0) continue;
        const k = this.map.d[q];
        open[t] = this.openness(g, u, v);
        if (!k) continue; // streets along open land are drawn by the ground shader, exactly where they are
        if (k === K.GOLF || k === K.PARK) this.green(x, z, k, cell, t, set);
        else {
          const c = MEAN[k] ?? MEAN[K.MIXED],
            y = 1 + 0.1 * noise2(x / 330, z / 330, 151);
          set(
            t,
            [c[0] * y, c[1] * y, c[2] * y],
            smooth(1.0, 1.5, h[t]),
            (isHouses(k) ? cell < 9 : isTall(k) && cell < 40) && this.isFree(g, a, b, w[0] - a * g.cu, w[1] - b * g.cv)
              ? VACANT
              : 1,
          );
        }
      }
    for (const { h: d, x0: a, z0: b, x1: c, z1: e } of this.hd) {
      if (x1 < a || x0 > c || z1 < b || z0 > e || cell > 130) continue;
      this.hood(d, x0, z0, cell, n, h, set);
    }
    this.roads(x0, z0, cell, n, h, set);
  }
  /** Main roads as seen from afar; close up they are covered by their own geometry. */
  private roads(
    x0: number,
    z0: number,
    cell: number,
    n: number,
    h: Float32Array,
    set: (t: number, c: C3, k: number, m: number) => void,
  ) {
    if (cell > 40) return;
    const R = this.S.roads,
      l = R.within(x0, z0, x0 + n * cell, z0 + n * cell),
      cov = new Float32Array(l.length ? n * n : 0),
      mt = l.length ? new Uint8Array(n * n) : null;
    if (!mt) return;
    for (const q of l) {
      const p = R.paths[(q / 65536) | 0],
        i = q & 65535;
      if (p.deep[i] && p.deep[i + 1]) continue;
      const ax = p.x[i],
        az = p.z[i],
        ex = p.x[i + 1] - ax,
        ez = p.z[i + 1] - az,
        L2 = ex * ex + ez * ez,
        w = p.w / 2 - 0.6,
        m = w + cell,
        i0 = Math.max(0, Math.floor((Math.min(ax, ax + ex) - m - x0) / cell)),
        i1 = Math.min(n - 1, Math.floor((Math.max(ax, ax + ex) + m - x0) / cell)),
        j0 = Math.max(0, Math.floor((Math.min(az, az + ez) - m - z0) / cell)),
        j1 = Math.min(n - 1, Math.floor((Math.max(az, az + ez) + m - z0) / cell));
      for (let j = j0; j <= j1; j++)
        for (let k = i0; k <= i1; k++) {
          const px = x0 + (k + 0.5) * cell - ax,
            pz = z0 + (j + 0.5) * cell - az,
            t = clamp((px * ex + pz * ez) / L2, 0, 1),
            d = hyp(px - ex * t, pz - ez * t),
            c = clamp((w - d) / cell + 0.5, 0, 1) - clamp((-w - d) / cell + 0.5, 0, 1),
            o = j * n + k;
          if (c > cov[o]) {
            cov[o] = c;
            mt[o] = p.kind === 'rural' ? 1 : 2;
          }
        }
    }
    for (let t = 0; t < n * n; t++)
      if (cov[t] > 0.02 && h[t] > 0.9)
        set(t, mt[t] === 1 ? [0.115, 0.113, 0.11] : [0.2, 0.195, 0.185], cov[t], mt[t] === 1 ? 0.2 : 1);
  }
  private green(
    x: number,
    z: number,
    k: number,
    cell: number,
    t: number,
    set: (t: number, c: C3, k: number, m: number) => void,
  ) {
    const v = noise2(x / 23, z / 23, 161),
      wood = grove(x, z),
      arid = this.S.biome.sample(x, z)[0] < 0.32;
    if (!arid) set(t, [LAWN[0] * (1 + 0.15 * v), LAWN[1] * (1 + 0.1 * v), LAWN[2]], 0.95, 0.6);
    if (k === K.PARK) {
      if (!arid) set(t, TREE, smooth(-0.02, 0.12, wood) * 0.85, 0.8);
      if (cell < 12) {
        const f = (a: number, b: number) => fbm2(a / 160, b / 160, 2, 163),
          p = f(x, z);
        if (Math.abs(p) < 0.12) {
          const d = Math.abs(p) / Math.max(2e-3, hyp(f(x + 1.5, z) - p, f(x, z + 1.5) - p) / 1.5),
            hw = 1.8,
            q = Math.max(cell, 0.5) / 2;
          set(t, PAVE, (Math.max(0, Math.min(d + q, hw) - Math.max(d - q, -hw)) / (2 * q)) * 0.85, 0.95);
        }
      }
      return;
    } // walks of even width: share of the texel they cover
    if (cell >= 70) set(t, TREE, smooth(0.05, 0.2, wood) * 0.6, 0.8);
    else for (const c of courses(this.S, this.map)) if (c.p.near(x, z, 0)) this.golf(c, wood, x, z, cell, t, set);
  }
  /** Mown grass, sand and paths of a golf course at one texel. */
  private golf(
    c: Course,
    wood: number,
    x: number,
    z: number,
    cell: number,
    t: number,
    set: (t: number, c: C3, k: number, m: number) => void,
  ) {
    const e = Math.max(cell / 2, 0.5),
      edge = Math.max(e, 2),
      // what is narrower than a texel covers a part of it
      band = (d: number, w: number) => Math.max(0, Math.min(d + e, w) - Math.max(d - e, -w)) / (2 * e),
      ragged = 3.2 * noise2(x / 31, z / 31, 164),
      { holes, club } = c.route,
      free = openGround([c], x, z);
    set(t, TREE, smooth(9, 18, free) * golfWood(wood, free) * 0.8, 0.8);
    for (const h of holes) {
      if (x < h.box[0] - 48 || x > h.box[2] + 48 || z < h.box[1] - 48 || z > h.box[3] + 48) continue;
      const { d, s, side } = foot(h, x, z);
      if (d > 48) continue;
      const end = hyp(x - h.line[h.line.length - 2], z - h.line[h.line.length - 1]),
        go = h.len > 230 ? 0.17 * h.len : h.len - 42;
      set(t, [0.074, 0.096, 0.036], smooth(38, 26, d + 2 * ragged) * 0.7, 0.55);
      if (cell < 14 && s > 2 && end > 16)
        set(t, PAVE, band(Math.abs(side * h.side - h.w - 8 - 2.2 * ragged), 1.3) * 0.8, 0.95);
      // fairway: narrower and wider along its way, mown in stripes
      const w = h.w * (0.94 + 0.2 * noise2(s / 64, h.len, 168)),
        mown = Math.floor((side + 300) / 9) & 1 && cell < 10 ? 1.09 : 0.97;
      set(
        t,
        [0.082 * mown, 0.137 * mown, 0.04 * mown],
        smooth(w + edge, w - edge, d + ragged) * smooth(go - 9, go + 9, s) * Math.min(1, (2 * w) / cell),
        0.6,
      );
      if (cell > 14) continue;
      if (s < 40) {
        const lat = Math.abs(side + 0.5);
        for (const [q, l] of h.len > 230 ? TEES : TEES.slice(0, 2))
          set(t, [0.078, 0.15, 0.048], smooth(4.6 + e, 4.6 - e, lat) * smooth(l + e, l - e, Math.abs(s - q)), 0.6);
      }
      if (end < 34) {
        const px = x - h.line[h.line.length - 2],
          pz = z - h.line[h.line.length - 1],
          sn = Math.sin(h.a1),
          cs = Math.cos(h.a1),
          r = hyp((px * sn - pz * cs) / h.g[0], (px * cs + pz * sn) / h.g[1]) * h.g[1] - h.g[1] + 0.6 * ragged;
        set(t, [0.07, 0.115, 0.036], smooth(4.5 + e, 4.5 - e, r), 0.6);
        set(t, [0.085, 0.172, 0.058], smooth(e, -e, r), 0.6);
      }
      for (let i = 0; i < h.sand.length; i += 3) {
        const r = h.sand[i + 2] * (1 + 0.32 * noise2(x / 7, z / 7, 169));
        set(t, SAND, smooth(r + e, r - e, hyp(x - h.sand[i], (z - h.sand[i + 1]) * 1.25)), 0);
      }
    }
    if (!club || hyp(x - club.x, z - club.z) > 150) return;
    const cs = Math.cos(club.a),
      sn = Math.sin(club.a),
      px = (x - club.x) * cs + (z - club.z) * sn,
      pz = -(x - club.x) * sn + (z - club.z) * cs,
      rect = ([hw, z0, z1]: readonly number[]) =>
        smooth(hw + e, hw - e, Math.abs(px)) * smooth(z0 - e, z0 + e, pz) * smooth(z1 + e, z1 - e, pz);
    set(t, LAWN, smooth(62, 52, hyp(px, pz)), 0.6);
    set(t, ROAD, rect(CLUB.drive), 0.97);
    set(t, ROAD, rect(CLUB.lot), 0.97);
    set(t, PAVE, rect(CLUB.court), 0.97);
    set(t, [0.34, 0.12, 0.065], rect([36, -4, 18]), 0.97);
  }
  /** Rasterise lots and lanes of a villa district. */
  private hood(
    d: Hood,
    x0: number,
    z0: number,
    cell: number,
    n: number,
    h: Float32Array,
    set: (t: number, c: C3, k: number, m: number) => void,
  ) {
    const box = (X: number, Z: number, r: number, f: (x: number, z: number, t: number) => void) => {
        const i0 = Math.max(0, Math.floor((X - r - x0) / cell)),
          i1 = Math.min(n - 1, Math.floor((X + r - x0) / cell)),
          j0 = Math.max(0, Math.floor((Z - r - z0) / cell)),
          j1 = Math.min(n - 1, Math.floor((Z + r - z0) / cell));
        for (let j = j0; j <= j1; j++)
          for (let i = i0; i <= i1; i++) {
            const t = j * n + i;
            if (h[t] > 0.9) f(x0 + (i + 0.5) * cell, z0 + (j + 0.5) * cell, t);
          }
      },
      e = cell * 0.5;
    for (const l of d.lots) {
      const c = Math.cos(l.hdg),
        s = Math.sin(l.hdg),
        mx = l.x - s * l.d * 0.5,
        mz = l.z + c * l.d * 0.5,
        hw = Math.min(l.w - 7, l.big ? 30 : 20) / 2,
        hd = Math.min(l.d * 0.36, l.big ? 20 : 14) / 2,
        cz = l.d * (l.water ? 0.46 : 0.42),
        sd = l.seed,
        modern = hash01(sd, 71, 4000) < 0.6,
        roof = PALETTE[modern ? 0 : [13, 14, 15, 13][sd & 3]],
        pool = cz + hd + 5,
        // from where the villas are no longer drawn the whole lot counts as built up, with the terrace and quay they had
        far = cell > 7,
        town = (m: number) => (far ? VACANT : m),
        deck = (far ? PALETTE[modern ? 0 : 44] : PAVE) as C3,
        dw = far ? (l.big ? 11.5 : 8.5) : hw * 0.6;
      if (cell > 60) {
        box(mx, mz, l.d * 0.6, (_x, _z, t) => set(t, [0.15, 0.15, 0.11], 1, VACANT));
        continue;
      }
      box(mx, mz, hyp(l.d, l.w) * 0.5 + cell, (x, z, t) => {
        const px = (x - l.x) * c + (z - l.z) * s,
          pz = -(x - l.x) * s + (z - l.z) * c,
          in1 = (v: number, a: number, b: number) => smooth(a - e, a + e, v) * (1 - smooth(b - e, b + e, v)),
          R = (a: number, b: number, p: number, q: number) => in1(px, a, b) * in1(pz, p, q);
        const v = noise2(x / 17, z / 17, 165);
        set(
          t,
          [LAWN[0] * (1 + 0.2 * v), LAWN[1] * (1 + 0.15 * v), LAWN[2]],
          R(-l.w / 2, l.w / 2, 0, l.d + 3),
          town(0.6),
        );
        set(
          t,
          TREE,
          smooth(0.1, 0.3, v + 0.3 * noise2(x / 7, z / 7, 166)) * R(-l.w / 2, l.w / 2, 0, l.d) * 0.6,
          town(0.78),
        );
        set(t, deck, R(-dw, dw, cz + hd, pool + 7), town(0.97));
        if (far && l.water) set(t, PAVE, R(-l.w / 2, l.w / 2, l.d - 1, l.d + 2.5), VACANT);
        set(t, roof as unknown as C3, R(-hw, hw, cz - hd, cz + hd) * 0.9, town(0.97));
        set(t, WATER, R(-5, 5, pool, pool + 4.5) * 0.9, town(0.97));
      });
    }
    for (const l of d.lanes) {
      l.ends.forEach((k, i) => {
        if (k !== 'turn' || cell > 30) return;
        const [ax, az] = l.p[i ? l.p.length - 1 : 0];
        box(ax, az, TURN + cell, (x, z, t) =>
          set(t, ROAD, 1 - smooth(TURN - e, TURN + e, hyp(x - ax, z - az)), cell > 7 ? VACANT : 0.97),
        );
      });
      for (let i = 1; i < l.p.length; i++) {
        const [ax, az] = l.p[i - 1],
          [bx, bz] = l.p[i],
          L = hyp(bx - ax, bz - az) || 1,
          ux = (bx - ax) / L,
          uz = (bz - az) / L;
        if (cell > 30) continue;
        for (let q = 0; q <= L; q += Math.max(cell * 0.7, 2))
          box(ax + ux * q, az + uz * q, l.w / 2 + cell, (x, z, t) => {
            const dd = Math.abs(-(x - ax) * uz + (z - az) * ux);
            set(t, ROAD, 1 - smooth(l.w / 2 - e, l.w / 2 + e, dd), cell > 7 ? VACANT : 0.97);
          });
      }
    }
  }
}
