/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { CELL, buildChunk } from '../src/city/chunk';
import { corridor, useRoads } from '../src/city/corridor';
import { course } from '../src/city/course';
import { hoods, walk } from '../src/city/hoods';
import type { Hood, Lane } from '../src/city/hoods';
import { bands } from '../src/city/lanes';
import { BlockMap, CAR_ART, CAR_LOC, FLAG, gridAt, isArt, toGrid } from '../src/city/lattice';
import { LIGHT_STRIDE } from '../src/render/lights';
import { ROADS } from '../src/world/design';
import { WORLD_FILES, decodeWorld } from '../src/world/protocol';
import { ANCHORED, COURSES } from '../src/world/searoutes';
import { WorldShape } from '../src/world/shape';

let S: WorldShape, H: Hood[], map: BlockMap;
beforeAll(async () => {
  const f: Record<string, Uint8Array> = {};
  for (const n of WORLD_FILES)
    f[n] = new Uint8Array(readFileSync(new URL('../public/assets/world/' + n, import.meta.url)));
  const D = await decodeWorld(f);
  S = new WorldShape(D);
  useRoads(S.roads);
  map = BlockMap.from(D.blocks!);
  H = hoods(S);
});

/** Metres to the nearest carriageway of the street grid. */
function toStreet(x: number, z: number): number {
  const g = gridAt(x, z),
    w = [0, 0];
  let best = 1e9;
  if (!g) return best;
  toGrid(g, x, z, w);
  const i0 = Math.floor(w[0] / g.cu),
    j0 = Math.floor(w[1] / g.cv),
    out = (p: number, l: number) => Math.max(0, -p, p - l),
    car = (n: number, p: number) => (isArt(n, p) ? CAR_ART : CAR_LOC);
  for (let i = i0 - 1; i <= i0 + 1; i++)
    for (let j = j0 - 1; j <= j0 + 1; j++) {
      const k = map.index(g, i, j);
      if (k < 0 || !map.d[k]) continue;
      const u = w[0] - i * g.cu,
        v = w[1] - j * g.cv,
        f = map.d[k + 1],
        off = (a: number, n: number, p: number, b: number, l: number) =>
          Math.hypot(Math.max(0, Math.abs(a) - car(n, p)), out(b, l));
      if (f & FLAG.W) best = Math.min(best, off(u, i, g.au, v, g.cv));
      if (f & FLAG.E) best = Math.min(best, off(u - g.cu, i + 1, g.au, v, g.cv));
      if (f & FLAG.N) best = Math.min(best, off(v, j, g.av, u, g.cu));
      if (f & FLAG.S) best = Math.min(best, off(v - g.cv, j + 1, g.av, u, g.cu));
    }
  return best;
}
const last = (l: Lane) => l.p[l.p.length - 1];

