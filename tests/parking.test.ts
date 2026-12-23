/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildChunk } from '../src/city/chunk';
import { useRoads } from '../src/city/corridor';
import { BlockMap, GRIDS, K, toGrid } from '../src/city/lattice';
import { blockAt } from '../src/city/lots';
import { onPlaza } from '../src/city/landmarks';
import { BAY, BAY_MAX, KERB_MAX, MARGIN, PARKED_N, ROWS } from '../src/city/parking';
import { carHash, parkedType } from '../src/city/slots';
import { WORLD_FILES, decodeWorld } from '../src/world/protocol';
import { WorldShape } from '../src/world/shape';

let S: WorldShape, map: BlockMap;
beforeAll(async () => {
  const f: Record<string, Uint8Array> = {};
  for (const n of WORLD_FILES)
    f[n] = new Uint8Array(readFileSync(new URL('../public/assets/world/' + n, import.meta.url)));
  const d = await decodeWorld(f);
  S = new WorldShape(d);
  useRoads(S.roads);
  map = BlockMap.from((d as never as { blocks: never }).blocks);
});
const cell = (x: number, z: number) => {
  const cx = (Math.floor(x / 512) + 0.5) * 512,
    cz = (Math.floor(z / 512) + 0.5) * 512;
  return { cx, cz, c: buildChunk(S, map, 0, cx, cz) };
};

describe('parked cars', () => {
  it('fill the lots around the stadium, and none stands on its square', () => {
    const { cx, cz, c } = cell(-3990, -4037),
      n = c.parked.length / PARKED_N;
    expect(n).toBeGreaterThan(1000);
    for (let i = 0; i < c.parked.length; i += PARKED_N)
      expect(onPlaza(cx + c.parked[i], cz + c.parked[i + 2], 0)).toBe(false);
  });
  it('stand where the ground shader paints them', () => {
    let lots = 0,
      kerbs = 0;
    for (const [x, z] of [
      [-3990, -4037],
      [560, -300],
      [-6000, 3000],
      [7900, -1200],
    ]) {
      const { cx, cz, c } = cell(x, z),
        o = [0, 0];
      for (let i = 0; i < c.parked.length; i += PARKED_N) {
        const X = cx + c.parked[i],
          Z = cz + c.parked[i + 2],
          lot = Math.floor(c.parked[i + 5] / 8192),
          id = c.parked[i + 5] - lot * 8192,
          h = carHash(id, lot);
        expect(h & 1023).toBeLessThanOrEqual(lot < 256 ? BAY_MAX : KERB_MAX);
        expect(parkedType(h)).toBeLessThan(4);
        expect(Math.hypot(c.parked[i + 3], c.parked[i + 4])).toBeCloseTo(1, 3);
        const g = GRIDS[X > 6180 && Z > -8300 && Z < 5450 ? 1 : 0];
        toGrid(g, X, Z, o);
        const bi = Math.floor(o[0] / g.cu),
          bj = Math.floor(o[1] / g.cv),
          b = blockAt(g, map, bi, bj)!;
        expect(b.seed).toBe(lot & 255);
        if (lot > 255) {
          kerbs++;
          continue;
        }
        lots++;
        expect([K.MIXED, K.STRIP, K.INDUSTRIAL, K.LOT]).toContain(b.k);
        // back to the bay as the shader finds it from the position alone
        const p = b.swap ? o[1] - bj * g.cv : o[0] - bi * g.cu,
          q = b.swap ? (bi + 1) * g.cu - o[0] : o[1] - bj * g.cv,
          lx = p - b.p0,
          ly = q - b.q0 - MARGIN,
          row = Math.floor(ly / ROWS),
          rr = ly - row * ROWS,
          side = rr >= 8.5 ? 1 : 0,
          stall = Math.floor(lx / BAY);
        expect(stall + side * 128 + row * 256).toBe(id);
        expect(Math.abs(lx - (stall + 0.5) * BAY)).toBeLessThan(0.1);
        expect(Math.abs(rr - (side ? 14.4 : 2.6))).toBeLessThan(0.1);
      }
    }
    expect(lots).toBeGreaterThan(500);
    expect(kerbs).toBeGreaterThan(300);
  });
  it('keep clear of buildings', () => {
    const { c } = cell(-6000, 3000);
    let hits = 0;
    for (let i = 0; i < c.parked.length; i += PARKED_N)
      for (let k = 0; k < c.solids.length; k += 7) {
        const dx = c.parked[i] - c.solids[k],
          dz = c.parked[i + 2] - c.solids[k + 1],
          s = Math.sin(c.solids[k + 2]),
          q = Math.cos(c.solids[k + 2]);
        if (Math.abs(dx * q + dz * s) < c.solids[k + 3] && Math.abs(-dx * s + dz * q) < c.solids[k + 4]) hits++;
      }
    expect(hits).toBe(0);
  });
});
