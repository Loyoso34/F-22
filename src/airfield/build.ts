import type { Solid } from './solid';
import { DEG, hyp } from '../core/math';
import { hash01 } from '../world/noise';
import { MAT, MeshBuf, coarse, join } from '../city/mesh';
import type { MeshData } from '../city/mesh';
import { NAME, airliner, board, disc, ellipse, lattice, parapet, powerCart, rectPts, vehicle as machine, wheel } from '../city/parts';
import type { Vehicle } from '../city/parts';
import { LC, LM, LightList } from '../render/lights';
import type { Airfield } from '../world/design';
import { FLEET, LINE, SPOTS } from '../world/design';
import type { WorldShape } from '../world/shape';
import { Clutter, bulkhead, fixture, papi, perimeter, signs } from './detail';
import { SDF_CELL, SDF_RANGE, fieldFrame, fieldSdf } from './surface';

/** Oriented solid used for collisions: centre, half sizes, heading, height above the field. */
export interface FieldBuild { sdf: Uint8Array; parts: { x: number; z: number; m: MeshData; /** drawn within this distance */ r: number; /** and from this distance on */ r0?: number }[]; /** fence: segments as for makeWires, in clusters */ wires: { x: number; z: number; w: Float32Array }[]; decals: { x: number; z: number; m: MeshData }[]; lights: Float32Array; lx: number; lz: number; solids: Solid[]; glow: Uint8Array; }

