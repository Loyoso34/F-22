import { clamp, hyp, hyp3 } from '../core/math';
/** Compact geometry builder shared by every man-made object. Runs in workers and on the main thread. */

/** Surface types understood by the structure material. */
export const MAT = {
  CONCRETE: 0,
  CURTAIN: 1,
  BALCONY: 2,
  OFFICE: 3,
  STUCCO: 4,
  HOUSE: 5,
  TILE: 6,
  SHINGLE: 7,
  FLAT: 8,
  METAL: 9,
  ROAD: 10,
  SLAB: 11,
  LAWN: 12,
  POOL: 13,
  STEEL: 14,
  CONTAINER: 15,
  NEON: 16,
  WOOD: 17,
  GLOSS: 18,
  GLASS: 19,
  PARKING: 20,
  HEDGE: 21,
  RUNWAY: 22,
  TAXIWAY: 23,
  APRON: 24,
  LAMP: 25,
  SIGN: 26,
  HELIPAD: 27,
  FENCE: 28,
  SAND: 29,
  TRUNK: 30,
  LEAF: 31,
  SHOP: 32,
  /** facade of a tower, its recipe in `ext` (towers/recipes.ts), and the same for balustrades, which stay where they are when it moves back */
  FACADE: 33,
  RAIL: 34,
  /** decks, ceilings and partitions of balconies: normal and uv of the wall in front of them, and instead of `ao` how far in they are, 0..1 */
  NOOK: 35,
} as const;
/** Linear colours addressed by index from vertex data. */
export const PALETTE: [number, number, number][] = [
  [0.8, 0.8, 0.78],
  [0.62, 0.61, 0.58],
  [0.42, 0.41, 0.39],
  [0.24, 0.24, 0.235],
  [0.7, 0.64, 0.54],
  [0.58, 0.48, 0.36],
  [0.76, 0.7, 0.6],
  [0.1, 0.105, 0.11], // 0 white, light, mid, dark concrete, cream, sand, ivory, charcoal
  [0.72, 0.46, 0.4],
  [0.55, 0.7, 0.66],
  [0.78, 0.66, 0.36],
  [0.45, 0.6, 0.74],
  [0.74, 0.55, 0.62],
  [0.42, 0.115, 0.055],
  [0.33, 0.13, 0.07],
  [0.5, 0.21, 0.11], // 8 coral, mint, yellow, sky, pink, terracotta x3
  [0.13, 0.12, 0.115],
  [0.21, 0.19, 0.17],
  [0.27, 0.2, 0.15],
  [0.055, 0.1, 0.12],
  [0.05, 0.075, 0.1],
  [0.1, 0.12, 0.1],
  [0.14, 0.1, 0.065],
  [0.1, 0.14, 0.17], // 16 shingles x3, glass: teal, blue, green, bronze, silver
  [0.45, 0.035, 0.03],
  [0.03, 0.1, 0.3],
  [0.05, 0.22, 0.1],
  [0.6, 0.22, 0.03],
  [0.55, 0.45, 0.05],
  [0.28, 0.29, 0.3],
  [0.02, 0.022, 0.025],
  [0.55, 0.56, 0.57], // 24 red, navy, green, orange, yellow, grey, black, silver paint
  [0.07, 0.115, 0.035],
  [0.045, 0.08, 0.022],
  [0.1, 0.13, 0.05],
  [0.16, 0.11, 0.07],
  [0.3, 0.23, 0.16],
  [0.22, 0.17, 0.125],
  [0.12, 0.085, 0.055],
  [0.4, 0.34, 0.27], // 32 lawn, hedge, dry lawn, soil, wood, deck, trunk, pavers
  [0.095, 0.098, 0.1],
  [0.13, 0.13, 0.128],
  [0.33, 0.32, 0.3],
  [0.41, 0.4, 0.375],
  [0.52, 0.47, 0.38],
  [0.16, 0.36, 0.4],
  [0.3, 0.42, 0.3],
  [0.085, 0.1, 0.075], // 40 asphalt new, old, concrete, light concrete, coral stone, aqua, sage, olive drab
  [0.47, 0.39, 0.28],
  [0.55, 0.455, 0.345],
  [0.61, 0.565, 0.48],
  [0.5, 0.51, 0.52],
  [0.085, 0.062, 0.043],
  [0.31, 0.195, 0.11],
  [0.045, 0.047, 0.05],
  [0.013, 0.02, 0.038], // 48 champagne metal, travertine, limestone, brushed steel, dark bronze, teak, graphite, solar cells
  [0.05, 0.21, 0.36],
  [0.055, 0.15, 0.085],
  [0.045, 0.12, 0.25],
  [0.39, 0.155, 0.085],
  [0.73, 0.7, 0.64],
  [0.35, 0.36, 0.37],
  [0.19, 0.05, 0.1], // 56 blue mosaic, court green, court blue, clay, warm white, zinc, flowers
];
const N0 = 4096;
/** Degrees that hold whole houses in a mesh sorted by `chance` or for a `town`, and below how many square metres of surface a piece is a part of one. */
export const HOUSES = 33;
const PART = 40;
/**
 * How the pieces of a mesh are put in order, and below how many square metres of surface one counts as an extra even if the next coarser
 * mesh shows it, too. By `size` extras follow from large to small, and with `far` everything goes by size. By `chance` the large extras,
 * which are houses, come first and in no order at all, and small parts after them by their size, see `partly`. A `town` is the same for
 * the mesh of larger buildings, where small parts of the towers have to wait as well.
 */
