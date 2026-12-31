/// <reference types="node" />
/** Buildings gain and lose their details piece by piece. No triangle may get lost on the way, and what is left when a coarser mesh takes over must have its shape. */
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { CELL, MESH_K, buildChunk } from '../src/city/chunk';
import { useRoads } from '../src/city/corridor';
import { BlockMap } from '../src/city/lattice';
import { HOUSES, MAT, MeshBuf, POS_K, STEPS, degree, rungs } from '../src/city/mesh';
import type { MeshData, Order } from '../src/city/mesh';
import { WORLD_FILES, decodeWorld } from '../src/world/protocol';
import { WorldShape } from '../src/world/shape';

const triangles = (m: MeshData, n = m.idx.length) => {
  const o: string[] = [];
  for (let t = 0; t < n; t += 3) o.push([m.idx[t], m.idx[t + 1], m.idx[t + 2]].join());
  return o;
};
/** Which of the seeds, one for each piece, are seen when the first `n` indices are drawn. */
const seen = (m: MeshData, n: number) => new Set(Array.from(m.idx.slice(0, n), (v) => m.ids[v * 4 + 2]));

describe('order of the details', () => {
  const make = (by?: Order) => {
    const b = new MeshBuf();
    b.use(MAT.CONCRETE, 0, 1).box(0, 0, 30, 20, 0, 40);
    b.use(MAT.STEEL, 0, 2).box(0, 0, 1, 1, 40, 41);
    b.more(() => {
      b.use(MAT.CONCRETE, 0, 3).box(0, 0, 32, 22, 10, 10.3, true, true);
      b.use(MAT.STEEL, 0, 4).beam([0, 0, 0], [0, 3, 0], 0.1);
      b.whole(() => {
        b.use(MAT.GLASS, 0, 5).box(20, 0, 2, 2, 0, 2);
        b.use(MAT.GLASS, 0, 5).box(20, 0, 0.1, 0.1, 2, 2.1);
      });
    });
    b.always(() => {
      for (let i = 0; i < 9; i++) b.use(MAT.CONCRETE, 0, 6).box(40 + i, 0, 0.5, 0.5, 0, 0.5);
      b.more(() => b.use(MAT.STEEL, 0, 7).box(40, 5, 0.4, 0.4, 0, 0.4));
    });
    b.more(() => b.always(() => b.use(MAT.CONCRETE, 0, 10).box(80, 0, 9, 9, 0, 9)));
    const { nv, ni } = b;
    b.more(() => b.use(MAT.STEEL, 0, 8).box(60, 0, 5, 5, 0, 5));
    b.back(nv, ni);
    b.use(MAT.CONCRETE, 0, 9).box(60, 0, 5, 5, 0, 5);
    return b.done(by);
  };
  const plain = make(),
    m = make('size'),
    cuts = m.cuts!,
    lots = make('chance'),
    town = make('town'),
    far = make('far');
  it('has every triangle exactly once', () => {
    expect(plain.cuts).toBeUndefined();
    for (const { idx, cuts, ...q } of [m, lots, town, far]) {
      expect(triangles({ idx, ...q }).sort()).toEqual(triangles(plain).sort());
      expect(cuts!.length).toBe(STEPS);
      expect(cuts![STEPS - 1]).toBe(idx.length);
      for (let i = 0; i < STEPS; i++) {
        expect(cuts![i] % 3).toBe(0);
        if (i) expect(cuts![i]).toBeGreaterThanOrEqual(cuts![i - 1]);
      }
    }
  });
  it('starts with the main shapes and with what must never have gaps', () => {
    for (const q of [m, lots, town]) expect([...seen(q, q.cuts![0])].sort()).toEqual([1, 6, 9]);
  });
  it('sorts whole buildings by size where they are far away', () => {
    const from = (s: number) => far.cuts!.findIndex((n) => seen(far, n).has(s));
    expect(from(6)).toBe(0);
    expect(from(1)).toBe(1);
    expect(from(9)).toBeGreaterThan(from(1));
    expect(from(2)).toBeGreaterThan(from(9));
  });
  it('brings in the large extras before the small ones, and wholes at once', () => {
    const from = (s: number) => cuts.findIndex((n) => seen(m, n).has(s));
    expect(from(3)).toBeGreaterThan(0);
    expect(from(3)).toBeLessThan(from(5));
    expect(from(5)).toBeLessThan(from(7));
    expect(from(7)).toBeLessThanOrEqual(STEPS - 1);
    const all = triangles(m).filter((t) => m.ids[+t.split(',')[0] * 4 + 2] === 5).length;
    expect(triangles(m, cuts[from(5)]).filter((t) => m.ids[+t.split(',')[0] * 4 + 2] === 5).length).toBe(all);
  });
  it('leaves nothing behind of what has been taken back', () => {
    expect(seen(m, m.idx.length).has(8)).toBe(false);
  });
  it('is drawn in a few lengths only, never in one that is too short', () => {
    const steep = Uint32Array.from({ length: STEPS }, (_, i) => Math.round(3000 * 1.05 ** i) * 3),
      flat = new Uint32Array(STEPS).fill(900);
    for (const c of [cuts, lots.cuts!, town.cuts!, far.cuts!, steep, flat, new Uint32Array(STEPS)]) {
      const r = rungs(c);
      expect(r[0]).toBe(0);
      expect(r[STEPS - 1]).toBe(STEPS - 1);
      for (let d = 1; d < STEPS; d++) {
        expect(r[d]).toBeGreaterThanOrEqual(d);
        expect(r[d]).toBeLessThanOrEqual(d + 4);
        expect(r[d]).toBeGreaterThanOrEqual(r[d - 1]);
        expect(r[r[d]]).toBe(r[d]);
        expect(c[r[d]]).toBeLessThanOrEqual(c[d] * 1.08 + 1200);
      }
    }
    expect(new Set(rungs(steep)).size).toBeLessThan(STEPS * 0.6);
    expect(new Set(rungs(flat)).size).toBe(15);
  });
  it('draws a surface earlier the larger it is', () => {
    expect(degree(1e4)).toBe(1);
    expect(degree(0)).toBe(STEPS - 1);
    for (let a = 0.01; a < 1e4; a *= 1.3) expect(degree(a * 1.3)).toBeLessThanOrEqual(degree(a));
  });
});

