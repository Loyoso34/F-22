/** Leaf atlas drawn at start-up: broadleaf spray, palm frond, conifer branch, fine shrub leaves. r shade, g warmth, b thinness, a coverage. */
import { Rng } from '../core/rng';
import { hyp } from '../core/math';

export const LEAF_N = 1024;
const C = 512;

export function makeLeaves(): Uint8Array {
  const o = new Uint8Array(LEAF_N * LEAF_N * 4),
    r = new Rng(9107),
    rnd = (a: number, b: number) => a + (b - a) * r.next();
  const put = (cx: number, cy: number, x: number, y: number, s: number, w: number, t: number) => {
    if (x < 1 || y < 1 || x >= C - 1 || y >= C - 1) return;
    const k = ((cy * C + (y | 0)) * LEAF_N + cx * C + (x | 0)) * 4,
      u = (v: number) => Math.max(1, Math.min(255, v * 255));
    o[k] = u(s);
    o[k + 1] = u(w);
    o[k + 2] = u(t);
    o[k + 3] = 255;
  };
  /** pointed leaf from (x, y) in direction a, one half turned a little away from the light */
  const leaf = (
    cx: number,
    cy: number,
    x: number,
    y: number,
    a: number,
    L: number,
    B: number,
    s: number,
    w: number,
  ) => {
    const c = Math.cos(a),
      n = Math.sin(a),
      R = Math.ceil(L) + 1,
      turn = r.next() < 0.5 ? -1 : 1;
    for (let j = -R; j <= R; j++)
      for (let i = -R; i <= R; i++) {
        const u = (i * c + j * n) / L,
          v = (-i * n + j * c) / B;
        if (u < 0 || u > 1 || Math.abs(v) > Math.sin(Math.PI * Math.pow(u, 0.8))) continue;
        put(
          cx,
          cy,
          x + i,
          y + j,
          s * (Math.abs(v) < 0.1 ? 1.16 : v * turn > 0 ? 1 : 0.8),
          w,
          0.55 + 0.45 * Math.abs(v),
        );
      }
  };
  const twig = (cx: number, cy: number, x0: number, y0: number, x1: number, y1: number, w: number, s = 0.32) => {
    const n = Math.ceil(hyp(x1 - x0, y1 - y0));
    for (let i = 0; i <= n; i++)
      for (let k = -w; k <= w; k++)
        put(cx, cy, x0 + ((x1 - x0) * i) / n + k * 0.7, y0 + ((y1 - y0) * i) / n, s, 0.9, 0);
  };
  /** Branching spray: twigs from the middle, side twigs from those, leaves along both; three layers from the shaded back to the sunlit front. */
  const spray = (
    cx: number,
    cy: number,
    arms: number,
    side: number,
    step: number,
    L: [number, number],
    B: [number, number],
    flat: number,
  ) => {
    for (let layer = 0; layer < 3; layer++) {
      const n = arms - layer,
        lit = [0.17, 0.42, 0.7][layer],
        reach = [215, 222, 200][layer];
      for (let i = 0; i < n; i++) {
        const a = ((i + layer * 0.37 + rnd(-0.22, 0.22)) / n) * 6.283,
          l = reach * rnd(0.7, 1),
          bend = rnd(-0.5, 0.5);
        let x = 256,
          y = 256;
        for (let k = 1; k <= side; k++) {
          const b = a + bend * (k / side),
            u = 256 + Math.cos(b) * l * (k / side),
            v = 256 + Math.sin(b) * l * (k / side) * flat;
          twig(cx, cy, x, y, u, v, layer ? 1 : 2, lit * 0.6);
          x = u;
          y = v;
          if (k < 2 && layer) continue;
          const s = k & 1 ? 1 : -1,
            d = b + s * rnd(0.6, 1.1),
            m = l * (0.34 - 0.14 * (k / side)) * rnd(0.8, 1.2),
            X = u + Math.cos(d) * m,
            Y = v + Math.sin(d) * m * flat;
          twig(cx, cy, u, v, X, Y, 0, lit * 0.6);
          const put2 = (px: number, py: number, dir: number) =>
            leaf(cx, cy, px, py, dir, rnd(...L), rnd(...B), lit * rnd(0.72, 1.36), r.next());
          for (let q = 0; q * step < m; q++) {
            const f = (q * step) / m,
              t = q & 1 ? 1 : -1;
            put2(u + (X - u) * f, v + (Y - v) * f, d + t * rnd(0.55, 1.05));
          }
          put2(X, Y, d);
          for (let q = 0; q * step * 1.3 < l / side; q++) {
            const f = (q * step * 1.3 * side) / l,
              t = q & 1 ? 1 : -1;
            put2(u - Math.cos(b) * (l / side) * f, v - Math.sin(b) * (l / side) * f * flat, b + t * rnd(0.6, 1.1));
          }
        }
        leaf(cx, cy, x, y, a + bend, L[1], B[1], lit * 1.2, r.next());
      }
    }
  };
  spray(0, 0, 8, 5, 11, [22, 33], [7, 10.5], 1);
  // palm frond: base at the bottom, leaflets swept forward from the rachis
  for (let y = 0; y < C; y++)
    for (let x = 0; x < C; x++) {
      const v = 1 - (y + 0.5) / C,
        u = ((x + 0.5) / C) * 2 - 1,
        au = Math.abs(u),
        env = 0.96 * Math.pow(Math.sin(Math.PI * Math.min(1, Math.pow(Math.max(0, v - 0.03), 0.62))), 0.65);
      if (au < 0.022 * (1.3 - v)) {
        put(1, 0, x, y, 0.95, 0.75, 0.1);
        continue;
      }
      if (au > env) continue;
      const t = (v - au * 0.3) * 34 + (u > 0 ? 0.5 : 0),
        c = Math.floor(t),
        f = t - c,
        n = (Math.sin(c * 12.9898 + (u > 0 ? 4 : 0)) * 43758.5453) % 1,
        wd = 0.86 - 0.52 * (au / Math.max(env, 0.01)) ** 1.6,
        len = env * (0.86 + 0.14 * Math.abs(n));
      if (Math.abs(f - 0.5) < wd * 0.5 && au < len)
        put(1, 0, x, y, 0.62 + 0.26 * Math.abs(n) + (f > 0.5 ? 0.12 : 0), 0.35 + 0.4 * v, 0.7);
    }
  // conifer branch seen from above, base at the bottom: alternating side twigs that get shorter towards the tip, needles along all of them
  const needles = (x0: number, y0: number, x1: number, y1: number, l: number, s: number) => {
    const L = hyp(x1 - x0, y1 - y0),
      a = Math.atan2(y1 - y0, x1 - x0),
      n = Math.ceil(L / 2.6);
    twig(0, 1, x0, y0, x1, y1, 0, s * 0.6);
    for (let k = 0; k <= n; k++) {
      const f = k / n;
      for (const q of [-1, 1])
        leaf(
          0,
          1,
          x0 + (x1 - x0) * f,
          y0 + (y1 - y0) * f,
          a + q * rnd(0.45, 0.95),
          l * rnd(0.75, 1.15) * (1 - 0.35 * f),
          1.7,
          s * rnd(0.7, 1.35),
          r.next(),
        );
    }
  };
  for (const s of [0.26, 0.56])
    for (let i = 0; i < 26; i++) {
      const f = (i + (s < 0.5 ? 0.5 : 0)) / 26,
        y0 = 496 - 470 * f,
        q = i & 1 ? 1 : -1,
        len = 232 * Math.pow(1 - f, 0.72) * rnd(0.62, 1) * Math.min(1, 0.55 + f * 5),
        a = rnd(0.55, 0.8),
        X = 256 + q * len * Math.cos(a),
        Y = y0 - len * Math.sin(a) * 0.9;
      needles(256, y0, X, Y, 15, s);
      for (const g of [0.42, 0.68])
        if (len > 70) {
          const px = 256 + (X - 256) * g,
            py = y0 + (Y - y0) * g,
            m = len * 0.3 * rnd(0.7, 1.1),
            b = Math.atan2(Y - y0, X - 256) - q * rnd(0.55, 0.8);
          needles(px, py, px + Math.cos(b) * m, py + Math.sin(b) * m, 13, s);
        }
    }
  twig(0, 1, 256, 506, 256, 24, 2, 0.4);
  needles(256, 200, 256, 18, 15, 0.6);
  // shrub: small leaves on many short twigs
  spray(1, 1, 11, 6, 7, [11, 18], [3.6, 5.6], 0.92);
  // colour of the nearest covered texel bleeds outwards so filtered edges stay green
  for (let p = 0; p < 6; p++) {
    const s = o.slice();
    for (let y = 0; y < LEAF_N; y++)
      for (let x = 0; x < LEAF_N; x++) {
        const k = (y * LEAF_N + x) * 4;
        if (s[k]) continue;
        for (const [i, j] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          const X = x + i,
            Y = y + j;
          if (X < 0 || Y < 0 || X >= LEAF_N || Y >= LEAF_N || X >> 9 !== x >> 9 || Y >> 9 !== y >> 9) continue;
          const q = (Y * LEAF_N + X) * 4;
          if (s[q]) {
            o[k] = s[q];
            o[k + 1] = s[q + 1];
            o[k + 2] = s[q + 2];
            break;
          }
        }
      }
  }
  for (let k = 0; k < o.length; k += 4)
    if (!o[k]) {
      o[k] = 90;
      o[k + 1] = 120;
      o[k + 2] = 120;
    }
  return o;
}
