/// <reference types="node" />
import { readFileSync } from 'node:fs';
import * as THREE from 'three/webgpu';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { buildField } from '../src/airfield/build';
import { showItems } from '../src/airfield/fields';
import { buildChunk } from '../src/city/chunk';
import { corridor, useRoads } from '../src/city/corridor';
import { courses, foot } from '../src/city/golf';
import type { Course } from '../src/city/golf';
import {
  BlockMap,
  FLAG,
  GRIDS,
  K,
  METRO,
  extent,
  gridAt,
  inStreet,
  mayBeBuilt,
  nearestTowns,
  toGrid,
  toWorld,
} from '../src/city/lattice';
import { MeshBuf, PALETTE, POS_K, degree, pack, transfer, weight } from '../src/city/mesh';
import { unwrap, wrap } from '../src/city/parcel';
import { LAYER } from '../src/render/shadows';
import { AIRFIELDS, GATE, PIERS, PITS } from '../src/world/design';
import { HUB } from '../src/world/hub';
import { WORLD_FILES, decodeWorld } from '../src/world/protocol';
import type { WorldData } from '../src/world/shape';
import { WorldShape } from '../src/world/shape';

const hub = (a: { id: string }) => a.id === HUB.id;
let D: WorldData, S: WorldShape, map: BlockMap, golf: Course[];
beforeAll(async () => {
  const f: Record<string, Uint8Array> = {};
  for (const n of WORLD_FILES)
    f[n] = new Uint8Array(readFileSync(new URL('../public/assets/world/' + n, import.meta.url)));
  D = await decodeWorld(f);
  S = new WorldShape(D);
  useRoads(S.roads);
  map = BlockMap.from(D.blocks!);
  golf = courses(S, map);
});
const w = [0, 0];
/** Can a boat get `far` metres away from a point, over water at least `deep` metres deep? */
function sails(x: number, z: number, far: number, deep = 0.5): boolean {
  const C = 14,
    seen = new Set([0]),
    q = [[0, 0]];
  while (q.length) {
    const [i, j] = q.pop()!;
    if (Math.hypot(i, j) * C > far) return true;
    for (const [a, b] of [
      [i + 1, j],
      [i - 1, j],
      [i, j + 1],
      [i, j - 1],
    ]) {
      const k = b * 4096 + a;
      if (seen.has(k) || S.at(x + a * C, z + b * C) > -deep || S.inland) continue;
      seen.add(k);
      q.push([a, b]);
    }
  }
  return false;
}

describe('golf courses', () => {
  it('have a club house and enough holes, all on their own dry grass', () => {
    for (const { p, route } of golf) {
      expect(route.club).not.toBeNull();
      expect(route.holes.length).toBeGreaterThanOrEqual(7);
      for (const h of route.holes)
        for (let i = 0; i < h.line.length; i += 2) {
          const [x, z] = [h.line[i], h.line[i + 1]],
            g = gridAt(x, z)!;
          expect(p.sd(x, z)).toBeGreaterThan(30);
          expect(S.at(x, z)).toBeGreaterThan(1);
          expect(S.inland).toBeFalsy();
          expect(corridor(x, z)).toBeGreaterThan(20);
          toGrid(g, x, z, w);
          const a = Math.floor(w[0] / g.cu),
            b = Math.floor(w[1] / g.cv),
            k = map.index(g, a, b);
          expect(map.d[k]).toBe(K.GOLF);
          expect(inStreet(g, a, b, w[0] - a * g.cu, w[1] - b * g.cv, map.d[k + 1], 10)).toBeFalsy();
        }
    }
  });
  it('never cross two fairways, nor lead one over the club house', () => {
    for (const { route } of golf)
      route.holes.forEach((h, n) => {
        for (let i = 0; i < h.line.length; i += 2) {
          const [x, z] = [h.line[i], h.line[i + 1]];
          expect(Math.hypot(x - route.club!.x, z - route.club!.z)).toBeGreaterThan(55);
          route.holes.forEach((o, m) => {
            if (m !== n) expect(foot(o, x, z).d, `holes ${n + 1} and ${m + 1}`).toBeGreaterThan(35);
          });
        }
      });
  });
});

