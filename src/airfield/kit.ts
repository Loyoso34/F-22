/** What the parts of an airfield are put together from: the buffers of a cluster, plain buildings, vehicles and flood masts. */
import { MAT } from '../city/mesh';
import type { MeshBuf } from '../city/mesh';
import { parapet, rectPts, vehicle as machine } from '../city/parts';
import type { Vehicle } from '../city/parts';
import { LC } from '../render/lights';
import type { LightList } from '../render/lights';
import type { Solid } from './solid';

export type Ctx = {
  b: MeshBuf;
  /** simple aircraft shapes for the distant versions, and the index ranges of `b` they replace */
  far: MeshBuf;
  skip: [number, number][];
  L: LightList;
  S: Solid[];
  M: number[];
  ox: number;
  oz: number;
  y: number;
};
/** Collects what `make` builds around a point. */
export type Cluster = (x: number, z: number, make: (c: Ctx) => void) => void;
/** Vehicles one can taxi up to. */
export const vehicle = (
  b: MeshBuf,
  k: Vehicle,
  x: number,
  y: number,
  z: number,
  hdg: number,
  col: number,
  seed: number,
) => machine(b, k, x, y, z, hdg, col, seed, true);
/** Plain flat-roofed building with a parapet and air conditioning. Its storeys are as high as the facade materials draw them. */
export function block(
  c: Ctx,
  x: number,
  z: number,
  hdg: number,
  w: number,
  d: number,
  floors: number,
  mat: number,
  col: number,
  seed: number,
) {
  const { b } = c,
    h = floors * (mat === MAT.STUCCO ? 3.15 : 3.7);
  b.frame(x - c.ox, 0, z - c.oz, hdg);
  b.use(mat, col, seed);
  b.walls(0, 0, w, d, 0, h);
  b.use(MAT.CONCRETE, 1, seed);
  parapet(b, rectPts(0, 0, w, d), h, h + 0.9);
  b.use(MAT.FLAT, 0, seed);
  b.flat(-w / 2, -d / 2, w / 2, d / 2, h + 0.35);
  b.use(MAT.STEEL, 31, seed);
  const n = 2 + (seed % 3);
  for (let i = 0; i < n; i++) {
    const px = ((i + 0.5) / n - 0.5) * w * 0.7,
      pz = ((seed * 7 + i * 13) % 10) / 10 - 0.5;
    b.box(px, pz * d * 0.5, 3.2, 2.2, h + 0.35, h + 2.1);
    b.cyl(px, pz * d * 0.5, 0.7, 0.7, h + 2.1, h + 2.35, 10);
  }
  c.S.push({ x, z, hw: w / 2, hd: d / 2, hdg, y0: c.y, y1: c.y + h + 1 });
}
export const floodMast = (c: Ctx, x: number, z: number, h = 24, hdg = 0) => {
  const { b } = c;
  b.frame(x - c.ox, 0, z - c.oz, hdg);
  b.use(MAT.STEEL, 31, 3);
  b.cyl(0, 0, 0.32, 0.16, 0, h, 8);
  b.box(0, 0, 3.6, 0.5, h, h + 0.5);
  b.use(MAT.LAMP, 0, 3, 60);
  for (let i = -1; i <= 1; i++)
    b.quad(
      [i * 1.2 - 0.5, h + 0.05, 0.28],
      [i * 1.2 + 0.5, h + 0.05, 0.28],
      [i * 1.2 + 0.5, h + 0.45, 0.28],
      [i * 1.2 - 0.5, h + 0.45, 0.28],
    );
  c.L.add(x, c.y + h + 0.2, z, LC.cool, 1500);
  c.M.push(x + Math.sin(-hdg) * 14, z + Math.cos(hdg) * 14, h, 1);
};
