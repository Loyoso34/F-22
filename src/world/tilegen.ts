import { clamp, lerp, sat, smooth, hyp, hyp3 } from '../core/math';
import { fbm2, noise2 } from './noise';
import type { WorldShape } from './shape';

/** Corner heights per side kept for the GPU, and texels per side of the surface maps (2-texel border). */
export const HN = 65,
  TN = 132,
  QUADS = 128,
  BORDER = 2,
  MIPS = 5;
export interface Tile {
  heights: Float32Array;
  maps: Uint8Array;
  lo: number;
  hi: number;
  sea: boolean;
  land: boolean;
  /** where rivers and lakes are: one bit for each sixteenth of the tile, row by row */
  lakes: number;
}
/** Paints streets, lots, pavement and roofs into a tile. Supplied by the city layout. */
/** Adds what people built to a tile: colours, material and how much of the sky the buildings leave open. */
export interface Painter {
  paint(
    x0: number,
    z0: number,
    cell: number,
    n: number,
    rgb: Float32Array,
    mat: Float32Array,
    h: Float32Array,
    open: Float32Array,
  ): void;
}

const C = (r: number, g: number, b: number) => [r, g, b] as const;
/** Linear albedos. */
export const ALB = {
  lush: C(0.066, 0.086, 0.036),
  lawn: C(0.07, 0.102, 0.037),
  dryGrass: C(0.205, 0.165, 0.092),
  scrub: C(0.112, 0.108, 0.058),
  forest: C(0.02, 0.036, 0.013),
  soil: C(0.155, 0.108, 0.068),
  desert: C(0.375, 0.272, 0.18),
  redSoil: C(0.335, 0.172, 0.096),
  clay: C(0.545, 0.478, 0.378),
  rock: C(0.19, 0.172, 0.15),
  rockDark: C(0.105, 0.098, 0.09),
  redRock: C(0.3, 0.138, 0.076),
  creamRock: C(0.47, 0.352, 0.248),
  snow: C(0.8, 0.82, 0.85),
  sand: C(0.56, 0.492, 0.385),
  wetSand: C(0.25, 0.208, 0.155),
  marsh: C(0.06, 0.064, 0.028),
  mud: C(0.075, 0.062, 0.043),
  alpine: C(0.118, 0.112, 0.062),
};
/** Marks the clay of the dry lake in the tiles: between sand and desert floor. */
export const CLAY = 0.09;
/** Beer-Lambert attenuation of clear tropical and of silty water, per metre. */
const CORAL_SAND = [0.6, 0.59, 0.52],
  K0 = [0.48, 0.071, 0.046],
  K1 = [0.62, 0.3, 0.42],
  DEEP = [0.0022, 0.0125, 0.03],
  SILT = [0.03, 0.052, 0.04];

const M = 14; // extra base-height cells around a tile, for slopes and sky visibility
const B = QUADS + 1 + 2 * (BORDER + M);
const CN = QUADS + 1 + 2 * BORDER;
const base = new Float32Array(B * B),
  alt = new Float32Array(B * B),
  H = new Float32Array(CN * CN),
  W = new Float32Array(CN * CN),
  BK = new Float32Array(CN * CN),
  IN = new Uint8Array(CN * CN);
const RB = new Float32Array(CN * CN),
  RH = new Float32Array(CN * CN),
  RL = new Float32Array(CN * CN),
  RF = new Float32Array(CN * CN);
/** How far the terrain lies below airfield pavement, in metres. */
export const SUNK = 0.25;
/** A corner of a low shore, whose waterline comes from the mesh. Quays and cliffs stand higher and keep their own. */
const low = (k: number) => !IN[k] && H[k] < 1.2 && H[k] > -4;
const PV = new Uint8Array((HN + 4) ** 2);
const rgb = new Float32Array(TN * TN * 3),
  mat = new Float32Array(TN * TN),
  hc = new Float32Array(TN * TN),
  sky = new Float32Array(TN * TN);