const SMALL = { size: 8, chance: 10, town: PART, far: Infinity };
export type Order = keyof typeof SMALL;
/** Kinds of pieces: those of the main shape, extras that the next coarser mesh lacks, and those that belong to it however small they are. */
const MAIN = 0,
  EXTRA = 1,
  FIXED = 2;
interface Shape {
  idx: Uint32Array | Uint16Array;
  count: number;
  tris: number;
  /** height the positions count from */
  y: number;
  /** no vertex lies further from the origin of the mesh, in metres */
  rad: number;
  /** height of the topmost one */
  top?: number;
  /** how many of the indices to draw at each of STEPS degrees of fullness, 0 the least and the last one everything; see `MeshBuf.done` */
  cuts?: Uint32Array;
  /** The last so many indices show the same in rough shapes, for pictures in which the rest would be lost. They are not among the others. */
  rough?: number;
}
/** A mesh while it is being built. */
export interface MeshData extends Shape {
  pos: Int16Array;
  nrm: Int8Array;
  uv: Uint16Array;
  ids: Uint8Array;
}
/** A mesh as it is drawn: every vertex is WORDS numbers of 32 bits, see `pack`. */
export interface Packed extends Omit<Shape, 'idx'> {
  v: Uint32Array;
  /** none if it is laid out in quads, see `quads` */
  idx: Shape['idx'] | null;
  /** how many indices it is drawn with in either case */
  total: number;
}
export const WORDS = 4;
export const STEPS = 67;
/** Degree at which pieces with a surface of `m2` square metres and more are drawn: from 1 for 1024 m² on four for every halving. */
export const degree = (m2: number) => clamp(Math.ceil(41 - 4 * Math.log2(m2 + 1e-9)), 1, STEPS - 1);
/** The same in a mesh whose first degrees belong to whole houses. */
export const partly = (size: number) => clamp(size + 19, HOUSES + 1, STEPS - 1);
/**
 * Which degree of fullness to draw a mesh with instead of each: the next one up out of a few, so that every mesh is only ever asked for in a
 * handful of lengths. Safari checks the indices of each draw it has not met before on the graphics processor, in the middle of the picture;
 * with a length of its own for every degree it had to do that for half a town whenever the camera moved. Pieces come up to four degrees
 * sooner than they have to, at half the size, for at most a share of 8 % and 400 triangles more. The least degree stays as it is: it looks
 * like the next coarser mesh.
 */
export function rungs(cuts: Uint32Array): Uint8Array {
  const to = new Uint8Array(cuts.length);
  let top = cuts.length - 1;
  for (let d = top; d >= 0; d--) {
    if (!d || top - d > 4 || cuts[d] * 1.08 + 1200 < cuts[top]) top = d;
    to[d] = top;
  }
  return to;
}
const reach = (pos: Int16Array, n: number, scale: number) => {
  let r = 0;
  for (let i = 0; i < n * 4; i += 4)
    r = Math.max(r, pos[i] * pos[i] + pos[i + 1] * pos[i + 1] + pos[i + 2] * pos[i + 2]);
  return (Math.sqrt(r) * scale) / POS_K;
};
const peak = (pos: Int16Array, n: number) => {
  let y = -32768;
  for (let i = 1; i < n * 4; i += 4) if (pos[i] > y) y = pos[i];
  return y;
};
export const POS_K = 64,
  UV_K = 32;

