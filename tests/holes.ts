import { POS_K } from '../src/city/mesh';
import type { MeshData } from '../src/city/mesh';

/**
 * Shoots rays at a model from outside and above. The first surface a ray meets has to show its front: the renderer skips
 * backs, so a back means that one can look into the model there. Two sheets back to back count as one with two sides.
 * Returns the share of such rays in per cent and where they went, by material * 256 + colour.
 */
export function holes(m: MeshData, k: number, rays: number) {
  const n = m.tris,
    V = new Float32Array(n * 9),
    sum = new Float64Array(n + 1),
    bad = new Map<number, { n: number; at: number[] }>();
  let seed = 1,
    hits = 0,
    wrong = 0;
  const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296,
    pick = (x: number) => {
      let a = 0,
        b = n - 1;
      while (a < b) {
        const c = (a + b) >> 1;
        if (sum[c + 1] < x) a = c + 1;
        else b = c;
      }
      return a;
    };
  for (let t = 0, o = 0; t < n; t++, o += 9) {
    for (let q = 0; q < 3; q++)
      for (let c = 0; c < 3; c++) V[o + q * 3 + c] = (m.pos[m.idx[t * 3 + q] * 4 + c] / POS_K) * k;
    const a = [0, 1, 2].map((c) => V[o + 3 + c] - V[o + c]),
      b = [0, 1, 2].map((c) => V[o + 6 + c] - V[o + c]);
    sum[t + 1] = sum[t] + Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]);
  }
  for (let r = 0; r < rays; r++) {
    const t0 = (r & 1 ? Math.floor(rnd() * n) : pick(rnd() * sum[n])) * 9,
      a = rnd(),
      b = rnd() * (1 - a),
      az = rnd() * 6.2832,
      el = Math.asin(rnd() * 0.85),
      d = [-Math.cos(az) * Math.cos(el), -Math.sin(el), -Math.sin(az) * Math.cos(el)];
    const O = [0, 1, 2].map((c) => V[t0 + c] * (1 - a - b) + V[t0 + 3 + c] * a + V[t0 + 6 + c] * b - d[c] * 700);
    let best = 1e9,
      hit = -1,
      back = false;
    for (let i = 0, o = 0; i < n; i++, o += 9) {
      const x0 = V[o],
        y0 = V[o + 1],
        z0 = V[o + 2],
        e1x = V[o + 3] - x0,
        e1y = V[o + 4] - y0,
        e1z = V[o + 5] - z0,
        e2x = V[o + 6] - x0,
        e2y = V[o + 7] - y0,
        e2z = V[o + 8] - z0;
      const px = d[1] * e2z - d[2] * e2y,
        py = d[2] * e2x - d[0] * e2z,
        pz = d[0] * e2y - d[1] * e2x,
        det = e1x * px + e1y * py + e1z * pz;
      if (det > -1e-9 && det < 1e-9) continue;
      const inv = 1 / det,
        tx = O[0] - x0,
        ty = O[1] - y0,
        tz = O[2] - z0,
        u = (tx * px + ty * py + tz * pz) * inv;
      if (u < 0 || u > 1) continue;
      const qx = ty * e1z - tz * e1y,
        qy = tz * e1x - tx * e1z,
        qz = tx * e1y - ty * e1x,
        v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
      if (v < 0 || u + v > 1) continue;
      const s = (e2x * qx + e2y * qy + e2z * qz) * inv;
      if (s <= 0 || s > best + 0.02) continue;
      const rear = det < 0;
      if (s < best - 0.02 || (back && !rear)) {
        best = s;
        hit = i;
        back = rear;
      }
    }
    if (hit < 0) continue;
    hits++;
    if (!back) continue;
    wrong++;
    const v = m.idx[hit * 3] * 4,
      key = m.ids[v] * 256 + m.ids[v + 1],
      e = bad.get(key);
    if (e) e.n++;
    else bad.set(key, { n: 1, at: O.map((x, c) => x + d[c] * best) });
  }
  return { share: (100 * wrong) / Math.max(1, hits), bad };
}
