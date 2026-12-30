import { describe, expect, it } from 'vitest';
import { MAT, MeshBuf, POS_K, WORDS, coarse, gather, join, pack, transfer } from '../src/city/mesh';
import type { MeshData } from '../src/city/mesh';
import { airliner, disc, fuselage, loft, powerCart, vehicle, wheel } from '../src/city/parts';
import type { Vehicle } from '../src/city/parts';
import { midrise, shops, tower, warehouse } from '../src/city/buildings';
import type { Build } from '../src/city/buildings';
import { boat, villa } from '../src/city/houses';
import { LANDMARKS, landmark } from '../src/city/landmarks';
import { bulker, carCarrier, containerShip, cruiseShip, sailboat } from '../src/city/ships';
import { buildField } from '../src/airfield/build';
import { LightList } from '../src/render/lights';
import { AIRFIELDS } from '../src/world/design';
import type { WorldShape } from '../src/world/shape';
import { holes } from './holes';

type T = { mid: number[]; geo: number[]; area: number; nrm: number[]; vol: number };
/** Triangles of a mesh with their geometric normal (counter-clockwise front) and the normal stored for shading. */
function tris(f: (b: MeshBuf) => void): T[] {
  const b = new MeshBuf(1);
  b.frame(0, 0, 0, 0);
  b.use(MAT.GLOSS, 0, 1);
  f(b);
  const m = b.done(),
    o: T[] = [];
  for (let t = 0; t < m.tris; t++) {
    const v = [0, 1, 2].map((k) => [0, 1, 2].map((c) => m.pos[m.idx[t * 3 + k] * 4 + c] / POS_K)),
      nrm = [0, 1, 2].map((c) => [0, 1, 2].reduce((s, k) => s + m.nrm[m.idx[t * 3 + k] * 4 + c], 0) / 381),
      e = v[1].map((x, c) => x - v[0][c]),
      g = v[2].map((x, c) => x - v[0][c]);
    const n = [e[1] * g[2] - e[2] * g[1], e[2] * g[0] - e[0] * g[2], e[0] * g[1] - e[1] * g[0]],
      l = Math.hypot(...n);
    if (l < 1e-3) continue; // slivers created by rounding to 1/64 m have no meaningful direction
    o.push({
      mid: [0, 1, 2].map((c) => (v[0][c] + v[1][c] + v[2][c]) / 3),
      geo: n.map((x) => x / l),
      area: l / 2,
      nrm,
      vol: (v[0][0] * n[0] + v[0][1] * n[1] + v[0][2] * n[2]) / 6,
    });
  }
  return o;
}
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