/** Exposure of the sea to ocean swell, from the smooth regional bathymetry. */
class Exposure {
  private readonly n = 512;
  private readonly d: Float32Array;
  constructor(private readonly S: WorldShape) {
    const n = this.n,
      m = S.macro,
      c = m.size / n,
      a = new Float32Array(n * n),
      t = new Float32Array(n * n);
    this.d = a;
    m.grid(m.x0 + c / 2, m.z0 + c / 2, c, n, n, a);
    for (let i = 0; i < n * n; i++) a[i] = smooth(6, 30, -a[i]);
    for (let p = 0; p < 2; p++) {
      box(a, t, n, 1, n);
      box(t, a, n, n, 1);
    }
  }
  at(x: number, z: number) {
    const n = this.n,
      m = this.S.macro,
      u = clamp(((x - m.x0) / m.size) * n - 0.5, 0, n - 1.001),
      v = clamp(((z - m.z0) / m.size) * n - 0.5, 0, n - 1.001),
      i = u | 0,
      j = v | 0,
      f = u - i,
      g = v - j,
      k = j * n + i,
      d = this.d;
    return sat(lerp(lerp(d[k], d[k + 1], f), lerp(d[k + n], d[k + n + 1], f), g) * 1.9);
  }
}
function box(a: Float32Array, o: Float32Array, n: number, s: number, l: number) {
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const k = j * l + i * s;
      o[k] = (a[k] * 2 + a[j * l + Math.max(0, i - 1) * s] + a[j * l + Math.min(n - 1, i + 1) * s]) / 4;
    }
}
const exposure = new WeakMap<WorldShape, Exposure>();

/** Distance from the waterline that surf needs, in metres. Sea texels store sqrt(distance / SURF) in the material channel. */
export const SURF = 160;
const SG = 150,
  sh0 = new Float32Array(SG * SG),
  spx = new Float32Array(SG * SG),
  spz = new Float32Array(SG * SG);
/** Smooth distance to the waterline around a tile: nearest shore points propagated over a world-aligned grid. */
class Shoreline {
  private x0 = 0;
  private z0 = 0;
  private c = 16;
  private n = 0;
  on = false;
  build(S: WorldShape, x0: number, z0: number, size: number, cell: number) {
    const c = (this.c = Math.max(16, cell * 2)),
      a = (this.x0 = Math.floor((x0 - SURF) / c) * c),
      b = (this.z0 = Math.floor((z0 - SURF) / c) * c),
      n = (this.n = Math.min(SG, Math.ceil((size + 2 * SURF) / c) + 3));
    this.on = false;
    for (let j = 0, k = 0; j < n; j++)
      for (let i = 0; i < n; i++, k++) {
        sh0[k] = S.at(a + i * c, b + j * c) + 1e-4;
        if (S.inland) sh0[k] = 5;
        spx[k] = 1e9;
        spz[k] = 1e9;
      }
    const seed = (k: number, x: number, z: number, i: number, j: number) => {
      const X = a + i * c,
        Z = b + j * c;
      if ((x - X) ** 2 + (z - Z) ** 2 < (spx[k] - X) ** 2 + (spz[k] - Z) ** 2) {
        spx[k] = x;
        spz[k] = z;
      }
    };
    for (let j = 0, k = 0; j < n; j++)
      for (let i = 0; i < n; i++, k++) {
        const h = sh0[k];
        for (const [di, dj] of [
          [1, 0],
          [0, 1],
        ]) {
          if (i + di >= n || j + dj >= n) continue;
          const q = k + di + dj * n,
            g = sh0[q];
          if (h < 0 === g < 0) continue;
          const t = h / (h - g),
            x = a + (i + di * t) * c,
            z = b + (j + dj * t) * c;
          seed(k, x, z, i, j);
          seed(q, x, z, i + di, j + dj);
          this.on = true;
        }
      }
    if (!this.on) return;
    const from = (k: number, i: number, j: number, di: number, dj: number) => {
      const u = i + di,
        v = j + dj;
      if (u < 0 || v < 0 || u >= n || v >= n) return;
      const q = v * n + u;
      if (spx[q] < 1e8) seed(k, spx[q], spz[q], i, j);
    };
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const k = j * n + i;
        from(k, i, j, -1, 0);
        from(k, i, j, 0, -1);
        from(k, i, j, -1, -1);
        from(k, i, j, 1, -1);
      }
      for (let i = n - 2; i >= 0; i--) from(j * n + i, i, j, 1, 0);
    }
    for (let j = n - 1; j >= 0; j--) {
      for (let i = n - 1; i >= 0; i--) {
        const k = j * n + i;
        from(k, i, j, 1, 0);
        from(k, i, j, 0, 1);
        from(k, i, j, 1, 1);
        from(k, i, j, -1, 1);
      }
      for (let i = 1; i < n; i++) from(j * n + i, i, j, -1, 0);
    }
  }
  private node(i: number, j: number) {
    const k = j * this.n + i,
      d = hyp(spx[k] - this.x0 - i * this.c, spz[k] - this.z0 - j * this.c);
    return sh0[k] < 0 ? d : -d;
  }
  at(x: number, z: number) {
    const u = (x - this.x0) / this.c,
      v = (z - this.z0) / this.c,
      i = u | 0,
      j = v | 0,
      f = u - i,
      g = v - j;
    return lerp(
      lerp(this.node(i, j), this.node(i + 1, j), f),
      lerp(this.node(i, j + 1), this.node(i + 1, j + 1), f),
      g,
    );
  }
}
const shore = new Shoreline();
/** Is there sea within reach of a low tile that has none itself? */
const coastal = (S: WorldShape, x0: number, z0: number, size: number) => {
  const n = Math.ceil((size + 2 * SURF) / 64);
  for (let j = 0; j <= n; j++)
    for (let i = 0; i <= n; i++) {
      const x = x0 - SURF + i * 64,
        z = z0 - SURF + j * 64;
      if ((x < x0 || x > x0 + size || z < z0 || z > z0 + size) && S.at(x, z) < 0 && !S.inland) return true;
    }
  return false;
};

