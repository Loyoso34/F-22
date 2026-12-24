/** Exports the buildings around the menu stage for the path-traced loading picture. usage, from the repository root: node tools/dev/run.mjs tools/ui/stage.ts <outDir> */
import { readFileSync, writeFileSync } from 'node:fs';
import { buildField } from '../../src/airfield/build';
import { PALETTE, POS_K, UV_K } from '../../src/city/mesh';
import { AIRFIELDS, SHAPES, SPOTS } from '../../src/world/design';
import { WORLD_FILES, decodeWorld } from '../../src/world/protocol';
import { WorldShape } from '../../src/world/shape';
import { sunDirection } from '../../src/weather/environment';
import { HERO } from '../../src/camera/menu';
import { BlockMap } from '../../src/city/lattice';
import { useRoads } from '../../src/city/corridor';
import { LEAF_N, makeLeaves } from '../../src/nature/leaves';
import { TREE_CELL, plantCell } from '../../src/nature/place';
import { makeSpecies } from '../../src/nature/species';

const out = process.argv[2],
  f: Record<string, Uint8Array> = {};
for (const n of WORLD_FILES) f[n] = new Uint8Array(readFileSync('public/assets/world/' + n));
const S = new WorldShape(await decodeWorld(f)),
  a = AIRFIELDS.find((x) => x.id === 'halcyon')!,
  b = buildField(a, S),
  sx = SPOTS.stage.x * 1000,
  sz = SPOTS.stage.z * 1000;
const P: number[] = [],
  N: number[] = [],
  U: number[] = [],
  M: number[] = [],
  I: number[] = [];
for (const p of b.parts) {
  if (p.r0) continue; // plainer versions for a distant camera, which would shadow the walls they coincide with
  const { m } = p,
    near = new Uint8Array(m.count),
    base = P.length / 3,
    map = new Int32Array(m.count).fill(-1);
  let n = 0;
  for (let i = 0; i < m.count; i++)
    near[i] = Math.hypot(m.pos[i * 4] / POS_K + p.x - sx, m.pos[i * 4 + 2] / POS_K + p.z - sz) < 330 ? 1 : 0;
  for (let t = 0; t < m.idx.length; t += 3) {
    if (!near[m.idx[t]]) continue;
    for (let k = 0; k < 3; k++) {
      const i = m.idx[t + k];
      if (map[i] < 0) {
        map[i] = base + n++;
        P.push(m.pos[i * 4] / POS_K + p.x - sx, m.pos[i * 4 + 1] / POS_K, m.pos[i * 4 + 2] / POS_K + p.z - sz);
        N.push(m.nrm[i * 4] / 127, m.nrm[i * 4 + 1] / 127, m.nrm[i * 4 + 2] / 127);
        U.push(m.uv[i * 2] / UV_K, m.uv[i * 2 + 1] / UV_K);
        M.push(m.ids[i * 4], m.ids[i * 4 + 1], m.ids[i * 4 + 2], m.ids[i * 4 + 3]);
      }
      I.push(map[i]);
    }
  }
}
const wires = b.wires.flatMap((w) => {
  const o: number[][] = [];
  for (let i = 0; i < w.w.length; i += 8) {
    const q = [...w.w.slice(i, i + 8)];
    q[0] += w.x - sx;
    q[3] += w.x - sx;
    q[2] += w.z - sz;
    q[5] += w.z - sz;
    if (Math.hypot(q[0], q[2]) < 300) o.push(q);
  }
  return o;
});
const s = { x: 0, y: 0, z: 0 };
sunDirection(16.95, s);
const rel = (p: number[]) => [p[0] * 1000 - sx, p[1] * 1000 - sz];
writeFileSync(
  out + '/stage.bin',
  Buffer.concat(
    [new Float32Array(P), new Float32Array(N), new Float32Array(U), new Uint8Array(M), new Uint32Array(I)].map((x) =>
      Buffer.from(x.buffer),
    ),
  ),
);
writeFileSync(
  out + '/stage.json',
  JSON.stringify({
    verts: P.length / 3,
    idx: I.length,
    palette: PALETTE,
    sun: [s.x, s.y, s.z],
    hero: HERO,
    wires,
    ramp: SHAPES.find((q) => q.name === 'ramp')!.pts.map(rel),
    apron: a.aprons[1].pts.map(rel),
    elev: a.elev,
    basin: [SPOTS.basin.x, SPOTS.basin.z, SPOTS.basin.r, SPOTS.basin.depth],
  }),
);
console.log(P.length / 3, 'vertices', I.length / 3, 'triangles', wires.length, 'wires');

// ---- trees near the stage, exactly as the simulator plants them
useRoads(S.roads);
const map = new BlockMap(S.blocks!),
  geo = makeSpecies(0),
  TP: number[] = [],
  TN: number[] = [],
  TU: number[] = [],
  TC: number[] = [],
  TI: number[] = [];
for (const cx of [-1, 0, 1])
  for (const cz of [-1, 0, 1]) {
    const x0 = (Math.floor(sx / TREE_CELL) + cx + 0.5) * TREE_CELL,
      z0 = (Math.floor(sz / TREE_CELL) + cz + 0.5) * TREE_CELL,
      c = plantCell(S, map, x0, z0);
    for (let i = 0; i < c.pos.length; i += 4) {
      const x = c.pos[i] + x0 - sx,
        y = c.pos[i + 1],
        z = c.pos[i + 2] + z0 - sz,
        k = c.pos[i + 3];
      if (Math.hypot(x, z) > 260) continue;
      const g = geo[c.aux[i] & 7],
        a = (c.aux[i + 1] / 255) * Math.PI * 2,
        C = Math.cos(a),
        D = Math.sin(a),
        h = c.aux[i + 2] / 255,
        hue = [0.66 + 0.68 * h, 0.78 + 0.36 * h, 0.82 + 0.16 * h],
        base = TP.length / 3;
      for (let v = 0; v < g.pos.length; v += 3) {
        const w = v / 3,
          q = g.pos.subarray(v, v + 3),
          n = g.nrm.subarray(v, v + 3);
        TP.push(x + (q[0] * C + q[2] * D) * k, y + q[1] * k, z + (q[2] * C - q[0] * D) * k);
        TN.push(n[0] * C + n[2] * D, n[1], n[2] * C - n[0] * D);
        TU.push(g.uv[w * 2], g.uv[w * 2 + 1]);
        TC.push(g.col[w * 4] * hue[0], g.col[w * 4 + 1] * hue[1], g.col[w * 4 + 2] * hue[2], g.col[w * 4 + 3]);
      }
      for (const q of g.idx) TI.push(base + q);
    }
  }
writeFileSync(
  out + '/trees.bin',
  Buffer.concat(
    [new Float32Array(TP), new Float32Array(TN), new Float32Array(TU), new Float32Array(TC), new Uint32Array(TI)].map(
      (x) => Buffer.from(x.buffer),
    ),
  ),
);
writeFileSync(out + '/trees.json', JSON.stringify({ verts: TP.length / 3, idx: TI.length }));
writeFileSync(out + '/leaves.raw', makeLeaves());
console.log('trees', TP.length / 3, 'vertices', TI.length / 3, 'triangles, leaves', LEAF_N);