type Ctx = { b: MeshBuf; /** simple aircraft shapes for the distant versions, and the index ranges of `b` they replace */ far: MeshBuf; skip: [number, number][]; L: LightList; S: Solid[]; M: number[]; ox: number; oz: number; y: number };
/** Vehicles one can taxi up to. */
const vehicle = (b: MeshBuf, k: Vehicle, x: number, y: number, z: number, hdg: number, col: number, seed: number) => machine(b, k, x, y, z, hdg, col, seed, true);
/** Aircraft hangar with an arched roof, sliding doors (0 closed .. 1 open), steel frames and lit interior. Doors face local +z. */
function hangar(c: Ctx, x: number, z: number, hdg: number, w: number, d: number, h: number, open: number, col = 1) {
  const { b } = c; b.frame(x - c.ox, 0, z - c.oz, hdg); const hw = w / 2, hd = d / 2, rise = h * 0.32, eave = h - rise, N = 10, arc = (i: number) => { const t = (i / N) * 2 - 1; return [t * hw, eave + rise * (1 - t * t)]; };
  b.use(MAT.CONCRETE, 2, 7); for (const s of [-1, 1]) b.box(s * (hw - 0.15), 0, 0.5, d, 0, 1.2, true);
  const lit = open > 0.2 ? 200 : 0, dark = (e: number, c2 = col, m: number = MAT.METAL) => { b.ao = 0.2; b.use(m, c2, 21, e); };
  b.use(MAT.METAL, col, 21); // side walls, inside and out
  for (const s of [-1, 1]) { const o = [s * hw, 0], i = s * (hw - 0.3); if (s > 0) { b.quad([o[0], 1.2, hd], [o[0], 1.2, -hd], [o[0], eave, -hd], [o[0], eave, hd]); dark(lit); b.quad([i, 1.2, -hd], [i, 1.2, hd], [i, eave, hd], [i, eave, -hd]); } else { b.quad([o[0], 1.2, -hd], [o[0], 1.2, hd], [o[0], eave, hd], [o[0], eave, -hd]); dark(lit); b.quad([i, 1.2, hd], [i, 1.2, -hd], [i, eave, -hd], [i, eave, hd]); } b.ao = 1; b.use(MAT.METAL, col, 21); }
  for (let i = 0; i < N; i++) { const p = arc(i), q = arc(i + 1); b.use(MAT.METAL, 2, 5); b.quad([p[0], p[1], hd + 0.6], [q[0], q[1], hd + 0.6], [q[0], q[1], -hd - 0.4], [p[0], p[1], -hd - 0.4]); dark(lit * 0.7, 0); b.quad([q[0], q[1] - 0.35, hd], [p[0], p[1] - 0.35, hd], [p[0], p[1] - 0.35, -hd], [q[0], q[1] - 0.35, -hd]); b.ao = 1; // gable ends
    b.use(MAT.METAL, col, 21); b.quad([q[0], 0, -hd], [p[0], 0, -hd], [p[0], p[1], -hd], [q[0], q[1], -hd]); dark(lit); b.quad([p[0], 0, -hd + 0.3], [q[0], 0, -hd + 0.3], [q[0], q[1], -hd + 0.3], [p[0], p[1], -hd + 0.3]); b.ao = 1; b.use(MAT.METAL, col, 21); const lintel = eave * 0.94; b.quad([p[0], lintel, hd], [q[0], lintel, hd], [q[0], q[1], hd], [p[0], p[1], hd]); }
  // sliding door leaves parked at both sides
  const leaves = 6, lw = w / leaves; for (let i = 0; i < leaves; i++) { const side = i < leaves / 2 ? -1 : 1, k = i < leaves / 2 ? i : leaves - 1 - i, home = side * (hw - lw * (k + 0.5)), parked = side * (hw - lw * 0.5 - k * lw * 0.06), px = home + (parked - home) * open; b.use(MAT.METAL, 0, 40 + i); b.box(px, hd + 0.35 + (k % 3) * 0.32, lw * 0.99, 0.26, 0.1, eave * 0.95, true); b.use(MAT.GLASS, 23, 3, 40); b.quad([px - lw * 0.36, eave * 0.70, hd + 0.50 + (k % 3) * 0.32], [px + lw * 0.36, eave * 0.70, hd + 0.50 + (k % 3) * 0.32], [px + lw * 0.36, eave * 0.86, hd + 0.50 + (k % 3) * 0.32], [px - lw * 0.36, eave * 0.86, hd + 0.50 + (k % 3) * 0.32]); }
  dark(lit, 42, MAT.SLAB); b.flat(-hw + 0.3, -hd + 0.3, hw - 0.3, hd - 0.4, 0.05); b.ao = 1; b.use(MAT.SLAB, 42, 3, lit * 0.35); b.flat(-hw + 0.3, hd - 0.4, hw - 0.3, hd + 1.8, 0.05);
  // bowstring trusses and lamps
  const fr = Math.max(3, Math.round(d / 8)); for (let k = 0; k <= fr; k++) { const zz = -hd + 0.8 + (k / fr) * (d - 1.6); b.ao = 0.3; b.use(MAT.METAL, 0, 3, lit * 0.6); for (let i = 0; i < N; i++) { const p = arc(i), q = arc(i + 1); b.beam([p[0] * 0.985, p[1] - 0.6, zz], [q[0] * 0.985, q[1] - 0.6, zz], 0.22); b.beam([p[0] * 0.985, eave - 0.5, zz], [(i % 2 ? q[0] : p[0]) * 0.985, (i % 2 ? q[1] : p[1]) - 0.6, zz], 0.12); } b.beam([-hw * 0.98, eave - 0.5, zz], [hw * 0.98, eave - 0.5, zz], 0.2); for (const s of [-1, 1]) b.beam([s * (hw - 0.5), 0, zz], [s * (hw - 0.5), eave, zz], 0.34);
    b.ao = 1; b.use(MAT.LAMP, 0, 1, open > 0.2 ? 90 : 0); for (let q = -2; q <= 2; q++) if (k < fr) b.box(q * w * 0.18, zz + d / fr / 2, 1.3, 0.4, eave - 0.75, eave - 0.6, true, true); }
  if (open > 0.3) c.M.push(x - Math.sin(hdg) * (hd + 6), z + Math.cos(hdg) * (hd + 6), 9, 0.10 * open);
  const cs = Math.cos(hdg), sn = Math.sin(hdg), solid = (lx: number, lz: number, w2: number, d2: number, y1: number, y0 = 0) => c.S.push({ x: x + lx * cs - lz * sn, z: z + lx * sn + lz * cs, hw: w2, hd: d2, hdg, y0: c.y + y0, y1: c.y + y1 });
  solid(-hw + 0.4, 0, 0.6, hd, h); solid(hw - 0.4, 0, 0.6, hd, h); solid(0, -hd + 0.3, hw, 0.5, h); solid(0, 0, hw, hd, h, eave); if (open < 0.5) solid(0, hd, hw, 0.8, h);
}
function tower(c: Ctx, x: number, z: number, h: number, civil: boolean) {
  const { b } = c; b.frame(x - c.ox, 0, z - c.oz, 0.3); const oct = (r: number) => Array.from({ length: 8 }, (_, i) => { const t = ((i + 0.5) / 8) * 2 * Math.PI; return [r * Math.cos(t), r * Math.sin(t)]; });
  b.use(MAT.CONCRETE, civil ? 0 : 6, 31); b.walls(0, 9, 18, 13, 0, 7); b.use(MAT.FLAT, 1, 3); b.flat(-9, 2.5, 9, 15.5, 7); b.use(MAT.OFFICE, civil ? 0 : 6, 31); b.box(0, 9.2, 17.4, 13.4, 3.4, 6.6, false);
  b.use(MAT.CONCRETE, 1, 12); b.prism(oct(3.9), 0, h - 7, 0, false, oct(3.4)); b.use(MAT.CONCRETE, 0, 12); b.prism(oct(3.4), h - 7, h - 4.4, 0, false, oct(6.6)); b.prism(oct(6.7), h - 4.4, h - 3.2); b.cap(oct(6.7), h - 3.2);
  b.use(MAT.GLASS, 19, 9, 18); b.prism(oct(5.4), h - 3.2, h + 0.2, 0, false, oct(6.2)); b.use(MAT.STEEL, 0, 2); const A = oct(5.42), B = oct(6.24); for (let i = 0; i < 8; i++) b.beam([A[i][0], h - 3.2, A[i][1]], [B[i][0], h + 0.2, B[i][1]], 0.16); b.use(MAT.CONCRETE, 0, 12); b.prism(oct(6.9), h + 0.2, h + 0.9); b.cap(oct(6.9), h + 0.9); b.cap(oct(6.9), h + 0.2, false);
  b.use(MAT.STEEL, 0, 2); for (let i = 0; i < 8; i++) { const p = oct(6.5), q = p[(i + 1) % 8]; b.beam([p[i][0], h - 2.2, p[i][1]], [q[0], h - 2.2, q[1]], 0.06); b.beam([p[i][0], h - 3.2, p[i][1]], [p[i][0], h - 2.2, p[i][1]], 0.06); } b.cyl(0, 0, 0.12, 0.05, h + 0.9, h + 8, 6); b.cyl(2, 1, 0.9, 0.7, h + 0.9, h + 2.6, 10); b.use(MAT.GLOSS, 0, 2); b.beam([-1.8, h + 2.2, -1.2], [1.8, h + 2.2, -1.2], 0.35, 1.1);
  c.L.add(x, c.y + h + 8.1, z, LC.red, 60, { mode: LM.RED_BLINK }); c.L.add(x, c.y + h + 3, z, civil ? LC.green : LC.white, 9000, { mode: LM.STROBE, phase: 0.3 });
  c.S.push({ x, z, hw: 4, hd: 4, hdg: 0.3, y0: c.y, y1: c.y + h + 1 }, { x: x - 2.7, z: z + 8.6, hw: 9, hd: 7, hdg: 0.3, y0: c.y, y1: c.y + 7 });
}
/** Hardened aircraft shelter: earth-toned concrete arch with a recessed door. Opens towards local +z. */
function shelter(c: Ctx, x: number, z: number, hdg: number) {
  const { b } = c; b.frame(x - c.ox, 0, z - c.oz, hdg); const N = 12, W = 13.5, H = 9, D = 38, A = (i: number, k: number) => { const t = Math.PI * (i / N); return [-Math.cos(t) * W * k, Math.sin(t) ** 0.8 * H * k]; };
  for (let i = 0; i < N; i++) { const p = A(i, 1), q = A(i + 1, 1), r = A(i, 0.84), s = A(i + 1, 0.84); b.use(MAT.CONCRETE, 47, 9); b.quad([p[0], p[1], D / 2], [q[0], q[1], D / 2], [q[0], q[1], -D / 2], [p[0], p[1], -D / 2]); b.use(MAT.CONCRETE, 2, 9); b.quad([r[0], r[1], D / 2], [s[0], s[1], D / 2], [q[0], q[1], D / 2], [p[0], p[1], D / 2]); b.quad([s[0], s[1], D / 2], [r[0], r[1], D / 2], [r[0], r[1], D / 2 - 5], [s[0], s[1], D / 2 - 5]); b.quad([q[0], 0, -D / 2], [p[0], 0, -D / 2], [p[0], p[1], -D / 2], [q[0], q[1], -D / 2]); }
  b.use(MAT.METAL, 3, 9); for (let i = 0; i < N; i++) { const r = A(i, 0.84), s = A(i + 1, 0.84); b.quad([r[0], 0, D / 2 - 4.5], [s[0], 0, D / 2 - 4.5], [s[0], s[1], D / 2 - 4.5], [r[0], r[1], D / 2 - 4.5]); } b.use(MAT.CONCRETE, 2, 1); b.box(-W - 1.2, D / 2 - 3, 2.2, 9, 0, 4); b.box(W + 1.2, D / 2 - 3, 2.2, 9, 0, 4);
  c.S.push({ x, z, hw: W, hd: D / 2, hdg, y0: c.y, y1: c.y + H });
}
function block(c: Ctx, x: number, z: number, hdg: number, w: number, d: number, floors: number, mat: number, col: number, seed: number) {
  const { b } = c, fh = 3.6, h = floors * fh; b.frame(x - c.ox, 0, z - c.oz, hdg); b.use(mat, col, seed); b.walls(0, 0, w, d, 0, h); b.use(MAT.CONCRETE, 1, seed); parapet(b, rectPts(0, 0, w + 0.3, d + 0.3), h, h + 0.9); b.use(MAT.FLAT, 0, seed); b.flat(-w / 2, -d / 2, w / 2, d / 2, h + 0.35); b.use(MAT.STEEL, 31, seed);
  const n = 2 + (seed % 3); for (let i = 0; i < n; i++) { const px = ((i + 0.5) / n - 0.5) * w * 0.7, pz = ((seed * 7 + i * 13) % 10) / 10 - 0.5; b.box(px, pz * d * 0.5, 3.2, 2.2, h + 0.35, h + 2.1); b.cyl(px, pz * d * 0.5, 0.7, 0.7, h + 2.1, h + 2.35, 10); }
  c.S.push({ x, z, hw: w / 2, hd: d / 2, hdg, y0: c.y, y1: c.y + h + 1 });
}
/** Parked airliner or tanker, near and far version at once. Position relative to the cluster. */
function plane(c: Ctx, x: number, z: number, hdg: number, k: number, livery: number, lod: number, tanker = false) { const i = c.b.ni; airliner(c.b, x, 0.02, z, hdg, k, livery, lod, tanker); c.skip.push([i, c.b.ni]); airliner(c.far, x, 0.02, z, hdg, k, livery, 2, tanker); }
const floodMast = (c: Ctx, x: number, z: number, h = 24, hdg = 0) => { const { b } = c; b.frame(x - c.ox, 0, z - c.oz, hdg); b.use(MAT.STEEL, 31, 3); b.cyl(0, 0, 0.32, 0.16, 0, h, 8); b.box(0, 0, 3.6, 0.5, h, h + 0.5); b.use(MAT.LAMP, 0, 3, 60); for (let i = -1; i <= 1; i++) b.quad([i * 1.2 - 0.5, h + 0.05, 0.28], [i * 1.2 + 0.5, h + 0.05, 0.28], [i * 1.2 + 0.5, h + 0.45, 0.28], [i * 1.2 - 0.5, h + 0.45, 0.28]); c.L.add(x, c.y + h + 0.2, z, LC.cool, 1500); c.M.push(x + Math.sin(-hdg) * 14, z + Math.cos(hdg) * 14, h, 1); };

