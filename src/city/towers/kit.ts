/** What roofs, terraces and forecourts of the towers are furnished with. */
import { hyp, mix } from '../../core/math';
import { SP } from '../../nature/species';
import { hash01 } from '../../world/noise';
import type { Build } from '../buildings';
import { Dice } from '../houses';
import { MAT } from '../mesh';
import type { MeshBuf } from '../mesh';
import { RX } from './recipes';
import { area, balconies, bounds, curb, fill, inset, inside, ledge, oval, rect, skin } from './shell';
import type { Box2, P2, Ring, Skin } from './shell';

/** A tower and its lot while they are being built. */
export class Site {
  readonly b: MeshBuf;
  /** 0 the finest of the city's meshes, 3 the coarsest */
  readonly lod: number;
  readonly id: number;
  constructor(
    readonly q: Build,
    readonly seed: number,
  ) {
    this.b = q.b;
    this.lod = q.lod;
    this.id = seed & 255;
  }
  /** Every part of a building draws from dice of its own, so that all levels of detail come out alike. */
  dice(salt: number) {
    return new Dice(this.seed, 6000 + salt);
  }
  /** `make` is for meshes up to level `last`; the next coarser one goes without it. */
  upto(last: number, make: () => void) {
    if (this.lod < last || last > 2) make();
    else if (this.lod === last) this.b.more(make);
  }
  /** Points for a round outline that has `n` of them close by. */
  seg(n: number) {
    return Math.max(8, Math.round(n * [1, 0.55, 0.32, 0.24][this.lod]));
  }
  /** Walls with their balconies. */
  shaft(rings: readonly Ring[], o: Omit<Skin, 'seed'>) {
    const k = { ...o, seed: this.id },
      sides = skin(this.b, rings, k);
    if (!this.lod) balconies(this.b, rings, sides, this.id, o.v0);
  }
  /** Straight shaft from y0 to y1, solid, without a roof. */
  tube(p: P2[], y0: number, y1: number, rx: number, col: number, more: Partial<Skin> = {}, solid = true) {
    this.shaft(
      [
        { y: y0, p },
        { y: y1, p },
      ],
      { rx, col, ...more },
    );
    if (solid) this.block(p, y0, y1);
  }
  /** Something to collide with. */
  block(p: P2[], y0: number, y1: number) {
    const o = bounds(p),
      w = o.x1 - o.x0,
      d = o.z1 - o.z0,
      x = (o.x0 + o.x1) / 2,
      z = (o.z0 + o.z1) / 2;
    if (area(p) > w * d * 0.88) this.q.solid(x, z, w / 2, d / 2, y0, y1);
    else
      for (const [a, c] of [
        [0.94, 0.4],
        [0.72, 0.72],
        [0.4, 0.94],
      ])
        this.q.solid(x, z, (w / 2) * a, (d / 2) * c, y0, y1);
  }
  /** The same for a bent slab, whose outline runs along the front and comes back along the rear. */
  bent(p: P2[], y0: number, y1: number, parts = 5) {
    const n = p.length / 2 - 1;
    for (let i = 0; i < parts; i++) {
      const a = Math.round((i / parts) * n),
        c = Math.round(((i + 1) / parts) * n),
        o = bounds([...p.slice(a, c + 1), ...p.slice(p.length - 1 - c, p.length - a)]);
      this.q.solid((o.x0 + o.x1) / 2, (o.z0 + o.z1) / 2, (o.x1 - o.x0) / 2, (o.z1 - o.z0) / 2, y0, y1);
    }
  }
  /** Builds around another point of the lot, turned by `a`. */
  within(x: number, z: number, a: number, make: () => void) {
    const { b } = this,
      { ox, oy, oz, heading } = b,
      c = Math.cos(heading),
      s = Math.sin(heading);
    b.frame(ox + x * c - z * s, oy, oz + x * s + z * c, heading + a);
    make();
    b.frame(ox, oy, oz, heading);
  }
  /** A palm on a terrace or beside the entrance. All trees are drawn by the forest (src/nature), which asks for them; see `footprints`. */
  palm(x: number, y: number, z: number, h: number, k: number) {
    this.q.tree?.(x, y, z, (this.id + (k & 8)) % 3 ? SP.COCONUT : SP.ROYAL, h);
  }
}

