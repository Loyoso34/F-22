import { describe, expect, it } from 'vitest';
import { MeshBuf, POS_K } from '../src/city/mesh';
import type { Build } from '../src/city/buildings';
import { K } from '../src/city/lattice';
import { LightList } from '../src/render/lights';
import { HOME, WORK } from '../src/city/towers/families';
import { skyscraper } from '../src/city/towers/index';
import { plan, roofline, shore, surf } from '../src/city/towers/plan';
import type { Spec } from '../src/city/towers/plan';
import { RECIPES, RX } from '../src/city/towers/recipes';
import { holes } from './holes';

const build = (o: Partial<Spec>, seed: number, W: number, D: number, lod = 0) => {
  const b = new MeshBuf(1),
    trees: number[][] = [],
    solids: number[][] = [],
    q: Build = {
      b,
      lod,
      lights: new LightList(),
      solid: (...a) => void solids.push(a),
      light() {},
      tree: (...a) => void trees.push([b.ox, b.oz, ...a]),
    };
  b.frame(0, 0, 0, 0);
  skyscraper(q, seed, W, D, { kind: 'tower', H: 150, home: false, family: 0, base: 0, turn: false, ...o });
  const raw = b as unknown as { p: Float32Array; i: Uint32Array };
  return { b, p: raw.p, idx: raw.i, trees, solids };
};
const kinds = [
  ...WORK.map((_, family) => ({ home: false, family, name: `office ${family}` })),
  ...HOME.map((_, family) => ({ home: true, family, name: `home ${family}` })),
];