/** Geometry accumulator with a local frame (position, heading) so parts can be described in convenient coordinates. */
export class MeshBuf {
  private p = new Int16Array(N0 * 4);
  private n = new Int8Array(N0 * 4);
  private t = new Uint16Array(N0 * 2);
  private d = new Uint8Array(N0 * 4);
  private i = new Uint32Array(N0 * 2);
  nv = 0;
  ni = 0;
  /** where the indices of each piece begin (a box, a beam, a roof), and which kind it is of; how many calls deep the current one is made */
  private readonly pieces: number[] = [];
  private readonly kinds: number[] = [];
  private depth = 0;
  /** triangles on their own, up to the next piece, make up one as well */
  private loose = false;
  private kind = MAIN;
  /** Heights are stored from here on: 16 bits only reach 512 m up and down at scale 1. */
  base = 0;
  /** metres per unit of the stored positions: 1 for city chunks, larger for wide objects */
  constructor(readonly scale = 1) {}
  ox = 0;
  oy = 0;
  oz = 0;
  private c = 1;
  private s = 0;
  mat = 0;
  col = 0;
  seed = 0;
  ext = 0;
  ao = 1;
  /** heading of the current frame */
  heading = 0;
  /** While this is set nothing is kept: for runs that only ask where things stand. */
  mute = false;
  /** Keep the parts of balconies and nothing else; without it they are left out. */
  only(): this {
    this.mute = this.near = true;
    return this;
  }
  private near = false;
  frame(x: number, y: number, z: number, heading = 0) {
    this.heading = heading;
    this.ox = x;
    this.oy = y;
    this.oz = z;
    this.c = Math.cos(heading);
    this.s = Math.sin(heading);
    return this;
  }
  /** Set surface type, palette colour, random seed and an extra parameter for the following primitives. */
  use(mat: number, col: number, seed = this.seed, ext = 0) {
    this.mat = mat;
    this.col = col;
    this.seed = seed & 255;
    this.ext = ext & 255;
    return this;
  }
  private open() {
    if (this.depth++) return;
    this.mark();
    this.loose = false;
  }
  private mark() {
    if (this.mute) return;
    this.pieces.push(this.ni);
    this.kinds.push(this.kind);
  }
  /** Take back everything added since there were `nv` vertices and `ni` indices. */
  back(nv: number, ni: number) {
    this.nv = nv;
    this.ni = ni;
    while (this.pieces.length && this.pieces[this.pieces.length - 1] >= ni) {
      this.pieces.pop();
      this.kinds.pop();
    }
    this.loose = false;
  }
  /** Hands over every triangle from index `ni` on: corners in metres from the origin of the buffer, kind of surface, colour and extra parameter. */
  each(ni: number, take: (c: Float32Array, mat: number, col: number, ext: number) => void) {
    const c = new Float32Array(9),
      q = this.scale / POS_K;
    for (let t = ni; t < this.ni; t += 3) {
      for (let k = 0; k < 9; k++)
        c[k] = this.p[this.i[t + ((k / 3) | 0)] * 4 + (k % 3)] * q + (k % 3 === 1 ? this.base : 0);
      const d = this.i[t] * 4;
      take(c, this.d[d], this.d[d + 1], this.d[d + 3]);
    }
  }
  /** What `make` adds is missing in the next coarser mesh: from far away it can be left out. */
  more(make: () => void) {
    this.as(EXTRA, make);
  }
  /** What `make` adds is a large thing made of many small pieces: none of them may be missing, unless all of it is an extra. */
  always(make: () => void) {
    this.as(this.kind === EXTRA ? EXTRA : FIXED, make);
  }
  /**
   * `make` adds slabs, balustrades and partitions of balconies: they lie in the wall until it draws back, see `Facades.moved`, and form a mesh
   * of their own that only cells close by have.
   */
  close(make: () => void) {
    if (!this.near) return;
    this.mute = false;
    make();
    this.mute = true;
  }
  private as(kind: number, make: () => void) {
    const was = this.kind;
    this.kind = kind;
    this.loose = false;
    make();
    this.kind = was;
    this.loose = false;
  }
  /** Everything that `make` adds comes and goes together. */
  whole(make: () => void) {
    this.open();
    make();
    this.depth--;
  }
  private grow() {
    const g = <T extends Int16Array | Int8Array | Uint16Array | Uint8Array>(a: T) => {
      const b = new (a.constructor as new (n: number) => T)(a.length * 2);
      b.set(a as never);
      return b;
    };
    if ((this.nv + 8) * 4 > this.p.length) {
      this.p = g(this.p);
      this.n = g(this.n);
      this.t = g(this.t);
      this.d = g(this.d);
    }
    if (this.ni + 36 > this.i.length) {
      const b = new Uint32Array(this.i.length * 2);
      b.set(this.i);
      this.i = b;
    }
  }
  /** Add a vertex in local coordinates; normal in local coordinates. */
  v(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, w: number, ao = this.ao): number {
    if (this.mute) return this.nv;
    if ((this.nv + 8) * 4 > this.p.length) this.grow();
    const { c, s } = this,
      k = this.nv++,
      a = k * 4,
      q = POS_K / this.scale;
    this.p[a] = Math.round((this.ox + x * c - z * s) * q);
    this.p[a + 1] = Math.round((this.oy + y - this.base) * q);
    this.p[a + 2] = Math.round((this.oz + x * s + z * c) * q);
    this.n[a] = Math.round((nx * c - nz * s) * 127);
    this.n[a + 1] = Math.round(ny * 127);
    this.n[a + 2] = Math.round((nx * s + nz * c) * 127);
    this.n[a + 3] = Math.round(ao * 127);
    this.t[k * 2] = Math.max(0, Math.min(65535, Math.round(u * UV_K)));
    this.t[k * 2 + 1] = Math.max(0, Math.min(65535, Math.round(w * UV_K)));
    this.d[a] = this.mat;
    this.d[a + 1] = this.col;
    this.d[a + 2] = this.seed;
    this.d[a + 3] = this.ext;
    return k;
  }
  /** Set the share of open sky at a vertex already added. */
  shade(k: number, ao: number) {
    this.n[k * 4 + 3] = Math.round(ao * 127);
  }
  tri(a: number, b: number, c: number) {
    if (this.mute) return;
    if (!this.depth && !this.loose) {
      this.mark();
      this.loose = true;
    }
    if (this.ni + 6 > this.i.length) this.grow();
    this.i[this.ni++] = a;
    this.i[this.ni++] = b;
    this.i[this.ni++] = c;
  }
  /** Reverse the winding of the last n indices. */
  swap(n: number) {
    for (let k = this.ni - n; k < this.ni; k += 3) {
      const t = this.i[k + 1];
      this.i[k + 1] = this.i[k + 2];
      this.i[k + 2] = t;
    }
  }
  /** Planar quad, counter-clockwise seen from its front, with texture coordinates in metres measured from the first corner. */
  quad(a: number[], b: number[], c: number[], d: number[], u0 = 0, v0 = 0) {
    this.open();
    const ux = b[0] - a[0],
      uy = b[1] - a[1],
      uz = b[2] - a[2],
      vx = d[0] - a[0],
      vy = d[1] - a[1],
      vz = d[2] - a[2];
    let nx = uy * vz - uz * vy,
      ny = uz * vx - ux * vz,
      nz = ux * vy - uy * vx;
    const l = hyp3(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    const lu = hyp3(ux, uy, uz),
      lv = hyp3(vx, vy, vz),
      k = this.v(a[0], a[1], a[2], nx, ny, nz, u0, v0);
    this.v(b[0], b[1], b[2], nx, ny, nz, u0 + lu, v0);
    this.v(c[0], c[1], c[2], nx, ny, nz, u0 + lu, v0 + lv);
    this.v(d[0], d[1], d[2], nx, ny, nz, u0, v0 + lv);
    this.tri(k, k + 1, k + 2);
    this.tri(k, k + 2, k + 3);
    this.depth--;
  }
  /** Horizontal rectangle facing up; texture axes follow the local x and z axes, offset by (u0, v0). */
  flat(x0: number, z0: number, x1: number, z1: number, y: number, u0 = 0, v0 = 0) {
    this.open();
    const k = this.v(x0, y, z1, 0, 1, 0, u0, v0 + z1 - z0);
    this.v(x1, y, z1, 0, 1, 0, u0 + x1 - x0, v0 + z1 - z0);
    this.v(x1, y, z0, 0, 1, 0, u0 + x1 - x0, v0);
    this.v(x0, y, z0, 0, 1, 0, u0, v0);
    this.tri(k, k + 1, k + 2);
    this.tri(k, k + 2, k + 3);
    this.depth--;
  }
  /** Four walls of a box. Local x width w, z depth d, centred. */
  walls(cx: number, cz: number, w: number, d: number, y0: number, y1: number, v0 = 0) {
    this.open();
    this.prism(
      [
        [cx - w / 2, cz - d / 2],
        [cx + w / 2, cz - d / 2],
        [cx + w / 2, cz + d / 2],
        [cx - w / 2, cz + d / 2],
      ],
      y0,
      y1,
      v0,
    );
    this.depth--;
  }
  box(cx: number, cz: number, w: number, d: number, y0: number, y1: number, top = true, bottom = false) {
    this.open();
    this.walls(cx, cz, w, d, y0, y1);
    if (top) this.flat(cx - w / 2, cz - d / 2, cx + w / 2, cz + d / 2, y1);
    if (bottom)
      this.quad(
        [cx - w / 2, y0, cz - d / 2],
        [cx + w / 2, y0, cz - d / 2],
        [cx + w / 2, y0, cz + d / 2],
        [cx - w / 2, y0, cz + d / 2],
      );
    this.depth--;
  }
  /** Vertical walls around a polygon given in map order (clockwise seen from above, x right, z down). Smooth shading optional. */
  prism(pts: number[][], y0: number, y1: number, v0 = 0, smooth = false, top?: number[][]) {
    this.open();
    const n = pts.length,
      T = top ?? pts;
    let u = 0;
    const nor = (i: number) => {
      const a = pts[(i + n) % n],
        b = pts[(i + 1 + n) % n],
        ex = b[0] - a[0],
        ez = b[1] - a[1],
        l = hyp(ex, ez) || 1;
      return [ez / l, -ex / l];
    };
    for (let i = 0; i < n; i++) {
      const a = pts[i],
        b = pts[(i + 1) % n],
        a1 = T[i],
        b1 = T[(i + 1) % n],
        l = hyp(b[0] - a[0], b[1] - a[1]);
      if (l < 0.01) continue;
      const m = nor(i),
        na = smooth ? add(m, nor(i - 1)) : m,
        nb = smooth ? add(m, nor(i + 1)) : m;
      const k = this.v(b[0], y0, b[1], nb[0], 0, nb[1], u + l, v0);
      this.v(a[0], y0, a[1], na[0], 0, na[1], u, v0);
      this.v(a1[0], y1, a1[1], na[0], 0, na[1], u, v0 + y1 - y0);
      this.v(b1[0], y1, b1[1], nb[0], 0, nb[1], u + l, v0 + y1 - y0);
      this.tri(k, k + 1, k + 2);
      this.tri(k, k + 2, k + 3);
      u += l;
    }
    this.depth--;
  }
  /** Flat cap over a convex or star-shaped polygon. */
  cap(pts: number[][], y: number, up = true) {
    this.open();
    let cx = 0,
      cz = 0;
    for (const p of pts) {
      cx += p[0];
      cz += p[1];
    }
    cx /= pts.length;
    cz /= pts.length;
    let mx = 1e9,
      mz = 1e9;
    for (const p of pts) {
      mx = Math.min(mx, p[0]);
      mz = Math.min(mz, p[1]);
    }
    const ny = up ? 1 : -1,
      c = this.v(cx, y, cz, 0, ny, 0, cx - mx, cz - mz),
      f = this.nv;
    for (const p of pts) this.v(p[0], y, p[1], 0, ny, 0, p[0] - mx, p[1] - mz);
    for (let i = 0; i < pts.length; i++) {
      const j = (i + 1) % pts.length;
      if (up) this.tri(c, f + j, f + i);
      else this.tri(c, f + i, f + j);
    }
    this.depth--;
  }
  /** Hipped or gabled roof over a centred rectangle, ridge along local x when w >= d. */
  hip(cx: number, cz: number, w: number, d: number, y: number, pitch: number, over = 0.5, gable = false) {
    this.open();
    w += 2 * over;
    d += 2 * over;
    const along = w >= d,
      L = Math.max(w, d) / 2,
      S = Math.min(w, d) / 2,
      r = gable ? L : L - S,
      h = S * pitch,
      P = (a: number, b: number, yy: number) => (along ? [cx + a, yy, cz + b] : [cx - b, yy, cz + a]);
    this.quad(P(-L, S, y), P(L, S, y), P(r, 0, y + h), P(-r, 0, y + h));
    this.quad(P(L, -S, y), P(-L, -S, y), P(-r, 0, y + h), P(r, 0, y + h));
    for (const s of [1, -1]) {
      const a = P(s * L, s * S, y),
        b = P(s * L, -s * S, y),
        c = P(s * r, 0, y + h),
        n = this.normal(a, b, c),
        k = this.v(a[0], a[1], a[2], n[0], n[1], n[2], 0, 0);
      this.v(b[0], b[1], b[2], n[0], n[1], n[2], 2 * S, 0);
      this.v(c[0], c[1], c[2], n[0], n[1], n[2], S, hyp(h, L - r));
      this.tri(k, k + 1, k + 2);
    }
    this.depth--;
  }
  private normal(a: number[], b: number[], c: number[]) {
    const ux = b[0] - a[0],
      uy = b[1] - a[1],
      uz = b[2] - a[2],
      vx = c[0] - a[0],
      vy = c[1] - a[1],
      vz = c[2] - a[2],
      x = uy * vz - uz * vy,
      y = uz * vx - ux * vz,
      z = ux * vy - uy * vx,
      l = hyp3(x, y, z) || 1;
    return [x / l, y / l, z / l];
  }
  /** Tapered cylinder or cone standing on y0. */
  cyl(cx: number, cz: number, r0: number, r1: number, y0: number, y1: number, seg = 12, cap = true) {
    this.open();
    const a: number[][] = [],
      b: number[][] = [];
    for (let i = 0; i < seg; i++) {
      const t = (i / seg) * 2 * Math.PI,
        c = Math.cos(t),
        s = Math.sin(t);
      a.push([cx + r0 * c, cz + r0 * s]);
      b.push([cx + r1 * c, cz + r1 * s]);
    }
    this.prism(a, y0, y1, 0, true, b);
    if (cap && r1 > 0.02) this.cap(b, y1);
    this.depth--;
  }
  /** Straight square member between two points in local coordinates. */
  beam(a: number[], b: number[], t: number, t2 = t) {
    this.open();
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
      l = hyp3(d[0], d[1], d[2]) || 1;
    d[0] /= l;
    d[1] /= l;
    d[2] /= l;
    let r = Math.abs(d[1]) > 0.95 ? [1, 0, 0] : [-d[2], 0, d[0]];
    const rl = hyp3(r[0], r[1], r[2]);
    r = r.map((v) => (v / rl) * t * 0.5);
    const u = [
      (d[1] * r[2] - d[2] * r[1]) * (t2 / t),
      (d[2] * r[0] - d[0] * r[2]) * (t2 / t),
      (d[0] * r[1] - d[1] * r[0]) * (t2 / t),
    ];
    const P = (q: number[], s: number, w: number) => [
      q[0] + r[0] * s + u[0] * w,
      q[1] + r[1] * s + u[1] * w,
      q[2] + r[2] * s + u[2] * w,
    ];
    this.quad(P(a, -1, -1), P(a, 1, -1), P(b, 1, -1), P(b, -1, -1));
    this.quad(P(a, 1, -1), P(a, 1, 1), P(b, 1, 1), P(b, 1, -1));
    this.quad(P(a, 1, 1), P(a, -1, 1), P(b, -1, 1), P(b, 1, 1));
    this.quad(P(a, -1, 1), P(a, -1, -1), P(b, -1, -1), P(b, -1, 1));
    this.depth--;
  }
  /** Move everything added since vertex n0 by a local offset. */
  nudge(n0: number, x: number, y: number, z: number) {
    const q = POS_K / this.scale,
      dx = Math.round((x * this.c - z * this.s) * q),
      dy = Math.round(y * q),
      dz = Math.round((x * this.s + z * this.c) * q);
    for (let k = n0; k < this.nv; k++) {
      this.p[k * 4] += dx;
      this.p[k * 4 + 1] += dy;
      this.p[k * 4 + 2] += dz;
    }
  }
  get empty() {
    return this.ni === 0;
  }
  get tris() {
    return this.ni / 3;
  }
  /** Metres from the origin to the farthest vertex. */
  get reach() {
    return reach(this.p, this.nv, this.scale);
  }
  /** Adds all that another buffer of the same scale holds, whose origin lies `x`, `z` metres from the one of this. */
  take(o: MeshBuf, x: number, z: number) {
    const { nv, ni } = this,
      dx = Math.round((x * POS_K) / this.scale),
      dz = Math.round((z * POS_K) / this.scale);
    this.nv += o.nv;
    this.ni += o.ni;
    while ((this.nv + 8) * 4 > this.p.length || this.ni + 36 > this.i.length) this.grow();
    this.p.set(o.p.subarray(0, o.nv * 4), nv * 4);
    for (let i = nv * 4; i < this.nv * 4; i += 4) {
      this.p[i] += dx;
      this.p[i + 2] += dz;
    }
    this.n.set(o.n.subarray(0, o.nv * 4), nv * 4);
    this.t.set(o.t.subarray(0, o.nv * 2), nv * 2);
    this.d.set(o.d.subarray(0, o.nv * 4), nv * 4);
    for (let i = 0; i < o.ni; i++) this.i[ni + i] = o.i[i] + nv;
    this.pieces.push(ni, ...o.pieces.map((p) => p + ni));
    this.kinds.push(MAIN, ...o.kinds);
    this.loose = false;
  }
  /**
   * Sorts the pieces so that a mesh can be drawn more or less fully by drawing more or less of its indices. What the next coarser mesh
   * shows as well comes first, then the extras. Those that go by size come up to four degrees sooner or later than their size says, so that
   * not all houses of a street get their chimneys at once.
   */
  private sort(by: Order): Uint32Array {
    const { pieces, kinds, i, p, ni } = this,
      k = (this.scale / POS_K) ** 2 / 2,
      from = new Uint32Array(pieces.length + 2),
      at = new Uint8Array(pieces.length + 2),
      sum = new Uint32Array(STEPS + 1);
    let n = 0;
    for (let q = pieces.length, end = ni; end > 0; q--) {
      const a = q ? pieces[q - 1] : 0,
        kind = q ? kinds[q - 1] : MAIN,
        chance = (n * 0.618034) % 1;
      if (a >= end) continue;
      let d = 0;
      if (kind !== FIXED) {
        let m2 = 0;
        for (let t = a; t < end; t += 3) {
          const A = i[t] * 4,
            B = i[t + 1] * 4,
            C = i[t + 2] * 4,
            ax = p[B] - p[A],
            ay = p[B + 1] - p[A + 1],
            az = p[B + 2] - p[A + 2],
            bx = p[C] - p[A],
            by = p[C + 1] - p[A + 1],
            bz = p[C + 2] - p[A + 2],
            x = ay * bz - az * by,
            y = az * bx - ax * bz,
            z = ax * by - ay * bx;
          m2 += Math.sqrt(x * x + y * y + z * z);
        }
        m2 *= k;
        if (m2 < SMALL[by] || kind === EXTRA) {
          const size = degree(m2 * 2 ** (2 * chance - 1));
          d = by === 'size' || by === 'far' ? size : m2 < PART ? partly(size) : 1 + Math.floor(chance * HOUSES);
        }
      }
      from[n] = a;
      at[n++] = d;
      sum[d + 1] += end - a;
      end = a;
    }
    for (let d = 1; d <= STEPS; d++) sum[d] += sum[d - 1];
    const cuts = sum.slice(1),
      out = new Uint32Array(ni);
    for (let q = n - 1; q >= 0; q--) {
      let o = sum[at[q]];
      const end = q ? from[q - 1] : ni;
      for (let t = from[q]; t < end; t++) out[o++] = i[t];
      sum[at[q]] = o;
    }
    this.i = out;
    return cuts;
  }
  /** `by`: the order of the pieces for meshes that are drawn more or less fully. */
  done(by?: Order): MeshData {
    const cuts = by && this.sort(by),
      idx = this.nv < 65536 ? new Uint16Array(this.i.subarray(0, this.ni)) : this.i.slice(0, this.ni);
    return {
      ...(cuts && { cuts }),
      pos: this.p.slice(0, this.nv * 4),
      nrm: this.n.slice(0, this.nv * 4),
      uv: this.t.slice(0, this.nv * 2),
      ids: this.d.slice(0, this.nv * 4),
      idx,
      count: this.nv,
      tris: this.ni / 3,
      y: this.base,
      rad: reach(this.p, this.nv, this.scale),
      top: this.base + (peak(this.p, this.nv) * this.scale) / POS_K,
    };
  }
}
/** Base height for things standing at height h; 0 in the lowlands. */
export const baseFor = (h: number) => (h > 256 ? Math.round(h / 64) * 64 : 0);
const add = (a: number[], b: number[]) => {
  const x = a[0] + b[0],
    z = a[1] + b[1],
    l = hyp(x, z) || 1;
  return [x / l, z / l];
};
/**
 * The same mesh without its small parts: connected surfaces below `area` square metres are left out as a whole, so that
 * finely divided bodies such as a fuselage stay closed. For things so far away that such a part covers a fraction of a pixel.
 * `skip` lists index ranges that have a simpler stand-in and are dropped in any case.
 */
export function coarse(m: MeshData, area: number, scale = 1, skip: [number, number][] = []): MeshData {
  const { pos, idx } = m,
    up = Int32Array.from({ length: m.count }, (_, i) => i),
    sum = new Float64Array(m.count),
    size = new Float64Array(idx.length / 3),
    root = (i: number) => {
      while (up[i] !== i) i = up[i] = up[up[i]];
      return i;
    };
  const at = new Map<number, number>();
  for (let i = 0; i < m.count; i++) {
    const k = ((pos[i * 4] + 32768) * 65536 + pos[i * 4 + 2] + 32768) * 65536 + pos[i * 4 + 1] + 32768,
      j = at.get(k);
    if (j === undefined) at.set(k, i);
    else up[root(i)] = root(j);
  } // surfaces that share a corner belong together
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i] * 4,
      b = idx[i + 1] * 4,
      c = idx[i + 2] * 4,
      ax = pos[b] - pos[a],
      ay = pos[b + 1] - pos[a + 1],
      az = pos[b + 2] - pos[a + 2],
      bx = pos[c] - pos[a],
      by = pos[c + 1] - pos[a + 1],
      bz = pos[c + 2] - pos[a + 2];
    size[i / 3] = hyp3(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx) / 2;
    up[root(idx[i + 1])] = root(idx[i]);
    up[root(idx[i + 2])] = root(idx[i]);
  }
  for (let i = 0; i < idx.length; i += 3) sum[root(idx[i])] += size[i / 3];
  for (const [a, b] of skip) for (let i = a; i < b; i += 3) sum[root(idx[i])] = -1;
  const keep: number[] = [],
    min = area * (POS_K / scale) ** 2;
  for (let i = 0; i < idx.length; i += 3) if (sum[root(idx[i])] >= min) keep.push(idx[i], idx[i + 1], idx[i + 2]);
  return some(m, keep);
}
/** Only the triangles of a mesh that are listed by the indices of their corners, with the vertices they need. */
function some(m: MeshData, list: ArrayLike<number>): MeshData {
  const map = new Int32Array(m.count).fill(-1),
    order: number[] = [],
    keep = new Uint32Array(list.length);
  for (let i = 0; i < list.length; i++) {
    const v = list[i];
    if (map[v] < 0) {
      map[v] = order.length;
      order.push(v);
    }
    keep[i] = map[v];
  }
  const n = order.length,
    pick = <T extends Int16Array | Int8Array | Uint16Array | Uint8Array>(s: T, w: number): T => {
      const o = new (s.constructor as new (n: number) => T)(n * w);
      for (let i = 0; i < n; i++) for (let k = 0; k < w; k++) o[i * w + k] = s[order[i] * w + k];
      return o;
    };
  return {
    pos: pick(m.pos, 4),
    nrm: pick(m.nrm, 4),
    uv: pick(m.uv, 2),
    ids: pick(m.ids, 4),
    idx: n < 65536 ? new Uint16Array(keep) : keep,
    count: n,
    tris: keep.length / 3,
    y: m.y,
    rad: m.rad,
  };
}
/**
 * A sorted mesh in two, to be drawn together: what has a surface of `m2` square metres and more, and the small things that go with it. They
 * only have to be there when they can be seen.
 */
