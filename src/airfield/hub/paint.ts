/** Lines, fields and letters painted on the ground of the large airport, collected in squares so that only those nearby are drawn. */
import { hyp } from '../../core/math';
import { MeshBuf } from '../../city/mesh';
import { G } from '../detail';
import { decalLine } from '../markings';
import type { FieldBuild } from '../build';

type P2 = readonly number[];
const CELL = 600,
  /** longest piece of a line: with its middle in the square both ends are within reach of 16 bits */
  LONG = 360;
export const INK = { white: 0, yellow: 28, red: 24, black: 30, blue: 25, green: 26 } as const;
/**
 * Instead of a dash: the lines between parking bays, on a line as wide as the bays are long; a field without wear; a round stain; dark traces
 * of wheels and engines along a way. See `buildPaint` in city/material.ts.
 */
export const BAYS = 254,
  SOLID = 255,
  STAIN = 252,
  TRACE = 253;
/** streaks in a trace repeat after so many metres: longer than one sees, and a whole number of them in each piece of a line */
const STREAK = 90;

/** Pieces of a line on which `kind` says the same, worked out about every half metre. */
export function runs(p: P2, q: P2, kind: (x: number, z: number) => number) {
  const n = Math.max(1, Math.ceil(hyp(q[0] - p[0], q[1] - p[1]) / 0.5)),
    at = (i: number): [number, number] => [p[0] + ((q[0] - p[0]) * i) / n, p[1] + ((q[1] - p[1]) * i) / n],
    out: [a: [number, number], b: [number, number], what: number][] = [];
  let from = 0,
    was = -1;
  for (let i = 0; i <= n; i++) {
    const what = i < n ? kind(...at(i + 0.5)) : -2;
    if (what === was) continue;
    if (i) out.push([at(from), at(i), was]);
    from = i;
    was = what;
  }
  return out;
}

export class Paint {
  private readonly m = new Map<number, { x: number; z: number; b: MeshBuf }>();
  /** `r`: from how far away its squares are drawn */
  constructor(private readonly r = 5000) {}
  /** `dash`: length of a dash and the gap behind it in tenths of a metre. `end`: width at q, for a line no longer than one piece */
  line(p: P2, q: P2, w: number, col: number, dash = 0, end = w) {
    const l = hyp(q[0] - p[0], q[1] - p[1]),
      per = dash === BAYS ? 2.7 : dash === SOLID || dash === STAIN ? 1 : dash === TRACE ? STREAK : dash / 10 || 1,
      s = Math.floor(LONG / per) * per;
    for (let a = 0; a < l - 1e-3; a += s) {
      const e = Math.min(l, a + s),
        at = (t: number) => [p[0] + ((q[0] - p[0]) * t) / l, p[1] + ((q[1] - p[1]) * t) / l],
        A = at(a),
        E = at(e),
        i = Math.round((A[0] + E[0]) / 2 / CELL),
        j = Math.round((A[1] + E[1]) / 2 / CELL),
        k = i * 4096 + j;
      let c = this.m.get(k);
      if (!c) this.m.set(k, (c = { x: i * CELL, z: j * CELL, b: new MeshBuf(1) }));
      const { x, z, b } = c;
      decalLine(b, [A[0] - x, A[1] - z], [E[0] - x, E[1] - z], w, col, dash, 0, end);
    }
  }
  path(p: readonly P2[], w: number, col: number, dash = 0) {
    for (let i = 1; i < p.length; i++) this.line(p[i - 1], p[i], w, col, dash);
  }
  /** Curve from p to q that starts and ends in the direction of c. */
  bend(p: P2, c: P2, q: P2, w: number, col: number, n = 8) {
    let a: P2 = p;
    for (let i = 1; i <= n; i++) {
      const t = i / n,
        m = (k: number) => (1 - t) ** 2 * p[k] + 2 * t * (1 - t) * c[k] + t * t * q[k],
        e = [m(0), m(1)];
      this.line(a, e, w, col);
      a = e;
    }
  }
  /** What oil and fuel have left under an engine or a wheel, `r` metres around x, z. */
  stain(x: number, z: number, r: number) {
    this.line([x - r, z], [x + r, z], 2 * r, INK.black, STAIN);
  }
  /** Filled rectangle between two points on its long axis. */
  field(p: P2, q: P2, w: number, col: number) {
    this.line(p, q, w, col);
  }
  /**
   * Letters that somebody reads who comes along (ux, uz), centred on x, z: `h` metres long in that direction and `w` metres from one to the
   * next. With `ground` they stand on a field of that colour.
   */
  text(s: string, x: number, z: number, ux: number, uz: number, h: number, w: number, col: number, ground = -1) {
    const W = s.length * w,
      // metres to the right and ahead of the centre
      at = (r: number, a: number) => [x - uz * r + ux * a, z + ux * r + uz * a],
      t = Math.min(h * 0.12, w * 0.24);
    if (ground >= 0) this.field(at(-W / 2 - 0.35, 0), at(W / 2 + 0.35, 0), h * 1.3, ground);
    [...s].forEach((ch, i) => {
      for (const line of G[ch] ?? [])
        for (let k = 1; k < line.length; k++) {
          const P = (q: readonly number[]) => at(-W / 2 + (i + 0.1 + (q[0] / 10) * 0.8) * w, (q[1] / 16 - 0.5) * h);
          this.line(P(line[k - 1]), P(line[k]), t, col);
        }
    });
  }
  done(): FieldBuild['decals'] {
    return [...this.m.values()].map((c) => ({ x: c.x, z: c.z, m: c.b.done(), r: this.r, scale: 1 }));
  }
}