describe('towers', () => {
  it('stay on their lots, whatever the size of the lot and the podium', () => {
    for (const [W, D] of [
      [76.5, 75],
      [65, 75],
      [43, 68],
    ])
      for (const k of kinds)
        for (const base of [0, 1, 2, 3]) {
          const { b, p } = build({ ...k, base, turn: base % 2 > 0 }, 4242, W, D);
          let x = 0,
            z = 0;
          for (let i = 0; i < b.nv; i++) {
            // canopies may reach over the pavement
            if (p[i * 4 + 1] / POS_K < 7) continue;
            x = Math.max(x, Math.abs(p[i * 4]) / POS_K);
            z = Math.max(z, Math.abs(p[i * 4 + 2]) / POS_K);
          }
          expect(x, `${k.name} base ${base} ${W}x${D}`).toBeLessThan(W / 2 + 2.5);
          expect(z, `${k.name} base ${base} ${W}x${D}`).toBeLessThan(D / 2 + 2.5);
        }
  });
  it('are closed: nobody can look into them from outside', () => {
    for (const k of kinds) {
      const { b } = build({ ...k, base: k.family % 4 }, k.family * 977 + 13, 66, 75);
      expect(holes(b.done(), 1, 500).share, k.name).toBeLessThan(2.4);
    }
  });
  it('are about as tall as planned and solid up to their roofs', () => {
    for (const k of kinds)
      for (const H of [60, 150, 240]) {
        const { b, p, solids } = build({ ...k, H, base: 1 }, 99, 66, 75);
        let top = 0;
        for (let i = 0; i < b.nv; i++) top = Math.max(top, p[i * 4 + 1] / POS_K);
        expect(top, `${k.name} ${H}`).toBeGreaterThan(H * 0.93);
        expect(top, `${k.name} ${H}`).toBeLessThan(H * 1.42 + 24);
        const wall = Math.max(...solids.map((s) => s[5]));
        expect(wall, `${k.name} ${H}`).toBeGreaterThan(H * 0.8);
      }
  });
  it('have a silhouette of their own', () => {
    // width of the tower seen from two sides, at sixteen heights
    const shape = (k: (typeof kinds)[number]) => {
      const { b, p, idx } = build({ ...k, base: 0, H: 160 }, 7, 66, 75, 1),
        o = new Float64Array(64);
      o.fill(1e9, 0, 16).fill(-1e9, 16, 32).fill(1e9, 32, 48).fill(-1e9, 48, 64);
      for (let t = 0; t < b.ni; t += 3) {
        const v = [0, 1, 2].map((c) => idx[t + c] * 4),
          y = v.map((i) => p[i + 1] / POS_K),
          lo = Math.min(...y),
          hi = Math.max(...y);
        for (let s = 0; s < 16; s++) {
          const h = 14 + s * 12;
          if (h < lo || h > hi) continue;
          for (const i of v) {
            o[s] = Math.min(o[s], p[i] / POS_K);
            o[16 + s] = Math.max(o[16 + s], p[i] / POS_K);
            o[32 + s] = Math.min(o[32 + s], p[i + 2] / POS_K);
            o[48 + s] = Math.max(o[48 + s], p[i + 2] / POS_K);
          }
        }
      }
      return Array.from(o, (v) => (Math.abs(v) > 1e8 ? 0 : v));
    };
    const all = kinds.map(shape),
      alike: string[] = [];
    for (let a = 0; a < all.length; a++)
      for (let c = a + 1; c < all.length; c++) {
        const d = all[a].reduce((s, v, i) => s + Math.abs(v - all[c][i]), 0) / 64;
        if (d < 0.7) alike.push(`${kinds[a].name} and ${kinds[c].name} ${d.toFixed(2)}`);
      }
    expect(alike).toEqual([]);
  });
  it('get plainer with distance but no smaller', () => {
    for (const k of kinds) {
      const n = [0, 1, 2, 3].map((lod) => build({ ...k, base: 1 }, 31, 66, 75, lod).b.ni / 3);
      expect(n[1], k.name).toBeLessThan(n[0] * 0.75);
      expect(n[2], k.name).toBeLessThan(n[1] + 1);
      expect(n[3], k.name).toBeLessThan(n[2] + 1);
      expect(n[3], k.name).toBeLessThan(420);
    }
  });
  it('furnish their roofs alike in every level', () => {
    // trees stand where the roof garden puts them; a rounded outline has fewer corners from afar, which may cost one a place
    let same = 0,
      all = 0;
    for (const k of kinds)
      for (const seed of [57, 1207, 90011]) {
        const [a, c] = [0, 1].map((lod) => build({ ...k, base: 1 }, seed, 66, 75, lod).trees);
        all += a.length;
        for (const t of a)
          if (c.some((e) => Math.hypot(e[0] + e[2] - t[0] - t[2], e[3] - t[3], e[1] + e[4] - t[1] - t[4]) < 2)) same++;
      }
    expect(all).toBeGreaterThan(800);
    expect(same / all).toBeGreaterThan(0.97);
  });
});
describe('skyline', () => {
  const near = [
    [1, 0],
    [0, 1],
    [1, 1],
    [1, -1],
    [2, 0],
  ];
  it('hardly ever repeats a kind of tower next door or across the street', () => {
    let same = 0,
      n = 0;
    for (const kind of [K.CORE, K.FINANCE, K.MIDTOWN])
      for (let a = -8; a < 20; a++)
        for (let j = -40; j < 34; j++) {
          const at = (a: number, j: number) => plan(kind, a >> 1, j, a & 1, a * 95, j * 95),
            p = at(a, j);
          if (p.kind !== 'tower') continue;
          for (const [da, dj] of near) {
            const o = at(a + da, j + dj);
            if (o.kind !== 'tower') continue;
            n++;
            if (o.home === p.home && o.family === p.family) same++;
          }
        }
    expect(n).toBeGreaterThan(5000);
    expect(same / n).toBeLessThan(0.01);
    same = n = 0;
    for (const kind of [K.BEACH, K.BAYSIDE])
      for (let a = -90; a < 90; a++)
        for (let m = -12; m < 2; m++)
          for (const [da, dm] of near) {
            const [p, o] = [shore(kind, a, m, a * 50), shore(kind, a + da, m + dm, a * 50)];
            if (p.kind !== 'tower' || o.kind !== 'tower') continue;
            n++;
            if (p.family === o.family) same++;
          }
    expect(n).toBeGreaterThan(5000);
    expect(same / n).toBeLessThan(0.01);
  });
  it('uses every kind of tower and leaves room between them', () => {
    const used = new Map<string, number>();
    let towers = 0,
      open = 0,
      all = 0;
    for (let a = -8; a < 20; a++)
      for (let j = -40; j < 34; j++) {
        const p = plan(K.FINANCE, a >> 1, j, a & 1, a * 95, j * 95);
        all++;
        if (p.kind === 'tower') {
          towers++;
          const k = `${p.home}${p.family}`;
          used.set(k, (used.get(k) ?? 0) + 1);
        } else if (p.kind === 'park') open++;
      }
    expect(used.size).toBe(HOME.length + WORK.length);
    expect(Math.max(...used.values()) / towers).toBeLessThan(0.075);
    expect(open / all).toBeGreaterThan(0.05);
  });
  it('is nowhere higher than what the streaming of cells goes by', () => {
    for (let a = -8; a < 20; a++)
      for (let j = -45; j < 34; j++) {
        const x = a * 95,
          z = j * 95;
        for (const kind of [K.CORE, K.FINANCE, K.MIDTOWN])
          expect(plan(kind, a >> 1, j, a & 1, x, z).H).toBeLessThan(Math.max(19, roofline(x, z) * 1.13));
      }
    for (let z = -7200; z < 5000; z += 100)
      expect(shore(K.BEACH, Math.round(z / 80), 0, z).H).toBeLessThan(surf(z) * 1.2);
  });
});
describe('facade recipes', () => {
  it('leave glass between slabs and piers', () => {
    for (const [name, i] of Object.entries(RX)) {
      const r = RECIPES[i];
      expect(r.slab, name).toBeLessThanOrEqual(r.fh);
      expect(r.pier, name).toBeLessThanOrEqual(r.bay);
      expect(r.deep, name).toBeGreaterThanOrEqual(0);
    }
  });
});
