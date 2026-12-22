/** The port of Solana and the marinas: quays, container yards, cranes, moored ships, tanks and piers. */
import { SHAPES } from '../world/design';
import type { Build } from './buildings';
import { warehouse } from './buildings';
import { Dice } from './houses';
import { MAT } from './mesh';
import { boat, bulker, containerShip, crane, cruiseShip, sailboat, stack } from './ships';

type Kind = 'yard' | 'crane' | 'boxship' | 'cruise' | 'bulker' | 'terminal' | 'tanks' | 'shed' | 'pier' | 'pave';
export interface Site { kind: Kind; x: number; z: number; /** ground height, or null for the water surface */ h: number; a: number; seed: number; n?: number; w?: number; d?: number; }
const H = 2.9, sites: Site[] = [];
/** Quay lines [km]: the harbour side of the port, from west to east. */
const Q = [[[1.95, 2.52], [3.4, 2.74]], [[3.4, 2.74], [4.52, 2.70]]].map(([a, b]) => { const dx = (b[0] - a[0]) * 1000, dz = (b[1] - a[1]) * 1000, l = Math.hypot(dx, dz); return { x: a[0] * 1000, z: a[1] * 1000, ux: dx / l, uz: dz / l, l, a: Math.atan2(dz, dx) }; });
/** Position `s` along a quay, `o` towards the land. */
const on = (q: (typeof Q)[number], s: number, o: number) => ({ x: q.x + q.ux * s + q.uz * o, z: q.z + q.uz * s - q.ux * o });
{
  let n = 1; const add = (kind: Kind, p: { x: number; z: number }, a: number, o: Partial<Site> = {}) => sites.push({ kind, x: p.x, z: p.z, h: H, a, seed: n++ * 37, ...o });
  // cruise berths in the west, containers in the east
  for (const [s, k] of [[190, 1], [560, 0]] as const) { add('terminal', on(Q[0], s, 62), Q[0].a); if (k) add('cruise', on(Q[0], s, -24), Q[0].a - Math.PI / 2, { h: 0 }); }
  for (const [q, s] of [[0, 960], [1, 180], [1, 790]] as const) add('boxship', on(Q[q], s, -26), Q[q].a + (s > 500 ? Math.PI / 2 : -Math.PI / 2), { h: 0 });
  for (const [q, l] of [[0, [860, 960, 1060, 1330]], [1, [60, 150, 240, 420, 690, 780, 880, 1010]]] as const) l.forEach((s, i) => add('crane', on(Q[q], s, 6), Q[q].a + Math.PI / 2, { n: (q === 0 && i === 3) || (q === 1 && (i === 3 || i === 7)) ? 1 : 0 }));
  for (const [q, s0, s1] of [[0, 800, 1420], [1, 40, 1060]] as const) for (let s = s0; s < s1; s += 92) for (let r = 0; r < 6; r++) add('yard', on(Q[q], s + 40, 74 + r * 34 + (r > 2 ? 14 : 0)), Q[q].a + Math.PI / 2, { n: 6, w: 9 });
  for (let i = 0; i < 6; i++) add('shed', on(Q[0], 780 + i * 112, 430), Q[0].a, { w: 92, d: 52 }); for (let i = 0; i < 5; i++) add('shed', on(Q[0], 90 + i * 118, 330), Q[0].a, { w: 96, d: 60 }); for (let i = 0; i < 3; i++) add('tanks', on(Q[0], 120 + i * 130, 560), Q[0].a);
  for (let i = 0; i < 6; i++) add('pave', on(Q[0], 120 + i * 240, 330), Q[0].a, { w: 242, d: 660 }); for (let i = 0; i < 5; i++) add('pave', on(Q[1], 120 + i * 226, 320), Q[1].a, { w: 228, d: 640 });
  // marinas: finger piers with moored boats
  for (const m of SHAPES.filter((s) => s.kind === 'cut' && s.name === 'marina')) { const xs = m.pts.map((p) => p[0] * 1000), zs = m.pts.map((p) => p[1] * 1000), x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs), c = Math.max(1, Math.round((z1 - z0 - 30) / 62)); for (let i = 0; i < c; i++) add('pier', { x: x0, z: z0 + ((i + 0.5) * (z1 - z0)) / c }, Math.PI / 2, { h: 0, n: Math.floor(x1 - x0 - 34) }); }
  for (const [x, z, a, l] of [[3520, -5710, 0.4, 90], [2210, -3180, 1.6, 110], [6680, 2600, 1.55, 150], [6470, -1400, 1.45, 130], [5890, 5870, 3.1, 90]]) add('pier', { x, z }, a, { h: 0, n: l });
}
export const SITES: readonly Site[] = sites;

