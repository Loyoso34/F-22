/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { GRIDS, toGrid, toWorld } from '../src/city/lattice';
import { CYCLE, carHash, typeOf } from '../src/city/slots';
import { buildRoad, roadLamps } from '../src/city/roadmesh';
import { LIGHT_STRIDE, LM } from '../src/render/lights';
import { AIRFIELDS } from '../src/world/design';
import { WORLD_FILES, decodeWorld } from '../src/world/protocol';
import { SEC } from '../src/world/roads';
import { WorldShape } from '../src/world/shape';
import { BORDER, HN, QUADS, TN, makeTile } from '../src/world/tilegen';

let S: WorldShape;
beforeAll(async () => {
  const f: Record<string, Uint8Array> = {};
  for (const n of WORLD_FILES)
    f[n] = new Uint8Array(readFileSync(new URL('../public/assets/world/' + n, import.meta.url)));
  S = new WorldShape(await decodeWorld(f));
});

describe('terrain', () => {
  it('is deterministic, continuous and flat under every runway', () => {
    const T = S;
    for (const a of AIRFIELDS)
      for (const r of a.runways) {
        const t = (r.hdg * Math.PI) / 180;
        for (let k = -10; k <= 10; k++) {
          const x = r.x * 1000 + (Math.sin(t) * r.len * k) / 20,
            z = r.z * 1000 - (Math.cos(t) * r.len * k) / 20;
          expect(Math.abs(T.at(x, z) - a.elev)).toBeLessThan(0.05);
        }
      }
    let worst = 0;
    for (let k = 0; k < 4000; k++) {
      const x = -90000 + k * 0.5,
        z = -20000,
        h = T.at(x, z),
        g = T.at(x + 0.5, z);
      worst = Math.max(worst, Math.abs(h - g));
    }
    expect(worst).toBeLessThan(1.5);
  });
  it('tiles know where they hold rivers and lakes', () => {
    const R = S.river,
      size = 2048;
    let wet = 0,
      dry = 0;
    for (let i = 0; i < R.length && wet + dry < 200; i += 10 * 211) {
      const t = makeTile(S, Math.floor(R[i] / size) * size, Math.floor(R[i + 1] / size) * size, size);
      if (t.sea) continue; // there the map does not tell one water from the other
      for (let q = 0; q < 16; q++) {
        let water = false;
        for (let b = 0; b < QUADS / 4; b++)
          for (let a = 0; a < QUADS / 4; a++) {
            const x = BORDER + ((q & 3) * QUADS) / 4 + a,
              y = BORDER + ((q >> 2) * QUADS) / 4 + b;
            water ||= t.maps[(y * TN + x) * 4 + 2] < 127;
          }
        // the border around a tile counts for the sixteenth next to it
        if (water) expect((t.lakes >> q) & 1).toBe(1);
        if (water) wet++;
        else dry++;
      }
      expect(t.lakes).toBeGreaterThan(0);
    }
    expect(wet).toBeGreaterThan(20);
    expect(dry).toBeGreaterThan(20);
  });
  it('rivers carry the open sky for their banks, but no swell where they meet the sea', () => {
    const R = S.river,
      size = 512,
      read = (x: number, z: number) => {
        const X = Math.floor(x / size) * size,
          Z = Math.floor(z / size) * size,
          m = makeTile(S, X, Z, size).maps,
          at = (v: number) => Math.floor((v / size) * QUADS) + BORDER,
          k = (at(z - Z) * TN + at(x - X)) * 4;
        return { water: m[k + 2] < 127, value: m[k + 3] / 255 };
      };
    let low = 0,
      high = 0;
    for (let i = 0; i < R.length; i += 10 * 97) {
      const level = (R[i + 6] + R[i + 7]) / 2,
        q = read(R[i] + R[i + 2] / 2, R[i + 1] + R[i + 3] / 2);
      if (!q.water || Math.abs(level - 3) < 1.5) continue;
      if (level < 3) {
        expect(q.value, `sheltered at level ${level}`).toBe(0);
        low++;
      } else {
        expect(q.value, `sky at level ${level}`).toBeGreaterThan(0.3);
        high++;
      }
    }
    expect(low).toBeGreaterThan(2);
    expect(high).toBeGreaterThan(20);
  });
  it('draws the waterline of marsh banks where the mesh rises out of the sea', () => {
    // map cells of 4 m, mesh cells of 8 m: at a step in the bank the two used to disagree, which left strips of sea on the land
    let checked = 0,
      apart = 0;
    for (const [X, Z] of [
      [-37376, 53248],
      [-36864, 53248],
      [-36352, 53248],
      [-36864, 53760],
    ]) {
      const { heights, maps } = makeTile(S, X, Z, 512),
        st = QUADS / (HN - 1);
      for (let j = 0; j < QUADS; j++)
        for (let i = 0; i < QUADS; i++) {
          const a = Math.floor(i / st),
            b = Math.floor(j / st),
            at = (p: number, q: number) => heights[((b + q) * HN + a + p) * 2],
            c = [at(0, 0), at(1, 0), at(0, 1), at(1, 1)];
          if (c.some((h) => h > 1.2 || h < -4)) continue;
          const u = ((i % st) + 0.5) / st,
            v = ((j % st) + 0.5) / st,
            m = (c[0] * (1 - u) + c[1] * u) * (1 - v) + (c[2] * (1 - u) + c[3] * u) * v;
          if (Math.abs(m) < 0.02) continue;
          checked++;
          if (maps[((j + BORDER) * TN + i + BORDER) * 4 + 2] < 127 !== m < 0) apart++;
        }
    }
    expect(checked).toBeGreaterThan(5000);
    expect(apart).toBe(0);
  });
});
describe('squares far from water', () => {
  it('have none within reach of a mirror', () => {
    let dry = 0,
      wet = 0;
    for (let z = -12; z < 6; z++)
      for (let x = -9; x < 9; x++) {
        const [x0, z0] = [x * 1024, z * 1024];
        if (!S.inlandOnly(x0, z0, x0 + 1024, z0 + 1024, 20)) {
          wet++;
          continue;
        }
        dry++;
        let sea = 0;
        for (let i = -4; i <= 21; i++) for (let k = -4; k <= 21; k++) if (S.at(x0 + i * 60, z0 + k * 60, 16) < 0) sea++;
        // a ditch between two samples may pass unseen
        expect(sea, `${x} ${z}`).toBeLessThan(3);
      }
    expect(dry).toBeGreaterThan(60);
    expect(wet).toBeGreaterThan(60);
    // something tall can be seen in water far away
    expect(S.inlandOnly(-6144, -6144, -5120, -5120, 200)).toBe(false);
  });
});

