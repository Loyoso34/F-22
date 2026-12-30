/**
 * Looks for faces built the wrong way round. Rays are shot at every generated model from outside; the first surface they
 * meet must show its front, otherwise the renderer skips it and one can see into the model.
 * usage: node tools/dev/run.mjs tools/dev/holes.ts [filter]
 */
import { MeshBuf, MAT } from '../../src/city/mesh';
import type { MeshData } from '../../src/city/mesh';
import { holes } from '../../tests/holes';
import { LightList } from '../../src/render/lights';
import * as P from '../../src/city/parts';
import * as S from '../../src/city/ships';
import * as B from '../../src/city/buildings';
import * as H from '../../src/city/houses';
import { LANDMARKS, landmark } from '../../src/city/landmarks';
import { HOME, WORK } from '../../src/city/towers/families';
import { skyscraper } from '../../src/city/towers/index';
import { SITES, harbour } from '../../src/city/harbour';
import { buildField } from '../../src/airfield/build';
import { AIRFIELDS } from '../../src/world/design';
import { readFileSync } from 'node:fs';
import { BlockMap } from '../../src/city/lattice';
import { buildChunk, MESH_K } from '../../src/city/chunk';
import { TOWERS, buildBridge, buildRoad } from '../../src/city/roadmesh';
import { WORLD_FILES, decodeWorld } from '../../src/world/protocol';
import { WorldShape as Shape } from '../../src/world/shape';
import type { WorldShape } from '../../src/world/shape';

const names = Object.fromEntries(Object.entries(MAT).map(([k, v]) => [v, k])),
  only = process.argv[2];
function check(name: string, m: MeshData, k = 1, rays = 2400) {
  if (only && !name.includes(only)) return;
  if (!m.tris) return;
  const { share, bad } = holes(m, k, Math.min(rays, Math.floor(1.6e8 / m.tris)));
  if (share > 0.8)
    console.log(
      `${name.padEnd(26)} ${String(m.tris).padStart(6)} tris  ${share.toFixed(1).padStart(5)} %  ` +
        [...bad]
          .sort((x, y) => y[1].n - x[1].n)
          .slice(0, 5)
          .map(([q, e]) => `${names[q >> 8]}/${q & 255}:${e.n} @${e.at.map((v) => v.toFixed(1))}`)
          .join('  '),
    );
}
const one = (name: string, f: (b: MeshBuf) => void) => {
  if (only && !name.includes(only)) return;
  const b = new MeshBuf(1);
  b.frame(0, 0, 0, 0);
  f(b);
  check(name, b.done());
};
const stub = (b: MeshBuf, lod = 0): B.Build => ({ b, lod, lights: new LightList(), solid() {}, light() {} });

for (const k of ['car', 'suv', 'pickup', 'van', 'fuel', 'tug', 'bus', 'truck', 'fire'] as const)
  one('vehicle ' + k, (b) => P.vehicle(b, k, 0, 0, 0, 0, 3, 1, true));
one('power cart', (b) => P.powerCart(b, 0, 0, 0, 0, 28, 1, [1.4, 1.3, -6]));
one('airliner', (b) => P.airliner(b, 0, 0, 0, 0, 1, 25));
one('airliner far', (b) => P.airliner(b, 0, 0, 0, 0, 1, 25, 1));
one('small car', (b) => H.smallCar(b, 0, 0, false, 3));
for (const lod of [0, 1]) {
  for (const [L, s] of [
    [8, 3],
    [14, 11],
    [22, 5],
    [30, 21],
    [58, 25],
  ])
    one(`boat ${L} lod${lod}`, (b) => S.boat(b, 0, 0, 0, L, s, lod));
  one(`sailboat lod${lod}`, (b) => S.sailboat(b, 13, 1, lod));
  one(`moored lod${lod}`, (b) => S.sailboat(b, 11, 4, lod, false));
  one(`container ship lod${lod}`, (b) => S.containerShip(b, 9, lod));
  one(`cruise ship lod${lod}`, (b) => S.cruiseShip(b, 2, lod));
  one(`car carrier lod${lod}`, (b) => S.carCarrier(b, 3, lod));
  one(`bulker lod${lod}`, (b) => S.bulker(b, 6, lod));
  one(`crane lod${lod}`, (b) => S.crane(b, true, 3, lod));
  one(`crane down lod${lod}`, (b) => S.crane(b, false, 3, lod));
}
for (const l of LANDMARKS) one('landmark ' + l.kind, (b) => landmark(stub(b), l.kind, 77 + l.x));
for (const home of [false, true])
  (home ? HOME : WORK).forEach((_, family) =>
    one(`tower ${home ? 'home' : 'work'} ${family}`, (b) =>
      skyscraper(stub(b), family * 977 + 13, 66, 75, {
        kind: 'tower',
        H: 150,
        home,
        family,
        base: family % 4,
        turn: false,
      }),
    ),
  );