describe('the city', () => {
  let S: WorldShape, map: BlockMap;
  beforeAll(async () => {
    const f: Record<string, Uint8Array> = {};
    for (const n of WORLD_FILES)
      f[n] = new Uint8Array(readFileSync(new URL('../public/assets/world/' + n, import.meta.url)));
    const d = await decodeWorld(f);
    S = new WorldShape(d);
    map = BlockMap.from((d as never as { blocks: never }).blocks);
    useRoads(S.roads);
  });
  const Q = 4;
  /** Height of the highest triangle over each square of Q metres. */
  const heights = (m: MeshData, n: number, k: number, size: number, from = 0) => {
    const N = size / Q,
      h = new Float32Array(N * N).fill(-1e3),
      at = (v: number) => [0, 1, 2].map((i) => (m.pos[v * 4 + i] * k) / POS_K + (i === 1 ? m.y : size / 2));
    for (let t = from; t < n; t += 3) {
      const [a, b, c] = [at(m.idx[t]), at(m.idx[t + 1]), at(m.idx[t + 2])],
        D = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
      if (Math.abs(D) < 1e-6) continue;
      const lo = (i: number) => Math.max(0, Math.floor(Math.min(a[i], b[i], c[i]) / Q)),
        hi = (i: number) => Math.min(N - 1, Math.floor(Math.max(a[i], b[i], c[i]) / Q));
      for (let z = lo(2); z <= hi(2); z++)
        for (let x = lo(0); x <= hi(0); x++) {
          const X = (x + 0.5) * Q - c[0],
            Z = (z + 0.5) * Q - c[2],
            u = ((b[2] - c[2]) * X + (c[0] - b[0]) * Z) / D,
            v = ((c[2] - a[2]) * X + (a[0] - c[0]) * Z) / D;
          if (u < 0 || v < 0 || u + v > 1) continue;
          h[z * N + x] = Math.max(h[z * N + x], u * a[1] + v * b[1] + (1 - u - v) * c[1]);
        }
    }
    return h;
  };
  it('keeps its shape where the plain mesh takes over from the detailed one', () => {
    let rough = 0;
    // downtown, the beach, the port, estates with docks and boats, a breakwater, a marina
    for (const [x, z] of [
      [0, 0],
      [600, 300],
      [5200, -700],
      [3000, 2500],
      [8200, 5200],
      [-2816, 13568],
      [-256, -7424],
      [768, -8448],
    ]) {
      const s = CELL[0],
        [cx, cz] = [x, z].map((v) => (Math.floor(v / s) + 0.5) * s),
        a = buildChunk(S, map, 0, cx, cz).m!,
        b = buildChunk(S, map, 1, cx, cz).m!,
        all = a.cuts![STEPS - 1],
        fine = heights(a, all, MESH_K[0], s),
        left = heights(a, a.cuts![0], MESH_K[0], s),
        plain = heights(b, b.idx.length, MESH_K[1], s);
      let n = 0,
        lost = 0;
      for (let i = 0; i < plain.length; i++) {
        if (plain[i] < -900) continue;
        n++;
        if (Math.abs(fine[i] - plain[i]) < 1 && Math.abs(left[i] - plain[i]) > 1.5) lost++;
      }
      expect(n, `${x} ${z}`).toBeGreaterThan(500);
      expect(lost / n, `${x} ${z}`).toBeLessThan(0.004);
      // and the details are worth leaving out
      expect(a.cuts![0]).toBeLessThanOrEqual(all);
      expect(a.idx.length - (a.rough ?? 0)).toBe(all);
      if (a.rough) {
        // the simple shapes for the mirror have the towers and houses where they are, for far fewer triangles
        const simple = heights(a, a.idx.length, MESH_K[0], s, all);
        let tall = 0,
          off = 0;
        for (let i = 0; i < fine.length; i++) {
          if (fine[i] < 14) continue;
          tall++;
          if (Math.abs(simple[i] - fine[i]) > 5) off++;
        }
        rough++;
        expect(a.rough * 2).toBeLessThanOrEqual(a.cuts![0]);
        expect(off, `${x} ${z}`).toBeLessThanOrEqual(tall * 0.05);
      }
    }
    expect(rough).toBeGreaterThan(2);
  });
  it('begins with the towers that are seen from afar, and adds the low buildings one by one', () => {
    // downtown and the south of it, midtown with the suburbs in the west, the beach
    for (const [i, j] of [
      [0, -1],
      [0, 0],
      [-1, -1],
      [1, -1],
    ]) {
      const [s, c] = [CELL[3], CELL[2]],
        [cx, cz] = [i, j].map((v) => (v + 0.5) * s),
        // blocks reach over the edges of their cells
        EDGE = 32,
        [N, M] = [s / Q, c / Q + 2 * EDGE],
        o = buildChunk(S, map, 3, cx, cz).m!,
        far = heights(o, o.idx.length, MESH_K[3], s),
        first = new Float32Array(N * N).fill(-1e3),
        all = first.slice();
      for (let b = 0; b < 4; b++)
        for (let a = 0; a < 4; a++) {
          const m = buildChunk(S, map, 2, cx + (a - 1.5) * c, cz + (b - 1.5) * c).m;
          if (!m) continue;
          const cuts = m.cuts!;
          for (const [to, n] of [
            [first, cuts[0]],
            [all, m.idx.length],
          ] as const) {
            const h = heights(m, n, MESH_K[2], M * Q);
            for (let k = 0; k < h.length; k++) {
              const x = (a * c) / Q - EDGE + (k % M),
                z = (b * c) / Q - EDGE + Math.floor(k / M);
              if (x >= 0 && z >= 0 && x < N && z < N) to[z * N + x] = Math.max(to[z * N + x], h[k]);
            }
          }
          const more = cuts[HOUSES] - cuts[0];
          if (more > 9000)
            for (let d = 1; d <= HOUSES; d++)
              expect(cuts[d] - cuts[d - 1], `${i} ${j} ${a} ${b}`).toBeLessThan(more * 0.2);
        }
      let n = 0,
        off = 0,
        low = 0;
      for (let k = 0; k < all.length; k++) {
        if (all[k] > first[k] + 3) low++;
        if (Math.max(far[k], first[k]) < -900) continue;
        n++;
        if (Math.abs(far[k] - first[k]) > 6) off++;
      }
      expect(off / n, `${i} ${j}`).toBeLessThan(0.03);
      expect(low, `${i} ${j}`).toBeGreaterThan(5000);
    }
  });
});
