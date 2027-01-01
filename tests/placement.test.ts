/// <reference types="node" />
/** Trees and buildings belong beside roads, not on them, and trees neither inside buildings nor through parked cars. Approach lights stand where pilots expect them. */
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildField } from '../src/airfield/build';
import { SDF_CELL, fieldFrame, fieldSdf } from '../src/airfield/surface';
import { CELL, MESH_K, SOLID_N, buildChunk } from '../src/city/chunk';
import { corridor, roadside, useRoads } from '../src/city/corridor';
import { SITES } from '../src/city/harbour';
import { hoods } from '../src/city/hoods';
import { LANDMARKS } from '../src/city/landmarks';
import {
  BlockMap,
  CAR_ART,
  CAR_LOC,
  FLAG,
  GRIDS,
  gridAt,
  isArt,
  mayBeBuilt,
  toGrid,
  toWorld,
} from '../src/city/lattice';
import { PARKED_N } from '../src/city/parking';
import { buildRoad } from '../src/city/roadmesh';
import { seawalls } from '../src/city/seawall';
import { DEG } from '../src/core/math';
import { plantCell } from '../src/nature/place';
import { SIZE } from '../src/nature/species';
import { LIGHT_STRIDE, LM } from '../src/render/lights';
import { SURF } from '../src/sim/gear';
import { AIRFIELDS, obstacleLimit } from '../src/world/design';
import { simWorld } from '../src/world/ground';
import { WORLD_FILES, decodeWorld } from '../src/world/protocol';
import { SEC } from '../src/world/roads';
import { WorldShape } from '../src/world/shape';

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
const cell = (v: number) => (Math.floor(v / 512) + 0.5) * 512;

describe('trees', () => {
  it('keep clear of the main roads in open country', () => {
    const seen = new Set<string>();
    let trees = 0,
      on = 0;
    for (const p of S.roads.paths)
      for (let i = 0; i < p.n; i += 40) {
        const cx = cell(p.x[i]),
          cz = cell(p.z[i]),
          k = cx + ',' + cz;
        if (seen.has(k) || seen.size > 150) continue;
        seen.add(k);
        const c = plantCell(S, map, cx, cz).pos;
        for (let j = 0; j < c.length; j += 4) {
          trees++;
          if (roadside(cx + c[j], cz + c[j + 2], c[j + 1], 1)) on++;
        }
      }
    expect(trees).toBeGreaterThan(50000);
    expect(on).toBe(0);
  });
  it('stand neither in streets, nor in buildings, nor in parked cars', () => {
    const W = [0, 0],
      bad = { street: 0, building: 0, car: 0 },
      towns = ['Alder Falls', 'Redstone', 'Belleview'].map((n) => GRIDS.find((g) => g.name === n)!);
    let trees = 0;
    // most cells in the city, some in towns whose streets run at an angle to the terrain
    for (let n = 0; n < 90; n++) {
      const g = n % 5 === 4 ? towns[((n - 4) / 5) % 3] : GRIDS[0];
      toWorld(g, (g.i0 + ((n * 37) % g.ni)) * g.cu, (g.j0 + ((n * 101) % g.nj)) * g.cv, W);
      const cx = cell(W[0]),
        cz = cell(W[1]);
      if (gridAt(cx, cz) !== g) continue;
      const t = plantCell(S, map, cx, cz).pos;
      if (!t.length) continue;
      const c = buildChunk(S, map, 0, cx, cz),
        s = c.solids,
        p = c.parked;
      for (let j = 0; j < t.length; j += 4) {
        const x = t[j],
          z = t[j + 2];
        trees++;
        if (gridAt(cx + x, cz + z) !== g) continue;
        toGrid(g, cx + x, cz + z, W);
        const a = Math.floor(W[0] / g.cu),
          b = Math.floor(W[1] / g.cv),
          q = map.index(g, a, b),
          f = q < 0 ? 0 : map.d[q + 1],
          u = W[0] - a * g.cu,
          v = W[1] - b * g.cv,
          half = (l: number, m: number) => (isArt(l, m) ? CAR_ART : CAR_LOC);
        // streets along open land belong to blocks without buildings, too
        if (
          (f & FLAG.N && v < half(b, g.av)) ||
          (f & FLAG.S && g.cv - v < half(b + 1, g.av)) ||
          (f & FLAG.W && u < half(a, g.au)) ||
          (f & FLAG.E && g.cu - u < half(a + 1, g.au))
        )
          bad.street++;
        for (let i = 0; i < s.length; i += SOLID_N) {
          const dx = x - s[i],
            dz = z - s[i + 1],
            q = Math.cos(s[i + 2]),
            r = Math.sin(s[i + 2]);
          if (
            Math.abs(dx * q + dz * r) < s[i + 3] &&
            Math.abs(-dx * r + dz * q) < s[i + 4] &&
            s[i + 5] < t[j + 1] + 2 &&
            // those of a roof garden stand on the building, behind its parapet
            s[i + 6] > t[j + 1] + 1.3
          ) {
            bad.building++;
            break;
          }
        }
        for (let i = 0; i < p.length; i += PARKED_N) {
          const dx = x - p[i],
            dz = z - p[i + 2];
          if (Math.abs(dx * p[i + 3] + dz * p[i + 4]) < 2.3 && Math.abs(-dx * p[i + 4] + dz * p[i + 3]) < 0.95) {
            bad.car++;
            break;
          }
        }
      }
    }
    expect(trees).toBeGreaterThan(20000);
    expect(bad).toEqual({ street: 0, building: 0, car: 0 });
  });
});

