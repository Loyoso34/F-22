import { MAT, MeshBuf } from './mesh';

/** Reusable man-made objects, described in local metres (x right, z down the map, y up). */
type P2 = number[];
export const rot = (p: P2[], a: number): P2[] => { const c = Math.cos(a), s = Math.sin(a); return p.map(([x, z]) => [x * c - z * s, x * s + z * c]); };
export const rectPts = (cx: number, cz: number, w: number, d: number): P2[] => [[cx - w / 2, cz - d / 2], [cx + w / 2, cz - d / 2], [cx + w / 2, cz + d / 2], [cx - w / 2, cz + d / 2]];
export const ellipse = (cx: number, cz: number, a: number, b: number, n = 24): P2[] => Array.from({ length: n }, (_, i) => { const t = (i / n) * 2 * Math.PI; return [cx + a * Math.cos(t), cz + b * Math.sin(t)]; });

/** Body of revolution along local -z (nose first): rows of [distance from nose, radius x, radius y, centre height]. */
export function fuselage(b: MeshBuf, rows: number[][], z0: number, seg = 14) {
  const R: number[] = []; let len = 0;
  rows.forEach((r, i) => { R.push(b.nv); const q = rows[Math.min(rows.length - 1, i + 1)], p = rows[Math.max(0, i - 1)], sl = (q[1] - p[1]) / Math.max(0.01, q[0] - p[0]); len = r[0]; for (let k = 0; k <= seg; k++) { const t = (k / seg) * 2 * Math.PI, c = Math.sin(t), s = Math.cos(t), l = Math.hypot(1, sl); b.v(c * r[1], r[3] + s * r[2], z0 + r[0], c / l, s / l, -sl / l, (k / seg) * 2 * Math.PI * 2, r[0]); } }); void len;
  for (let i = 1; i < rows.length; i++) for (let k = 0; k < seg; k++) { const a = R[i - 1] + k, c = R[i] + k; b.tri(a, a + 1, c + 1); b.tri(a, c + 1, c); }
}
/** Tapered wing panel from a root to a tip section: each [x, y, zLeading, chord, thickness]. */
export function panel(b: MeshBuf, r: number[], t: number[]) {
  const S = (q: number[], z: number, y: number) => [q[0], q[1] + y * q[4], q[2] + z * q[3]], prof = [[0, 0], [0.12, 0.42], [0.4, 0.5], [1, 0.03]], low = [[0, 0], [0.12, -0.36], [0.4, -0.42], [1, -0.03]], f = t[0] < r[0] || (t[0] === r[0] && t[1] < r[1]);
  for (const [pr, up] of [[prof, true], [low, false]] as const) for (let i = 1; i < pr.length; i++) { const a = S(r, pr[i - 1][0], pr[i - 1][1]), c = S(r, pr[i][0], pr[i][1]), d = S(t, pr[i][0], pr[i][1]), e = S(t, pr[i - 1][0], pr[i - 1][1]); if (up !== f) b.quad(c, d, e, a); else b.quad(a, e, d, c); }
  const T = [...prof.map((q) => S(t, q[0], q[1])), ...low.slice(1, 3).reverse().map((q) => S(t, q[0], q[1]))]; void T;
}
/** Narrow- or wide-body jet standing on its gear, nose towards local -z. */
export function airliner(b: MeshBuf, x: number, y: number, z: number, hdg: number, k: number, livery: number, lod = 0) {
  b.frame(x, y, z, hdg); const L = 37.6 * k, r = 1.98 * (k > 1.2 ? 1.12 * k * 0.93 : 1), H = 3.6 * k, seg = lod ? 8 : 16, z0 = -L * 0.45;
  b.use(MAT.GLOSS, 0, 11); fuselage(b, [[0, 0.05, 0.05, H - 0.45], [0.5, 0.62, 0.55, H - 0.4], [1.6, 1.22, 1.15, H - 0.25], [3.2, 1.72, 1.68, H - 0.08], [5.2, r, r, H], [L * 0.62, r, r, H], [L * 0.76, r * 0.86, r * 0.84, H + 0.28], [L * 0.9, r * 0.46, r * 0.5, H + 0.95], [L, 0.22, 0.3, H + 1.35]], z0, seg);
  // cabin windows as a dark band of small panes, cockpit glazing
  b.use(MAT.GLASS, 30, 3); for (const s of [-1, 1]) { const n = lod ? 0 : Math.floor((L * 0.62) / 1.05); for (let i = 0; i < n; i++) { const zz = z0 + 6 + i * 1.05, xx = s * (r * 0.985 + 0.012), a = [xx, H + 0.32, zz], c = [s * (r * 0.955 + 0.012), H + 0.62, zz + 0.34 * s], d = [a[0], a[1], zz + 0.34 * s]; b.quad(s > 0 ? d : d, a, [c[0], c[1], zz], c); } }
  b.quad([1.02, H + 0.28, z0 + 1.55], [-1.02, H + 0.28, z0 + 1.55], [-0.86, H + 0.86, z0 + 2.45], [0.86, H + 0.86, z0 + 2.45]);
  b.use(MAT.GLOSS, 31, 9); const wx = 17.0 * k, wz = z0 + L * 0.34; for (const s of [-1, 1]) { panel(b, [s * r * 0.6, H - r * 0.62, wz, 7.4 * k, 1.0], [s * wx * 0.36, H - r * 0.35, wz + 3.4 * k, 4.4 * k, 0.55]); panel(b, [s * wx * 0.36, H - r * 0.35, wz + 3.4 * k, 4.4 * k, 0.55], [s * wx, H + 1.0, wz + 9.0 * k, 1.55 * k, 0.2]); panel(b, [s * wx, H + 1.0, wz + 9.0 * k, 1.5 * k, 0.16], [s * (wx + 0.35), H + 3.1, wz + 10.4 * k, 0.6 * k, 0.1]); panel(b, [s * 0.4, H + 1.0, z0 + L * 0.87, 4.0 * k, 0.4], [s * 6.2 * k, H + 1.6, z0 + L * 0.955, 1.5 * k, 0.15]); }
  b.use(MAT.GLOSS, livery, 9); for (const s of [-1, 1]) { const A = [s * 0.17, H + 1.3, z0 + L * 0.83], B = [s * 0.17, H + 1.6, z0 + L * 0.985], C = [s * 0.06, H + 7.9 * Math.sqrt(k), z0 + L * 1.015], D = [s * 0.06, H + 7.9 * Math.sqrt(k), z0 + L * 0.955]; if (s > 0) b.quad(B, A, D, C); else b.quad(A, B, C, D); }
  for (const s of [-1, 1]) { const ex = s * wx * 0.345, ez = wz + 0.4 * k, ey = H - r * 0.62 - 1.15 * k; b.frame(x, y, z, hdg); b.use(MAT.GLOSS, livery, 9); shiftFuse(b, ex, ey, [[0, 0.98, 0.98, 0], [0.35, 1.12, 1.12, 0], [2.0, 1.16, 1.16, 0], [3.4, 0.92, 0.92, 0], [4.6, 0.5, 0.5, 0]].map((q) => q.map((v, i) => (i === 3 ? v : v * k))), ez, lod ? 6 : 12); b.use(MAT.GLOSS, 30, 2); const disc = b.nv; b.v(ex, ey, ez + 0.25, 0, 0, -1, 0, 0); for (let i = 0; i <= 10; i++) { const t = (i / 10) * 2 * Math.PI; b.v(ex + Math.cos(t) * 0.97 * k, ey + Math.sin(t) * 0.97 * k, ez + 0.25, 0, 0, -1, 0, 0); } for (let i = 0; i < 10; i++) b.tri(disc, disc + 1 + i, disc + 2 + i); b.use(MAT.GLOSS, 31, 1); b.box(ex, ez + 2.4 * k, 0.3, 3.0 * k, ey + 0.9 * k, H - r * 0.3); }
  for (const [gx, gz] of [[0, z0 + 5.1], [-3.8 * Math.sqrt(k), wz + 6.6 * k], [3.8 * Math.sqrt(k), wz + 6.6 * k]]) { b.use(MAT.STEEL, 31, 1); b.box(gx, gz, 0.22, 0.22, 0.5, H - r * 0.6, false); b.use(MAT.STEEL, 7, 1); for (const o of [-0.42, 0.42]) wheel(b, gx + o, 0.55, gz, 0.55, 0.32); }
}
function shiftFuse(b: MeshBuf, x: number, y: number, rows: number[][], z0: number, seg: number) { const R: number[] = []; rows.forEach((r, i) => { R.push(b.nv); const q = rows[Math.min(rows.length - 1, i + 1)], p = rows[Math.max(0, i - 1)], sl = (q[1] - p[1]) / Math.max(0.01, q[0] - p[0]), l = Math.hypot(1, sl); for (let k = 0; k <= seg; k++) { const t = (k / seg) * 2 * Math.PI, c = Math.sin(t), s = Math.cos(t); b.v(x + c * r[1], y + s * r[2], z0 + r[0], c / l, s / l, -sl / l, k, r[0]); } }); for (let i = 1; i < rows.length; i++) for (let k = 0; k < seg; k++) { const a = R[i - 1] + k, c = R[i] + k; b.tri(a, a + 1, c + 1); b.tri(a, c + 1, c); } }
/** Wheel with its axle along local x. */
export function wheel(b: MeshBuf, x: number, y: number, z: number, r: number, w: number, seg = 10) {
  for (let i = 0; i < seg; i++) { const a = (i / seg) * 2 * Math.PI, c = ((i + 1) / seg) * 2 * Math.PI, A = [Math.cos(a) * r, Math.sin(a) * r], B = [Math.cos(c) * r, Math.sin(c) * r]; b.quad([x - w / 2, y + A[1], z + A[0]], [x + w / 2, y + A[1], z + A[0]], [x + w / 2, y + B[1], z + B[0]], [x - w / 2, y + B[1], z + B[0]]); }
  for (const s of [-1, 1]) { const f = b.nv; b.v(x + (s * w) / 2, y, z, s, 0, 0, 0, 0); for (let i = 0; i <= seg; i++) { const a = (i / seg) * 2 * Math.PI; b.v(x + (s * w) / 2, y + Math.sin(a) * r, z + Math.cos(a) * r, s, 0, 0, 0, 0); } for (let i = 0; i < seg; i++) if (s > 0) b.tri(f, f + 2 + i, f + 1 + i); else b.tri(f, f + 1 + i, f + 2 + i); }
}
/** Lofted vehicle body: side profile rows [z, bottom, top, half width low, half width high], front at the first row. */
export function loft(b: MeshBuf, rows: number[][], glassFrom = 99) {
  const S = (r: number[]) => [[-r[3], r[1]], [-r[3], r[1] + (r[2] - r[1]) * 0.55], [-r[4], r[2]], [r[4], r[2]], [r[3], r[1] + (r[2] - r[1]) * 0.55], [r[3], r[1]]];
  for (let i = 1; i < rows.length; i++) { const A = S(rows[i - 1]), B = S(rows[i]); for (let k = 0; k < 5; k++) b.quad([B[k][0], B[k][1], rows[i][0]], [A[k][0], A[k][1], rows[i - 1][0]], [A[k + 1][0], A[k + 1][1], rows[i - 1][0]], [B[k + 1][0], B[k + 1][1], rows[i][0]]); }
  for (const [r, f] of [[rows[0], true], [rows[rows.length - 1], false]] as const) { const s = S(r); if (f) { b.quad([s[5][0], s[5][1], r[0]], [s[0][0], s[0][1], r[0]], [s[1][0], s[1][1], r[0]], [s[4][0], s[4][1], r[0]]); b.quad([s[4][0], s[4][1], r[0]], [s[1][0], s[1][1], r[0]], [s[2][0], s[2][1], r[0]], [s[3][0], s[3][1], r[0]]); } else { b.quad([s[0][0], s[0][1], r[0]], [s[5][0], s[5][1], r[0]], [s[4][0], s[4][1], r[0]], [s[1][0], s[1][1], r[0]]); b.quad([s[1][0], s[1][1], r[0]], [s[4][0], s[4][1], r[0]], [s[3][0], s[3][1], r[0]], [s[2][0], s[2][1], r[0]]); } } void glassFrom;
}
export type Vehicle = 'car' | 'suv' | 'pickup' | 'van' | 'fuel' | 'tug' | 'bus' | 'truck' | 'fire';
/** Road and ramp vehicles, front towards local -z. */
export function vehicle(b: MeshBuf, k: Vehicle, x: number, y: number, z: number, hdg: number, col: number, seed = 0) {
  b.frame(x, y, z, hdg); const body = () => b.use(MAT.GLOSS, col, seed), gl = () => b.use(MAT.GLASS, 30, seed), blk = () => b.use(MAT.STEEL, 7, seed), W = (zs: number[], hw: number, r: number, w = 0.24) => { blk(); for (const q of zs) for (const s of [-1, 1]) wheel(b, s * hw, r, q, r, w, 8); };
  if (k === 'car' || k === 'suv' || k === 'pickup') {
    const h = k === 'car' ? 1.42 : 1.78, t = k === 'car' ? 0.92 : 1.12; body(); loft(b, [[-2.25, 0.35, 0.68, 0.80, 0.72], [-2.05, 0.25, 0.78, 0.90, 0.84], [-0.95, 0.22, t, 0.92, 0.86], [1.55, 0.22, t + 0.02, 0.92, 0.86], [2.2, 0.32, t - 0.06, 0.86, 0.80]]);
    const e = k === 'pickup' ? 0.75 : k === 'suv' ? 2.05 : 1.75; gl(); loft(b, [[-1.05, t - 0.05, t, 0.80, 0.78], [-0.35, t - 0.05, h - 0.02, 0.80, 0.66], [e - 0.7, t - 0.05, h, 0.80, 0.66], [e, t - 0.05, t + (k === 'suv' ? 0.4 : 0.02), 0.80, 0.70]]); body(); b.flat(-0.64, -0.3, 0.64, e - 0.75, h + 0.015); W([-1.4, 1.38], 0.80, 0.33);
  } else if (k === 'van' || k === 'bus') {
    const L = k === 'bus' ? 11.8 : 5.6, h = k === 'bus' ? 3.1 : 2.3; body(); loft(b, [[-L / 2, 0.4, h * 0.5, 0.95, 0.9], [-L / 2 + 0.7, 0.35, h - 0.05, 1.1, 0.98], [L / 2, 0.38, h, 1.1, 0.98]]); gl(); b.quad([1.0, h * 0.52, -L / 2 + 0.03], [-1.0, h * 0.52, -L / 2 + 0.03], [-0.92, h * 0.88, -L / 2 + 0.56], [0.92, h * 0.88, -L / 2 + 0.56]);
    for (const s of [-1, 1]) { const zz = [-L / 2 + 0.9, k === 'bus' ? L / 2 - 0.5 : -L / 2 + 2.1], a = [s * 1.075, h * 0.52, zz[s > 0 ? 1 : 0]], c = [s * 1.075, h * 0.52, zz[s > 0 ? 0 : 1]]; b.quad(a, c, [s * 1.03, h * 0.86, c[2]], [s * 1.03, h * 0.86, a[2]]); } W([-L / 2 + 1.3, L / 2 - 1.5], 0.95, 0.42, 0.28);
  } else if (k === 'tug') { body(); loft(b, [[-1.7, 0.35, 0.95, 0.85, 0.82], [1.7, 0.35, 0.95, 0.85, 0.82]]); b.box(0, 0.5, 1.5, 1.3, 0.95, 1.05); blk(); b.box(0, 0.55, 0.5, 0.5, 1.05, 1.35); W([-1.05, 1.05], 0.72, 0.38, 0.3); }
  else { // fuel bowser, box truck, fire engine
    const L = k === 'fire' ? 10.5 : 9.2; body(); loft(b, [[-L / 2, 0.55, 1.5, 1.16, 1.12], [-L / 2 + 0.35, 0.5, 2.75, 1.22, 1.08], [-L / 2 + 2.1, 0.5, 2.8, 1.22, 1.08]]); gl(); b.quad([1.05, 1.6, -L / 2 + 0.0], [-1.05, 1.6, -L / 2 + 0.0], [-0.98, 2.45, -L / 2 + 0.24], [0.98, 2.45, -L / 2 + 0.24]); blk(); b.box(0, 0.6, 1.0, L - 1.2, 0.55, 0.85);
    if (k === 'fuel') { b.use(MAT.GLOSS, 0, seed); fuselage(b, [[0, 0.75, 0.6, 1.85], [0.15, 1.12, 0.92, 1.85], [L - 2.9, 1.12, 0.92, 1.85], [L - 2.7, 0.75, 0.6, 1.85]], -L / 2 + 2.4, 12); } else { body(); b.box(0, 1.15, 2.4, L - 2.5, 0.9, k === 'fire' ? 3.0 : 3.6); b.use(MAT.STEEL, 31, seed); if (k === 'fire') { b.box(0, 0.6, 0.9, L - 3, 3.0, 3.25); } }
    W([-L / 2 + 1.25, L / 2 - 2.6, L / 2 - 1.3], 1.05, 0.52, 0.34);
  }
}
/** Steel lattice between two points: four legs with diagonal bracing. */
export function lattice(b: MeshBuf, a: number[], c: number[], w0: number, w1: number, bays: number, t = 0.18) {
  const L = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], horiz = Math.abs(L[1]) < Math.hypot(L[0], L[2]), ux = horiz ? [0, 1, 0] : [1, 0, 0], l = Math.hypot(L[0], L[1], L[2]), d = L.map((v) => v / l), vx = [d[1] * ux[2] - d[2] * ux[1], d[2] * ux[0] - d[0] * ux[2], d[0] * ux[1] - d[1] * ux[0]];
  const P = (f: number, i: number, j: number) => { const w = (w0 + (w1 - w0) * f) / 2; return [0, 1, 2].map((k) => a[k] + L[k] * f + (ux[k] * i + vx[k] * j) * w); };
  for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) b.beam(P(0, i, j), P(1, i, j), t);
  for (let k = 0; k < bays; k++) { const f = k / bays, g = (k + 1) / bays, C = [[-1, -1], [1, -1], [1, 1], [-1, 1]]; for (let q = 0; q < 4; q++) { const p = C[(q + (k & 1)) % 4], r = C[(q + 1 + (k & 1)) % 4]; b.beam(P(f, p[0], p[1]), P(g, r[0], r[1]), t * 0.6); if (k) b.beam(P(f, C[q][0], C[q][1]), P(f, C[(q + 1) % 4][0], C[(q + 1) % 4][1]), t * 0.5); } }
}
/** Coconut or royal palm. */
export function palm(b: MeshBuf, x: number, y: number, z: number, h: number, seed: number, lod = 0) {
  b.frame(x, y, z, seed * 0.37); b.use(MAT.TRUNK, 38, seed); const lean = ((seed % 7) - 3) * 0.05 * h, n = lod ? 1 : 3; for (let i = 0; i < n; i++) { const f = i / n, g = (i + 1) / n; b.beam([lean * f * f, h * f, 0], [lean * g * g, h * g, 0], 0.36 - 0.1 * f); }
  b.use(MAT.LEAF, 32 + (seed & 1), seed); const k = lod ? 6 : 11; for (let i = 0; i < k; i++) { const a = (i / k) * 2 * Math.PI + (i % 2) * 0.2, L = 2.6 + (i % 3) * 0.35, c = Math.cos(a), s = Math.sin(a), up = 0.5 - (i % 3) * 0.35, P = (r: number, w: number, dy: number) => [lean + c * r - s * w, h + dy, s * r + c * w]; b.quad(P(0.1, -0.12, 0), P(0.1, 0.12, 0), P(L * 0.55, 0.42, up + 0.35), P(L * 0.55, -0.42, up + 0.35)); b.quad(P(L * 0.55, -0.42, up + 0.35), P(L * 0.55, 0.42, up + 0.35), P(L, 0.1, up - 0.75), P(L, -0.1, up - 0.75)); }
}
