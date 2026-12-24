import { sat, smooth } from '../core/math';
import type { WorldShape } from './shape';

/** Chart images for the cockpit map: land mask, relief shading and elevation from the same height data the terrain uses. */
export const CHARTS = [
  { x0: -26000, z0: -28000, size: 51200, n: 768 },
  { x0: -262000, z0: -196000, size: 409600, n: 1024 },
] as const;
export function makeChart(S: WorldShape, k: number): Uint8Array {
  const c = CHARTS[k],
    n = c.n,
    st = c.size / n,
    H = new Float32Array((n + 2) * (n + 2)),
    o = new Uint8Array(n * n * 4),
    raster = k === 0 ? S.metro : S.macro;
  raster.grid(c.x0 - st / 2, c.z0 - st / 2, st, n + 2, n + 2, H);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const p = (j + 1) * (n + 2) + i + 1,
        h = H[p],
        sx = (H[p + 1] - H[p - 1]) / (2 * st),
        sz = (H[p + n + 2] - H[p - n - 2]) / (2 * st),
        shade = sat(0.5 + (sx + sz) * (k ? 1.1 : 1.6)),
        q = (j * n + i) * 4;
      o[q] = 255 * smooth(-0.8, 0.8, h);
      o[q + 1] = 255 * shade;
      o[q + 2] = Math.min(255, Math.sqrt(Math.max(0, h) / 4000) * 255);
      o[q + 3] = 255 * sat(-h / 40);
    }
  return o;
}