describe('buildings', () => {
  it('keep clear of the main roads and of the decks of elevated ones', () => {
    const seen = new Set<string>(),
      bad: string[] = [];
    let n = 0;
    for (const p of S.roads.paths)
      for (let i = 0; i < p.n; i += 25) {
        const cx = cell(p.x[i]),
          cz = cell(p.z[i]),
          k = cx + ',' + cz;
        if (seen.has(k)) continue;
        seen.add(k);
        const s = buildChunk(S, map, 0, cx, cz).solids;
        for (let j = 0; j < s.length; j += SOLID_N) {
          n++;
          const c = Math.cos(s[j + 2]),
            q = Math.sin(s[j + 2]);
          if (corridor(cx + s[j], cz + s[j + 1]) > Math.hypot(s[j + 3], s[j + 4])) continue;
          for (let a = -1; a <= 1; a += 0.5)
            for (let b = -1; b <= 1; b += 0.5) {
              const x = cx + s[j] + a * s[j + 3] * c - b * s[j + 4] * q,
                z = cz + s[j + 1] + a * s[j + 3] * q + b * s[j + 4] * c;
              if (corridor(x, z) < 0 && S.roads.y < s[j + 6] && roadside(x, z, s[j + 5], 1))
                bad.push(`${x.toFixed(0)}, ${z.toFixed(0)}`);
            }
        }
      }
    expect(n).toBeGreaterThan(20000);
    expect(bad).toEqual([]);
  });
});

describe('roads', () => {
  it('are never buried, not even in front of tunnels or beside a higher ramp', () => {
    const bad: string[] = [];
    let n = 0,
      tunnels = 0;
    for (const p of S.roads.paths)
      for (let i = 1; i < p.n - 1; i++) {
        const a = p.mode[i],
          b = p.mode[i + 1];
        if (a === 2 && p.mode[i - 1] !== 2) tunnels++;
        if (a === 1 || b === 1 || (a && b)) continue;
        for (let t = a ? -0.5 : 0; t <= (b ? 1.5 : 1); t += 0.25)
          for (const o of [-0.5, 0, 0.5]) {
            const m = (v: Float64Array) => v[i] + (v[i + 1] - v[i]) * t,
              x = m(p.x) + p.rx[i] * o * p.w,
              z = m(p.z) + p.rz[i] * o * p.w;
            n++;
            if (S.at(x, z) > m(p.y) + 0.02) bad.push(`${p.name} ${i}`);
          }
      }
    expect(n).toBeGreaterThan(50000);
    expect(tunnels).toBeGreaterThan(15);
    expect(bad).toEqual([]);
  });
});