describe('mesh primitives face outwards', () => {
  const solids: Record<string, [(b: MeshBuf) => void, number[]]> = {
    box: [(b) => b.box(0, 0, 2, 3, 0, 1, true, true), [0, 0.5, 0]],
    cylinder: [(b) => b.cyl(0, 0, 1, 0.7, 0, 2, 12), [0, 1, 0]],
    hip: [(b) => b.hip(0, 0, 8, 5, 0, 0.5), [0, 0.2, 0]],
    beam: [(b) => b.beam([0, 0, 0], [3, 1, 2], 0.5), [1.5, 0.5, 1]],
    fuselage: [
      (b) =>
        fuselage(
          b,
          [
            [0, 0.1, 0.1, 2],
            [1, 1, 1, 2],
            [6, 1, 1, 2],
            [8, 0.1, 0.1, 2],
          ],
          -4,
        ),
      [0, 2, 0],
    ],
    wheel: [(b) => wheel(b, 0, 1, 0, 1, 0.5), [0, 1, 0]],
    loft: [
      (b) =>
        loft(b, [
          [-2, 0.4, 0.9, 0.8, 0.7],
          [-1, 0.3, 1.4, 0.9, 0.8],
          [2, 0.4, 1.2, 0.9, 0.8],
        ]),
      [0, 0.8, 0],
    ],
    disc: [
      (b) => {
        disc(b, 1, 0, 0, 0.5, 1, 10);
        disc(b, -1, 0, 0, 0.5, -1, 10);
      },
      [0, 0, 0],
    ],
  };
  for (const [name, [f, c]] of Object.entries(solids))
    it(name, () => {
      const t = tris(f);
      expect(t.length).toBeGreaterThan(5);
      for (const q of t) {
        expect(
          dot(
            q.geo,
            q.mid.map((x, i) => x - c[i]),
          ),
        ).toBeGreaterThan(0);
        expect(dot(q.geo, q.nrm)).toBeGreaterThan(0.35);
      }
    });
});
describe('vehicles are closed the right way round', () => {
  const kinds: Vehicle[] = ['car', 'suv', 'pickup', 'van', 'fuel', 'tug', 'bus', 'truck', 'fire'];
  for (const k of kinds)
    it(k, () => {
      const t = tris((b) => vehicle(b, k, 0, 0, 0, 0, 3, 1, true));
      expect(t.reduce((s, q) => s + q.vol, 0)).toBeGreaterThan(1);
      const bad = t.filter((q) => dot(q.geo, q.nrm) < 0.2);
      if (bad.length)
        console.log(
          k,
          t.length,
          bad.length,
          bad
            .slice(0, 12)
            .map((q) => [q.mid, q.geo, q.nrm, [q.area]].map((v) => v.map((x) => x.toFixed(2)).join(' ')).join(' | '))
            .join('\n'),
        );
      expect(bad.length / t.length).toBeLessThan(0.02);
    });
  it('power cart and airliner', () => {
    for (const f of [
      (b: MeshBuf) => powerCart(b, 0, 0, 0, 0, 28, 1, [1.4, 1.3, -6]),
      (b: MeshBuf) => airliner(b, 0, 0, 0, 0, 1, 25),
    ]) {
      const t = tris(f),
        bad = t.filter((q) => dot(q.geo, q.nrm) < 0.1);
      if (bad.length)
        console.log(
          t.length,
          bad.length,
          bad
            .slice(0, 12)
            .map((q) => [q.mid, q.geo, q.nrm, [q.area]].map((v) => v.map((x) => x.toFixed(2)).join(' ')).join(' | '))
            .join('\n'),
        );
      expect(bad.length / t.length).toBeLessThan(0.01);
    }
  });
});
const stub = (b: MeshBuf): Build => ({ b, lod: 0, lights: new LightList(), solid() {}, light() {} });
describe('pool decks', () => {
  it('lie on the podium in front of the tower, never under it', () => {
    let pools = 0;
    for (let seed = 1; seed < 60; seed++) {
      const b = new MeshBuf(1),
        w = 40 + (seed % 5) * 6,
        d = 34 + (seed % 7) * 5;
      b.frame(0, 0, 0, 0);
      tower(stub(b), seed * 977 + 13, w, d, 110, false, { podium: 3 });
      const m = b.done(),
        deck = 3 * 3.1 + 4.6,
        // depth of all points of some materials between two heights
        depth = (mats: number[], y0: number, y1: number) => {
          let lo = 1e9,
            hi = -1e9;
          for (let i = 0; i < m.count; i++) {
            const y = m.pos[i * 4 + 1] / 64 + m.y;
            if (!mats.includes(m.ids[i * 4]) || y < y0 || y > y1) continue;
            lo = Math.min(lo, m.pos[i * 4 + 2] / 64);
            hi = Math.max(hi, m.pos[i * 4 + 2] / 64);
          }
          return [lo, hi];
        },
        water = depth([MAT.POOL, MAT.LAWN], deck, deck + 1),
        walls = depth([MAT.BALCONY, MAT.CURTAIN, MAT.OFFICE], deck - 0.1, deck + 0.1);
      if (water[1] < -1e8) continue;
      pools++;
      expect(water[0], `front edge, seed ${seed}`).toBeGreaterThan(-d / 2);
      expect(water[1], `tower, seed ${seed}`).toBeLessThan(walls[0]);
    }
    expect(pools).toBeGreaterThan(30);
  });
});
describe('nobody can look into a model from outside', () => {
  const field = { at: () => 3, inland: false, fields: [], fills: [], water: 0 } as unknown as WorldShape;
  const seen = (f: (b: MeshBuf) => void, limit = 2.6) => {
    const b = new MeshBuf(1);
    b.frame(0, 0, 0, 0);
    f(b);
    expect(holes(b.done(), 1, 700).share).toBeLessThan(limit);
  };
  for (const l of LANDMARKS) it(l.kind, () => seen((b) => landmark(stub(b), l.kind, 77 + l.x)));
  it('ships and boats', () => {
    for (const f of [
      cruiseShip,
      carCarrier,
      bulker,
      containerShip,
      (b: MeshBuf, s: number, lod: number) => sailboat(b, 13, s, lod),
      (b: MeshBuf, s: number, lod: number) => boat(b, 0, 0, 0, 22, s, lod),
    ])
      seen((b) => f(b, 5, 0));
  });
  it('towers, blocks of flats, shops and sheds', () => {
    for (let s = 0; s < 8; s++) {
      seen((b) => {
        tower(stub(b), s * 977 + 13, 44, 40, 110, s % 2 === 0);
      });
      seen((b) => {
        midrise(stub(b), s * 577 + 3, 34, 20, 3 + s, { deco: s % 3 === 1 });
      });
      seen((b) => shops(stub(b), s, 40, 24, s % 2 === 0));
      seen((b) => warehouse(stub(b), s, 60, 44));
      seen((b) => {
        villa(b, 40, 48, s * 331 + 7, 0, { water: s % 3 === 0, big: s % 2 === 0 });
      });
    }
  });
  it('airport halls, hangars and control towers', () => {
    for (const a of AIRFIELDS)
      for (const p of buildField(a, field)
        .parts.filter((q) => !q.r0 && q.m.tris > 100)
        .slice(0, 18))
        expect(holes(p.m, 1, 250).share).toBeLessThan(5);
  });
  it('distant versions of airfields keep the large surfaces and lose the small parts', () => {
    // surface made of large triangles, which parked cars, lamps and railings do not have
    const area = (m: MeshData) => {
      let s = 0;
      const p = (i: number, k: number) => m.pos[m.idx[i] * 4 + k] / 64;
      for (let i = 0; i < m.idx.length; i += 3) {
        const e = [0, 1, 2].map((k) => p(i + 1, k) - p(i, k)),
          f = [0, 1, 2].map((k) => p(i + 2, k) - p(i, k));
        const t = Math.hypot(e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]) / 2;
        if (t > 6) s += t;
      }
      return s;
    };
    for (const a of AIRFIELDS) {
      const parts = buildField(a, field).parts,
        near = parts.filter((q) => !q.r0 && q.r === 2200),
        sum = (l: typeof parts) => l.reduce((s, p) => s + p.m.tris, 0);
      for (const [from, tris, share] of [
        [2200, 0.2, 0.65],
        [5500, 0.08, 0.65],
      ] as const) {
        const far = parts.filter((q) => q.r0 === from);
        expect(sum(far)).toBeLessThan(sum(near) * tris + 1200);
        for (const n of near) {
          const all = area(n.m),
            m = far.find((q) => q.x === n.x && q.z === n.z);
          if (all > 300) expect(m ? area(m.m) / all : 0, `${a.id} ${n.x} ${n.z}`).toBeGreaterThan(share);
          if (m && m.m.tris > 60) expect(holes(m.m, 1, 250).share).toBeLessThan(6.5);
        }
      }
    }
  });
});