export function halve(m: MeshData, m2: number): [MeshData, MeshData | null] {
  const { idx, top } = m,
    cuts = m.cuts!,
    at = cuts[degree(m2)],
    part = (a: number, b: number): MeshData => ({
      ...some(m, idx.subarray(a, b)),
      top,
      cuts: cuts.map((c) => clamp(c, a, b) - a),
    });
  return [part(0, at), at < idx.length ? part(at, idx.length) : null];
}
/** Two meshes of the same base height in one. */
export function join(a: MeshData, b: MeshData): MeshData {
  const cat = <T extends Int16Array | Int8Array | Uint16Array | Uint8Array>(p: T, q: T): T => {
      const o = new (p.constructor as new (n: number) => T)(p.length + q.length);
      o.set(p);
      o.set(q, p.length);
      return o;
    },
    n = a.count + b.count,
    idx = n < 65536 ? new Uint16Array(a.idx.length + b.idx.length) : new Uint32Array(a.idx.length + b.idx.length);
  idx.set(a.idx);
  for (let i = 0; i < b.idx.length; i++) idx[a.idx.length + i] = b.idx[i] + a.count;
  return {
    pos: cat(a.pos, b.pos),
    nrm: cat(a.nrm, b.nrm),
    uv: cat(a.uv, b.uv),
    ids: cat(a.ids, b.ids),
    idx,
    count: n,
    tris: a.tris + b.tris,
    y: a.y,
    rad: Math.max(a.rad, b.rad),
  };
}
/**
 * Meshes from several places in a single one around (cx, cz), to be drawn with `scale`: far away one draw call has to do for all of them.
 * If they are sorted, so is the result.
 */