describe('altitude', () => {
  const span = (m: { pos: Int16Array; count: number; y: number }, k: number) => {
    let lo = 1e9,
      hi = -1e9;
    for (let i = 0; i < m.count; i++) {
      const y = m.y + (m.pos[i * 4 + 1] / 64) * k;
      lo = Math.min(lo, y);
      hi = Math.max(hi, y);
    }
    return [lo, hi];
  };
  it('mountain towns stand on the ground at every level of detail', () => {
    let n = 0;
    for (const g of GRIDS) {
      const h = S.at(g.ox, g.oz);
      if (h < 300) continue;
      for (const lv of [0, 1, 2, 3]) {
        const s = CELL[lv],
          cx = (Math.floor(g.ox / s) + 0.5) * s,
          cz = (Math.floor(g.oz / s) + 0.5) * s,
          m = buildChunk(S, map, lv, cx, cz).m;
        if (!m) continue;
        n++;
        const [lo, hi] = span(m, MESH_K[lv]);
        expect(lo, `${g.name} ${lv}`).toBeGreaterThan(h - 200);
        expect(hi, `${g.name} ${lv}`).toBeLessThan(h + 250);
        expect(hi).toBeGreaterThan(h - 60);
      }
    }
    expect(n).toBeGreaterThan(5);
  });
  it('mountain roads are drawn at their height', () => {
    let n = 0;
    for (const p of S.roads.paths)
      for (let s = 0; s * SEC < p.n - 1; s += 3) {
        const a = s * SEC,
          b = Math.min(p.n - 1, a + SEC);
        if (p.y[a] < 400) continue;
        const m = buildRoad(S, p.id, s, 1).m;
        if (!m) continue;
        n++;
        const [, hi] = span(m, 1);
        let top = -1e9;
        for (let i = a; i <= b; i++) top = Math.max(top, p.y[i]);
        expect(hi - top, `${p.name} ${s}`).toBeGreaterThan(-60);
        expect(hi - top, `${p.name} ${s}`).toBeLessThan(15);
      }
    expect(n).toBeGreaterThan(50);
  });
});

describe('the city', () => {
  it('streams every square that holds a building', () => {
    const lost: string[] = [],
      W = [0, 0],
      see = (what: string, x: number, z: number) => {
        for (const s of new Set(CELL))
          if (!mayBeBuilt((Math.floor(x / s) + 0.5) * s, (Math.floor(z / s) + 0.5) * s, s))
            lost.push(what + ' ' + Math.round(x) + ' ' + Math.round(z));
      };
    let blocks = 0;
    for (const g of GRIDS)
      for (let j = g.j0; j < g.j0 + g.nj; j++)
        for (let i = g.i0; i < g.i0 + g.ni; i++)
          if (map.kind(g, i, j)) {
            blocks++;
            toWorld(g, (i + 0.5) * g.cu, (j + 0.5) * g.cv, W);
            see('block of ' + g.name, W[0], W[1]);
          }
    for (const h of hoods(S)) for (const l of h.lots) see(h.name, l.x, l.z);
    for (const w of seawalls(S)) see('seawall', (w.ax + w.bx) / 2, (w.az + w.bz) / 2);
    for (const l of LANDMARKS) see(l.kind, l.x, l.z);
    for (const l of SITES) see(l.kind, l.x, l.z);
    expect(blocks).toBeGreaterThan(60000);
    expect(lost).toEqual([]);
  });
  it('leaves the ends of the runways free: no house or tree in the clear zone, nothing through the approach surface', () => {
    let zones = 0,
      things = 0;
    const bad: string[] = [];
    for (const a of AIRFIELDS)
      for (const r of a.runways)
        for (const e of [-1, 1]) {
          const t = r.hdg * DEG,
            ux = Math.sin(t) * e,
            uz = -Math.cos(t) * e,
            cells = new Set<string>(),
            at = (s: number, q: number) =>
              [r.x * 1000 + ux * (r.len / 2 + s) - uz * q, r.z * 1000 + uz * (r.len / 2 + s) + ux * q] as const;
          zones++;
          expect(obstacleLimit(...at(300, 0))).toBe(-Infinity);
          if (a.id === 'meridian' || a.id === 'solana') {
            // the approaches to the two large airports and to their parallel runways lie side by side: the lowest surface counts
            expect(obstacleLimit(...at(2060, 0))).toBeLessThanOrEqual(a.elev + 40 + 1e-6);
          } else {
            expect(obstacleLimit(...at(2060, 0))).toBeCloseTo(a.elev + 40, 6);
            expect(obstacleLimit(...at(300, 900))).toBe(Infinity);
            expect(obstacleLimit(...at(-300, 0))).toBe(Infinity);
          }
          for (let s = 0; s < 2200; s += 200)
            for (let q = -400; q <= 400; q += 200) {
              const [x, z] = at(s, q);
              cells.add(cell(x) + ',' + cell(z));
            }
          for (const c of cells) {
            const [cx, cz] = c.split(',').map(Number),
              b = buildChunk(S, map, 1, cx, cz).solids,
              p = plantCell(S, map, cx, cz);
            for (let k = 0; k < b.length; k += SOLID_N) {
              things++;
              if (b[k + 6] > obstacleLimit(cx + b[k], cz + b[k + 1]))
                bad.push(a.id + ' building ' + Math.round(cx + b[k]) + ' ' + Math.round(cz + b[k + 1]));
            }
            for (let k = 0; k < p.pos.length; k += 4) {
              things++;
              if (
                p.pos[k + 1] + SIZE[p.aux[k] & 7][0] * p.pos[k + 3] - 0.2 >
                obstacleLimit(cx + p.pos[k], cz + p.pos[k + 2])
              )
                bad.push(a.id + ' tree');
            }
          }
        }
    expect(zones).toBe(16);
    expect(things).toBeGreaterThan(20000);
    expect(bad).toEqual([]);
  });
});