/** Free space on a roof or terrace: whatever is set down gets a place of its own. */
export class Deck {
  readonly used: Box2[] = [];
  readonly box: Box2;
  constructor(
    readonly p: P2[],
    readonly y: number,
  ) {
    this.box = bounds(p);
  }
  get w() {
    return this.box.x1 - this.box.x0;
  }
  get d() {
    return this.box.z1 - this.box.z0;
  }
  free(x: number, z: number, w: number, d: number, m = 0.6) {
    const a = x - w / 2 - m,
      c = x + w / 2 + m,
      e = z - d / 2 - m,
      f = z + d / 2 + m;
    for (const u of this.used) if (a < u.x1 && c > u.x0 && e < u.z1 && f > u.z0) return false;
    return (
      inside(this.p, a + m, e + m) &&
      inside(this.p, c - m, e + m) &&
      inside(this.p, c - m, f - m) &&
      inside(this.p, a + m, f - m) &&
      inside(this.p, x, e + m) &&
      inside(this.p, x, f - m) &&
      inside(this.p, a + m, z) &&
      inside(this.p, c - m, z)
    );
  }
  take(x: number, z: number, w: number, d: number) {
    this.used.push({ x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2 });
  }
  /** The free place for w x d closest to x, z, which is taken then. */
  put(x: number, z: number, w: number, d: number, m = 0.6, far = 8): P2 | null {
    const s = Math.max(1, Math.min(this.w, this.d) / 14);
    for (let r = 0; r <= far; r++)
      for (let k = 0; k < Math.max(1, 8 * r); k++) {
        const e = r ? Math.floor(k / (2 * r)) : 0,
          t = r ? (k % (2 * r)) - r : 0,
          X = x + s * (e === 0 ? t : e === 1 ? r : e === 2 ? -t : -r),
          Z = z + s * (e === 0 ? -r : e === 1 ? t : e === 2 ? r : -t);
        if (!this.free(X, Z, w, d, m)) continue;
        this.take(X, Z, w, d);
        return [X, Z];
      }
    return null;
  }
}

// ---------------------------------------------------------------- water and planting
/** The outline with at most `n` of its points. */
const thin = (p: P2[], n: number): P2[] => {
  const k = Math.ceil(p.length / n);
  return k < 2 ? p : p.filter((_, i) => i % k === 0);
};
/** Raised basin: water, coping and outer wall. `h` is the height of its rim above y; `edge` false for one without a coping. */
export function pool(s: Site, outline: P2[], y: number, h = 0.5, col = 45, edge = true) {
  const { b, id } = s,
    p = thin(outline, [24, 12, 8, 8][s.lod]),
    o = edge ? inset(p, -0.5) : p;
  s.upto(2, () => {
    b.use(MAT.POOL, col, (id & 127) + 110, 1);
    fill(b, p, y + h - (edge ? 0.07 : 0));
  });
  s.upto(0, () => {
    b.use(MAT.SLAB, col === 56 ? 50 : 0, id, 1);
    if (edge) ledge(b, o, p, y + h);
    b.use(MAT.CONCRETE, 0, id);
    b.prism(o, y, y + h);
  });
}
/** Bed with a rim: lawn, hedge or shrubs. */
export function bed(s: Site, outline: P2[], y: number, h = 0.5, kind: number = MAT.LAWN, last = 1) {
  const { b, id } = s,
    p = thin(outline, [14, 8, 5, 5][s.lod]);
  s.upto(last, () => {
    b.use(kind, kind === MAT.LAWN ? 32 : 33, id);
    fill(b, p, y + h);
  });
  s.upto(0, () => {
    b.use(MAT.CONCRETE, 1, id);
    b.prism(p, y, y + h);
  });
}
/** Trimmed hedge or box of shrubs in a planter. */
export function hedge(s: Site, x: number, z: number, w: number, d: number, y: number, h = 1.1, last = 1) {
  const { b, id } = s;
  s.upto(last, () =>
    b.whole(() => {
      b.use(MAT.HEDGE, 33, id);
      const [a, c, e, f] = [x - w / 2, x + w / 2, z - d / 2, z + d / 2];
      if (s.lod) {
        b.flat(a, e, c, f, y + h);
        return;
      }
      b.box(x, z, w - 0.2, d - 0.2, y + 0.1, y + h);
      // the planter, on its long sides
      b.use(MAT.CONCRETE, 1, id);
      const H = y + 0.45;
      if (w > d) {
        b.quad([c, y, e], [a, y, e], [a, H, e], [c, H, e]);
        b.quad([a, y, f], [c, y, f], [c, H, f], [a, H, f]);
      } else {
        b.quad([a, y, e], [a, y, f], [a, H, f], [a, H, e]);
        b.quad([c, y, f], [c, y, e], [c, H, e], [c, H, f]);
      }
    }),
  );
}
/** Broad-leaved tree or a tall shrub. */
export function tree(s: Site, x: number, y: number, z: number, h: number, k: number) {
  s.q.tree?.(x, y, z, h < 3 ? SP.SHRUB : hash01(k, s.id, 1) < 0.55 ? SP.OAK : SP.TALL, h);
}