export function gather(
  list: readonly { x: number; z: number; m: MeshData }[],
  cx: number,
  cz: number,
  scale: number,
): MeshData | null {
  let all: MeshData | null = null;
  for (const { x, z, m } of list) {
    const pos = new Int16Array(m.pos),
      dx = (x - cx) * POS_K,
      dz = (z - cz) * POS_K;
    for (let i = 0; i < pos.length; i += 4) {
      pos[i] = Math.round((m.pos[i] + dx) / scale);
      pos[i + 1] = Math.round(m.pos[i + 1] / scale);
      pos[i + 2] = Math.round((m.pos[i + 2] + dz) / scale);
    }
    const q = { ...m, pos, rad: reach(pos, m.count, scale) };
    // the result shares no memory with its parts: a worker hands both over, and a buffer can only be handed over once
    all = all ? join(all, q) : { ...q, nrm: m.nrm.slice(), uv: m.uv.slice(), ids: m.ids.slice(), idx: m.idx.slice() };
  }
  if (!all || !list.every((p) => p.m.cuts)) return all;
  const idx = all.idx.slice(),
    cuts = new Uint32Array(STEPS);
  for (let d = 0, n = 0; d < STEPS; d++) {
    let from = 0;
    for (const { m } of list) {
      const part = all.idx.subarray(from + (d ? m.cuts![d - 1] : 0), from + m.cuts![d]);
      idx.set(part, n);
      n += part.length;
      from += m.idx.length;
    }
    cuts[d] = n;
  }
  return { ...all, idx, cuts, top: Math.max(...list.map((p) => p.m.top!)) };
}
/**
 * A direction on two bytes: the point where it meets an octahedron, whose lower half is folded out into the corners of a square. Of the four
 * places next to it the best is taken; it is off by two thirds of a degree at most, by a third on average and not at all along the axes.
 */