for (let s = 0; s < 14; s++) {
  one('midrise ' + s, (b) => {
    B.midrise(stub(b), s * 577 + 3, 34, 20, 3 + (s % 7), { deco: s % 3 === 1, office: s % 3 === 2 });
  });
  one('villa ' + s, (b) => {
    H.villa(b, 34 + (s % 4) * 6, 48, s * 331 + 7, 0, { water: s % 2 === 0, big: s % 5 === 0 });
  });
}
for (let s = 0; s < 6; s++) {
  one('shops ' + s, (b) => B.shops(stub(b), s * 71 + 3, 40, 24, s % 2 === 0));
  one('warehouse ' + s, (b) => B.warehouse(stub(b), s * 71 + 3, 60, 44));
  one('construction ' + s, (b) => B.construction(stub(b), s * 71 + 3, 40, 36, 90));
  one('dock ' + s, (b) => H.dock(b, 14, s, 0, 12 + s * 3));
  one('dwelling ' + s, (b) => {
    H.dwelling(
      b,
      { h: 3 + (s % 2) * 3, w: 15, d: 11, setback: 7, side: 1, roof: s % 3, pool: true, px: 4 },
      20,
      32,
      13,
      s * 91,
      0,
    );
  });
}
const seen = new Set<string>();
for (const s of SITES) {
  const k = s.kind + (s.seed % 3);
  if (seen.has(k)) continue;
  seen.add(k);
  one('port ' + k, (b) => harbour(stub(b), s));
}
const shape = { at: () => 3, inland: false, fields: [], fills: [], water: 0 } as unknown as WorldShape;
for (const a of AIRFIELDS)
  if (!only || `field ${a.id}`.includes(only)) {
    const f = buildField(a, shape);
    f.parts.forEach((p, i) => check(`field ${a.id} ${i} (${Math.round(p.x)},${Math.round(p.z)})`, p.m, 1, 1500));
  }
// ---- built against the real world: roads, bridges and a few blocks of every district
if (!only || /road|bridge|block/.test(only)) {
  const f: Record<string, Uint8Array> = {};
  for (const n of WORLD_FILES) f[n] = new Uint8Array(readFileSync('public/assets/world/' + n));
  const W = new Shape(await decodeWorld(f)),
    map = new BlockMap(W.blocks);
  W.roads.paths.forEach((p, id) => {
    for (const lod of [0, 1]) {
      const r = buildRoad(W, id, 1, lod);
      if (r.m) check(`road ${id} ${p.name || p.kind} lod${lod}`, r.m, 1, 900);
    }
    p.bridges.forEach((q, k) => {
      if (q.type in TOWERS)
        for (const lod of [0, 1, 2]) {
          const r = buildBridge(W, id, k, lod);
          if (r.m) check(`bridge ${p.name || id} ${q.type} lod${lod}`, r.m, 8, 1500);
        }
    });
  });
  for (const [x, z] of [
    [256, -256],
    [-256, 256],
    [768, -768],
    [-1280, 256],
    [7424, -2816],
    [7424, 1792],
    [5376, -5888],
    [2304, -8960],
    [-4864, 2816],
    [-8960, 4352],
  ]) {
    const c = buildChunk(W, map, 0, x, z);
    if (c.m) check(`block ${x} ${z}`, c.m, MESH_K[0], 1500);
  }
}
console.log('done');
