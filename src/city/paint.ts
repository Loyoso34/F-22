/** Paints built-up land into terrain tiles: block averages, golf courses, parks and the villa islands. */
import { clamp, lerp, smooth, hyp } from '../core/math';
import { DISTRICTS } from '../world/design';
import { fbm2, hash01, noise2 } from '../world/noise';
import { Poly } from '../world/shape';
import type { WorldShape } from '../world/shape';
import type { Painter } from '../world/tilegen';
import { TURN, hoods } from './hoods';
import type { Hood } from './hoods';
import { corridor } from './corridor';
import { FLAG, K, gridAt, toGrid } from './lattice';
import type { BlockMap, Grid } from './lattice';
import { LOTS, blockAt, grove, isHouses, place } from './lots';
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
  WATER: C3 = [0.06, 0.3, 0.36];

interface Hole {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  b: number[];
}
const golf = DISTRICTS.filter((d) => d.kind === 'golf').map((d, n) => {
  const p = new Poly(d.pts),
    holes: Hole[] = [];
  for (let t = 0; t < 400 && holes.length < Math.min(18, ((p.x1 - p.x0) * (p.z1 - p.z0)) / 110000); t++) {
    const R = (k: number) => hash01(t, k, 700 + n),
      x = p.x0 + R(1) * (p.x1 - p.x0),
      z = p.z0 + R(2) * (p.z1 - p.z0),
      a = R(3) * 6.283,
      l = 170 + 300 * R(4),
      x1 = x + Math.cos(a) * l,
      z1 = z + Math.sin(a) * l;
    if (p.sd(x, z) < 45 || p.sd(x1, z1) < 45) continue;
    if (holes.some((h) => segd(x, z, h) < 62 || segd(x1, z1, h) < 62 || segd((x + x1) / 2, (z + z1) / 2, h) < 58))
      continue;
    holes.push({
      x0: x,
      z0: z,
      x1,
      z1,
      b: [0, 1, 2].flatMap((k) => {
        const q = a + 1.2 + k * 2.1 + R(5 + k),
          r = 19 + 6 * R(8 + k);
        return [x1 + Math.cos(q) * r, z1 + Math.sin(q) * r, 5 + 4 * R(11 + k)];
      }),
    });
  }
  return { p, holes };
});
function segd(x: number, z: number, h: Hole) {
  const ex = h.x1 - h.x0,
    ez = h.z1 - h.z0,
    t = clamp(((x - h.x0) * ex + (z - h.z0) * ez) / (ex * ex + ez * ez), 0, 1);
  return hyp(x - h.x0 - ex * t, z - h.z0 - ez * t);
}

/** Material coordinate of lots that carry no house: still town, but the ground shader leaves out pool, drive and roof. */
export const VACANT = 0.93;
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
      if (c.k && (c.k.flags & FLAG.WATER || road(0.5) || road(0.15) || road(0.85))) {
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
            cell < 9 && isHouses(k) && this.isFree(g, a, b, w[0] - a * g.cu, w[1] - b * g.cv) ? VACANT : 1,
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
    set(t, TREE, smooth(0.05, 0.2, wood) * 0.8, 0.8);
    if (cell > 30) return;
    for (const g of golf) {
      if (!g.p.near(x, z, 0)) continue;
      for (const q of g.holes) {
        if (Math.abs(x - q.x0) > 520 || Math.abs(z - q.z0) > 520) continue;
        const d = segd(x, z, q) + 4 * noise2(x / 31, z / 31, 164),
          e = hyp(x - q.x1, z - q.z1);
        set(t, [0.105, 0.155, 0.045], smooth(24, 19, d) * (hyp(x - q.x0, z - q.z0) > 45 ? 1 : 0), 0.6);
        set(t, [0.085, 0.165, 0.055], smooth(13.5, 11, e), 0.6);
        for (let i = 0; i < 9; i += 3)
          set(t, SAND, smooth(q.b[i + 2] + 1.5, q.b[i + 2] - 1, hyp(x - q.b[i], (z - q.b[i + 1]) * 1.3)), 0);
      }
    }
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
        roof = PALETTE[hash01(sd, 71, 4000) < 0.6 ? 0 : [13, 14, 15, 13][sd & 3]],
        pool = cz + hd + 5;
      if (cell > 60) {
        box(mx, mz, l.d * 0.6, (_x, _z, t) => set(t, [0.15, 0.15, 0.11], 1, 0.6));
        continue;
      }
      box(mx, mz, hyp(l.d, l.w) * 0.5 + cell, (x, z, t) => {
        const px = (x - l.x) * c + (z - l.z) * s,
          pz = -(x - l.x) * s + (z - l.z) * c,
          in1 = (v: number, a: number, b: number) => smooth(a - e, a + e, v) * (1 - smooth(b - e, b + e, v)),
          R = (a: number, b: number, p: number, q: number) => in1(px, a, b) * in1(pz, p, q);
        const v = noise2(x / 17, z / 17, 165);
        set(t, [LAWN[0] * (1 + 0.2 * v), LAWN[1] * (1 + 0.15 * v), LAWN[2]], R(-l.w / 2, l.w / 2, 0, l.d + 3), 0.6);
        set(t, TREE, smooth(0.1, 0.3, v + 0.3 * noise2(x / 7, z / 7, 166)) * R(-l.w / 2, l.w / 2, 0, l.d) * 0.6, 0.78);
        set(t, PAVE, R(-hw * 0.6, hw * 0.6, cz + hd, pool + 7), 0.97);
        set(t, roof as unknown as C3, R(-hw, hw, cz - hd, cz + hd) * 0.9, 0.97);
        set(t, WATER, R(-5, 5, pool, pool + 4.5) * 0.9, 0.97);
      });
    }
    for (const l of d.lanes) {
      l.ends.forEach((k, i) => {
        if (k !== 'turn' || cell > 30) return;
        const [ax, az] = l.p[i ? l.p.length - 1 : 0];
        box(ax, az, TURN + cell, (x, z, t) => set(t, ROAD, 1 - smooth(TURN - e, TURN + e, hyp(x - ax, z - az)), 0.97));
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
            set(t, ROAD, 1 - smooth(l.w / 2 - e, l.w / 2 + e, dd), 0.97);
          });
      }
    }
  }
}