export function folded(x: number, y: number, z: number): number {
  const s = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1;
  let a = x / s,
    b = z / s;
  if (y < 0) {
    const t = a;
    a = (1 - Math.abs(b)) * (t < 0 ? -1 : 1);
    b = (1 - Math.abs(t)) * (b < 0 ? -1 : 1);
  }
  const p = Math.floor(a * 127),
    q = Math.floor(b * 127);
  let best = -2,
    to = 0;
  for (let k = 0; k < 4; k++) {
    const i = Math.min(127, p + (k & 1)),
      j = Math.min(127, q + (k >> 1)),
      v = 1 - Math.abs(i / 127) - Math.abs(j / 127),
      t = Math.max(-v, 0),
      u = i / 127 + (i < 0 ? t : -t),
      w = j / 127 + (j < 0 ? t : -t),
      d = (u * x + v * y + w * z) / Math.sqrt(u * u + v * v + w * w);
    if (d > best + 1e-9) {
      best = d;
      to = (i & 255) | ((j & 255) << 8);
    }
  }
  return to;
}
/** So many quads can be drawn with the list of indices that all large meshes share. */
export const QUADS = 65536;
/** Meshes with fewer corners have indices of their own, 16 bits each. */
const LARGE = 65536;
/**
 * A mesh of more corners would need indices of 32 bits. They would take a quarter of its memory to say the same over and over: two triangles
 * between four corners. So it is laid out in quads, one after the other, and shares one list of indices with all others of its kind. A triangle
 * without a partner becomes a quad of which one half has no surface. Every triangle keeps its place in the order, so everything that says how
 * many indices to draw still holds, counted anew. Returns which corner goes where; null for smaller meshes, and for one that is too large.
 */