describe('waterfront estates', () => {
  it('has every lane and every house on dry ground', () => {
    for (const h of H) {
      for (const l of h.lanes)
        for (const [x, z] of walk(l.p, 5)) {
          expect(S.at(x, z), `${h.name} lane at ${x.toFixed(0)}, ${z.toFixed(0)}`).toBeGreaterThan(1.2);
          expect(S.inland).toBeFalsy();
        }
      for (const l of h.lots) expect(S.at(l.x, l.z), h.name + ' lot').toBeGreaterThan(1.2);
    }
  });
  it('joins every lane to a street or a main road; only the private island is reached by boat', () => {
    const alone: string[] = [];
    for (const h of H)
      for (const l of h.lanes) {
        const end = last(l),
          street = toStreet(end[0], end[1]),
          road = Math.min(...walk(l.p, 3).map(([x, z]) => corridor(x, z)));
        if (l.ends[1] === 'street') expect(street, `${h.name} at ${end}`).toBeLessThan(1);
        if (street > 1 && road > 0.5) alone.push(h.name);
      }
    expect(alone).toEqual(['dorada']);
  });
  it('closes the ring roads and ends all others in a turning place, a street or a road', () => {
    for (const h of H)
      for (const l of h.lanes) {
        const a = l.p[0],
          b = last(l),
          ring = Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.01;
        expect(ring, h.name).toBe(/lantern|dorada/.test(h.name));
        if (ring) continue;
        expect(l.ends[0]).toBe('turn');
        if (!l.ends[1]) expect(corridor(b[0], b[1]), h.name).toBeLessThan(0.5);
      }
  });
  it('puts docks at water only', () => {
    let docks = 0;
    for (const h of H)
      for (const l of h.lots) {
        if (!l.water) continue;
        docks++;
        // `x`, `z` is the middle of the front; the water lies behind the depth of the lot
        const d = l.d + 12;
        expect(S.at(l.x - Math.sin(l.hdg) * d, l.z + Math.cos(l.hdg) * d), `${h.name} ${l.x}, ${l.z}`).toBeLessThan(-1);
      }
    expect(docks).toBeGreaterThan(2000);
  });
  it('leads side roads off at the height of the deck, through an opening in its barrier', () => {
    const N = S.roads;
    for (const r of ROADS) {
      if (!r.from) continue;
      const p = N.paths.find((q) => q.name === r.name)!,
        main = N.paths.find((q) => q.name === r.from)!;
      // step back from the first point on to the main road
      const l = Math.hypot(p.x[1] - p.x[0], p.z[1] - p.z[0]),
        x = p.x[0] - ((p.x[1] - p.x[0]) / l) * 1.5,
        z = p.z[0] - ((p.z[1] - p.z[0]) / l) * 1.5;
      expect(Math.abs(N.deck(x, z, 60) - p.y[0]), r.name).toBeLessThan(0.15);
      let s = 0,
        best = 1e9;
      for (let i = 0; i < main.n; i++) {
        const d = Math.hypot(main.x[i] - p.x[0], main.z[i] - p.z[0]);
        if (d < best) {
          best = d;
          s = main.s[i];
        }
      }
      expect(
        main.gaps.some((g) => g[0] - 20 < s && g[1] + 20 > s),
        r.name,
      ).toBe(true);
      // and comes down to the level of the lane it leads into
      const e = p.n - 1,
        far = (q: number[]) => Math.hypot(q[0] - p.x[e], q[1] - p.z[e]),
        lane = bands(S)
          .flatMap((b) => b.p)
          .reduce((a, b) => (far(b) < far(a) ? b : a));
      expect(far(lane), r.name).toBeLessThan(6);
      expect(Math.abs(p.y[e] - lane[5]), r.name).toBeLessThan(0.1);
      let steep = 0;
      for (let i = 1; i < p.n; i++) steep = Math.max(steep, Math.abs(p.y[i] - p.y[i - 1]) / (p.s[i] - p.s[i - 1]));
      expect(steep, r.name + ' gradient').toBeLessThan(0.06);
    }
  });
  it('draws lanes without steps, level with the roads they meet', () => {
    for (const b of bands(S)) {
      for (let k = 1; k < b.p.length; k++) {
        const [p, q] = [b.p[k - 1], b.p[k]];
        if (b.show[k - 1] & 1) expect(Math.abs(q[5] - p[5]) / Math.max(1, q[4] - p[4])).toBeLessThan(0.08);
      }
      for (const v of b.show) expect(v).toBeLessThan(8);
    }
  });
  it('is lit by night at every distance', () => {
    // a square of 1024 m in the middle of the canal district
    const X = -1024,
      Z = -8192,
      inside = (a: number, b: number) => a >= X && a < X + 1024 && b >= Z && b < Z + 1024;
    /** lamps of the lanes, and all other lights */
    const count = (level: number) => {
      const C = CELL[level],
        n = [0, 0];
      for (let x = Math.floor(X / C); x * C < X + 1024; x++)
        for (let z = Math.floor(Z / C); z * C < Z + 1024; z++) {
          const cx = (x + 0.5) * C,
            cz = (z + 0.5) * C,
            l = buildChunk(S, map, level, cx, cz).lights;
          for (let i = 0; i < l.length; i += LIGHT_STRIDE)
            if (inside(l[i] + cx, l[i + 2] + cz)) n[l[i + 6] === 650 ? 0 : 1]++; // lamps of city streets are brighter
        }
      return n;
    };
    const [near, far, out] = [1, 2, 3].map(count),
      lots = H.flatMap((h) => h.lots).filter((l) => inside(l.x, l.z)).length;
    expect(near[0]).toBeGreaterThan(20);
    expect(far[0]).toBe(near[0]);
    expect(out[0]).toBe(near[0]);
    // windows and pools, which close up are part of the villas
    expect(lots).toBeGreaterThan(200);
    expect(far[1] / lots).toBeGreaterThan(1);
    expect(far[1] / lots).toBeLessThan(2);
    expect(Math.abs(out[1] - far[1])).toBeLessThan(0.03 * far[1]);
  });
});

describe('boats', () => {
  it('keeps every course and every anchorage in water that is deep enough', () => {
    const draught = { speed: 1.4, cruiser: 1.7, yacht: 2.4, super: 4, sail: 2.2 };
    for (const [t, , p] of COURSES) {
      const c = course(p, 25);
      for (let i = 0; i < c.n; i++) {
        const y = S.at(c.x[i], c.z[i]);
        expect(S.inland).toBeFalsy();
        expect(-y, `${t} at ${c.x[i].toFixed(0)}, ${c.z[i].toFixed(0)}`).toBeGreaterThan(draught[t] - 0.02);
        if (t !== 'speed' && t !== 'cruiser') expect(corridor(c.x[i], c.z[i]), t + ' mast').toBeGreaterThan(40);
      }
    }
    for (const [x, z] of ANCHORED) {
      expect(-S.at(x * 1000, z * 1000), `anchorage ${x}, ${z}`).toBeGreaterThan(1.4);
      expect(corridor(x * 1000, z * 1000)).toBeGreaterThan(40);
    }
  });
});