describe('lakes in the suburbs', () => {
  it('lie a little below the gardens around them, far from the main roads', () => {
    const lakes = S.fills.filter((f) => f.kind === 'pit');
    expect(lakes.length).toBe(PITS.flat().length);
    for (const { p, h } of lakes) {
      expect(S.at((p.x0 + p.x1) / 2, (p.z0 + p.z1) / 2)).toBeLessThan(h - 3);
      expect(S.inland).toBeTruthy();
      expect(S.water).toBe(h);
      for (let i = 0; i < p.s.length; i += 4) {
        const [x, z, ex, ez] = p.s.subarray(i, i + 4),
          l = Math.hypot(ex, ez),
          X = x + (ez / l) * 18,
          Z = z - (ex / l) * 18;
        expect(corridor(x, z)).toBeGreaterThan(60);
        if (lakes.some((f) => f.p.sd(X, Z) > -14)) continue; // the arm of the lake begins here
        expect(S.at(X, Z)).toBeGreaterThan(h + 0.5);
        expect(S.at(X, Z)).toBeLessThan(h + 3.5);
      }
    }
  });
  it('are left alone by every street', () => {
    const g = GRIDS[0];
    let n = 0;
    for (const box of PITS.flat())
      for (let i = box[0] - 1; i <= box[2]; i++)
        for (let j = box[1] - 1; j <= box[3]; j++) {
          const f = map.d[map.index(g, i, j) + 1];
          for (const [flag, u, v, du, dv] of [
            [FLAG.N, i, j, 1, 0],
            [FLAG.S, i, j + 1, 1, 0],
            [FLAG.W, i, j, 0, 1],
            [FLAG.E, i + 1, j, 0, 1],
          ]) {
            if (!(f & flag)) continue;
            n++;
            for (let t = 0; t <= 1; t += 0.05) {
              toWorld(g, (u + du * t) * g.cu, (v + dv * t) * g.cv, w);
              const y = S.at(w[0], w[1]);
              expect(!S.inland || y > S.water, `street at ${w.map(Math.round)}`).toBeTruthy();
            }
          }
        }
    expect(n).toBeGreaterThan(300);
  });
});

describe('harbours, gate and river mouths', () => {
  it('has every pier start at a quay and its boats in deep water', () => {
    for (const { foot: f, step, n, hdg, len } of PIERS)
      for (let i = 0; i < n; i++) {
        const x = (f[0] + step[0] * i) * 1000,
          z = (f[1] + step[1] * i) * 1000,
          s = Math.sin((hdg * Math.PI) / 180),
          c = -Math.cos((hdg * Math.PI) / 180);
        expect(S.at(x - s * 6, z - c * 6), `pier at ${x}, ${z}`).toBeGreaterThan(1);
        for (let d = 20; d <= len; d += 8)
          for (const o of [-20, 0, 20])
            expect(S.at(x + s * d + c * o, z + c * d - s * o), `pier at ${x}, ${z}: ${d}, ${o}`).toBeLessThan(-1.2);
      }
  });
  it('has every marina open to the sea', () => {
    for (const f of S.fills.filter((q) => q.name === 'marina' && q.kind === 'cut')) {
      let wet = 0;
      for (let x = f.p.x0 + 12; x < f.p.x1; x += 40)
        for (let z = f.p.z0 + 12; z < f.p.z1; z += 40) {
          if (f.p.sd(x, z) < 10 || S.at(x, z) > -1.8) continue;
          wet++;
          expect(sails(x, z, 1500, 1.8), `marina at ${x}, ${z}`).toBeTruthy();
        }
      expect(wet).toBeGreaterThan(0);
    }
  });
  it('brings the highway down to the ground at the gate of the air base', () => {
    const base = AIRFIELDS.find((a) => a.id === 'halcyon')!,
      ends = S.roads.paths.map((r) => ({
        d: Math.hypot(r.x[r.n - 1] - GATE.x * 1000, r.z[r.n - 1] - GATE.z * 1000),
        r,
      })),
      { d, r } = ends.reduce((a, b) => (b.d < a.d ? b : a));
    expect(d).toBeLessThan(2);
    expect(Math.abs(r.y[r.n - 1] - base.elev)).toBeLessThan(0.15);
  });
  it('lets every river reach the open sea or another river', () => {
    const d = D.rivers,
      v = new DataView(d.buffer, d.byteOffset),
      n = v.getUint32(0, true),
      off = Array.from({ length: n + 1 }, (_, i) => v.getUint32(8 + i * 4, true)),
      at = (i: number, k: number) => v.getFloat32(8 + (n + 1) * 4 + (i * 4 + k) * 4, true);
    let shut = 0;
    for (let r = 0; r < n; r++) {
      const e = off[r + 1] - 1;
      if (at(e, 3) > 0.35) continue;
      const [x, z] = [at(e, 0), at(e, 1)];
      // straight on from the mouth, not back up the river
      if (!sails(x, z, 700)) shut++;
    }
    expect(shut).toBeLessThanOrEqual(1);
  });
});