export function quads({
  idx,
  count,
  cuts,
  rough = 0,
}: MeshData): (Pick<Packed, 'cuts' | 'rough' | 'total'> & { from: Uint32Array }) | null {
  if (count < LARGE) return null;
  const end = idx.length,
    from = new Uint32Array((end / 3) * 4),
    // no quad may have its halves on two sides of a place where a draw can begin or end
    stops = [...new Set([...(cuts ?? []), end - rough, end])].sort((a, b) => a - b),
    at = new Map([[0, 0]]);
  let n = 0,
    i = 0;
  for (const stop of stops) {
    while (i < stop) {
      let d = -1,
        r = 0;
      if (i + 3 < stop)
        // the other one runs along one of the three sides the other way round
        for (; r < 3; r++) {
          const a = idx[i + r],
            c = idx[i + ((r + 2) % 3)];
          for (let k = 0; k < 3; k++)
            if (idx[i + 3 + k] === a && idx[i + 3 + ((k + 1) % 3)] === c) d = idx[i + 3 + ((k + 2) % 3)];
          if (d >= 0) break;
        }
      if (d < 0) r = 0;
      const c = idx[i + ((r + 2) % 3)];
      from[n++] = idx[i + r];
      from[n++] = idx[i + ((r + 1) % 3)];
      from[n++] = c;
      from[n++] = d < 0 ? c : d;
      i += d < 0 ? 3 : 6;
    }
    at.set(stop, (n / 4) * 6);
  }
  const total = (n / 4) * 6;
  if (n > QUADS * 4) return null;
  return {
    from: from.subarray(0, n),
    total,
    ...(cuts && { cuts: cuts.map((c) => at.get(c)!) }),
    ...(rough && { rough: total - at.get(end - rough)! }),
  };
}
/**
 * Everything about a vertex side by side in 16 bytes: x and y; z and the normal; uv; and in the last number six bits each for the kind of
 * surface and its colour, eight for the seed and for the extra parameter and four for the light that reaches it. three.js would widen single
 * bytes to 32 bits each on their way to the graphics processor, which made a vertex twice as large.
 */
