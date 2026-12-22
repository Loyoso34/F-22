/** Distance to the major roads that cut through the street grids. */
import { ROADS } from '../world/design';
const SEG: number[] = [], BOX: { a: number; b: number; x0: number; z0: number; x1: number; z1: number; w: number }[] = [];
for (const r of ROADS) { if (r.grid || r.kind === 'rural') continue; const a = SEG.length; let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; r.pts.forEach((p, i) => { const x = p[0] * 1000, z = p[1] * 1000; x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); if (i) SEG.push(r.pts[i - 1][0] * 1000, r.pts[i - 1][1] * 1000, x, z); }); BOX.push({ a, b: SEG.length, x0, z0, x1, z1, w: r.w / 2 }); }
/** Metres from the edge of the nearest freeway or causeway, negative on it; large when none is within `m`. */
export function corridor(x: number, z: number, m = 200): number {
  let d = 1e9; for (const q of BOX) { if (x < q.x0 - m || x > q.x1 + m || z < q.z0 - m || z > q.z1 + m) continue; for (let i = q.a; i < q.b; i += 4) { const a = SEG[i], b = SEG[i + 1], ex = SEG[i + 2] - a, ez = SEG[i + 3] - b, t = Math.min(1, Math.max(0, ((x - a) * ex + (z - b) * ez) / (ex * ex + ez * ez))), e = Math.hypot(x - a - ex * t, z - b - ez * t) - q.w; if (e < d) d = e; } } return d;
}