// ---------------------------------------------------------------- terraces
/** Slatted roof on posts, open at the sides. */
export function pergola(s: Site, x: number, z: number, w: number, d: number, y: number, col = 53, h = 2.9) {
  const { b, id, lod } = s,
    long = w >= d,
    L = long ? w : d,
    D = long ? d : w,
    P = (a: number, c: number) => (long ? [x + a, z + c] : [x + c, z + a]);
  s.upto(1, () => {
    b.use(col === 53 ? MAT.WOOD : MAT.STEEL, col, id);
    if (lod) {
      b.box(x, z, w, d, y + h - 0.12, y + h);
      return;
    }
    const n = Math.max(2, Math.round(L / 3.6)),
      k = Math.round(L / 0.7);
    b.whole(() => {
      for (let i = 0; i <= n; i++)
        for (const e of [-1, 1]) {
          const [X, Z] = P((i / n - 0.5) * (L - 0.3), (e * (D - 0.3)) / 2);
          b.beam([X, y, Z], [X, y + h, Z], 0.16);
        }
      for (const e of [-1, 1]) {
        const [X, Z] = P(-L / 2, (e * (D - 0.3)) / 2),
          [U, V] = P(L / 2, (e * (D - 0.3)) / 2);
        b.beam([X, y + h, Z], [U, y + h, V], 0.2);
      }
      for (let i = 0; i <= k; i++) {
        const [X, Z] = P((i / k - 0.5) * L, 0),
          t = 0.05,
          l = D / 2 + 0.2,
          [x0, x1, z0, z1] = long ? [X - t, X + t, Z - l, Z + l] : [X - l, X + l, Z - t, Z + t],
          [a, c] = [y + h + 0.09, y + h + 0.25];
        b.flat(x0, z0, x1, z1, c);
        if (long) {
          b.quad([x0, a, z0], [x0, a, z1], [x0, c, z1], [x0, c, z0]);
          b.quad([x1, a, z1], [x1, a, z0], [x1, c, z0], [x1, c, z1]);
        } else {
          b.quad([x1, a, z0], [x0, a, z0], [x0, c, z0], [x1, c, z0]);
          b.quad([x0, a, z1], [x1, a, z1], [x1, c, z1], [x0, c, z1]);
        }
      }
    });
  });
}
/** Glass pavilion under a wide flat roof: bar, restaurant, gym. */
export function pavilion(s: Site, x: number, z: number, w: number, d: number, y: number, h = 3.8, over = 1.6, col = 0) {
  const { b, id } = s;
  s.upto(2, () => {
    b.use(MAT.FACADE, 54, id, RX.LOBBY);
    b.walls(x, z, w, d, y, y + h, 1.2);
    b.use(MAT.CONCRETE, col, id);
    b.box(x, z, w + 2 * over, d + 2 * over, y + h, y + h + 0.42, false);
    b.use(MAT.FLAT, col, id);
    b.flat(x - w / 2 - over, z - d / 2 - over, x + w / 2 + over, z + d / 2 + over, y + h + 0.42);
  });
  s.upto(0, () => {
    b.use(MAT.SLAB, 53, id, 1);
    b.ao = 0.6;
    b.quad(
      [x - w / 2 - over, y + h, z - d / 2 - over],
      [x + w / 2 + over, y + h, z - d / 2 - over],
      [x + w / 2 + over, y + h, z + d / 2 + over],
      [x - w / 2 - over, y + h, z + d / 2 + over],
    );
    b.ao = 1;
    b.use(MAT.METAL, 29, id);
    b.box(x + w * 0.22, z, 2.4, 1.8, y + h + 0.42, y + h + 1.5);
  });
}
/** Square parasol with a table and stools. */
export function parasol(s: Site, x: number, y: number, z: number, col = 0) {
  const { b, id } = s;
  s.upto(0, () =>
    b.whole(() => {
      b.use(MAT.CONCRETE, col, id);
      const P = (i: number) => [x + (i === 1 || i === 2 ? 1.5 : -1.5), y + 2.3, z + (i > 1 ? 1.5 : -1.5)],
        T = [x, y + 2.85, z];
      for (let i = 0; i < 4; i++) b.quad(P((i + 1) % 4), P(i), T, T);
      b.use(MAT.STEEL, 29, id);
      b.beam([x, y, z], [x, y + 2.5, z], 0.07);
      b.use(MAT.WOOD, 53, id);
      b.box(x, z, 1.1, 1.1, y + 0.68, y + 0.75, true, true);
    }),
  );
}
/** Pair of loungers, heads towards local +z, or the way `turn` quarter turns further. */
export function loungers(s: Site, x: number, y: number, z: number, turn = 0) {
  const { b, id } = s,
    c = [1, 0, -1, 0][turn & 3],
    n = [0, 1, 0, -1][turn & 3],
    P = (a: number, h: number, e: number) => [x + a * c + e * n, y + h, z - a * n + e * c];
  s.upto(0, () =>
    b.whole(() => {
      b.use(MAT.CONCRETE, 0, id);
      for (const k of [-0.55, 0.55]) {
        const [l, r] = [k - 0.33, k + 0.33];
        b.quad(P(l, 0.32, 0.4), P(r, 0.32, 0.4), P(r, 0.32, -0.95), P(l, 0.32, -0.95));
        b.quad(P(l, 0.7, 0.95), P(r, 0.7, 0.95), P(r, 0.32, 0.4), P(l, 0.32, 0.4));
        b.quad(P(l, 0.1, 0.95), P(r, 0.1, 0.95), P(r, 0.7, 0.95), P(l, 0.7, 0.95));
      }
    }),
  );
}
/** Cabana: a cube of posts with a white roof and drapes at the back. */
export function cabana(s: Site, x: number, y: number, z: number, back: number) {
  const { b, id } = s;
  s.upto(1, () =>
    b.whole(() => {
      b.use(MAT.CONCRETE, 0, id);
      if (s.lod) {
        b.flat(x - 1.5, z - 1.5, x + 1.5, z + 1.5, y + 2.6);
        return;
      }
      b.box(x, z, 3, 3, y + 2.45, y + 2.6);
      const f = z + back * 1.42;
      b.quad([x + 1.45, y, f], [x - 1.45, y, f], [x - 1.45, y + 2.5, f], [x + 1.45, y + 2.5, f]);
      b.quad([x - 1.45, y, f], [x + 1.45, y, f], [x + 1.45, y + 2.5, f], [x - 1.45, y + 2.5, f]);
      for (const i of [-1.4, 1.4]) b.beam([x + i, y, z - back * 1.4], [x + i, y + 2.45, z - back * 1.4], 0.12);
      b.use(MAT.CONCRETE, 60, id);
      const g = z - back * 0.35;
      b.flat(x - 1, Math.min(g, f), x + 1, Math.max(g, f), y + 0.5);
      if (back > 0) b.quad([x + 1, y, g], [x - 1, y, g], [x - 1, y + 0.5, g], [x + 1, y + 0.5, g]);
      else b.quad([x - 1, y, g], [x + 1, y, g], [x + 1, y + 0.5, g], [x - 1, y + 0.5, g]);
    }),
  );
}
/** Tennis or padel court with its lines and fence. */
export function court(s: Site, x: number, z: number, y: number, turn: boolean, col = 57) {
  const { b, id } = s,
    w = turn ? 20 : 10,
    d = turn ? 10 : 20;
  s.upto(2, () => {
    b.use(MAT.FLAT, col, id);
    b.flat(x - w / 2, z - d / 2, x + w / 2, z + d / 2, y + 0.06);
  });
  s.upto(0, () => {
    b.use(MAT.CONCRETE, 0, id);
    const L = (x0: number, z0: number, x1: number, z1: number) => b.flat(x0, z0, x1, z1, y + 0.12);
    for (const k of [-1, 1]) {
      L(x - w / 2 + 0.6, z + k * (d / 2 - 0.6) - 0.05, x + w / 2 - 0.6, z + k * (d / 2 - 0.6) + 0.05);
      L(x + k * (w / 2 - 0.6) - 0.05, z - d / 2 + 0.6, x + k * (w / 2 - 0.6) + 0.05, z + d / 2 - 0.6);
    }
    if (turn) L(x - 0.05, z - d / 2 + 0.6, x + 0.05, z + d / 2 - 0.6);
    else L(x - w / 2 + 0.6, z - 0.05, x + w / 2 - 0.6, z + 0.05);
    b.use(MAT.STEEL, 7, id);
    b.whole(() => {
      for (let i = 0; i <= 3; i++)
        for (const k of [-1, 1]) {
          const X = x + (turn ? (i / 3 - 0.5) * w : (k * w) / 2),
            Z = z + (turn ? (k * d) / 2 : (i / 3 - 0.5) * d);
          b.beam([X, y, Z], [X, y + 3, Z], 0.08);
        }
      for (const k of [-1, 1])
        for (const h of [3])
          b.beam(
            turn ? [x - w / 2, y + h, z + (k * d) / 2] : [x + (k * w) / 2, y + h, z - d / 2],
            turn ? [x + w / 2, y + h, z + (k * d) / 2] : [x + (k * w) / 2, y + h, z + d / 2],
            0.05,
          );
    });
  });
}