/** Builds one site at the origin of the current frame (ground or water level). */
export function harbour(q: Build, s: Site) {
  const { b, lod } = q, r = new Dice(s.seed, 71), f = Math.min(lod, 2);
  if (s.kind === 'crane') { crane(b, !!s.n, s.seed, f); q.solid(-15, 0, 17, 10, 0, 50); q.light(-5, 73, 0, 'beacon', 900); if (!s.n) q.light(30, 40, 0, 'flood', 9000); }
  else if (s.kind === 'boxship') { containerShip(b, s.seed, f); q.solid(0, 0, 20, 146, -2, 30); q.light(0, 59, 48, 'flood', 1500); }
  else if (s.kind === 'cruise') { cruiseShip(b, s.seed, f); q.solid(0, 0, 19, 150, -2, 48); for (let k = 0; k < 6; k++) q.light(0, 49, -80 + k * 30, 'flood', 1800); }
  else if (s.kind === 'bulker') { bulker(b, s.seed, f); q.solid(0, 0, 15, 88, -2, 14); }
  else if (s.kind === 'yard') { const t = 3 + r.int(3); stack(b, 0, 0.1, 0, s.n!, s.w!, t, s.seed, lod); q.solid(0, 0, s.w! * 1.25, s.n! * 6.3, 0, t * 2.6); if (lod === 0) { b.use(MAT.STEEL, 28, 1); if (r.chance(0.35)) { const W = s.w! * 1.25 + 3.5, T = 20, z = r.range(-20, 20); for (const x of [-W, W]) for (const e of [-6, 6]) b.beam([x, 0.2, z + e], [x, T, z + e], 0.9); for (const e of [-6, 6]) b.beam([-W, T, z + e], [W, T, z + e], 1.3); for (const x of [-W, W]) b.beam([x, T - 4, z - 6], [x, T - 4, z + 6], 0.7); } } q.light(s.w! * 1.25 + 4, 28, 0, 'flood', 9000); if (lod < 2) { b.use(MAT.STEEL, 29, 1); b.beam([s.w! * 1.25 + 4, 0, 0], [s.w! * 1.25 + 4, 28, 0], 0.5); } }
  else if (s.kind === 'terminal') { b.use(MAT.GLASS, 23, 7, 120); b.box(0, 10, 230, 34, 0, 13, false); b.use(MAT.GLOSS, 0, 7); for (let i = 0; i < 8; i++) { const x = -101 + i * 29; b.quad([x - 14.5, 13, 31], [x + 14.5, 13, 31], [x + 14.5, 19, 6], [x - 14.5, 19, 6]); b.quad([x + 14.5, 13, -10], [x - 14.5, 13, -10], [x - 14.5, 19, 6], [x + 14.5, 19, 6]); b.quad([x - 14.5, 13, -10], [x - 14.5, 13, 31], [x - 14.5, 19, 6], [x - 14.5, 19, 6]); } b.use(MAT.CONCRETE, 0, 3); for (const x of [-70, 10, 80]) { b.box(x, -28, 4, 42, 7, 10.5, true, true); b.box(x, -46, 1.2, 1.2, 0, 7, false); } q.solid(0, 10, 115, 17, 0, 18); }
  else if (s.kind === 'tanks') for (let i = 0; i < 2; i++) for (let j = 0; j < 3; j++) { const x = (i - 0.5) * 58, z = (j - 1) * 52, R = 16 + ((s.seed + i + j) % 3) * 3; b.use(MAT.METAL, 0, s.seed); b.cyl(x, z, R, R, 0, 15, lod > 1 ? 10 : 28, false); b.cyl(x, z, R, 0.1, 15, 18, lod > 1 ? 10 : 28, false); q.solid(x, z, R, R, 0, 16); }
  else if (s.kind === 'shed') { warehouse(q, s.seed, s.w!, s.d!); }
  else if (s.kind === 'pave') { if (lod > 2) return; b.use(MAT.SLAB, 2, s.seed, 10); b.flat(-s.w! / 2, -s.d! / 2, s.w! / 2, s.d! / 2, 0.06, 0, 0); if (lod === 0) { b.use(MAT.CONCRETE, 44, 1); for (const o of [2.2, 3.4]) b.flat(-s.w! / 2, s.d! / 2 - o - 0.12, s.w! / 2, s.d! / 2 - o + 0.12, 0.1); } }
  else if (s.kind === 'pier') { // main walkway along local -z with boats on both sides
    if (lod > 1) return; const L = s.n!; b.use(MAT.WOOD, 37, s.seed); b.box(0, -L / 2, 3, L, 0.7, 1.0, true, true); for (let z = 8; z < L - 6; z += lod ? 13 : 6.5) for (const e of [-1, 1]) { const k = Math.round(z / 6.5); if ((k & 1) === 0 && !lod) { b.use(MAT.WOOD, 37, k); b.box(e * 7.4, -z, 12, 0.9, 0.7, 0.95, true, true); b.use(MAT.CONCRETE, 0, 1); b.cyl(e * 13.2, -z, 0.17, 0.17, -2, 2.4, 6); } if (r.chance(0.8)) { const n0 = b.nv, len = r.range(7.5, 12.8), sail = r.chance(0.4), hd = b.heading, o = [b.ox, b.oy, b.oz]; void n0; const lx = e * (2.6 + len / 2), lz = -z - 3.2, c = Math.cos(hd), t = Math.sin(hd); b.frame(o[0] + lx * c - lz * t, 0, o[2] + lx * t + lz * c, hd + (e * Math.PI) / 2); if (sail) sailboat(b, len, r.int(255), Math.max(lod, 0), false); else boat(b, 0, 0, 0, len, r.int(255), lod); b.frame(o[0], o[1], o[2], hd); } } if (lod === 0) for (let z = 10; z < L; z += 24) q.light(0, 3.4, -z, 'lamp', 220); }
}