/** Build one terrain tile: corner heights (own detail level, parent's level) and two packed surface maps. */
export function makeTile(S: WorldShape, x0: number, z0: number, size: number, painter?: Painter): Tile {
  let ex = exposure.get(S);
  if (!ex) exposure.set(S, (ex = new Exposure(S)));
  const cell = size / QUADS,
    x1 = x0 + size,
    z1 = z0 + size,
    pad = (BORDER + M) * cell;
  // --- base heights on a padded grid
  S.macro.grid(x0 - pad, z0 - pad, cell, B, B, base);
  for (const r of [S.metro, S.canyon]) {
    if (x1 + pad < r.x0 || z1 + pad < r.z0 || x0 - pad > r.x0 + r.size || z0 - pad > r.z0 + r.size) continue;
    r.grid(x0 - pad, z0 - pad, cell, B, B, alt);
    for (let j = 0, k = 0; j < B; j++)
      for (let i = 0; i < B; i++, k++) {
        const a = r.inside(x0 - pad + i * cell, z0 - pad + j * cell);
        if (a > 200) base[k] += (alt[k] - base[k]) * smooth(200, 1400, a);
      }
  }
  // --- full heights at the cell corners
  S.riverGrid(x0 - BORDER * cell, z0 - BORDER * cell, cell, CN, RB, RH, RL, RF);
  const sh = S.shapesIn(x0, z0, x1, z1, Math.max(220, 3 * cell)),
    g = clamp(Math.round(24 / cell), 1, M);
  let lo = 1e9,
    hi = -1e9,
    sea = false,
    land = false,
    lakes = 0;
  for (let j = 0, k = 0; j < CN; j++)
    for (let i = 0; i < CN; i++, k++) {
      const x = x0 + (i - BORDER) * cell,
        z = z0 + (j - BORDER) * cell,
        b = (j + M) * B + i + M;
      const h = S.finish(
        x,
        z,
        base[b],
        (base[b + g] - base[b - g]) / (2 * g * cell),
        (base[b + g * B] - base[b - g * B]) / (2 * g * cell),
        cell,
        RB[k],
        RH[k],
        RL[k],
        sh.f,
        sh.a,
        sh.road,
      );
      H[k] = h;
      IN[k] = S.inland ? 1 : 0;
      W[k] = S.inland ? S.water : 0;
      BK[k] = S.bank;
      if (!S.inland && h < 0) sea = true;
      else land = true;
    }
  const heights = new Float32Array(HN * HN * 2),
    st = QUADS / (HN - 1),
    vis = (k: number) => (IN[k] ? Math.max(H[k], W[k]) : H[k]);
  for (let j = 0; j < HN; j++)
    for (let i = 0; i < HN; i++) {
      const h = vis((j * st + BORDER) * CN + i * st + BORDER),
        o = (j * HN + i) * 2;
      heights[o] = heights[o + 1] = h;
      if (h < lo) lo = h;
      if (h > hi) hi = h;
    }
  // --- the parent's detail level at the vertices both share, linear in between
  for (let j = 0; j < HN; j += 2)
    for (let i = 0; i < HN; i += 2) {
      const x = x0 + i * st * cell,
        z = z0 + j * st * cell,
        b = (j * st + BORDER + M) * B + i * st + BORDER + M,
        r = (j * st + BORDER) * CN + i * st + BORDER,
        G2 = clamp(Math.round(24 / (2 * cell)), 1, M / 2) * 2;
      const h = S.finish(
          x,
          z,
          base[b],
          (base[b + G2] - base[b - G2]) / (2 * G2 * cell),
          (base[b + G2 * B] - base[b - G2 * B]) / (2 * G2 * cell),
          cell * 2,
          RB[r],
          RH[r],
          RL[r],
          sh.f,
          sh.a,
          sh.road,
        ),
        o = (j * HN + i) * 2 + 1,
        v = S.inland ? Math.max(h, S.water) : h;
      heights[o] = v;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  // --- airfields draw their own pavement: the terrain below it stays a hand's breadth lower, so the two never fight for the same pixels
  if (sh.a.length) {
    const n = HN + 4,
      v = st * cell;
    for (let j = 0, k = 0; j < n; j++)
      for (let i = 0; i < n; i++, k++) PV[k] = S.paved(x0 + (i - 2) * v, z0 + (j - 2) * v) < 0 ? 0 : 1;
    const under = (i: number, j: number, s: number) => {
      for (let b = -s; b <= s; b += s) for (let a = -s; a <= s; a += s) if (!PV[(j + 2 + b) * n + i + 2 + a]) return 0;
      return SUNK;
    };
    for (let j = 0; j < HN; j++) for (let i = 0; i < HN; i++) heights[(j * HN + i) * 2] -= under(i, j, 1);
    for (let j = 0; j < HN; j += 2) for (let i = 0; i < HN; i += 2) heights[(j * HN + i) * 2 + 1] -= under(i, j, 2);
    lo -= SUNK;
  }
  for (let j = 0; j < HN; j += 2)
    for (let i = 1; i < HN; i += 2) {
      const o = (j * HN + i) * 2 + 1;
      heights[o] = (heights[o - 2] + heights[o + 2]) / 2;
    }
  for (let j = 1; j < HN; j += 2)
    for (let i = 0; i < HN; i++) {
      const o = (j * HN + i) * 2 + 1;
      heights[o] = (heights[o - 2 * HN] + heights[o + 2 * HN]) / 2;
    }

  shore.on = false;
  if (cell < 40 && hi > -9 && (sea || (lo < 2.4 && coastal(S, x0, z0, size)))) shore.build(S, x0, z0, size, cell);
  // a beach is a strip along the water, wide where the swell comes in, however far the low ground behind it may reach
  const strand = (x: number, z: number, i: number, j: number, swell: number) => {
    if (cell < 40) return shore.on ? smooth(-60 - 100 * swell, -26 - 46 * swell, shore.at(x, z)) : 0;
    const r = cell < 100 ? 1 : 0;
    for (let b = Math.max(0, j - r); b <= Math.min(CN - 1, j + 1 + r); b++)
      for (let a = Math.max(0, i - r); a <= Math.min(CN - 1, i + 1 + r); a++)
        if (H[b * CN + a] < 0 && !IN[b * CN + a]) return Math.min(1, (42 + 70 * swell) / cell);
    return 0;
  };
  const jetties = sh.f.filter((f) => f.name === 'jetty');
  // --- surface maps at cell centres
  const maps = new Uint8Array(TN * TN * 8),
    n = TN,
    far = cell > 60;
  for (let j = 0, t = 0; j < n; j++)
    for (let i = 0; i < n; i++, t++) {
      const k = j * CN + i,
        a = H[k],
        b = H[k + 1],
        c = H[k + CN],
        d = H[k + CN + 1],
        x = x0 + (i - BORDER + 0.5) * cell,
        z = z0 + (j - BORDER + 0.5) * cell;
      let h = (a + b + c + d) / 4;
      let sx = (b + d - a - c) / (2 * cell),
        sz = (c + d - a - b) / (2 * cell);
      const slope = hyp(sx, sz),
        i0 = IN[k],
        i1 = IN[k + 1],
        i2 = IN[k + CN],
        i3 = IN[k + CN + 1],
        inl = i0 | i1 | i2 | i3,
        wl = inl ? Math.max(W[k], W[k + 1], W[k + CN], W[k + CN + 1]) : 0;
      // The sea ends where the mesh rises out of it, and the mesh knows only every second corner. On low shores the map follows it:
      // at the step of a marsh bank the two disagree by metres, and a strip of water would lie on the land
      if (!inl && Math.abs(h) < 2) {
        const q = (j - (j % st)) * CN + i - (i % st),
          r = q + st * CN;
        if (low(q) && low(q + st) && low(r) && low(r + st)) {
          const u = ((i % st) + 0.5) / st,
            m = lerp(lerp(H[q], H[q + st], u), lerp(H[r], H[r + st], u), ((j % st) + 0.5) / st);
          h = m * h > 0 ? lerp(m, h, smooth(0.1, 0.6, Math.min(Math.abs(m), Math.abs(h)))) : m;
        }
      }
      // depth below the water of each corner, so that a stream may fall steeply inside one cell; its normal is that of the water
      const under = (q: number, i: number) => (i ? H[q] - W[q] : Math.max(H[q] - wl, 0.45)),
        dep = inl ? (under(k, i0) + under(k + 1, i1) + under(k + CN, i2) + under(k + CN + 1, i3)) / 4 : h;
      hc[t] = dep;
      if (inl && dep < 0) {
        lakes |= 1 << (sixteenth(j) * 4 + sixteenth(i));
        const p = vis(k),
          r = vis(k + 1),
          u = vis(k + CN),
          v = vis(k + CN + 1);
        sx = (r + v - p - u) / (2 * cell);
        sz = (u + v - p - r) / (2 * cell);
      }
      const il = 1 / hyp3(sx, 1, sz);
      const q = (j + M) * B + i + M,
        r0 = 5,
        r1 = M - 1,
        bh = base[q];
      const around = (r: number) => (base[q + r] + base[q - r] + base[q + r * B] + base[q - r * B]) / 4 - bh;
      const ao = clamp(
        1 - 1.1 * Math.max(0, around(r0) / (r0 * cell)) - 0.9 * Math.max(0, around(r1) / (r1 * cell)),
        0.35,
        1,
      );
      maps[t * 4] = 127.5 + 127.5 * sx * -il + 0.5;
      maps[t * 4 + 1] = 127.5 + 127.5 * sz * -il + 0.5;
      maps[t * 4 + 2] = clamp(
        Math.round(127.5 + 127.5 * Math.sign(dep) * Math.sqrt(Math.min(1, Math.abs(dep) / 40))),
        0,
        255,
      );
      const bi = S.biome.sample(x, z),
        moist = bi[0],
        tree = bi[1],
        red = bi[2],
        wet = bi[3],
        murk = bi[4];
      if (dep < 0) {
        const e = inl ? 0 : ex.at(x, z) * (1 - wet); // no swell reaches the marshes
        // the bank reads this too, between here and the next cell of land; near the sea the ocean takes it for the swell
        maps[t * 4 + 3] = (wl > 3 ? ao : e) * 255 + 0.5;
        if (inl) fresh(x, z, -dep, smooth(30, -10, BK[k]), moist, cell, t);
        else {
          seabed(x, z, -dep, murk * smooth(70, 18, -dep), e, wet, cell, t);
          if (RF[k] > 0) {
            // river water keeps its colour in the estuary and spreads in front of the mouth in ragged tongues
            const R = Math.min(420, 8 * RH[k]),
              f =
                RF[k] *
                smooth(
                  R,
                  0,
                  RB[k] + (cell < 60 ? 0.3 * R * fbm2(x / 210, z / 210, 3, 98) * smooth(0, 0.3 * R, RB[k]) : 0),
                );
            if (f > 0.004) {
              const o = t * 3,
                [r, g, b] = [rgb[o], rgb[o + 1], rgb[o + 2]];
              fresh(x, z, -dep, 1, moist, cell, t);
              rgb[o] = lerp(r, rgb[o], f);
              rgb[o + 1] = lerp(g, rgb[o + 1], f);
              rgb[o + 2] = lerp(b, rgb[o + 2], f);
            }
          }
        }
        mat[t] = inl ? 0 : shore.on ? Math.sqrt(clamp(shore.at(x, z) / SURF, 0, 1)) : 1;
      } else {
        maps[t * 4 + 3] = ao * 255 + 0.5;
        const swell = inl ? 0 : ex.at(x, z);
        ground(
          x,
          z,
          h,
          dep,
          slope,
          moist,
          tree,
          red,
          wet,
          BK[k],
          cell,
          S.metro.inside(x, z),
          swell,
          t,
          far,
          sh.a.reduce((q, f) => Math.max(q, smooth(-60, -25, f.ground.sd(x, z))), 0),
          S.clay(x, z),
          dep < 2.4 && !inl ? strand(x, z, i, j, swell) : 0,
        );
        for (const f of jetties) {
          // rubble mounds: the stones between the ones that are modelled
          const q = smooth(7, 3, f.p.sd(x, z)),
            v = 0.8 + 0.35 * noise2(x / 9, z / 9, 57);
          if (!q) continue;
          for (let c = 0; c < 3; c++) rgb[t * 3 + c] += ([0.21, 0.195, 0.168][c] * v - rgb[t * 3 + c]) * q;
          mat[t] += (0.25 - mat[t]) * q;
        }
      }
    }
  if (painter) {
    sky.fill(1);
    painter.paint(x0 - BORDER * cell, z0 - BORDER * cell, cell, n, rgb, mat, hc, sky);
    for (let t = 0; t < n * n; t++) if (hc[t] >= 0) maps[t * 4 + 3] = maps[t * 4 + 3] * sky[t] + 0.5;
  }
  for (let t = 0, o = TN * TN * 4; t < TN * TN; t++, o += 4) {
    for (let c = 0; c < 3; c++) maps[o + c] = Math.sqrt(sat(rgb[t * 3 + c])) * 255 + 0.5;
    maps[o + 3] = sat(mat[t]) * 255 + 0.5;
  }
  return { heights, maps, lo, hi, sea, land, lakes };
}
const sixteenth = (texel: number) => clamp(Math.floor(((texel - BORDER) * 4) / QUADS), 0, 3);

/** Share of woodland: used for the ground colour here and for planting trees. */
export const woodland = (
  tree: number,
  river: number,
  h: number,
  slope: number,
  big: number,
  mid: number,
  fine: number,
) =>
  smooth(
    0.46,
    0.62,
    sat(tree + river * 0.5) * smooth(2350, 1950, h + big * 260) * smooth(1.15, 0.7, slope) * 0.86 +
      mid * 0.34 +
      big * 0.12 +
      fine * 0.05,
  );

function seabed(x: number, z: number, d: number, murk: number, open: number, wet: number, cell: number, t: number) {
  // sand, seagrass and reef, then the light that survives the way down and back
  const wx = cell < 60 ? 70 * noise2(x / 140, z / 140, 93) : 0,
    p = cell < 60 ? fbm2((x + wx) / 330, (z - wx) / 210, cell < 10 ? 5 : 4, 91) : fbm2(x / 2600, z / 2600, 2, 92) * 0.6,
    f = cell < 14 ? noise2(x / 23, z / 23, 95) : 0,
    hole = cell < 30 ? smooth(0.1, 0.42, noise2(x / 58, z / 47, 96) + 0.35 * f) : 0.15;
  // meadows with ragged edges and sandy blow-outs; too little light reaches the floor of the deeper channels
  const grass =
      smooth(0.04, 0.3, p + f * 0.16) * (1 - 0.8 * hole) * smooth(0.8, 2.2, d) * smooth(13, 6, d) * (0.42 + 0.4 * murk),
    reef =
      smooth(0.22, 0.46, fbm2((x - wx) / 480, (z + wx) / 480, cell < 30 ? 5 : 2, 97) + f * 0.14) *
      smooth(0.3, 0.6, open) *
      smooth(2.5, 5, d) *
      smooth(30, 14, d) *
      (1 - murk);
  const s = 0.86 + 0.16 * p + 0.1 * f;
  for (let c = 0; c < 3; c++) {
    let b = lerp(CORAL_SAND[c], ALB.sand[c], Math.max(murk, 0.25)) * (0.92 - 0.35 * murk) * s;
    b = lerp(b, [0.03, 0.026, 0.016][c] * (1 + 0.5 * p), wet);
    b = lerp(b, [0.03, 0.042, 0.018][c], grass * 0.88);
    b = lerp(b, [0.066, 0.074, 0.04][c], reef * (0.62 + 0.3 * f));
    const k = lerp(K0[c], K1[c], murk * murk),
      e = Math.exp(-k * (1.9 * d + 0.55));
    rgb[t * 3 + c] =
      b * e + lerp(lerp(DEEP[c], SILT[c], smooth(0.25, 0.95, murk)), [0.0105, 0.0125, 0.0075][c], wet) * (1 - e);
  }
}

/** Rivers and lakes: silt and gravel below water stained by leaves and soil, muddy in dry country. `river` is 0 for lakes. */
function fresh(x: number, z: number, d: number, river: number, moist: number, cell: number, t: number) {
  const arid = smooth(0.4, 0.15, moist),
    n = cell < 60 ? noise2(x / 47, z / 61, 94) : 0;
  for (let c = 0; c < 3; c++) {
    const bed = lerp([0.105, 0.088, 0.058][c], [0.27, 0.19, 0.12][c], arid) * (1 + 0.22 * n),
      k = lerp(lerp([0.44, 0.26, 0.38][c], [1.15, 0.85, 1.55][c], river), [1.7, 1.8, 2.5][c], arid * river);
    const deep = lerp(
        lerp([0.006, 0.016, 0.0175][c], [0.0165, 0.0225, 0.0115][c], river),
        [0.064, 0.06, 0.035][c],
        arid * river,
      ),
      e = Math.exp(-k * (1.9 * d + 0.2));
    rgb[t * 3 + c] = bed * e + deep * (1 - e);
  }
}

function ground(
  x: number,
  z: number,
  h: number,
  dep: number,
  slope: number,
  moist: number,
  tree: number,
  red: number,
  wet: number,
  bank: number,
  cell: number,
  met: number,
  exp: number,
  t: number,
  far: boolean,
  mown: number,
  lake: number,
  strand: number,
) {
  const big = fbm2(x / 1900, z / 1900, 3, 51),
    mid = cell < 200 ? fbm2(x / 260, z / 260, cell < 40 ? 4 : 2, 54) : 0,
    fine = cell < 12 ? noise2(x / 13, z / 13, 58) : 0;
  const river = smooth(170, 15, bank) * (1 - 0.6 * wet);
  moist = sat(moist + river * (1 - moist) * 0.75 + mid * 0.1 + big * 0.05);
  const arid = smooth(0.36, 0.14, moist),
    dry = smooth(0.62, 0.3, moist) * (1 - arid);
  let r: number, g: number, b: number, m: number;
  const set = (c: readonly number[], k: number, mm = m) => {
    r += (c[0] - r) * k;
    g += (c[1] - g) * k;
    b += (c[2] - b) * k;
    m += (mm - m) * k;
  };
  [r, g, b] = ALB.lush;
  m = 0.6;
  set(ALB.dryGrass, dry * sat(0.75 + mid * 0.8), 0.42);
  set(ALB.desert, arid, 0.2);
  set(ALB.redSoil, arid * smooth(0.1, 0.7, red), 0.22);
  // open ground: patches of bare soil and scrub
  set(ALB.soil, smooth(0.18, 0.5, mid + fine * 0.18) * (0.3 + 0.3 * dry) * (1 - arid), 0.25);
  set(ALB.scrub, smooth(0.0, 0.42, -mid + fine * 0.35 + big * 0.2) * (0.16 + 0.5 * dry - 0.02 * arid), 0.42);
  set(ALB.marsh, wet * sat(0.75 + mid * 0.5), 0.55);
  set(ALB.mud, wet * smooth(0.12, 0.34, fbm2(x / 170, z / 170, cell < 30 ? 4 : 2, 63)) * 0.35, 0.1);
  // alpine meadow above the tree line
  set(ALB.alpine, smooth(1950, 2350, h + big * 220) * (1 - arid) * 0.85, 0.42);
  // woodland
  const wood = woodland(tree, river, h, slope, big, mid, fine) * (1 - mown);
  set(ALB.forest, wood * (far ? 0.88 : 0.82), 0.8);
  // airfields keep their grass short: even, paler and drier than the country around them
  if (mown > 0) set([0.098 + 0.05 * dry, 0.108 + 0.02 * dry, 0.047], mown * 0.82 * (1 - arid), 0.5);
  // the dry lake: pale clay, stained in bands where its last water stood, with small pans in the brush around it
  if (lake > -1000) {
    const pan =
        smooth(0.2, 0.26, fbm2(x / 520, z / 520, cell < 60 ? 4 : 2, 84)) *
        smooth(-1000, -600, lake) *
        smooth(-70, -160, lake),
      k = Math.max(smooth(-7, 7, lake), pan);
    if (k > 0) {
      const edge = smooth(900, 0, lake),
        band = noise2(Math.max(lake, 0) / 85 + mid * 0.8, 4.2, 85) * edge,
        v = 1 + 0.04 * big - 0.06 * mid - 0.06 * fine + 0.07 * band - 0.1 * edge;
      set([ALB.clay[0] * v, ALB.clay[1] * v * (1 - 0.02 * edge), ALB.clay[2] * v * (1 - 0.09 * edge)], k, CLAY);
    }
  }
  // rock on steep ground, banded in the red country
  const rk = smooth(0.52, 0.86, slope + mid * 0.16 + fine * 0.06 + smooth(1700, 3000, h) * 0.16 - wood * 0.14);
  if (rk > 0) {
    const w = h + 26 * noise2(x / 900, z / 900, 65) + 3 * noise2(x / 60, z / 60, 66),
      s1 = noise2(w / 41, 3.3, 67),
      s2 = noise2(w / 11, 9.1, 68),
      s3 = noise2(w / 3.3, 1.7, 69),
      v = 1 + 0.16 * s2 + 0.1 * s3 + 0.14 * mid;
    const cr = smooth(0.12, 0.4, s1 + 0.25 * s2) * 0.75;
    for (const [c, k] of [
      [ALB.rock, 1],
      [ALB.rockDark, smooth(0, 0.5, big + mid * 0.5) * (1 - red)],
      [ALB.redRock, smooth(0.05, 0.4, red)],
      [ALB.creamRock, cr * smooth(0.05, 0.4, red)],
    ] as const)
      set([c[0] * v, c[1] * v, c[2] * v], rk * k, 0.25);
  }
  const talus = smooth(0.34, 0.55, slope) * (1 - rk) * (1 - wood) * 0.45;
  set(red > 0.1 ? ALB.redSoil : ALB.soil, talus, 0.22);
  // snow, thinner on steep faces
  const sn = smooth(0, 1, (h + big * 260 + mid * 150 - 2780) / 420) * smooth(1.45, 0.75, slope);
  set(ALB.snow, sn, 0.05);
  // beaches; rivers have low banks, grown over or muddy, with bars of gravel here and there
  const rv = smooth(48, 32, bank) * smooth(0.95, 0.4, slope),
    top = 0.85 + 0.75 * exp + 0.3 * mid,
    bch =
      strand *
      smooth(top + 0.5, top - 0.1, dep) *
      (1 - rv) *
      smooth(0.32, 0.14, slope) *
      lerp(sat(0.45 + 1.2 * exp + big), 1, smooth(0, 1400, met));
  set(ALB.sand, bch * (1 - wet), 0.0);
  set(ALB.wetSand, strand * smooth(0.42, 0.1, dep) * 0.9 * (1 - wet) * (1 - rv), 0.0);
  set(ALB.mud, smooth(0.16, 0.02, dep) * 0.8 * wet, 0.3);
  if (rv > 0) {
    const bar = smooth(0.12, 0.36, noise2(x / 410, z / 410, 64) + 0.3 * mid) * (1 - wet),
      s = Math.max(bar, 0.6 * arid);
    set(
      [lerp(ALB.mud[0], 0.25, s), lerp(ALB.mud[1], 0.205, s), lerp(ALB.mud[2], 0.145, s)],
      rv * smooth(1.25 + 0.9 * bar, 0.72, dep + 0.2 * fine) * (0.45 + 0.5 * bar),
      0.22,
    );
  }
  const v = 1 + 0.13 * mid + 0.1 * big + 0.09 * fine;
  rgb[t * 3] = r * v;
  rgb[t * 3 + 1] = g * v;
  rgb[t * 3 + 2] = b * v;
  mat[t] = m;
}
