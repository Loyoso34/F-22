import { SHAPES } from '../world/design';
import { Poly } from '../world/shape';
import type { WorldShape } from '../world/shape';
import { hash01 } from '../world/noise';
import { MAT } from './mesh';
import type { MeshBuf } from './mesh';
import { hyp } from '../core/math';

/** One stretch of bulkhead: line of its outer face, unit normal towards the water, level of the promenade behind it. */
export interface Wall {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  /** mitred inland directions at both ends */
  na: [number, number];
  nb: [number, number];
  h: number;
  name?: string;
}
const STEP = 26,
  OUT = 2.0,
  cache = new WeakMap<WorldShape, Wall[]>();

type Dir = [number, number];
/** Outline of a steep shape in metres; `sg` tells on which side of it the water lies. */
interface Outline {
  P: number[][];
  sg: number;
  box: number[];
  name?: string;
}
const outlines = (): Outline[] =>
  SHAPES.filter((f) => f.edge <= 3).map((f) => {
    const P = f.pts.map((p) => [p[0] * 1000, p[1] * 1000]),
      xs = P.map((p) => p[0]),
      zs = P.map((p) => p[1]);
    let area = 0;
    P.forEach((a, i) => {
      const b = P[(i + 1) % P.length];
      area += a[0] * b[1] - b[0] * a[1];
    });
    return {
      P,
      sg: (area > 0 ? 1 : -1) * (f.kind === 'fill' ? 1 : -1),
      box: [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)],
      name: f.name,
    };
  });
/** Unit normal of side i towards the water. */
const outward = ({ P, sg }: Outline, i: number): Dir => {
  const n = P.length,
    a = P[(i + n) % n],
    b = P[(i + 1 + n) % n],
    l = hyp(b[0] - a[0], b[1] - a[1]) || 1;
  return [((b[1] - a[1]) / l) * sg, (-(b[0] - a[0]) / l) * sg];
};
/** Direction out to the water at a corner between two sides, lengthened so that offset faces stay parallel. */
const mitre = (a: Dir, b: Dir): Dir => {
  const d = Math.max(0.4, 1 + a[0] * b[0] + a[1] * b[1]);
  return [(a[0] + b[0]) / d, (a[1] + b[1]) / d];
};

/**
 * Where built-up ground meets the water, a concrete bulkhead stands; found by tracing the drawn outlines and testing both
 * sides. A side that another outline crosses is divided there, so the walls of a basin and of its entrance share a corner.
 */