export function pack(m: MeshData): Packed {
  const { pos, nrm, uv, ids, ...rest } = m,
    { from, ...laid } = quads(m) ?? { from: null, total: m.idx.length },
    n = from ? from.length : m.count,
    p = new Uint16Array(pos.buffer, pos.byteOffset, m.count * 4),
    t = new Uint32Array(uv.buffer, uv.byteOffset, m.count),
    v = new Uint32Array(n * WORDS);
  for (let j = 0, o = 0, last = NaN, dir = 0; j < n; j++) {
    const i = from ? from[j] : j,
      k = i * 4;
    // the corners of a flat piece all have the same normal
    const now = (nrm[k] * 256 + nrm[k + 1]) * 256 + nrm[k + 2];
    if (now !== last) {
      last = now;
      dir = folded(nrm[k], nrm[k + 1], nrm[k + 2]) << 16;
    }
    v[o++] = p[k] | (p[k + 1] << 16);
    v[o++] = p[k + 2] | dir;
    v[o++] = t[i];
    v[o++] =
      ids[k] |
      (ids[k + 1] << 6) |
      (ids[k + 2] << 12) |
      (ids[k + 3] << 20) |
      (Math.round((Math.max(0, nrm[k + 3]) / 127) * 15) << 28);
  }
  return { ...rest, ...laid, count: n, idx: from ? null : m.idx, v };
}
/** Bytes it takes on the graphics processor. */
export const weight = (m: Packed) => m.v.byteLength + (m.idx?.byteLength ?? 0);
export const transfer = (m: Packed): Transferable[] => (m.idx ? [m.v.buffer, m.idx.buffer] : [m.v.buffer]);
/** What arrives from a worker: the same, with its meshes packed. */
export type Sent<T> = T extends MeshData
  ? Packed
  : T extends ArrayBufferView
    ? T
    : T extends object
      ? { [K in keyof T]: Sent<T[K]> }
      : T;