describe('buildings', () => {
  it('of an airfield stay in the picture where no shadow map reaches', () => {
    const o = new THREE.Group(),
      body = new THREE.Mesh(),
      shade = new THREE.Mesh();
    body.layers.set(LAYER.MAIN);
    body.layers.enable(LAYER.MIRROR);
    shade.layers.set(LAYER.SHADOW_NEAR);
    shade.layers.enable(LAYER.SHADOW_FAR);
    o.add(body, shade);
    const item = { o, x: 0, z: 0, y: 5, r0: 2200, r: 5500, detail: true };
    const seen = (d: number) => {
      showItems([item], [d, 5, 0]);
      return [o.visible && body.visible, o.visible && shade.visible];
    };
    expect(seen(1500)).toEqual([false, false]);
    expect(seen(2500)).toEqual([true, true]);
    expect(seen(4500)).toEqual([true, false]);
    expect(seen(2500)).toEqual([true, true]);
    expect(seen(6000)).toEqual([false, false]);
  });
  it('of a town are all there from afar', () => {
    for (const g of GRIDS.slice(2)) {
      const count = [0, 0];
      const step = (level: number, size: number) => {
        for (let x = Math.floor((g.ox - 3000) / 4096) * 4096 + size / 2; x < g.ox + 3000 + 4096; x += size)
          for (let z = Math.floor((g.oz - 3000) / 4096) * 4096 + size / 2; z < g.oz + 3000 + 4096; z += size)
            if (mayBeBuilt(x, z, size)) count[level - 2] += buildChunk(S, map, level, x, z).solids.length;
      };
      step(2, 1024);
      step(3, 4096);
      expect(count[1], g.name).toBe(count[0]);
      expect(count[1], g.name).toBeGreaterThan(0);
    }
  });
  it('of an airfield wait in small parcels and come out as they were', async () => {
    let raw = 0,
      small = 0;
    for (const a of AIRFIELDS)
      for (const { m } of buildField(a, S).parts) {
        const p = pack(m),
          { z, bits, bytes, ...rest } = await wrap(p),
          { v, idx, ...was } = p,
          out = await unwrap({ z, bits, count: p.count, total: p.total });
        expect(rest).toEqual(was);
        expect(bytes).toBe(weight(p));
        // compared as bytes: thousands of numbers one by one take the test tool seconds
        for (const [x, y] of [
          [v, out.v],
          [idx, out.idx],
        ])
          // prettier-ignore
          expect(x && Buffer.compare(Buffer.from(x.buffer, x.byteOffset, x.byteLength), Buffer.from(y!.buffer, y!.byteOffset, y!.byteLength))).toBe(x && 0);
        expect(out.idx?.constructor).toBe(idx?.constructor);
        raw += bytes;
        small += z.byteLength;
      }
    expect(raw).toBeGreaterThan(4e7);
    expect(small / raw).toBeLessThan(0.17);
  });
  it('of an airfield have a version for every distance up to 45 km', () => {
    for (const a of AIRFIELDS) {
      const { parts, lx, lz } = buildField(a, S),
        // of the large airport some small things belong to no group: nobody can see them from so far away
        near = parts.filter((p) =>
          hub(a) ? p.group! >= 0 && !p.least : !p.r0 && parts.some((q) => q.x === p.x && q.z === p.z && q.r === 14000),
        ),
        far = parts.filter((p) => p.scale);
      expect(near.length).toBeGreaterThan(0);
      if (!hub(a)) expect(far.map((p) => [p.x, p.z])).toEqual([[lx, lz]]);
      const memory = parts.flatMap((p) => transfer(pack(p.m)));
      expect(new Set(memory).size, 'buffers handed over twice').toBe(memory.length);
      for (const p of near)
        for (let bearing = 0; bearing < 6.28; bearing += 0.7)
          for (let d = 100; d < 40000; d *= 1.07) {
            const eye = [p.x + Math.sin(bearing) * d, p.z - Math.cos(bearing) * d],
              shown = parts.filter((q) => {
                const e = Math.hypot(eye[0] - q.x, eye[1] - q.z);
                return e < q.r && e >= (q.r0 ?? 0) && (q.scale ? q.group === p.group : q.x === p.x && q.z === p.z);
              });
            expect(shown.length, `${a.id} ${p.x},${p.z} from ${d.toFixed()} m`).toBeGreaterThan(0);
          }
    }
  });
  it('of the large airport show the same one by one as in the large pieces that stand for them', () => {
    const { parts } = buildField(AIRFIELDS.find(hub)!, S),
      /** surface and middle of what is drawn at a degree of fullness */
      sum = (list: typeof parts, d: number) => {
        const o = [0, 0, 0, 0];
        for (const { x, z, m, scale = 1 } of list) {
          const k = scale / POS_K,
            at = (i: number) => [m.pos[i * 4] * k + x, m.pos[i * 4 + 1] * k, m.pos[i * 4 + 2] * k + z];
          for (let t = 0; t < m.cuts![d]; t += 3) {
            const [a, b, c] = [at(m.idx[t]), at(m.idx[t + 1]), at(m.idx[t + 2])],
              [p, q] = [b, c].map((v) => v.map((w, i) => w - a[i])),
              s = Math.hypot(p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]) / 2;
            o[0] += s;
            for (let i = 0; i < 3; i++) o[i + 1] += ((a[i] + b[i] + c[i]) / 3) * s;
          }
        }
        return o.map((v, i) => (i ? v / o[0] : v));
      };
    const large = parts.filter((p) => p.least);
    expect(large.length).toBeLessThan(9);
    expect(new Set(large.map((p) => p.group)).size).toBe(large.length);
    for (const g of large) {
      const of = parts.filter((p) => p.group === g.group && p !== g);
      expect(of.length).toBeGreaterThan(0);
      for (const m2 of [1024, 400, g.least!]) {
        const d = degree(m2),
          [one, many] = [sum([g], d), sum(of, d)];
        expect(g.m.cuts![d]).toBe(of.reduce((s, p) => s + p.m.cuts![d], 0));
        if (!many[0]) continue;
        expect(one[0] / many[0]).toBeCloseTo(1, 2);
        for (let i = 1; i < 4; i++) expect(Math.abs(one[i] - many[i])).toBeLessThan(0.1);
      }
      // everything that is large enough is in one of them
      expect(g.m.tris * 3).toBe(of.reduce((s, p) => s + p.m.cuts![degree(g.least!)], 0));
    }
    for (const p of parts) if (p.r === 14000 && !(p.group! >= 0)) expect(p.m.cuts![degree(large[0].least!)]).toBe(0);
  });
  it('get materials and colours that exist, in the whole city and at the golf clubs', () => {
    const use = MeshBuf.prototype.use,
      bad: string[] = [];
    let where = '';
    const spy = vi.spyOn(MeshBuf.prototype, 'use').mockImplementation(function (this: MeshBuf, mat, col, seed, ext) {
      if (!Number.isInteger(mat) || !(col >= 0 && col < PALETTE.length) || Number.isNaN(seed ?? 0))
        bad.push(`${where}: ${mat} ${col} ${seed}`);
      return use.call(this, mat, col, seed, ext);
    });
    const at: number[][] = golf.map((c) => [c.route.club!.x, c.route.club!.z]);
    for (let n = 0; n < 220; n++) at.push([((n * 7919) % 50000) - 25500, ((n * 5701) % 49000) - 27500]);
    for (const [x, z] of at) {
      where = `${x.toFixed()},${z.toFixed()}`;
      buildChunk(S, map, 0, (Math.floor(x / 512) + 0.5) * 512, (Math.floor(z / 512) + 0.5) * 512);
    }
    spy.mockRestore();
    expect(bad).toEqual([]);
  });
});