export function seawalls(S: WorldShape): Wall[] {
  let o = cache.get(S);
  if (o) return o;
  o = [];
  const all = outlines();
  for (const f of all) {
    const n = f.P.length;
    for (let i = 0; i < n; i++) {
      const a = f.P[i],
        b = f.P[(i + 1) % n],
        ex = b[0] - a[0],
        ez = b[1] - a[1],
        l = hyp(ex, ez);
      if (l < 0.5) continue;
      const m = outward(f, i),
        ends: { t: number; w: Dir }[] = [
          { t: 0, w: mitre(outward(f, i - 1), m) },
          { t: 1, w: mitre(m, outward(f, i + 1)) },
        ];
      for (const g of all) {
        if (
          g === f ||
          Math.max(a[0], b[0]) < g.box[0] ||
          Math.min(a[0], b[0]) > g.box[2] ||
          Math.max(a[1], b[1]) < g.box[1] ||
          Math.min(a[1], b[1]) > g.box[3]
        )
          continue;
        for (let j = 0; j < g.P.length; j++) {
          const c = g.P[j],
            d = g.P[(j + 1) % g.P.length],
            gx = d[0] - c[0],
            gz = d[1] - c[1],
            q = ex * gz - ez * gx;
          if (Math.abs(q) < 1e-6) continue;
          const t = ((c[0] - a[0]) * gz - (c[1] - a[1]) * gx) / q,
            u = ((c[0] - a[0]) * ez - (c[1] - a[1]) * ex) / q;
          if (u >= 0 && u < 1 && t * l > 0.5 && (1 - t) * l > 0.5) ends.push({ t, w: mitre(m, outward(g, j)) });
        }
      }
      ends.sort((p, q) => p.t - q.t);
      const runs = ends.slice(1).map((q, k) => {
        const p = ends[k],
          c = Math.max(1, Math.round(((q.t - p.t) * l) / STEP));
        return Array.from({ length: (q.t - p.t) * l < 0.5 ? 0 : c }, (_, s) => {
          const t0 = p.t + ((q.t - p.t) * s) / c,
            t1 = p.t + ((q.t - p.t) * (s + 1)) / c,
            x = a[0] + (ex * (t0 + t1)) / 2,
            z = a[1] + (ez * (t0 + t1)) / 2;
          if (S.at(x + m[0] * 11, z + m[1] * 11) > -0.35 || S.inland) return null;
          const h = S.at(x - m[0] * 7, z - m[1] * 7);
          return h < 0.9 || h > 6 || S.inland ? null : { t0, t1, h };
        });
      });
      runs.forEach((run, k) =>
        run.forEach((w, s) => {
          if (!w) return;
          // the wall runs straight on where the outline that crosses it changes nothing
          const first = s === 0 && (k === 0 || !runs[k - 1].at(-1)),
            last = s === run.length - 1 && (k === runs.length - 1 || !runs[k + 1][0]),
            na = first ? ends[k].w : m,
            nb = last ? ends[k + 1].w : m;
          o!.push({
            ax: a[0] + ex * w.t0 + na[0] * OUT,
            az: a[1] + ez * w.t0 + na[1] * OUT,
            bx: a[0] + ex * w.t1 + nb[0] * OUT,
            bz: a[1] + ez * w.t1 + nb[1] * OUT,
            na: [-na[0], -na[1]],
            nb: [-nb[0], -nb[1]],
            h: w.h,
            name: f.name,
          });
        }),
      );
    }
  }
  cache.set(S, o);
  return o;
}