describe('roads', () => {
  it('keeps gradients drivable and decks clear of water', () => {
    for (const p of S.roads.paths) {
      const lim = p.kind === 'rural' ? 0.09 : p.kind === 'ramp' ? 0.085 : 0.05;
      for (let i = 1; i < p.n; i++) {
        expect(Math.abs(p.y[i] - p.y[i - 1]) / Math.max(1, p.s[i] - p.s[i - 1])).toBeLessThan(lim);
        if (p.wet[i]) expect(p.y[i] - p.g[i]).toBeGreaterThan(1.5);
      }
    }
  });
  it('offers decks to land on and solid slabs and columns to hit', () => {
    const p = S.roads.paths.find((q) => q.name === 'Halcyon Gate')!,
      i = p.n >> 1,
      y = p.y[i];
    expect(y).toBeGreaterThan(50);
    expect(S.roads.deck(p.x[i], p.z[i], y + 1)).toBeCloseTo(y, 1);
    expect(S.roads.deck(p.x[i], p.z[i], y - 5)).toBeLessThan(-1e8);
    expect(S.roads.hit(p.x[i], y - 1, p.z[i])).toBe(true);
    expect(S.roads.hit(p.x[i], y + 1, p.z[i])).toBe(false);
    expect(S.roads.hit(p.x[i], y - 20, p.z[i])).toBe(false);
  });
  it('builds every section without invalid numbers', () => {
    for (const id of [0, 9, 10, 20])
      for (const lod of [0, 1, 2]) {
        const r = buildRoad(S, id, 1, lod);
        expect(r.cars.every(Number.isFinite)).toBe(true);
        expect(r.lights.every(Number.isFinite)).toBe(true);
      }
  });
  it('has the same lamps from afar as from close up', () => {
    const N = LIGHT_STRIDE,
      key = (x: number, y: number, z: number) => [x, y, z].map((v) => Math.round(v * 2)).join(),
      far = roadLamps(S.roads.paths),
      left = new Map<string, number>();
    for (let i = 0; i < far.length; i += N) {
      expect(far[i + 7]).toBe(LM.ROAD_FAR);
      const k = key(far[i], far[i + 1], far[i + 2]);
      left.set(k, (left.get(k) ?? 0) + 1); // where roads meet two lamps can share a place
    }
    expect(left.size).toBeGreaterThan(6000);
    let near = 0,
      missing = 0;
    for (const p of S.roads.paths)
      for (let s = 0; s * SEC < p.n - 1; s++) {
        const c = Math.min(p.n - 1, s * SEC + SEC / 2),
          l = buildRoad(S, p.id, s, 1).lights;
        for (let i = 0; i < l.length; i += N) {
          if (l[i + 7] !== LM.ROAD) continue; // lights of tunnels
          near++;
          const at = [l[i] + p.x[c], l[i + 1], l[i + 2] + p.z[c]].map((v) => v * 2);
          let found = false;
          for (let k = 0; k < 27 && !found; k++) {
            const n = [k % 3, Math.floor(k / 3) % 3, Math.floor(k / 9)].map((o, a) => Math.round(at[a]) + o - 1).join();
            const c = left.get(n) ?? 0;
            found = c > 0;
            if (c > 1) left.set(n, c - 1);
            else left.delete(n);
          }
          if (!found) missing++;
        }
      }
    expect(near).toBeGreaterThan(6000);
    expect(missing).toBe(0);
    expect(left.size).toBe(0);
  });
});
describe('city', () => {
  it('converts between world and street coordinates', () => {
    for (const g of GRIDS)
      for (const [a, b] of [
        [0.2, 0.3],
        [0.7, 0.6],
      ]) {
        const u = (g.i0 + g.ni * a) * g.cu,
          v = (g.j0 + g.nj * b) * g.cv,
          w = toWorld(g, u, v, [0, 0]),
          q = toGrid(g, w[0], w[1], [0, 0]);
        expect(q[0]).toBeCloseTo(u, 3);
        expect(q[1]).toBeCloseTo(v, 3);
      }
  });
  it('never lets crossing traffic meet', () => {
    // long side of a block: four slots, short side: two; streets along the long side carry traffic on even lines
    const wrap = (n: number) => ((n % CYCLE) + CYCLE) % CYCLE;
    for (let i = 0; i < 8; i++)
      for (let j = 0; j < 8; j += 2)
        for (let n = 0; n < CYCLE; n++) {
          const u = [4 * i, -4 * i].map((k) => wrap(k - n + 2 * j) < 3),
            v = [2 * j, -2 * j].map((k) => wrap(k - n + 4 * i + 4) < 3);
          expect((u[0] || u[1]) && (v[0] || v[1])).toBe(false);
          expect(u[0]).toBe(u[1]);
          expect(v[0]).toBe(v[1]);
        }
  });
  it('mixes vehicle types sensibly', () => {
    const c = [0, 0, 0, 0, 0, 0];
    for (let i = 0; i < 8000; i++) c[typeOf(carHash(i, 37), false)]++;
    expect(c[0]).toBeGreaterThan(3000);
    expect(c.every((n) => n > 60)).toBe(true);
  });
});