/** Build all geometry and lights for one airfield. */
export function buildField(a: Airfield, shape: WorldShape): FieldBuild {
  const sdf = fieldSdf(a), fr = fieldFrame(a), cxz = a.runways[0], lx = Math.round(cxz.x * 1000), lz = Math.round(cxz.z * 1000), L = new LightList(), S: Solid[] = [], M: number[] = [], parts: FieldBuild['parts'] = [], decals: FieldBuild['decals'] = [], y = a.elev;
  const D = (x: number, z: number) => { const i = Math.round((x - fr.x0) / SDF_CELL - 0.5), j = Math.round((z - fr.z0) / SDF_CELL - 0.5); return i < 0 || j < 0 || i >= fr.nx || j >= fr.nz ? -99 : ((sdf[(j * fr.nx + i) * 2] - 127.5) / 127.5) * SDF_RANGE; };
  const cluster = (x: number, z: number, f: (c: Ctx) => void) => { const b = new MeshBuf(1), fb = new MeshBuf(1), skip: [number, number][] = []; f({ b, far: fb, skip, L, S, M, ox: x, oz: z, y }); if (b.empty) return;
    // from afar without the details that would be smaller than a pixel
    const m = b.done(), body = fb.empty ? null : fb.done(), thin = (area: number) => { const q = coarse(m, area, 1, skip); return body ? join(q, body) : q; }, mid = thin(24), far = thin(150); parts.push({ x, z, m, r: 2200 }); if (mid.tris) parts.push({ x, z, m: mid, r0: 2200, r: 5500 }); if (far.tris) parts.push({ x, z, m: far, r0: 5500, r: 14000 }); };
  const cl = new Clutter(); lighting(a, L, D, cl); lines(a, decals, D); signs(a, cl, D); perimeter(a, cl, shape, D);
  if (a.id === 'halcyon') { base(cluster); bulkhead(cl, shape, 'ramp', a.elev); } else if (a.id === 'solana') airport(a, cluster, decals); else lake(a, cluster);
  const ld = L.done(); for (let i = 0; i < ld.length; i += 12) { ld[i] -= lx; ld[i + 2] -= lz; }
  parts.push(...cl.done()); return { sdf, parts, decals, wires: clusters(cl.wires, a.elev), lights: ld, lx, lz, solids: S, glow: glowMap(fr, M) };
}
/** Sort fence segments into 1 km squares, relative to their centres. */
function clusters(w: number[], y: number) { const m = new Map<string, { x: number; z: number; w: number[] }>(); for (let i = 0; i < w.length; i += 8) { const x = Math.round(w[i] / 1000) * 1000, z = Math.round(w[i + 2] / 1000) * 1000, k = x + ' ' + z; let c = m.get(k); if (!c) m.set(k, (c = { x, z, w: [] })); c.w.push(w[i] - x, w[i + 1] - y, w[i + 2] - z, w[i + 3] - x, w[i + 4] - y, w[i + 5] - z, w[i + 6], w[i + 7]); } return [...m.values()].map((c) => ({ x: c.x, z: c.z, w: new Float32Array(c.w) })); }
export const GLOW_CELL = 16, GLOW_MAX = 64;
/** Illuminance on the ground from flood masts and open hangars, in lux, square-root coded. */
function glowMap(f: ReturnType<typeof fieldFrame>, M: number[]) {
  const w = Math.ceil((f.nx * SDF_CELL) / GLOW_CELL), h = Math.ceil((f.nz * SDF_CELL) / GLOW_CELL), a = new Float32Array(w * h), o = new Uint8Array(w * h);
  for (let m = 0; m < M.length; m += 4) { const H = M[m + 2], R = 260, i0 = Math.max(0, Math.floor((M[m] - R - f.x0) / GLOW_CELL)), i1 = Math.min(w - 1, Math.ceil((M[m] + R - f.x0) / GLOW_CELL)), j0 = Math.max(0, Math.floor((M[m + 1] - R - f.z0) / GLOW_CELL)), j1 = Math.min(h - 1, Math.ceil((M[m + 1] + R - f.z0) / GLOW_CELL)); for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const dx = f.x0 + (i + 0.5) * GLOW_CELL - M[m], dz = f.z0 + (j + 0.5) * GLOW_CELL - M[m + 1], r2 = dx * dx + dz * dz; a[j * w + i] += (M[m + 3] * 46000 * H) / Math.pow(r2 + H * H, 1.5) * Math.max(0, 1 - r2 / (R * R)); } }
  for (let i = 0; i < a.length; i++) o[i] = Math.min(255, Math.sqrt(a[i] / GLOW_MAX) * 255); return o;
}