describe('meshes gathered into one', () => {
  it('stay where they were, within the coarser steps', () => {
    const box = (x: number, y: number) => {
      const b = new MeshBuf(1);
      b.use(MAT.GLOSS, 0, 1);
      b.box(x, 0, 20, 30, 0, y, true, true);
      return b.done();
    };
    const parts = [
        { x: 1000, z: -500, m: box(3, 12) },
        { x: -2600, z: 3100, m: box(0, 24) },
      ],
      m = gather(parts, 200, 100, 8)!,
      k = 8 / POS_K;
    expect(m.tris).toBe(parts[0].m.tris + parts[1].m.tris);
    let i = 0;
    for (const p of parts)
      for (let v = 0; v < p.m.count; v++, i++) {
        const at = [0, 1, 2].map((c) => m.pos[i * 4 + c] * k),
          was = [0, 1, 2].map((c) => p.m.pos[v * 4 + c] / POS_K);
        expect(Math.abs(at[0] + 200 - was[0] - p.x)).toBeLessThan(0.07);
        expect(Math.abs(at[1] - was[1])).toBeLessThan(0.07);
        expect(Math.abs(at[2] + 100 - was[2] - p.z)).toBeLessThan(0.07);
      }
    expect(Math.max(...m.idx)).toBe(m.count - 1);
  });
  it('know how far they reach, whatever is taken away or put together', () => {
    const b = new MeshBuf(2);
    b.use(MAT.GLOSS, 0, 1);
    b.box(100, -40, 2, 2, 0, 30, true, true);
    b.box(0, 0, 40, 40, 0, 200, true, true);
    const m = b.done(),
      far = (q: MeshData, scale: number) => {
        let r = 0;
        for (let i = 0; i < q.count; i++) r = Math.max(r, Math.hypot(...q.pos.subarray(i * 4, i * 4 + 3)));
        return (r * scale) / POS_K;
      };
    expect(m.rad).toBeCloseTo(far(m, 2), 6);
    expect(m.rad).toBeGreaterThan(199);
    for (const q of [coarse(m, 500, 2), join(m, m)]) expect(q.rad).toBeGreaterThanOrEqual(far(q, 2));
    const g = gather([{ x: 3000, z: 0, m: { ...m, pos: m.pos.map((v) => v * 2) } }], 0, 0, 8)!;
    expect(g.rad).toBeCloseTo(far(g, 8), 6);
    expect(g.rad).toBeGreaterThan(3000);
  });
  it('arrive on the graphics processor as they were made', () => {
    const b = new MeshBuf(1);
    b.frame(-120, 0, 35, 0.7);
    b.use(MAT.STUCCO, 47, 201, 255).box(-100, 40, 12.3, 7.7, -2, 31, true, true);
    b.use(MAT.GLASS, 3, 7).cyl(300, -200, 4, 1, 0, 90);
    const m = b.done('size'),
      p = pack(m),
      half = (w: number, hi: boolean) => ((hi ? w >>> 16 : w & 65535) << 16) >> 16,
      byte = (w: number, k: number) => (w >>> (8 * k)) & 255;
    expect(p.v.length).toBe(m.count * WORDS);
    // read in the way the shaders do: two places in a word, four bytes in a word, the lowest first
    for (let i = 0; i < m.count; i++) {
      const w = p.v.subarray(i * WORDS, (i + 1) * WORDS);
      expect([half(w[0], false), half(w[0], true), half(w[1], false)]).toEqual([...m.pos.subarray(i * 4, i * 4 + 3)]);
      expect([0, 1, 2, 3].map((k) => (byte(w[2], k) << 24) >> 24)).toEqual([...m.nrm.subarray(i * 4, i * 4 + 4)]);
      expect([w[3] & 65535, w[3] >>> 16]).toEqual([...m.uv.subarray(i * 2, i * 2 + 2)]);
      expect([0, 1, 2, 3].map((k) => byte(w[4], k))).toEqual([...m.ids.subarray(i * 4, i * 4 + 4)]);
    }
    const { v, ...rest } = p,
      { pos, nrm, uv, ids, ...was } = m;
    expect(rest).toEqual(was);
    expect(transfer(p)).toEqual([v.buffer, m.idx.buffer]);
    for (const a of [pos, nrm, uv, ids]) expect(a.byteLength).toBeGreaterThan(0);
  });
});
