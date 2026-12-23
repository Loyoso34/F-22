import { SHAPES } from '../world/design';
import type { WorldShape } from '../world/shape';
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

/** Where built-up ground meets the water, a concrete bulkhead stands; found by tracing the drawn outlines and testing both sides. */
export function seawalls(S: WorldShape): Wall[] {
  let o = cache.get(S);
  if (o) return o;
  o = [];
  for (const f of SHAPES) {
    if (f.edge > 3) continue;
    const P = f.pts.map((p) => [p[0] * 1000, p[1] * 1000]),
      n = P.length;
    let area = 0;
    for (let i = 0; i < n; i++) {
      const a = P[i],
        b = P[(i + 1) % n];
      area += a[0] * b[1] - b[0] * a[1];
    }
    const sg = (area > 0 ? 1 : -1) * (f.kind === 'fill' ? 1 : -1),
      nor = (i: number) => {
        const a = P[(i + n) % n],
          b = P[(i + 1 + n) % n],
          l = hyp(b[0] - a[0], b[1] - a[1]) || 1;
        return [((b[1] - a[1]) / l) * sg, (-(b[0] - a[0]) / l) * sg];
      };
    // direction pointing out to the water at each corner, lengthened so that offset faces stay parallel
    const mit = (i: number): [number, number] => {
      const a = nor(i - 1),
        b = nor(i),
        d = Math.max(0.4, 1 + a[0] * b[0] + a[1] * b[1]);
      return [(a[0] + b[0]) / d, (a[1] + b[1]) / d];
    };
    for (let i = 0; i < n; i++) {
      const a = P[i],
        b = P[(i + 1) % n],
        l = hyp(b[0] - a[0], b[1] - a[1]);
      if (l < 0.5) continue;
      const m = nor(i),
        k = Math.max(1, Math.round(l / STEP)),
        ma = mit(i),
        mb = mit(i + 1);
      for (let s = 0; s < k; s++) {
        const t0 = s / k,
          t1 = (s + 1) / k,
          tm = (t0 + t1) / 2,
          x = a[0] + (b[0] - a[0]) * tm,
          z = a[1] + (b[1] - a[1]) * tm;
        if (S.at(x + m[0] * 11, z + m[1] * 11) > -0.35 || S.inland) continue;
        const h = S.at(x - m[0] * 7, z - m[1] * 7);
        if (h < 0.9 || h > 6 || S.inland) continue;
        const na: [number, number] = s === 0 ? ma : [m[0], m[1]],
          nb: [number, number] = s === k - 1 ? mb : [m[0], m[1]],
          px = a[0] + (b[0] - a[0]) * t0,
          pz = a[1] + (b[1] - a[1]) * t0,
          qx = a[0] + (b[0] - a[0]) * t1,
          qz = a[1] + (b[1] - a[1]) * t1;
        o.push({
          ax: px + na[0] * OUT,
          az: pz + na[1] * OUT,
          bx: qx + nb[0] * OUT,
          bz: qz + nb[1] * OUT,
          na: [-na[0], -na[1]],
          nb: [-nb[0], -nb[1]],
          h,
          name: f.name,
        });
      }
    }
  }
  cache.set(S, o);
  return o;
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