// ---------------------------------------------------------------- machinery
/** Fan in a round housing, seen from above. */
function fan(s: Site, x: number, z: number, r: number, y: number) {
  const { b, id } = s,
    c = (q: number) => oval(2 * q, 2 * q, 10).map(([X, Z]) => [X + x, Z + z]);
  b.use(MAT.STEEL, 61, id);
  b.prism(c(r), y, y + 0.5, 0, true);
  b.prism(c(r * 0.97).reverse(), y + 0.1, y + 0.5, 0, true);
  b.use(MAT.STEEL, 54, id);
  b.cap(c(r * 0.95), y + 0.18);
}
/** Cooling towers, chillers and air handlers lined up in a yard, with pipes between them and a walkway down the middle. */
export function machines(s: Site, x: number, z: number, w: number, d: number, y: number, salt: number) {
  const { b, id } = s,
    long = w >= d,
    L = (long ? w : d) - 1.6,
    D = (long ? d : w) - 1.2,
    P = (a: number, c: number): P2 => (long ? [x + a, z + c] : [x + c, z + a]),
    r = s.dice(700 + salt),
    aisle = D > 7 ? 1.3 : 0,
    row = D > 7 ? (D - aisle) / 2 : D;
  if (L < 3 || D < 2) return;
  for (const e of D > 7 ? [-1, 1] : [0]) {
    const cz = (e * (aisle + row)) / 2;
    for (let a = -L / 2; a < L / 2 - 2.2;) {
      const kind = r.int(5),
        len = Math.min([3.8, 8, 5.4, 3.2, 6.4][kind], L / 2 - a),
        wide = Math.min(row, [3.6, 2.7, 2.6, 2.4, 3.2][kind]),
        h = [3.9, 2.5, 2.2, 1.5, 3][kind] * r.range(0.92, 1.1),
        [X, Z] = P(a + len / 2, cz),
        bw = long ? len - 0.5 : wide,
        bd = long ? wide : len - 0.5,
        tone = [61, 31, 1, 29, 51][r.int(5)];
      s.upto(2, () => {
        b.use(MAT.METAL, tone, id + kind);
        b.box(X, Z, bw, bd, y + (s.lod ? 0 : 0.3), y + h);
      });
      if (kind < 2)
        s.upto(0, () =>
          b.whole(() => {
            const n = kind ? Math.max(2, Math.floor((len - 0.5) / 1.9)) : 1;
            for (let i = 0; i < n; i++) {
              const [U, V] = P(a + len / 2 + (i - (n - 1) / 2) * 1.85, cz);
              fan(s, U, V, kind ? 0.8 : Math.min(1.45, wide / 2 - 0.2), y + h);
            }
          }),
        );
      s.upto(0, () => {
        // plinth, service panel and pipes that lead to the walkway
        b.use(MAT.CONCRETE, 2, id);
        b.box(X, Z, bw + 0.3, bd + 0.3, y, y + 0.3);
        if (e) {
          b.use(MAT.STEEL, r.pick([31, 25, 29]), id);
          const [U, V] = P(a + len * 0.4, cz - e * (wide / 2)),
            [Q, R] = P(a + len * 0.4, cz - e * (row / 2 + 0.25));
          b.beam([U, y + h * 0.6, V], [Q, y + h * 0.6, R], 0.24);
          b.beam([Q, y + h * 0.6, R], [Q, y + 0.35, R], 0.24);
        }
      });
      a += len + r.range(0.4, 1.2);
    }
    s.upto(0, () => {
      if (!e) return;
      // pipes along both edges of the walkway
      const [X, Z] = P(-L / 2, e * (aisle / 2 - 0.12)),
        [U, V] = P(L / 2, e * (aisle / 2 - 0.12));
      b.use(MAT.STEEL, 31, id);
      b.beam([X, y + 0.68, Z], [U, y + 0.68, V], 0.18);
    });
  }
  if (aisle)
    s.upto(0, () => {
      const [X, Z] = P(0, 0);
      b.use(MAT.METAL, 51, id);
      b.box(X, Z, long ? L : aisle, long ? aisle : L, y + 0.45, y + 0.52);
    });
}
/** Louvred room for lifts and tanks: door, ladder, hatch and vents on top. Returns the height of its roof. */
export function plantRoom(
  s: Site,
  x: number,
  z: number,
  w: number,
  d: number,
  y: number,
  h: number,
  col = 29,
  rx: number = RX.LOUVRE,
) {
  const { b, id } = s,
    p = rect(w, d, x, z);
  s.upto(3, () => {
    b.use(MAT.FACADE, col, id, rx);
    b.prism(p, y, y + h);
    b.use(MAT.FLAT, 2, id);
    fill(b, p, y + h - (s.lod < 2 ? 0.45 : 0));
  });
  s.upto(1, () => {
    b.use(MAT.CONCRETE, 1, id);
    ledge(b, inset(p, -0.12), inset(p, 0.28), y + h + 0.02);
    b.prism(inset(p, 0.28).reverse(), y + h - 0.45, y + h + 0.02);
  });
  s.upto(0, () => {
    b.use(MAT.CONCRETE, 1, id);
    b.prism(inset(p, -0.12), y + h - 0.4, y + h + 0.02);
    b.use(MAT.STEEL, 3, id);
    b.box(x + w * 0.2, z - d / 2 - 0.04, 1.1, 0.1, y, y + 2.2);
    b.use(MAT.STEEL, 61, id);
    b.box(x - w * 0.24, z + d * 0.1, Math.min(1.4, w * 0.4), Math.min(1.4, d * 0.4), y + h - 0.45, y + h + 0.5);
    b.whole(() => {
      const X = x - w * 0.3,
        Z = z - d / 2 - 0.12,
        bar = (a: number, c: number, e: number, f: number) => b.quad([c, e, Z], [a, e, Z], [a, f, Z], [c, f, Z]);
      for (const k of [-0.22, 0.22]) b.beam([X + k, y, Z], [X + k, y + h + 0.9, Z], 0.05);
      for (let i = 1; i * 0.6 < h; i++) bar(X - 0.22, X + 0.22, y + i * 0.6 - 0.02, y + i * 0.6 + 0.02);
    });
    for (let i = 0; i < 3; i++)
      b.cyl(x + w * (0.1 + i * 0.11), z + d * 0.28, 0.24, 0.24, y + h - 0.45, y + h + 0.75, 6);
  });
  return y + h;
}
/** Crane that carries the window cleaners' cradle: a turning mast with a long arm, on rails around the roof. */
export function crane(s: Site, x: number, z: number, y: number, turn: number, reach: number) {
  const { b, id } = s,
    c = Math.cos(turn),
    n = Math.sin(turn),
    P = (a: number, e: number, h: number) => [x + c * a - n * e, y + h, z + n * a + c * e];
  s.upto(1, () =>
    b.whole(() => {
      b.use(MAT.GLOSS, 60, id);
      b.box(x, z, 2.4, 2.4, y + 0.3, y + 1.7);
      b.beam(P(0, 0, 1.6), P(0, 0, 4.4), 0.9);
      b.beam(P(-2.6, 0, 4.6), P(reach, 0, 4.9), 0.7, 0.8);
      b.beam(P(-3.2, 0, 4.5), P(-1.9, 0, 4.5), 1.6, 1.5);
      if (s.lod) return;
      b.beam(P(reach, -1.6, 4.7), P(reach, 1.6, 4.7), 0.35);
      b.use(MAT.STEEL, 30, id);
      for (const e of [-1.4, 1.4]) b.beam(P(reach, e, 4.6), P(reach, e, 2.6), 0.04);
      b.use(MAT.STEEL, 31, id);
      b.beam(P(reach, -1.9, 2.3), P(reach, 1.9, 2.3), 0.75, 0.6);
    }),
  );
}
/** Rails and maintenance walkway along the edge of a roof. */
export function track(s: Site, p: P2[], y: number, m = 1.5) {
  const { b, id } = s;
  s.upto(0, () => {
    b.use(MAT.STEEL, 51, id);
    for (const k of [m, m + 1.3]) ledge(b, inset(p, k), inset(p, k + 0.12), y + 0.22);
    b.use(MAT.FLAT, 1, id, 1);
    ledge(b, inset(p, m + 0.12), inset(p, m + 1.3), y + 0.05);
  });
}
/** Landing pad 24 m across on its own steel legs, with a safety net around it and lights along the edge. */
export function helipad(s: Site, x: number, z: number, y: number, h: number) {
  const { b, id, lod } = s,
    ring = (r: number, n = s.seg(24)) => oval(2 * r, 2 * r, n).map(([X, Z]) => [X + x, Z + z]),
    Y = y + h;
  s.upto(2, () => {
    b.use(MAT.HELIPAD, 2, id);
    fill(b, ring(12), Y);
    b.use(MAT.STEEL, 51, id);
    b.prism(ring(12), Y - 0.7, Y, 0, true);
  });
  s.upto(1, () => {
    b.use(MAT.STEEL, 61, id);
    const a = ring(12),
      c = ring(13.4);
    b.whole(() => {
      for (let i = 0; i < a.length; i++) {
        const j = (i + 1) % a.length;
        b.quad(
          [a[i][0], Y - 0.25, a[i][1]],
          [a[j][0], Y - 0.25, a[j][1]],
          [c[j][0], Y, c[j][1]],
          [c[i][0], Y, c[i][1]],
        );
      }
    });
    b.use(MAT.CONCRETE, 3, id);
    fill(b, ring(12), Y - 0.7, false);
  });
  s.upto(1, () => {
    b.use(MAT.STEEL, 0, id);
    b.whole(() => {
      for (let i = 0; i < 8; i++) {
        const c = Math.cos((i * Math.PI) / 4),
          n = Math.sin((i * Math.PI) / 4);
        b.beam([x + c * 5, y, z + n * 5], [x + c * 10, Y - 0.7, z + n * 10], 0.32);
      }
    });
  });
  if (!lod)
    b.more(() => {
      b.use(MAT.LAMP, 26, id, 60);
      for (let i = 0; i < 12; i++)
        b.box(x + 11.7 * Math.cos((i * Math.PI) / 6), z + 11.7 * Math.sin((i * Math.PI) / 6), 0.3, 0.3, Y, Y + 0.18);
    });
}
/** Mast that tapers to a point, with a red light on it. */
export function spire(s: Site, x: number, z: number, y: number, h: number, r = 0.9, col = 51) {
  const { b, id } = s;
  s.upto(3, () => {
    b.use(MAT.STEEL, col, id);
    b.cyl(x, z, r, r * 0.55, y, y + h * 0.5, s.lod > 1 ? 5 : 8, false);
    b.cyl(x, z, r * 0.5, 0.08, y + h * 0.5, y + h, s.lod > 1 ? 4 : 6, false);
  });
  s.upto(0, () => {
    b.use(MAT.STEEL, 61, id);
    for (const k of [0.3, 0.5, 0.68]) b.cyl(x, z, r * 1.25, r * 1.25, y + h * k, y + h * k + 0.3, 8);
  });
  s.q.light(x, y + h + 0.5, z, 'beacon', 2000);
}
/** Whip antennas and dishes on a small frame. */
export function antennas(s: Site, x: number, z: number, y: number, salt: number) {
  const { b, id } = s,
    r = s.dice(800 + salt);
  s.upto(0, () => {
    b.use(MAT.STEEL, 61, id);
    b.whole(() => {
      b.box(x, z, 3.4, 0.4, y + 1.5, y + 1.65);
      for (const k of [-1.5, 1.5]) b.beam([x + k, y, z], [x + k, y + 1.6, z], 0.12);
      for (let i = 0; i < 4; i++) b.beam([x - 1.4 + i, y + 1.6, z], [x - 1.4 + i, y + r.range(3.4, 6.5), z], 0.07);
    });
    b.use(MAT.CONCRETE, 0, id);
    for (const k of [-0.9, 1]) {
      const c = [x + k, y + 1.2, z - 0.9];
      b.whole(() => {
        const e = (i: number) => {
          const a = (i * Math.PI) / 4;
          return [c[0] + 0.75 * Math.cos(a), c[1] + 0.55 + 0.6 * Math.sin(a), c[2] - 0.45 + 0.35 * Math.sin(a)];
        };
        for (let i = 0; i < 8; i++) {
          b.quad(e(i), e(i + 1), c, c);
          b.quad(e(i + 1), e(i), c, c);
        }
      });
    }
  });
}
/** Rows of solar panels tilted to the south. */
export function solar(s: Site, x: number, z: number, w: number, d: number, y: number) {
  const { b, id } = s;
  if (s.lod > 2) return;
  if (s.lod === 2) {
    s.upto(2, () => {
      b.use(MAT.GLOSS, 55, id);
      b.flat(x - w / 2, z - d / 2, x + w / 2, z + d / 2, y + 0.5);
    });
    return;
  }
  for (let e = -d / 2; e < d / 2 - 1.2; e += 1.9)
    s.upto(2, () => {
      b.use(MAT.GLOSS, 55, id, 1);
      b.quad(
        [x - w / 2, y + 0.35, z + e + 1.5],
        [x + w / 2, y + 0.35, z + e + 1.5],
        [x + w / 2, y + 0.85, z + e],
        [x - w / 2, y + 0.85, z + e],
      );
    });
}

