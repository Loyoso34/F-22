/** The surroundings that the glass of the towers mirrors, in a form a shader can walk through: see ../town.ts for the shader. No three.js here. */
import { clamp } from '../../core/math';
import type { WorldShape } from '../../world/shape';
import { BORDER, QUADS, TN, makeTile } from '../../world/tilegen';
import type { Painter } from '../../world/tilegen';
import { MAT, PALETTE } from '../mesh';
import type { MeshBuf } from '../mesh';
import { RECIPES } from './recipes';

/**
 * Downtown and the ocean front in squares as large as a lot of the street grid, whose lines run through the origin. Each holds the tower that
 * stands in it: two texels of four bytes.
 */
export const TOWN = { x: -17 * 95, z: -78 * 95, cell: 95, nx: 113, nz: 132 };
/** Colour of the ground in the same area, larger in both directions; four tiles as the terrain makes them, without their borders. */
export const FLOOR = { x: -1900, z: -7500, tile: 6400, n: 2 };
/** metres per unit of a height, a place in the square, and half a width */
export const STEP = { y: 1.6, at: 6, half: 3 };

/** Share of a facade that is wall, and mean colour of what is seen through the glass. */
function wall(ext: number) {
  const r = RECIPES[ext],
    up = 1 - r.slab / r.fh,
    across = (1 - r.pier / r.bay) * (r.mega ? 1 - r.megaW / (r.bay * r.mega) : 1);
  return { face: 1 - up * across, tint: r.tint };
}
/** Measures what was built from index `ni` on and writes it into the map. Of two towers in one square the taller one stays. */
export function survey(b: MeshBuf, ni: number, cx: number, cz: number, ground: number, to: Uint8Array): void {
  let top = 0;
  b.each(ni, (c) => (top = Math.max(top, c[1], c[4], c[7])));
  const H = top - ground;
  if (H < 9) return;
  // section through the tower in the lower half and near its top; masts and other thin things do not count
  const cut = (y: number) => {
      const o = { x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9 };
      b.each(ni, (c) => {
        for (let k = 0; k < 3; k++) {
          const i = k * 3,
            j = ((k + 1) % 3) * 3,
            f = (y - c[i + 1]) / (c[j + 1] - c[i + 1]);
          if (!(f >= 0 && f <= 1)) continue;
          const x = c[i] + (c[j] - c[i]) * f,
            z = c[i + 2] + (c[j + 2] - c[i + 2]) * f;
          o.x0 = Math.min(o.x0, x);
          o.x1 = Math.max(o.x1, x);
          o.z0 = Math.min(o.z0, z);
          o.z1 = Math.max(o.z1, z);
        }
      });
      return o;
    },
    a = cut(ground + Math.max(H * 0.4, Math.min(H * 0.8, 24)));
  if (a.x1 < a.x0) return;
  let h = H,
    t = a;
  for (const f of [0.94, 0.88, 0.8, 0.7]) {
    const s = cut(ground + H * f);
    if (s.x1 - s.x0 < 7 || s.z1 - s.z0 < 7) {
      h = H * f;
      continue;
    }
    t = s;
    break;
  }
  // mean colour of its walls, and how much of them is glass
  const rgb = [0, 0, 0];
  let area = 0,
    glass = 0;
  b.each(ni, (c, mat, col, ext) => {
    const ux = c[3] - c[0],
      uy = c[4] - c[1],
      uz = c[5] - c[2],
      vx = c[6] - c[0],
      vy = c[7] - c[1],
      vz = c[8] - c[2],
      nx = uy * vz - uz * vy,
      ny = uz * vx - ux * vz,
      nz = ux * vy - uy * vx,
      w = Math.hypot(nx, nz);
    if (w < Math.abs(ny) || Math.max(c[1], c[4], c[7]) - ground < H * 0.25) return;
    const f = mat === MAT.FACADE ? wall(ext) : { face: 1, tint: [0, 0, 0] },
      p = PALETTE[col];
    for (let k = 0; k < 3; k++) rgb[k] += w * (p[k] * f.face + f.tint[k] * 1.4 * (1 - f.face));
    glass += w * (1 - f.face);
    area += w;
  });
  if (!area) return;
  const x = cx + (a.x0 + a.x1) / 2 - TOWN.x,
    z = cz + (a.z0 + a.z1) / 2 - TOWN.z,
    i = Math.floor(x / TOWN.cell),
    j = Math.floor(z / TOWN.cell);
  if (i < 0 || j < 0 || i >= TOWN.nx || j >= TOWN.nz) return;
  const o = (j * TOWN.nx + i) * 8,
    y = clamp(Math.round(h / STEP.y), 1, 255),
    four = (v: number) => clamp(Math.round(v), 0, 15),
    at = (v: number) => four((v % TOWN.cell) / STEP.at),
    half = (p: number, q: number) => four((q - p) / 2 / STEP.half);
  if (to[o] >= y) return;
  to[o] = y;
  to[o + 1] = at(x) * 16 + at(z);
  to[o + 2] = half(a.x0, a.x1) * 16 + half(a.z0, a.z1);
  to[o + 3] = half(t.x0, t.x1) * 16 + half(t.z0, t.z1);
  for (let k = 0; k < 3; k++) to[o + 4 + k] = Math.round(Math.sqrt(clamp(rgb[k] / area, 0, 1)) * 255);
  to[o + 7] = Math.round((glass / area) * 255);
}
/** Colour of the ground (its square root) and where there is water, from the pictures of the terrain. */
export function floor(S: WorldShape, painter: Painter): Uint8Array {
  const n = QUADS * FLOOR.n,
    to = new Uint8Array(n * n * 4);
  for (let b = 0; b < FLOOR.n; b++)
    for (let a = 0; a < FLOOR.n; a++) {
      const { maps } = makeTile(S, FLOOR.x + a * FLOOR.tile, FLOOR.z + b * FLOOR.tile, FLOOR.tile, painter);
      for (let j = 0; j < QUADS; j++)
        for (let i = 0; i < QUADS; i++) {
          const f = ((j + BORDER) * TN + i + BORDER) * 4,
            o = ((b * QUADS + j) * n + a * QUADS + i) * 4,
            c = TN * TN * 4 + f;
          to[o] = maps[c];
          to[o + 1] = maps[c + 1];
          to[o + 2] = maps[c + 2];
          to[o + 3] = maps[f + 2] < 127 ? 255 : 0;
        }
    }
  return to;
}