const JETTIES = SHAPES.filter((s) => s.name === 'jetty').map((s) => ({ p: new Poly(s.pts), h: s.h }));
/** Breakwaters: armour stones of some tons each, tipped in a mound. Fills the square cell of side `size` around (cx, cz). */
export function rubble(b: MeshBuf, cx: number, cz: number, size: number, detail: boolean) {
  const step = detail ? 2.7 : 5,
    x0 = cx - size / 2,
    z0 = cz - size / 2;
  for (const { p, h } of JETTIES) {
    if (!p.overlaps(x0, z0, x0 + size, z0 + size, 6)) continue;
    const r = (v: number, lo: number, hi: number) => [
      Math.ceil(Math.max(v, lo - 6) / step),
      Math.floor(Math.min(v + size, hi + 6) / step),
    ];
    const [i0, i1] = r(x0, p.x0, p.x1),
      [j0, j1] = r(z0, p.z0, p.z1);
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const k = (q: number) => hash01(i, j, 800 + q),
          x = (i + (k(0) - 0.5) * 0.7) * step,
          z = (j + (k(1) - 0.5) * 0.7) * step,
          d = p.sd(x, z);
        if (d > 5.6 || x < x0 || x >= x0 + size || z < z0 || z >= z0 + size) continue;
        const size1 = 0.75 + 0.6 * k(2) ** 2,
          top = h + 0.35 - Math.max(0, d + 3.2) * 0.36 + (k(3) - 0.5) * 0.7,
          L = step * 0.62 * size1,
          W = step * 0.5 * size1,
          tx = (k(4) - 0.5) * 0.8,
          tz = (k(5) - 0.5) * 0.8;
        b.frame(x - cx, 0, z - cz, k(6) * Math.PI);
        b.use(MAT.CONCRETE, [2, 3, 44, 3, 2, 3, 2, 3][Math.floor(k(7) * 8)], Math.floor(k(8) * 256));
        // eight corners, none where a box would have it; the gaps between the stones lie in the dark
        const C = [0, 1].flatMap((up) =>
          [
            [-1, -1],
            [1, -1],
            [1, 1],
            [-1, 1],
          ].map(([sx, sz], c) => {
            const q = up * 4 + c,
              px = sx * L * (up ? 0.42 + 0.5 * k(10 + q) : 0.8 + 0.3 * k(10 + q)),
              pz = sz * W * (up ? 0.42 + 0.5 * k(20 + q) : 0.8 + 0.3 * k(20 + q));
            return [px, up ? top + px * tx + pz * tz - 0.35 * k(30 + q) : top - 2.4, pz];
          }),
        );
        const face = (q: number[], low: number) => {
          const n = b.nv;
          b.quad(C[q[0]], C[q[1]], C[q[2]], C[q[3]]);
          b.shade(n, low);
          b.shade(n + 1, low);
        };
        face([7, 6, 5, 4], 1);
        for (let c = 0; c < 4; c++) face([(c + 1) % 4, c, c + 4, ((c + 1) % 4) + 4], 0.25);
      }
  }
}
/** Wall face with a darker tide line, coping and a strip of paving. (cx, base, cz) is the origin of the buffer. */
export function buildWall(b: MeshBuf, w: Wall, cx: number, cz: number, detail: boolean, base = 0, paving = 5.4) {
  b.frame(-cx, -base, -cz, 0);
  const y = w.h + 0.16,
    l = hyp(w.bx - w.ax, w.bz - w.az),
    flip = (w.bx - w.ax) * w.na[1] - (w.bz - w.az) * w.na[0] > 0,
    seed = Math.round(w.ax * 3 + w.az) & 255;
  const A = (d: number, h: number) => [w.ax + w.na[0] * d, h, w.az + w.na[1] * d],
    B = (d: number, h: number) => [w.bx + w.nb[0] * d, h, w.bz + w.nb[1] * d],
    strip = (d0: number, h0: number, d1: number, h1: number) => {
      if (flip) b.quad(B(d0, h0), A(d0, h0), A(d1, h1), B(d1, h1));
      else b.quad(A(d0, h0), B(d0, h0), B(d1, h1), A(d1, h1));
    };
  b.use(MAT.CONCRETE, 3, seed);
  b.ao = 0.7;
  strip(0, -2.2, 0, 0.42);
  b.ao = 1;
  b.use(MAT.CONCRETE, 2, seed);
  strip(0, 0.42, 0, y);
  if (detail) {
    b.use(MAT.CONCRETE, 1, seed);
    strip(-0.12, y - 0.32, -0.12, y + 0.14);
    strip(-0.12, y + 0.14, 0.42, y + 0.14);
    strip(0.42, y + 0.14, 0.42, y);
  }
  b.use(MAT.SLAB, 43, seed);
  strip(detail ? 0.42 : 0, y, paving, y);
  // The ground only reaches its full height at the next point of the terrain grid. A bank fills the dip behind the promenade and runs out below the ground.
  if (w.name === 'ramp') strip(paving, y, paving + 0.05, y - 1.1);
  else {
    strip(paving, y, paving + 0.05, w.h - 0.3);
    b.use(w.name === 'port' ? MAT.SLAB : MAT.LAWN, w.name === 'port' ? 3 : 32, seed);
    strip(paving + 0.02, w.h - 0.03, paving + 14, w.h - 0.4);
  }
  // pile caps give the face a rhythm at the water line
  if (detail) {
    b.use(MAT.CONCRETE, 2, seed);
    const n = Math.max(1, Math.round(l / 6.5));
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n,
        x = w.ax + (w.bx - w.ax) * t,
        z = w.az + (w.bz - w.az) * t,
        m = [-(w.na[0] + w.nb[0]) / 2, -(w.na[1] + w.nb[1]) / 2];
      const p = [x + m[0] * 0.18, z + m[1] * 0.18];
      b.beam([p[0], -2, p[1]], [p[0], y - 0.34, p[1]], 0.42);
    }
  }
}
