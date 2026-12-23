/** Leaf atlas drawn at start-up: broadleaf spray, palm frond, conifer branch, fine shrub leaves. r shade, g warmth, b thinness, a coverage. */
import { Rng } from '../core/rng';
import { hyp } from '../core/math';

export const LEAF_N = 1024; const C = 512;
export function makeLeaves(): Uint8Array {
  const o = new Uint8Array(LEAF_N * LEAF_N * 4), r = new Rng(9107), put = (cx: number, cy: number, x: number, y: number, s: number, w: number, t: number, a = 1) => { if (x < 1 || y < 1 || x >= C - 1 || y >= C - 1) return; const k = ((cy * C + (y | 0)) * LEAF_N + cx * C + (x | 0)) * 4, u = (v: number) => Math.max(0, Math.min(255, v * 255)); o[k] = u(s); o[k + 1] = u(w); o[k + 2] = u(t); o[k + 3] = Math.max(o[k + 3], u(a)); };
  /** pointed leaf from (x, y) in direction a */
  const leaf = (cx: number, cy: number, x: number, y: number, a: number, L: number, B: number, s: number, w: number) => { const c = Math.cos(a), n = Math.sin(a), R = L + 2; for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) { const u = (i * c + j * n) / L, v = (-i * n + j * c) / B; if (u < 0 || u > 1) continue; const h = Math.sin(Math.PI * Math.pow(u, 0.8)); if (Math.abs(v) > h) continue; put(cx, cy, x + i, y + j, s * (Math.abs(v) < 0.10 ? 1.18 : v > 0 ? 1.0 : 0.86), w, 0.55 + 0.45 * Math.abs(v)); } };
  const twig = (cx: number, cy: number, x0: number, y0: number, x1: number, y1: number, w: number) => { const n = Math.ceil(hyp(x1 - x0, y1 - y0)); for (let i = 0; i <= n; i++) for (let k = -w; k <= w; k++) put(cx, cy, x0 + ((x1 - x0) * i) / n + k * 0.7, y0 + ((y1 - y0) * i) / n, 0.35, 0.9, 0); };
  // broadleaf spray: twigs radiating from the middle, small leaves getting brighter towards the front
  for (let i = 0; i < 11; i++) { const a = (i / 11) * 6.283 + r.next() * 0.4, l = 130 + 90 * r.next(); twig(0, 0, 256, 256, 256 + Math.cos(a) * l, 256 + Math.sin(a) * l, 2); }
  for (let i = 0; i < 620; i++) { const a = r.next() * 6.283, w = 0.80 + 0.20 * Math.sin(a * 3 + 1) * Math.sin(a * 5 + 2.2), d = Math.sqrt(r.next()) * 222 * w, f = i / 620; leaf(0, 0, 256 + Math.cos(a) * d, 256 + Math.sin(a) * d, a + (r.next() - 0.5) * 2.4, 20 + 11 * r.next(), 6.5 + 4 * r.next(), 0.24 + 0.58 * f + 0.14 * r.next(), r.next()); }
  // palm frond: base at the bottom, leaflets swept forward from the rachis
  for (let y = 0; y < C; y++) for (let x = 0; x < C; x++) { const v = 1 - (y + 0.5) / C, u = ((x + 0.5) / C) * 2 - 1, au = Math.abs(u), env = 0.96 * Math.pow(Math.sin(Math.PI * Math.min(1, Math.pow(Math.max(0, v - 0.03), 0.62))), 0.65); if (au < 0.022 * (1.3 - v)) { put(1, 0, x, y, 0.95, 0.75, 0.1); continue; } if (au > env) continue; const t = (v - au * 0.30) * 34 + (u > 0 ? 0.5 : 0), c = Math.floor(t), f = t - c, n = (Math.sin(c * 12.9898 + (u > 0 ? 4 : 0)) * 43758.5453) % 1, wd = 0.86 - 0.52 * (au / Math.max(env, 0.01)) ** 1.6, len = env * (0.86 + 0.14 * Math.abs(n)); if (Math.abs(f - 0.5) < wd * 0.5 && au < len) put(1, 0, x, y, 0.62 + 0.26 * Math.abs(n) + (f > 0.5 ? 0.12 : 0), 0.35 + 0.4 * v, 0.7); }
  // conifer branch: hanging sprays of needles
  twig(0, 1, 256, 500, 256, 16, 4); for (let i = 0; i < 52; i++) { const y0 = 492 - i * 9.2, s = i & 1 ? 1 : -1, L = 40 + 184 * Math.sin(Math.PI * Math.pow(i / 52, 0.75)) * (0.8 + 0.3 * r.next()), x1 = 256 + s * L, y1 = y0 - L * 0.42; twig(0, 1, 256, y0, x1, y1, 1); const n = Math.ceil(L / 3.4); for (let k = 0; k < n; k++) { const f = k / n, x = 256 + s * L * f, y = y0 - L * 0.42 * f; for (const q of [-1, 1]) leaf(0, 1, x, y, Math.atan2(-0.42, s) + q * (0.75 + 0.3 * r.next()), 21 + 9 * r.next(), 2.3, 0.45 + 0.4 * r.next(), r.next()); } }
  // shrub: many small leaves
  for (let i = 0; i < 1500; i++) { const a = r.next() * 6.283, d = Math.sqrt(r.next()) * 228, f = i / 1500; leaf(1, 1, 256 + Math.cos(a) * d, 256 + Math.sin(a) * d * 0.9, r.next() * 6.283, 11 + 8 * r.next(), 4 + 2.4 * r.next(), 0.28 + 0.58 * f + 0.12 * r.next(), r.next()); }
  // colour of the nearest covered texel bleeds outwards so filtered edges stay green
  for (let p = 0; p < 6; p++) { const s = o.slice(); for (let y = 0; y < LEAF_N; y++) for (let x = 0; x < LEAF_N; x++) { const k = (y * LEAF_N + x) * 4; if (s[k] || s[k + 3]) continue; for (const [i, j] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const X = x + i, Y = y + j; if (X < 0 || Y < 0 || X >= LEAF_N || Y >= LEAF_N || (X >> 9) !== (x >> 9) || (Y >> 9) !== (y >> 9)) continue; const q = (Y * LEAF_N + X) * 4; if (s[q]) { o[k] = s[q]; o[k + 1] = s[q + 1]; o[k + 2] = s[q + 2]; break; } } } }
  for (let k = 0; k < o.length; k += 4) if (!o[k]) { o[k] = 130; o[k + 1] = 120; o[k + 2] = 120; }
  return o;
}