describe('pavement', () => {
  it('carries wheels exactly where it is drawn, shoulders and rounded corners included', () => {
    const world = simWorld(S, []),
      hit = { h: 0, nx: 0, ny: 1, nz: 0, surf: 0 };
    for (const a of AIRFIELDS) {
      const fr = fieldFrame(a),
        sdf = fieldSdf(a);
      let on = 0;
      for (let i = 3; i < fr.nx * fr.nz; i += 7) {
        const d = (sdf[i * 2] - 127.5) / 127.5;
        if (Math.abs(d) < 0.02) continue;
        const x = fr.x0 + ((i % fr.nx) + 0.5) * SDF_CELL,
          z = fr.z0 + (Math.floor(i / fr.nx) + 0.5) * SDF_CELL;
        // most of a field is grass far from any pavement
        if (d < -0.99 && i % 5) continue;
        world.ground(x, z, hit);
        const hard = hit.surf === SURF.CONCRETE || hit.surf === SURF.ASPHALT;
        if (hard !== d > 0) throw new Error(`${a.id}: ${x}, ${z} is ${hit.surf}, drawn at ${d}`);
        if (d > 0) on++;
      }
      expect(on).toBeGreaterThan(a.id === 'mirage' ? 1500 : 9000);
    }
  });
});

describe('approach path indicators', () => {
  it('stand left of both landing directions, on the grass, with the steepest unit next to the runway', () => {
    for (const a of AIRFIELDS) {
      const f = buildField(a, S),
        fr = fieldFrame(a),
        l = [...f.lights, ...f.signals],
        papi: number[][] = [];
      for (let i = 0; i < l.length; i += LIGHT_STRIDE)
        if (Math.floor(l[i + 7]) === LM.PAPI)
          papi.push([l[i] + f.lx, l[i + 2] + f.lz, l[i + 8], l[i + 9], l[i + 10] / DEG]);
      expect(papi.length).toBe(a.id === 'mirage' ? 0 : a.runways.length * 8);
      for (const r of a.runways)
        for (const e of papi.length ? [-1, 1] : []) {
          const t = r.hdg * DEG,
            ux = Math.sin(t),
            uz = -Math.cos(t),
            own = papi
              .map((p) => {
                const dx = p[0] - r.x * 1000,
                  dz = p[1] - r.z * 1000;
                return { al: dx * ux + dz * uz, ac: dx * -uz + dz * ux, p };
              })
              .filter((q) => {
                const s = r.len / 2 - (r.shift?.[e < 0 ? 0 : 1] ?? 0) - q.al * e;
                return s > 309 && s < 361 && Math.abs(q.ac) < 100;
              })
              .sort((x, y) => Math.abs(x.ac) - Math.abs(y.ac));
          expect(own.length).toBe(4);
          own.forEach((q, i) => {
            expect(Math.sign(q.ac)).toBe(e); // landing against the direction of this end, that is the left side
            expect(q.p[2] * ux * e + q.p[3] * uz * e).toBeGreaterThan(0.999); // shines towards the approach
            expect(q.p[4]).toBeCloseTo(3.5 - i / 3, 3);
            expect(Math.abs(q.ac) - r.wid / 2).toBeCloseTo(15 + 9 * i, 3);
            const x = Math.round((q.p[0] - fr.x0) / SDF_CELL - 0.5),
              z = Math.round((q.p[1] - fr.z0) / SDF_CELL - 0.5);
            expect(f.sdf[(z * fr.nx + x) * 2]).toBeLessThan(110); // clear of taxiways
          });
        }
    }
  });
});