describe('street plans', () => {
  it('of the four nearest towns are in use, whichever were before', () => {
    const out = GRIDS.slice(0, 6);
    for (const [x, z] of [
      [25000, 5000],
      [-48000, -17000],
      [38000, 90000],
      [-165000, 45000],
      [0, 0],
      [26000, 6000],
    ]) {
      nearestTowns(x, z, out);
      const d = (g: (typeof GRIDS)[number]) => Math.hypot(g.ox - x, g.oz - z),
        want = GRIDS.slice(2).sort((a, b) => d(a) - d(b));
      expect(out.map((g) => g.name)).toEqual([...GRIDS.slice(0, 2), ...want.slice(0, 4)].map((g) => g.name));
    }
  });
  it('of towns lie apart, and are alike in what the ground shader takes for granted', () => {
    const towns = GRIDS.slice(2),
      [t] = towns;
    for (const g of towns) {
      expect([g.cv, g.au, g.av, g.warp]).toEqual([t.cv, t.au, t.av, 0]);
      const r = extent(g);
      for (const h of towns)
        if (h !== g) expect(Math.max(Math.abs(g.ox - h.ox), Math.abs(g.oz - h.oz))).toBeGreaterThan(r + extent(h));
      expect(
        g.ox - r > METRO.x1 || g.ox + r < METRO.x0 || g.oz - r > METRO.z1 || g.oz + r < METRO.z0,
        `${g.name} beside the city`,
      ).toBe(true);
    }
  });
});
