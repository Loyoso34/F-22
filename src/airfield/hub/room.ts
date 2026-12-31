/** Keeps apart what stands on the aprons: everything counts as a rectangle that may be turned. Nothing here is drawn. */
import { hyp } from '../../core/math';

/** What a thing covers in its own frame, which looks along -z: metres to the left and to the right, to the front and to the back. */
export type Size = readonly [left: number, right: number, front: number, back: number];
export interface Rect {
  x: number;
  z: number;
  /** direction in which it looks */
  c: number;
  s: number;
  /** half of its width and depth */
  w: number;
  d: number;
}
export function rect(x: number, z: number, hdg: number, [l, r, f, k]: Size): Rect {
  const c = Math.cos(hdg),
    s = Math.sin(hdg),
    a = (r - l) / 2,
    b = (k - f) / 2;
  return { x: x + a * c - b * s, z: z + a * s + b * c, c, s, w: (l + r) / 2, d: (f + k) / 2 };
}
/** Metres between two of them, below zero if they overlap; between two corners it says somewhat less than there is. */
export function between(p: Rect, q: Rect) {
  const dx = q.x - p.x,
    dz = q.z - p.z;
  let m = -1e9;
  for (const o of [p, q])
    for (const [x, z] of [
      [o.c, o.s],
      [-o.s, o.c],
    ]) {
      const half = (e: Rect) => e.w * Math.abs(e.c * x + e.s * z) + e.d * Math.abs(e.c * z - e.s * x);
      m = Math.max(m, Math.abs(dx * x + dz * z) - half(p) - half(q));
    }
  return m;
}

const CELL = 40;
export class Room {
  readonly all: Rect[] = [];
  private readonly m = new Map<number, Rect[]>();
  private cell(i: number, j: number) {
    return this.m.get(i * 4096 + j) ?? [];
  }
  /** Is there room for all of these, with `gap` metres around them? */
  free(l: readonly Rect[], gap: number) {
    return l.every((q) => {
      const i = Math.floor(q.x / CELL),
        j = Math.floor(q.z / CELL);
      for (let a = i - 1; a <= i + 1; a++)
        for (let b = j - 1; b <= j + 1; b++) for (const o of this.cell(a, b)) if (between(q, o) < gap) return false;
      return true;
    });
  }
  /** Something stands there from now on. */
  take(l: readonly Rect[]) {
    this.all.push(...l);
    this.keep(l);
  }
  /** Nothing may stand there. Long ones are kept in pieces, so that looking at the cells around a place is enough. */
  keep(l: readonly Rect[]) {
    for (const q of l) {
      const n = Math.ceil(hyp(q.w, q.d) / 12);
      for (let i = 0; i < n; i++) {
        const t = q.d * ((2 * i + 1) / n - 1),
          o = { ...q, x: q.x - q.s * t, z: q.z + q.c * t, d: q.d / n },
          k = Math.floor(o.x / CELL) * 4096 + Math.floor(o.z / CELL),
          e = this.m.get(k);
        if (e) e.push(o);
        else this.m.set(k, [o]);
      }
    }
  }
}