function lighting(a: Airfield, L: LightList, D: (x: number, z: number) => number, c: Clutter) {
  const y = a.elev + 0.35;
  for (const r of a.runways) {
    const t = r.hdg * DEG, ux = Math.sin(t), uz = -Math.cos(t), hl = r.len / 2, hw = r.wid / 2 + 1.6, cx = r.x * 1000, cz = r.z * 1000, at = (al: number, ac: number, o: Parameters<LightList['add']>[5] & { h?: number }, col: readonly [number, number, number], cd: number) => L.add(cx + ux * al - uz * ac, y + (o?.h ?? 0), cz + uz * al + ux * ac, col, cd, o);
    for (let s = -hl; s <= hl + 1; s += 60) for (const sd of [-hw, hw]) { fixture(c, cx + ux * s - uz * sd, cz + uz * s + ux * sd, 0.36, 'white'); at(s, sd, { hdg: t, beam: 0.9, elev: 0.05 }, hl - s < 610 ? LC.amber : LC.white, 900); at(s, sd, { hdg: t + Math.PI, beam: 0.9, elev: 0.05 }, s + hl < 610 ? LC.amber : LC.white, 900); }
    for (const e of [-1, 1]) {
      const h = e < 0 ? t + Math.PI : t;                   // direction the light shines: outwards from this end
      for (let i = -10; i <= 10; i++) { at(e * (hl + 2), (i / 10) * hw, { hdg: h, beam: 0.6, elev: 0.06 }, LC.green, 420); at(e * (hl + 2), (i / 10) * hw, { hdg: h + Math.PI, beam: 0.5, elev: 0.04 }, LC.red, 160); }
      for (let s = 15; s < 2 * hl; s += 30) at(e * (hl - s), 0, { hdg: h, beam: 0.3, elev: 0.04, h: -0.3 }, 2 * hl - s < 300 || (2 * hl - s < 900 && Math.floor(s / 30) & 1) ? LC.red : LC.white, 150);
      for (let s = 30; s <= 900; s += 30) for (const sd of [-1, 1]) for (let q = 0; q < 3; q++) at(e * (hl - s), sd * (9 + q * 1.5), { hdg: h, beam: 0.35, elev: 0.05, h: -0.3 }, LC.white, 110);
      if (a.id === 'mirage') continue;
      for (let s = 30; s <= 720; s += 30) { const n = s === 300 ? 10 : 2; for (let q = -n; q <= n; q++) { const ac = q * (s === 300 ? 1.5 : 1.05); fixture(c, cx + ux * e * (hl + s) - uz * ac, cz + uz * e * (hl + s) + ux * ac, 0.62 + s * 0.004, 'bar'); at(e * (hl + s + 0.16), q * (s === 300 ? 1.5 : 1.05), { hdg: h, beam: 0.45, elev: 0.07, h: 0.3 + s * 0.004 }, LC.white, 900); } if (s > 300) at(e * (hl + s), 0, { hdg: h, beam: 0.6, elev: 0.08, mode: LM.SEQUENCE, phase: 1 - (s - 300) / 420 * 0.45, h: 1 + s * 0.004 }, LC.cool, 9000); if (s < 300) for (const sd of [-1, 1]) for (let q = 0; q < 3; q++) at(e * (hl + s), sd * (9 + q * 1.5), { hdg: h, beam: 0.45, elev: 0.06 }, LC.red, 420); }
      let near = 310; for (const free = (s: number) => [0, 1, 2, 3].every((q) => { const al = e * (hl - s), ac = e * (r.wid / 2 + 15 + q * 9); return D(cx + ux * al - uz * ac, cz + uz * al + ux * ac) < -4; }); !free(near) && near < 420; ) near += 10;        // beside the aiming point, or as close to it as taxiways allow
      for (let q = 0; q < 4; q++) { const al = e * (hl - near), ac = e * (r.wid / 2 + 15 + q * 9); papi(c, cx + ux * al - uz * ac, cz + uz * al + ux * ac, h); at(al, ac, { hdg: h, beam: 0.35, elev: (3.5 - q / 3) * DEG, mode: LM.PAPI, h: 0.15 }, LC.white, 5200); }        // left of the runway as the pilot sees it; the unit nearest to it is set steepest
    }
  }
  const seen = new Set<number>();
  for (const t of a.taxiways) for (let i = 1; i < t.pts.length; i++) { const p = t.pts[i - 1], q = t.pts[i], dx = (q[0] - p[0]) * 1000, dz = (q[1] - p[1]) * 1000, l = hyp(dx, dz), ux = dx / l, uz = dz / l; for (let s = 10; s < l; s += 36) for (const sd of [-1, 1]) { const w = t.w / 2 + 4.2, x = p[0] * 1000 + ux * s - uz * w * sd, z = p[1] * 1000 + uz * s + ux * w * sd, d = D(x, z), k = Math.round(x / 12) * 100003 + Math.round(z / 12); if (Math.abs(d) < 4 && !seen.has(k)) { seen.add(k); fixture(c, x, z, 0.34, 'blue'); L.add(x, y, z, LC.blue, 26); } } }
}
/** Yellow taxi lines, hold-short bars and service-road edges as line decals. */
function lines(a: Airfield, out: FieldBuild['decals'], D: (x: number, z: number) => number) {
  const ox = Math.round(a.runways[0].x * 1000), oz = Math.round(a.runways[0].z * 1000), b = new MeshBuf(8), onRunway = (x: number, z: number, m: number) => a.runways.some((r) => { const t = r.hdg * DEG, dx = x - r.x * 1000, dz = z - r.z * 1000; return Math.abs(dx * Math.sin(t) - dz * Math.cos(t)) < r.len / 2 + 5 && Math.abs(dx * Math.cos(t) + dz * Math.sin(t)) < r.wid / 2 + m; });
  const line = (p: number[], q: number[], w: number, col: number, dash = 0) => decalLine(b, [p[0] - ox, p[1] - oz], [q[0] - ox, q[1] - oz], w, col, dash);
  for (const t of a.taxiways) {
    const P = t.pts.map((p) => [p[0] * 1000, p[1] * 1000]); for (let i = 1; i < P.length; i++) line(P[i - 1], P[i], 0.22, 28);
    // curved leads where a stub meets a crossing line
    for (const [e, o] of [[P[0], P[1]], [P[P.length - 1], P[P.length - 2]]]) { const l = hyp(o[0] - e[0], o[1] - e[1]), u = [(o[0] - e[0]) / l, (o[1] - e[1]) / l], R = Math.min(34, l * 0.45); for (const s of [-1, 1]) { let last: number[] | null = null; for (let k = 0; k <= 8; k++) { const th = (k / 8) * Math.PI * 0.5, x = e[0] + u[0] * R * (1 - Math.sin(th)) - u[1] * s * R * (1 - Math.cos(th)), z = e[1] + u[1] * R * (1 - Math.sin(th)) + u[0] * s * R * (1 - Math.cos(th)); if (last && D(x, z) > 2) line(last, [x, z], 0.22, 28); last = [x, z]; } } }
    // hold-short markings 75 m from the runway centre line
    for (let i = 1; i < P.length; i++) { const l = hyp(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]), u = [(P[i][0] - P[i - 1][0]) / l, (P[i][1] - P[i - 1][1]) / l]; let was = onRunway(P[i - 1][0], P[i - 1][1], 52); for (let s = 0; s <= l; s += 1) { const x = P[i - 1][0] + u[0] * s, z = P[i - 1][1] + u[1] * s, now = onRunway(x, z, 52); if (now !== was) { const sg = now ? -1 : 1, hw = t.w / 2; for (let k = 0; k < 4; k++) { const o = sg * (k * 0.62); line([x + u[0] * o - u[1] * hw, z + u[1] * o + u[0] * hw], [x + u[0] * o + u[1] * hw, z + u[1] * o - u[0] * hw], 0.32, 28, k < 2 ? 18 : 0); } was = now; } } }
  }
  if (a.id === 'halcyon') { // parking place on the bay ramp: black-edged lead-in line from the hangar door and a stop bar at the nose wheel
    const s = SPOTS.stage, x = s.x * 1000, z = s.z * 1000; for (const [w, c] of [[0.34, 30], [0.17, 28]]) { line([x - 62, z], [x + 52, z], w, c); line([x + 4.78, z - 1], [x + 4.78, z + 1], w, c); }
    // flight line: a taxi lane in front of the stands, a curved lead to each, a stop bar and white limits between them
    const lane = LINE.z + 58, end = LINE.x + (LINE.n - 1) * LINE.pitch, R = 26, turn = (cx: number, cz: number, a0: number, w: number, c: number) => { for (let k = 0; k < 10; k++) { const a = a0 + (k / 10) * Math.PI * 0.5, e = a + Math.PI * 0.05; line([cx + Math.cos(a) * R, cz + Math.sin(a) * R], [cx + Math.cos(e) * R, cz + Math.sin(e) * R], w, c); } };
    for (const [w, c] of [[0.34, 30], [0.17, 28]]) { line([11450, -12250], [11450, lane - R], w, c); turn(11450 + R, lane - R, Math.PI * 0.5, w, c); line([11450 + R, lane], [end - R, lane], w, c); for (let i = 0; i < LINE.n; i++) { const sx = LINE.x + i * LINE.pitch, stop = LINE.z + 4.78 - (i >= LINE.shade ? 4 : 0); line([sx, stop], [sx, lane - R], w, c); turn(sx - R, lane - R, 0, w, c); line([sx - 1, stop], [sx + 1, stop], w, c); } }
    for (let i = 0; i <= LINE.n; i++) { const sx = LINE.x + (i - 0.5) * LINE.pitch; line([sx, LINE.z - 16], [sx, LINE.z + 16], 0.15, 0); } line([LINE.x - LINE.pitch / 2, LINE.z + 16], [end + LINE.pitch / 2, LINE.z + 16], 0.2, 24, 12);
  }
  if (!b.empty) out.push({ x: ox, z: oz, m: b.done() });
}
/** Rubber wheel chock with its ridge along local x. */
function chock(b: MeshBuf, x: number, z: number, w = 0.5, d = 0.2, h = 0.15) {
  const l = x - w / 2, r = x + w / 2, f = z + d / 2, k = z - d / 2; b.use(MAT.CONCRETE, 28, 3); b.quad([l, 0.02, f], [r, 0.02, f], [r, h, z], [l, h, z]); b.quad([r, 0.02, k], [l, 0.02, k], [l, h, z], [r, h, z]); b.quad([r, 0.02, f], [r, 0.02, k], [r, h, z], [r, h, z]); b.quad([l, 0.02, k], [l, 0.02, f], [l, h, z], [l, h, z]);
}
/** Wheeled flight-line fire extinguisher. */
function fireBottle(b: MeshBuf) {
  b.use(MAT.GLOSS, 24, 5); b.cyl(0, 0, 0.27, 0.27, 0.34, 1.12, 18); b.cyl(0, 0, 0.27, 0.10, 1.12, 1.27, 18); b.cyl(0, 0, 0.18, 0.27, 0.27, 0.34, 18, false); b.use(MAT.STEEL, 31, 5); b.cyl(0, 0, 0.05, 0.05, 1.27, 1.40, 8); b.box(0, 0.02, 0.22, 0.10, 1.34, 1.40, true, true);
  b.use(MAT.STEEL, 30, 5); for (const s of [-1, 1]) { b.beam([s * 0.29, 0.22, 0.10], [s * 0.29, 1.22, 0.40], 0.035); b.beam([s * 0.29, 0.22, 0.10], [s * 0.29, 0.06, -0.42], 0.035); b.use(MAT.CONCRETE, 30, 5); wheel(b, s * 0.36, 0.22, 0.10, 0.2, 0.09, 16); b.use(MAT.STEEL, 31, 5); disc(b, s * 0.422, 0.22, 0.10, 0.1, s, 10); b.use(MAT.STEEL, 30, 5); }
  b.beam([-0.29, 1.22, 0.40], [0.29, 1.22, 0.40], 0.035); b.beam([-0.29, 0.06, -0.42], [0.29, 0.06, -0.42], 0.035); b.use(MAT.CONCRETE, 30, 5); for (let i = 0; i < 12; i++) { const A = (k: number) => { const t = (k / 12) * 2 * Math.PI; return [Math.cos(t) * 0.17, 0.78 + Math.sin(t) * 0.17, -0.31]; }; b.beam(A(i), A(i + 1), 0.045); }
}
/** A painted line of constant width; the material widens it to at least a pixel. Coordinates relative to the buffer origin. */
export function decalLine(b: MeshBuf, p: number[], q: number[], w: number, col: number, dash = 0, y = 0) {
  const l = hyp(q[0] - p[0], q[1] - p[1]) || 1, nx = -(q[1] - p[1]) / l, nz = (q[0] - p[0]) / l; b.frame(0, 0, 0, 0); b.use(0, col, 0, dash); const k = b.nv;
  b.v(p[0], y, p[1], nx, 0, nz, w * 10, 0); b.v(q[0], y, q[1], nx, 0, nz, w * 10, l); b.v(q[0], y, q[1], -nx, 0, -nz, w * 10, l); b.v(p[0], y, p[1], -nx, 0, -nz, w * 10, 0); b.tri(k, k + 1, k + 2); b.tri(k, k + 2, k + 3);
}