// ---------------------------------------------------------------- edges
/**
 * What is left of every side of an outline, from 0 to 1 along it, once the stretches are gone that lie in a wall of one of the boxes.
 * Null if none does.
 */
function clear(p: P2[], keep: readonly Box2[]): [number, number][][] | null {
  let cut = false;
  const free = p.map((a, i) => {
    const c = p[(i + 1) % p.length],
      k = Math.abs(c[1] - a[1]) < 0.01 ? 0 : Math.abs(c[0] - a[0]) < 0.01 ? 1 : -1;
    let L: [number, number][] = [[0, 1]];
    if (k < 0) return L;
    for (const o of keep) {
      const [m, M, e, f] = k ? [o.z0, o.z1, o.x0, o.x1] : [o.x0, o.x1, o.z0, o.z1],
        at = a[1 - k];
      if (Math.min(Math.abs(at - e), Math.abs(at - f)) > 0.1) continue;
      const t = [m, M].map((v) => (v - a[k]) / (c[k] - a[k])).sort((u, v) => u - v);
      if (t[0] >= 1 || t[1] <= 0) continue;
      cut = true;
      L = L.flatMap(([u, v]): [number, number][] => [
        [u, Math.min(v, t[0])],
        [Math.max(u, t[1]), v],
      ]).filter(([u, v]) => v - u > 1e-3);
    }
    return L;
  });
  return cut ? free : null;
}
/** Upstand of a flat roof with its coping, left out along the walls of higher parts of the building, `keep`, that rise from the edge. */
export function parapet(s: Site, p: P2[], y: number, h = 1.1, col = 0, t = 0.35, keep: readonly Box2[] = []) {
  const { b, id } = s,
    free = clear(p, keep);
  s.upto(1, () => {
    b.use(MAT.CONCRETE, col, id);
    if (!free) {
      if (s.lod) b.prism(p, y, y + h);
      else curb(b, p, y, y + h, t);
      return;
    }
    const q = inset(p, t);
    b.whole(() =>
      free.forEach((L, i) => {
        const j = (i + 1) % p.length,
          l = hyp(p[j][0] - p[i][0], p[j][1] - p[i][1]),
          n = [(p[j][1] - p[i][1]) / l, (p[i][0] - p[j][0]) / l],
          at = (u: number, inner: boolean, Y: number) => {
            const o = [0, 1].map((k) => mix(p[i][k], p[j][k], u) - (inner ? n[k] * t : 0)),
              c = inner && u === 0 ? q[i] : inner && u === 1 ? q[j] : o;
            return [c[0], Y, c[1]];
          };
        for (const [u, v] of L) {
          b.quad(at(v, false, y), at(u, false, y), at(u, false, y + h), at(v, false, y + h));
          if (s.lod) continue;
          b.quad(at(v, false, y + h), at(u, false, y + h), at(u, true, y + h), at(v, true, y + h));
          b.quad(at(u, true, y), at(v, true, y), at(v, true, y + h), at(u, true, y + h));
        }
      }),
    );
  });
}
/** Glass wind barrier around a terrace. */
export function barrier(s: Site, p: P2[], y: number, h = 1.5) {
  const { b, id } = s;
  s.upto(0, () => {
    b.use(MAT.FACADE, 51, id, RX.PANE);
    b.prism(p, y, y + h);
    b.prism([...p].reverse(), y, y + h);
  });
}
/** Glass or louvred wall that stands up around a roof, seen from both sides. `ys` gives a sloping upper edge. */
export function screen(
  s: Site,
  p: P2[],
  y0: number,
  y1: number,
  rx: number,
  col: number,
  t = 0.5,
  ys?: number[],
  v0 = 0,
) {
  const { b, id } = s,
    q = inset(p, t),
    top = (o: P2[], e?: number[]): Ring[] => [
      { y: y0, p: o },
      { y: y1, p: o, ys: e },
    ];
  s.upto(3, () => {
    skin(b, top(p, ys), { rx, col, seed: id, v0 });
    const back = ys && [...ys].reverse();
    if (s.lod < 3) skin(b, top([...q].reverse(), back), { rx: rx === RX.LOUVRE ? rx : RX.PANE, col, seed: id, v0 });
  });
  s.upto(2, () => {
    b.use(MAT.STEEL, col, id);
    if (!ys) ledge(b, p, q, y1);
    else
      b.whole(() => {
        for (let i = 0; i < p.length; i++) {
          const j = (i + 1) % p.length;
          b.quad(
            [p[i][0], ys[i], p[i][1]],
            [q[i][0], ys[i], q[i][1]],
            [q[j][0], ys[j], q[j][1]],
            [p[j][0], ys[j], p[j][1]],
          );
        }
      });
  });
}
/** Upright blades along an outline, `step` metres apart. */
export function blades(s: Site, p: P2[], y0: number, y1: number, step: number, deep: number, col: number, wide = 0.3) {
  const { b, id } = s,
    k = s.lod > 1 ? 2 : 1;
  s.upto(3, () => {
    b.use(MAT.STEEL, col, id);
    b.always(() => {
      for (let i = 0; i < p.length; i++) {
        const a = p[i],
          c = p[(i + 1) % p.length],
          l = Math.sqrt((c[0] - a[0]) ** 2 + (c[1] - a[1]) ** 2),
          ux = (c[0] - a[0]) / (l || 1),
          uz = (c[1] - a[1]) / (l || 1),
          n = Math.max(1, Math.round(l / (step * k)));
        for (let j = 0; j < n; j++) {
          const t = ((j + 0.5) / n) * l,
            x = a[0] + ux * t,
            z = a[1] + uz * t,
            w = (wide * k) / 2,
            // outwards is (uz, -ux)
            Q = (e: number, f: number): P2 => [x + ux * e + uz * f, z + uz * e - ux * f],
            o = [Q(-w, deep / 2), Q(w, deep / 2), Q(w, -deep / 2), Q(-w, -deep / 2)];
          b.prism(o, y0, y1);
          if (s.lod < 2) b.cap(o, y1);
        }
      }
    });
  });
}