// ---------------------------------------------------------------- Cape Halcyon Air Force Base
function base(cl: (x: number, z: number, f: (c: Ctx) => void) => void) {
  // bay-side ramp with two sheltered hangars: the menu scene
  cl(11300, -11900, (c) => {
    hangar(c, 11020, -12330, 0, 46, 38, 14.5, 1, 6); hangar(c, 11094, -12330, 0, 46, 38, 14.5, 0.35, 6); hangar(c, 10946, -12330, 0, 46, 38, 14.5, 0, 6);
    block(c, 11235, -12322, 0, 40, 15, 2, MAT.OFFICE, 6, 12); vehicle(c.b, 'fuel', 11110 - c.ox, 0.02, -12262 - c.oz, 1.2, 47, 3); vehicle(c.b, 'pickup', 11128 - c.ox, 0.02, -12276 - c.oz, -0.4, 0, 4); vehicle(c.b, 'tug', 11052 - c.ox, 0.02, -12268 - c.oz, 2.4, 28, 5);
    for (const x of [10780, 10960, 11200, 11420]) floodMast(c, x, -12308, 20, 0);
  });
  // flight line: open stands, then a row of sunshades; carts, extinguishers and chocks at every place
  cl(LINE.x + 110, LINE.z, (c) => {
    const { b } = c, X = (i: number) => LINE.x + i * LINE.pitch - c.ox, Z = LINE.z - c.oz, x0 = X(LINE.shade) - LINE.pitch / 2, x1 = X(LINE.n - 1) + LINE.pitch / 2, zn = Z - 17, zs = Z + 10, H = (z: number) => 6.9 + ((z - zn) / (zs - zn)) * 1.5; b.frame(0, 0, 0, 0);
    // roof of profiled sheet with a deep front edge, light on top and shaded below
    b.use(MAT.METAL, 2, 11); b.quad([x0, H(zs), zs], [x1, H(zs), zs], [x1, H(zn), zn], [x0, H(zn), zn]); b.ao = 0.42; b.use(MAT.METAL, 1, 11); b.quad([x0, H(zn) - 0.16, zn], [x1, H(zn) - 0.16, zn], [x1, H(zs) - 0.16, zs], [x0, H(zs) - 0.16, zs]); b.ao = 1; b.use(MAT.FLAT, 2, 4); for (const [z, h] of [[zs, 0.75], [zn, 0.5]]) b.box((x0 + x1) / 2, z, x1 - x0 + 0.3, 0.22, H(z) - h, H(z) + 0.1, true, true); for (const x of [x0, x1]) { const s = x === x0 ? -1 : 1, p = [x + s * 0.12, H(zs) + 0.1, zs], q = [x + s * 0.12, H(zn) + 0.1, zn], r = [q[0], q[1] - 0.6, q[2]], t = [p[0], p[1] - 0.85, p[2]]; if (s > 0) b.quad(t, r, q, p); else b.quad(r, t, p, q); }
    for (let i = LINE.shade; i <= LINE.n; i++) { const x = X(i) - LINE.pitch / 2; b.use(MAT.STEEL, 0, i); for (const z of [zn + 0.8, (zn + zs) / 2, zs - 0.8]) { b.beam([x, 0, z], [x, H(z) - 0.2, z], 0.32); b.use(MAT.CONCRETE, 1, i); b.box(x, z, 0.8, 0.8, 0, 0.35, true); b.use(MAT.STEEL, 0, i); } b.beam([x, H(zn) - 0.75, zn + 0.4], [x, H(zs) - 0.95, zs - 0.4], 0.18); for (let k = 0; k < 9; k++) { const a = zn + 0.4 + ((zs - zn - 0.8) * k) / 9, e = a + (zs - zn - 0.8) / 9; b.beam([x, H(a) - (k % 2 ? 0.8 : 0.22), a], [x, H(e) - (k % 2 ? 0.22 : 0.8), e], 0.09); } c.S.push({ x: x + c.ox, z: c.oz + (zn + zs) / 2, hw: 0.3, hd: (zs - zn) / 2, hdg: 0, y0: c.y, y1: c.y + 7 }); }
    b.ao = 0.4; b.use(MAT.STEEL, 1, 5); for (let k = 0; k <= 6; k++) { const z = zn + ((zs - zn) * k) / 6; b.beam([x0, H(z) - 0.26, z], [x1, H(z) - 0.26, z], 0.14, 0.2); } b.ao = 1; b.use(MAT.LAMP, 0, 1, 70); for (let i = LINE.shade; i < LINE.n; i++) for (const z of [Z - 9, Z + 4]) b.box(X(i), z, 1.5, 0.35, H(z) - 0.5, H(z) - 0.36, true, true);
    c.S.push({ x: (x0 + x1) / 2 + c.ox, z: (zn + zs) / 2 + c.oz, hw: (x1 - x0) / 2, hd: (zs - zn) / 2, hdg: 0, y0: c.y + 6.4, y1: c.y + 8.6 });
    for (let i = 0; i < LINE.n; i++) {
      const x = X(i), z = Z - (i >= LINE.shade ? 4 : 0), h = 9 + ((i * 5) % 3); b.frame(x + 9.4, 0, z - 3.5 + (i % 2), 0.2 * (i % 3)); fireBottle(b); b.frame(0, 0, 0, 0);
      if (i !== 2) vehicle(b, i % 3 === 0 ? 'tug' : 'pickup', x - h, 0.02, z - 12.5, i % 2 ? 1.5 : 1.8, i % 3 === 0 ? 28 : 0, i + 3);
      for (const s of [-1.615, 1.615]) for (const e of [-0.37, 0.37]) if (i !== 2) { b.frame(x, 0, z, 0); chock(b, s, -1.27 + e); }
      // power cart beside the nose, its cable plugged in under the fuselage
      powerCart(b, x - 5.4, 0, z + 5.2, 1.9 + (i % 3) * 0.12, i % 2 ? 28 : 47, i, 4.2);
    }
    for (const x of [11564, 11660, 11756]) floodMast(c, x, LINE.z - 34, 18, 0);
    block(c, LINE.x + LINE.n * LINE.pitch + 26, LINE.z - 8, 0, 34, 16, 2, MAT.STUCCO, 6, 61);
  });
  // two tankers on the open ramp, with a fuel lorry and a crew car
  cl(11740, -11850, (c) => { for (const [x, z, h] of [[11690, -11868, -60], [11806, -11846, -60]]) { const t = h * DEG; plane(c, x - c.ox, z - c.oz, t, 1.3, 29, 0, true); c.S.push({ x, z, hw: 3, hd: 24, hdg: t, y0: c.y, y1: c.y + 8 }, { x, z, hw: 21, hd: 6, hdg: t, y0: c.y + 2.5, y1: c.y + 6 }); } vehicle(c.b, 'fuel', 11664 - c.ox, 0.02, -11838 - c.oz, 1.1, 47, 3); vehicle(c.b, 'pickup', 11742 - c.ox, 0.02, -11884 - c.oz, 2.2, 0, 8); vehicle(c.b, 'van', 11752 - c.ox, 0.02, -11880 - c.oz, 2.0, 0, 9); });
  // aircraft standing on the base are solid: fuselage, wings, tail
  cl(11600, -12100, (c) => { for (const p of FLEET) { const h = p.hdg * DEG, at = (aft: number, hw: number, hd: number, y0: number, y1: number) => c.S.push({ x: p.x - Math.sin(h) * aft, z: p.z + Math.cos(h) * aft, hw, hd, hdg: h, y0: c.y + y0, y1: c.y + y1 }); at(-1, 1.7, 9.4, 0, 3.3); at(1.2, 6.6, 2.6, 1.4, 2.6); at(6, 3.6, 2.2, 1.4, 5); } });
  // the hangar by the water: background of the menu
  cl(10440, -11200, (c) => {
    const H = SPOTS.hangar, h = (H.hdg - 180) * DEG, x = H.x * 1000 - Math.sin(H.hdg * DEG) * 19.5, z = H.z * 1000 + Math.cos(H.hdg * DEG) * 19.5, at = (r: number, f: number): [number, number] => [H.x * 1000 + Math.cos(h) * r - Math.sin(h) * f - c.ox, H.z * 1000 + Math.sin(h) * r + Math.cos(h) * f - c.oz]; hangar(c, x, z, h, 46, 38, 14.5, 1, 6);
    const v = (k: Vehicle, r: number, f: number, a: number, col: number, s: number) => { const p = at(r, f); vehicle(c.b, k, p[0], 0.05, p[1], h + a, col, s); }; v('tug', -12, -9, 0.3, 28, 3); v('pickup', 15.5, -13, 2.9, 0, 4); v('fuel', 31, -4, 0.1, 47, 6);
    // benches, tool chests and work stands along the walls
    c.b.frame(x - c.ox, 0, z - c.oz, h); for (let i = 0; i < 7; i++) for (const s of [-1, 1]) { c.b.use(MAT.GLOSS, [24, 29, 24, 25, 29, 24, 31][(i + (s > 0 ? 2 : 0)) % 7], i); c.b.box(s * 20.8, -15 + i * 4.3, 1.0, 1.5 + (i % 3) * 0.5, 0.12, 0.95 + ((i * 5) % 3) * 0.22, true); }
    c.b.use(MAT.STEEL, 28, 2); for (const [q, w] of [[-9, 5], [7, 9]]) { for (const e of [-1.2, 1.2]) for (const f of [-0.9, 0.9]) c.b.beam([q + e, 0, w + f - 14], [q + e, 2.6, w + f - 14], 0.07); c.b.box(q, w - 14, 2.6, 2.0, 2.55, 2.65, true, true); for (let i = 0; i < 8; i++) c.b.beam([q - 1.2 - (7 - i) * 0.22, 0.3 + i * 0.31, w - 14.8], [q - 1.2 - (7 - i) * 0.22, 0.3 + i * 0.31, w - 13.2], 0.05, 0.2); }
    floodMast(c, 10600, -11075, 20, Math.PI * 0.75); floodMast(c, 10498, -11296, 20, -0.5);
  });
  // equipment around the parking place of the menu, in the axes of an aircraft standing there
  cl(10528, -11195, (c) => {
    const s = SPOTS.stage, f = (r = 0, aft = 0, t = 0) => { const h = s.hdg * DEG; c.b.frame(s.x * 1000 - c.ox + Math.cos(h) * r - Math.sin(h) * aft, 0, s.z * 1000 - c.oz + Math.sin(h) * r + Math.cos(h) * aft, h + t); }; f(); for (const x of [-1.615, 1.615]) { for (const e of [-0.37, 0.37]) chock(c.b, x, 1.27 + e); c.b.use(MAT.STEEL, 27, 3); c.b.beam([x + 0.29, 0.05, 0.9], [x + 0.29, 0.05, 1.64], 0.018); }
    f(19, 71, 0.9); fireBottle(c.b); f(21, 71.4, 1.4); fireBottle(c.b);
  });
  // flight line
  for (let i = 0; i < 6; i++) cl(13050 + i * 340, -13750, (c) => { const x = 13060 + i * 330; if (Math.abs(x - 13900) > 90) { hangar(c, x, -13790, Math.PI, 70, 58, 19, i % 3 === 0 ? 0.8 : i % 3 === 1 ? 0 : 0.45, i % 2 ? 6 : 4); block(c, x + 62, -13792, 0, 26, 44, 3, MAT.OFFICE, 4, 30 + i); } floodMast(c, x - 60, -13852, 26, Math.PI); floodMast(c, x + 100, -13852, 26, Math.PI); vehicle(c.b, i % 2 ? 'van' : 'fuel', x + 40 - c.ox, 0.02, -13850 - c.oz, 1.57, i % 2 ? 0 : 47, i); });
  cl(13900, -13620, (c) => { tower(c, 13900, -13620, 42, false); block(c, 13960, -13600, 0, 48, 18, 3, MAT.OFFICE, 4, 55); block(c, 13830, -13590, 0, 36, 26, 1, MAT.STUCCO, 6, 56); vehicle(c.b, 'fire', 13815 - c.ox, 0.02, -13560 - c.oz, Math.PI, 24, 1); vehicle(c.b, 'fire', 13830 - c.ox, 0.02, -13560 - c.oz, Math.PI, 24, 2); });
  // dispersed hardened shelters beside the parallel taxiway
  for (let k = 0; k < 2; k++) cl(15150 + k * 420, -13950, (c) => { for (let i = 0; i < 4; i++) shelter(c, 14990 + k * 420 + i * 92, -13990 + (i % 2) * 24, Math.PI + (i % 2 ? 0.25 : -0.18)); });
  // support area: barracks, stores, fuel farm, radar
  cl(12500, -13400, (c) => { for (let i = 0; i < 7; i++) block(c, 12250 + i * 78, -13350 + (i % 2) * 70, 0, 58, 16, 3, MAT.STUCCO, 6, 70 + i); for (let i = 0; i < 4; i++) { c.b.frame(12700 + i * 30 - c.ox, 0, -13520 - c.oz); c.b.use(MAT.STEEL, 0, i); c.b.cyl(0, 0, 11, 11, 0, 9.5, 28); c.S.push({ x: 12700 + i * 30, z: -13520, hw: 11, hd: 11, hdg: 0, y0: c.y, y1: c.y + 9.5 }); } });
  cl(16000, -13700, (c) => { const { b } = c; b.frame(16050 - c.ox, 0, -13650 - c.oz); lattice(b, [0, 0, 0], [0, 18, 0], 8, 6, 5, 0.3); b.use(MAT.GLOSS, 0, 1); const N = 8, M = 16, P = (i: number, j: number) => { const p = (i / N) * Math.PI, t = (j / M) * 2 * Math.PI, r = 7; return [Math.sin(p) * Math.cos(t) * r, 24.6 + Math.cos(p) * r, Math.sin(p) * Math.sin(t) * r]; }; for (let i = 0; i < N; i++) for (let j = 0; j < M; j++) b.quad(P(i + 1, j + 1), P(i + 1, j), P(i, j), P(i, j + 1)); c.L.add(16050, c.y + 32, -13650, LC.red, 40, { mode: LM.RED_BLINK }); });
}
// ---------------------------------------------------------------- Solana International
function airport(a: Airfield, cl: (x: number, z: number, f: (c: Ctx) => void) => void, decals: FieldBuild['decals']) {
  const h = a.runways[0].hdg * DEG, C = [(a.runways[0].x + a.runways[1].x) * 500, (a.runways[0].z + a.runways[1].z) * 500], S = (al: number, r: number) => [C[0] + Math.sin(h) * al + Math.cos(h) * r, C[1] - Math.cos(h) * al + Math.sin(h) * r];
  const db = new MeshBuf(8), dl = (p: number[], q: number[], w: number, col: number, dash = 0) => decalLine(db, [p[0] - Math.round(C[0]), p[1] - Math.round(C[1])], [q[0] - Math.round(C[0]), q[1] - Math.round(C[1])], w, col, dash);
  const hall = (c: Ctx, al: number, r: number, along: number, across: number, y1: number, wave: boolean) => {        // glazed hall, long axis `along`
    const p = S(al, r), { b } = c; b.frame(p[0] - c.ox, 0, p[1] - c.oz, h); const w = across / 2, l = along / 2; b.use(MAT.CURTAIN, 19, 30, 225); b.walls(0, 0, across, along, 0, y1); const n = Math.max(4, Math.round(along / 14)), m = 6, X = (j: number) => -w - 3 + (j / m) * (across + 6), Z = (i: number) => -l - 3 + (i / n) * (along + 6), ry = (i: number, j: number) => y1 + 1.5 + (wave ? 1.9 * (1 + Math.sin((i / n) * along / 26)) : 0) + 5.2 * (1 - (2 * j / m - 1) ** 2), R = (i: number, j: number) => [X(j), ry(i, j), Z(i)], F = (i: number, j: number) => [X(j), y1 + 0.2, Z(i)];
    b.use(MAT.METAL, 0, 8); for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) b.quad(R(i + 1, j), R(i + 1, j + 1), R(i, j + 1), R(i, j));
    b.use(MAT.METAL, 0, 9); for (let i = 0; i < n; i++) { b.quad(F(i, 0), F(i + 1, 0), R(i + 1, 0), R(i, 0)); b.quad(F(i + 1, m), F(i, m), R(i, m), R(i + 1, m)); } for (let j = 0; j < m; j++) { b.quad(F(0, j + 1), F(0, j), R(0, j), R(0, j + 1)); b.quad(F(n, j), F(n, j + 1), R(n, j + 1), R(n, j)); }        // deep roof edge that follows the wave
    b.quad(F(0, 0), F(0, m), F(n, m), F(n, 0)); c.S.push({ x: p[0], z: p[1], hw: w, hd: l, hdg: h, y0: c.y, y1: c.y + y1 + 6 });
  };
  const LIV = [25, 24, 27, 26, 43, 11, 8, 41];
  for (let s = 0; s < 3; s++) { const al = -640 + s * 430, p = S(al, 0); cl(Math.round(p[0]), Math.round(p[1]), (c) => { hall(c, al, 0, 432, 62, 17, true); if (s === 1) for (const k of [-1, 1]) board(c.b, k * 31, 0, k, 0, 23.4, 58, 7.4, NAME.AIRPORT, 25, 0); }); }
  [-700, -260, 180].forEach((al, n) => { for (const sd of [-1, 1]) { const p = S(al, sd * 165); cl(Math.round(p[0]), Math.round(p[1]), (c) => { hall(c, al, sd * 165, 34, 268, 11, false); for (let g = 0; g < 5; g++) for (const e of [-1, 1]) { const r = sd * (62 + g * 50), i = n * 20 + g * 2 + (e > 0 ? 1 : 0) + (sd > 0 ? 10 : 0); if ((i * 7) % 5 === 0) continue; pier(c, al, r, e, i); } }); } });
  function pier(c: Ctx, al: number, r: number, e: number, i: number) {
    const { b } = c, k = 1, L = 37.6, ctr = S(al + e * (17 + 9 + L * 0.45), r), hd = h + (e > 0 ? Math.PI : 0); plane(c, ctr[0] - c.ox, ctr[1] - c.oz, hd, k, LIV[(i * 5) % LIV.length], 0); c.S.push({ x: ctr[0], z: ctr[1], hw: 5, hd: L / 2, hdg: hd, y0: c.y, y1: c.y + 6 });
    b.frame(ctr[0] - c.ox, 0, ctr[1] - c.oz, hd); b.use(MAT.METAL, 1, i); const zz = -L * 0.45 + 6; b.box(-10.5, zz - 6, 2.9, 17, 3.0, 5.8, true, true); b.box(-6.2, zz + 1, 6.6, 3.0, 3.0, 5.8, true, true); b.use(MAT.STEEL, 31, 1); b.beam([-10.5, 0, zz], [-10.5, 3, zz], 0.6); const q = S(al + e * 44, r + 11); vehicle(b, i % 3 ? 'tug' : 'truck', q[0] - c.ox, 0.02, q[1] - c.oz, h + i, 28, i); if (i % 2) { const g = S(al + e * 52, r - 17); vehicle(b, 'fuel', g[0] - c.ox, 0.02, g[1] - c.oz, h, 0, i); }
  }
  // --- painted guidance: lead-in lines with stop bars, limits between the stands, taxi lanes with rounded turns, service roads behind the tails
  const Y = 28, bend = (p: number[], c: number[], q: number[]) => { let a = p; for (let i = 1; i <= 8; i++) { const t = i / 8, m = (k: number) => (1 - t) ** 2 * p[k] + 2 * t * (1 - t) * c[k] + t * t * q[k], e = [m(0), m(1)]; dl(a, e, 0.22, Y); a = e; } };
  /** A stand whose nose points against `e`; the taxi lane runs `lane` metres behind the nose, `turn` is the side the line leaves to. */
  const stand = (nose: number, r: number, e: number, lane: number, turn: number) => {
    dl(S(nose + e * 4, r), S(nose + e * (lane - 34), r), 0.2, Y); bend(S(nose + e * (lane - 34), r), S(nose + e * lane, r), S(nose + e * lane, r + turn * 34)); dl(S(nose + e * 5.1, r - 1.2), S(nose + e * 5.1, r + 1.2), 0.3, Y);
    for (const s of [-1, 1]) dl(S(nose - e * 5, r + s * 24.5), S(nose + e * 44, r + s * 24.5), 0.18, 24);
  };
  const road = (a: number[], b: number[]) => { const l = hyp(b[0] - a[0], b[1] - a[1]), nx = (-(b[1] - a[1]) / l) * 4, nz = ((b[0] - a[0]) / l) * 4; for (const s of [-1, 1]) dl([a[0] + nx * s, a[1] + nz * s], [b[0] + nx * s, b[1] + nz * s], 0.15, 0); dl(a, b, 0.12, 0, 60); };
  const RIM = 372, LANE = 69; for (const sd of [-1, 1]) {
    dl(S(-1070, sd * RIM), S(1120, sd * RIM), 0.25, Y); for (const al of [-900, 0, 1000]) { dl(S(al, sd * 400), S(al, sd * (RIM + 30)), 0.25, Y); for (const t of [-1, 1]) bend(S(al, sd * (RIM + 30)), S(al, sd * RIM), S(al + t * 30, sd * RIM)); }
    [-700, -260, 180].forEach((al) => { road(S(al - 81, sd * 312), S(al + 81, sd * 312)); for (const e of [-1, 1]) {
      for (let g = 0; g < 5; g++) stand(al + e * 26, sd * (62 + g * 50), e, LANE, sd); const x = al + e * (26 + LANE); dl(S(x, sd * 62), S(x, sd * (RIM - 30)), 0.25, Y); for (const t of [-1, 1]) bend(S(x, sd * (RIM - 30)), S(x, sd * RIM), S(x + t * 30, sd * RIM)); road(S(al + e * 77, sd * 40), S(al + e * 77, sd * 312));
    } });
    // stands away from the terminal: two rows nose to nose along a service road, a part of them taken
    for (const mid of [-480, -40, 400]) {
      road(S(mid, sd * 76), S(mid, sd * 326)); if (mid === 400) { const x = mid + 125; dl(S(x, sd * 100), S(x, sd * (RIM - 30)), 0.25, Y); for (const t of [-1, 1]) bend(S(x, sd * (RIM - 30)), S(x, sd * RIM), S(x + t * 30, sd * RIM)); }
      const o = S(mid, sd * 200); cl(Math.round(o[0]), Math.round(o[1]), (c) => { for (const e of [-1, 1]) for (let g = 1; g < 6; g++) {
        const r = sd * (50 + g * 50), nose = mid + e * 14, i = Math.round(mid + g * 7 + e * 3 + sd * 31) & 255; stand(nose, r, e, 111, sd); if (hash01(i, g, 77) > 0.42) continue;
        const p = S(nose + e * 17, r), hd = h + (e > 0 ? Math.PI : 0), at = (kind: Vehicle, da: number, dr: number, a: number, col: number) => { const q = S(nose + e * da, r + dr); vehicle(c.b, kind, q[0] - c.ox, 0.02, q[1] - c.oz, a, col, i + da); };
        plane(c, p[0] - c.ox, p[1] - c.oz, hd, 1, LIV[i % LIV.length], hash01(i, g, 78) < 0.4 ? 0 : 1); c.S.push({ x: p[0], z: p[1], hw: 5, hd: 18.8, hdg: hd, y0: c.y, y1: c.y + 6 });
        at('truck', 9, 7.5, h + Math.PI / 2, 0); if (i & 1) at('fuel', 19, -13, h, 0); if (i & 2) at('tug', -3, 0.5, hd + Math.PI, Y); if (i & 4) at('bus', 4, -14, h + 0.1, 25);
      } });
    }
  }
 
  const T = [a.tower[0] * 1000, a.tower[1] * 1000]; cl(Math.round(T[0]), Math.round(T[1]), (c) => tower(c, T[0], T[1], 74, true));
  for (const [al, r] of [[900, -150], [900, 150], [1010, -150], [1010, 150]]) { const p = S(al, r); cl(Math.round(p[0]), Math.round(p[1]), (c) => { const { b } = c; b.frame(p[0] - c.ox, 0, p[1] - c.oz, h); b.use(MAT.PARKING, 1, 9); b.walls(0, 0, 150, 78, 0, 18.6); b.use(MAT.SLAB, 42, 9); b.flat(-75, -39, 75, 39, 18.2); b.use(MAT.CONCRETE, 1, 9); parapet(b, rectPts(0, 0, 150.4, 78.4), 18.2, 19.4); for (let i = 0; i < 40; i++) { const q = S(al - 28 + ((i * 37) % 7) * 9, r - 62 + (i % 20) * 6.4); vehicle(b, i % 3 ? 'car' : 'suv', q[0] - c.ox, 18.2, q[1] - c.oz, h, [0, 7, 31, 24, 25, 29][i % 6], i); } c.S.push({ x: p[0], z: p[1], hw: 75, hd: 39, hdg: h, y0: c.y, y1: c.y + 19 }); }); }
  { const p = S(790, 0); cl(Math.round(p[0]), Math.round(p[1]), (c) => { const { b } = c; b.frame(p[0] - c.ox, 0, p[1] - c.oz, h); b.use(MAT.CURTAIN, 23, 77); b.prism(ellipse(0, 0, 46, 15, 28), 0, 39, 0, true); b.use(MAT.FLAT, 0, 7); b.cap(ellipse(0, 0, 46, 15, 28), 39); b.use(MAT.CONCRETE, 0, 7); parapet(b, ellipse(0, 0, 46.3, 15.3, 28), 38.4, 40.4, 0.4, 39); c.S.push({ x: p[0], z: p[1], hw: 44, hd: 14, hdg: h, y0: c.y, y1: c.y + 40 }); }); }
  for (let i = 0; i < 4; i++) { const p = S(1430 + i * 170, 585); cl(Math.round(p[0]), Math.round(p[1]), (c) => { hangar(c, p[0], p[1], h + Math.PI / 2 + Math.PI, 118, 74, 27, i === 1 ? 0.9 : 0, i % 2 ? 0 : 1); const q = S(1430 + i * 170, 400); if (i !== 3) plane(c, q[0] - c.ox, q[1] - c.oz, h - Math.PI / 2, i === 0 ? 1.55 : 1, [27, 25, 0][i], 0); }); }
  for (let i = 0; i < 12; i++) { const p = S(-1000 + i * 190, i % 2 ? 415 : -405); cl(Math.round(p[0]), Math.round(p[1]), (c) => floodMast(c, p[0], p[1], 30, h + (i % 2 ? 0 : Math.PI))); }
  decals.push({ x: Math.round(C[0]), z: Math.round(C[1]), m: db.done() });
}
function lake(a: Airfield, cl: (x: number, z: number, f: (c: Ctx) => void) => void) {
  const T = [a.tower[0] * 1000, a.tower[1] * 1000], h = a.runways[0].hdg * DEG; cl(Math.round(T[0]), Math.round(T[1]), (c) => { const u = [Math.sin(h), -Math.cos(h)]; for (let i = 0; i < 3; i++) hangar(c, T[0] - u[0] * (i * 90 + 160), T[1] - u[1] * (i * 90 + 160), h + Math.PI / 2 + Math.PI, 60, 48, 17, i === 1 ? 1 : 0, 5); block(c, T[0] + 20, T[1] + 30, h, 34, 14, 2, MAT.STUCCO, 5, 3); tower(c, T[0], T[1], 24, false); for (let i = 0; i < 3; i++) vehicle(c.b, i ? 'pickup' : 'fuel', T[0] - u[0] * (60 + i * 14) - c.ox, 0.02, T[1] - u[1] * (60 + i * 14) - c.oz, h, i ? 5 : 47, i); });
}

