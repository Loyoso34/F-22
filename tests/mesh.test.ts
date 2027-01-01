import { describe, expect, it } from 'vitest';
import {
  MAT,
  MeshBuf,
  PALETTE,
  POS_K,
  QUADS,
  STEPS,
  WORDS,
  coarse,
  folded,
  gather,
  halve,
  join,
  pack,
  transfer,
} from '../src/city/mesh';
import type { MeshData } from '../src/city/mesh';
import { airliner, disc, fuselage, loft, powerCart, vehicle, wheel } from '../src/city/parts';
import type { Vehicle } from '../src/city/parts';
import { midrise, shops, warehouse } from '../src/city/buildings';
import type { Build } from '../src/city/buildings';
import { boat, villa } from '../src/city/houses';
import { LANDMARKS, landmark } from '../src/city/landmarks';
import { bulker, carCarrier, containerShip, cruiseShip, sailboat } from '../src/city/ships';
import { buildField } from '../src/airfield/build';
import { LightList } from '../src/render/lights';
import { AIRFIELDS } from '../src/world/design';
import type { WorldShape } from '../src/world/shape';
import { holes } from './holes';

/** What the shaders make of a folded direction. */
const unfold = (a: number, b: number) => {
  const y = 1 - Math.abs(a) - Math.abs(b),
    t = Math.max(-y, 0),
    n = [a - (a < 0 ? -t : t), y, b - (b < 0 ? -t : t)],
    l = Math.hypot(...n);
  return n.map((v) => v / l);
};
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

describe('a buffer that takes in another', () => {
  const some = (x: number, seed: number) => {
    const b = new MeshBuf(1);
    b.frame(x, 0, 0, 0.3);
    b.use(MAT.STUCCO, 4, seed);
    b.box(0, 0, 8, 6, 0, 5);
    b.more(() => {
      for (let i = 0; i < 5; i++) b.whole(() => b.box(i, 1, 0.4, 0.4, 5, 5.4 + i * 0.2));
    });
    return b;
  };
  it('holds what both held, at the same places and in as many pieces', () => {
    const far = [300, -170],
      one = some(0, 1),
      two = some(7, 2),
      all = some(0, 1),
      count = one.tris + two.tris;
    all.take(two, far[0], far[1]);
    expect(all.tris).toBe(count);
    expect(all.reach).toBeGreaterThan(Math.hypot(...far));
    const [a, b, m] = [one, two, all].map((q) => q.done('far')),
      places = (d: typeof a, x = 0, z = 0) =>
        Array.from(d.idx.slice(0, d.tris * 3), (v) =>
          [d.pos[v * 4] + x * POS_K, d.pos[v * 4 + 1], d.pos[v * 4 + 2] + z * POS_K, d.ids[v * 4 + 2]].join(),
        ).sort();
    expect(places(m)).toEqual([...places(a), ...places(b, far[0], far[1])].sort());
    expect(m.cuts!.length).toBe(a.cuts!.length);
    expect(m.cuts!.at(-1)).toBe(m.tris * 3);
  });
});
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
describe('nobody can look into a model from outside', () => {
  const field = {
    at: () => 3,
    inland: false,
    fields: [],
    fills: [],
    water: 0,
    inlandOnly: () => true,
  } as unknown as WorldShape;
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
  it('blocks of flats, shops and sheds', () => {
    for (let s = 0; s < 8; s++) {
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
    for (const a of AIRFIELDS) {
      const all = buildField(a, field).parts.filter((q) => !q.r0),
        // the small things of the large airport lie in meshes of their own
        trim = (p: (typeof all)[number]) => all.find((q) => q.r < p.r && q.x === p.x && q.z === p.z && q.m.cuts);
      for (const p of all.filter((q) => q.m.tris > 100 && q.r !== 3000).slice(0, 18)) {
        const t = trim(p);
        expect(holes(t ? join(p.m, t.m) : p.m, 1, 250).share).toBeLessThan(5);
      }
    }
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

describe('a sorted mesh in two halves', () => {
  it('is drawn with the same triangles at every distance', () => {
    const b = new MeshBuf(1);
    for (let i = 0; i < 60; i++) {
      b.use(MAT.GLOSS, i % 8, i);
      const s = 0.3 + (i % 13) * 0.7;
      b.box((i % 8) * 20, Math.floor(i / 8) * 20, s, s * 1.3, 0, s * 2);
    }
    const m = b.done('far'),
      [large, small] = halve(m, 24) as [MeshData, MeshData],
      corner = (q: MeshData, i: number) =>
        [0, 1, 2].map((k) => q.pos[q.idx[i] * 4 + k]).join() + ':' + q.ids[q.idx[i] * 4 + 1];
    expect(large.tris + small.tris).toBe(m.tris);
    expect(Math.min(large.tris, small.tris)).toBeGreaterThan(50);
    m.cuts!.forEach((n, d) => {
      const [p, q] = [large.cuts![d], small.cuts![d]];
      expect(p + q).toBe(n);
      if (q) expect(p).toBe(large.idx.length);
    });
    for (let i = 0; i < m.idx.length; i++)
      expect(i < large.idx.length ? corner(large, i) : corner(small, i - large.idx.length)).toBe(corner(m, i));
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
  it('stay sorted: whatever fullness is asked for, all have it', () => {
    const make = (n: number, w: number) => {
        const b = new MeshBuf(1);
        b.use(MAT.GLOSS, 0, 1);
        for (let i = 0; i < n; i++) b.box(i * 20 - 200, 0, w * (1 + (i % 4)), 2, 0, 1 + (i % 3), true, true);
        return b.done('far');
      },
      parts = [
        { x: 0, z: 0, m: make(20, 1) },
        { x: 300, z: 40, m: make(13, 3) },
      ],
      all = gather(parts, 100, 0, 1)!,
      corners = (m: MeshData, x: number, n: number) =>
        [...m.idx.subarray(0, n)].map((i) => `${m.pos[i * 4] / POS_K + x} ${m.pos[i * 4 + 2]}`).sort();
    let steps = 0;
    for (let d = 0; d < STEPS; d++) {
      const n = all.cuts![d];
      if (d && n > all.cuts![d - 1]) steps++;
      expect(n).toBe(parts[0].m.cuts![d] + parts[1].m.cuts![d]);
      const was = parts.flatMap(({ x, z, m }) =>
        [...m.idx.subarray(0, m.cuts![d])].map((i) => `${m.pos[i * 4] / POS_K + x} ${m.pos[i * 4 + 2] + z * POS_K}`),
      );
      expect(corners(all, 100, n)).toEqual(was.sort());
    }
    expect(steps).toBeGreaterThan(5);
    expect(all.top).toBe(Math.max(...parts.map((p) => p.m.top!)));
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
    b.ao = 0.6;
    b.use(MAT.NOOK, 63, 0, 129).hip(20, -30, 14, 9, 6, 0.7);
    const m = b.done('size'),
      p = pack(m),
      half = (w: number, hi: boolean) => ((hi ? w >>> 16 : w & 65535) << 16) >> 16,
      byte = (w: number, k: number) => (((w >>> (8 * k)) & 255) << 24) >> 24;
    expect(p.v.length).toBe(m.count * WORDS);
    // read in the way the shaders do: two places in a word, a folded direction on two bytes, the lowest first
    for (let i = 0; i < m.count; i++) {
      const w = p.v.subarray(i * WORDS, (i + 1) * WORDS),
        n = unfold(byte(w[1], 2) / 127, byte(w[1], 3) / 127),
        was = [...m.nrm.subarray(i * 4, i * 4 + 3)],
        l = Math.hypot(...was);
      expect([half(w[0], false), half(w[0], true), half(w[1], false)]).toEqual([...m.pos.subarray(i * 4, i * 4 + 3)]);
      expect(n[0] * was[0] + n[1] * was[1] + n[2] * was[2]).toBeGreaterThan(l * Math.cos(0.67 * (Math.PI / 180)));
      expect([w[2] & 65535, w[2] >>> 16]).toEqual([...m.uv.subarray(i * 2, i * 2 + 2)]);
      expect([w[3] & 63, (w[3] >>> 6) & 63, (w[3] >>> 12) & 255, (w[3] >>> 20) & 255]).toEqual([
        ...m.ids.subarray(i * 4, i * 4 + 4),
      ]);
      expect(Math.abs((w[3] >>> 28) / 15 - m.nrm[i * 4 + 3] / 127)).toBeLessThan(0.034);
    }
    const { v, total, ...rest } = p,
      { pos, nrm, uv, ids, ...was } = m;
    expect(rest).toEqual(was);
    expect(total).toBe(m.idx.length);
    expect(transfer(p)).toEqual([v.buffer, m.idx.buffer]);
    for (const a of [pos, nrm, uv, ids]) expect(a.byteLength).toBeGreaterThan(0);
  });
  it('are laid out in quads when they are large, triangle by triangle as they were', () => {
    const b = new MeshBuf(1);
    for (let i = 0; b.tris < 60000; i++) {
      b.use(MAT.STUCCO, i % 50, i % 256).box(
        ((i * 37) % 900) - 450,
        ((i * 91) % 900) - 450,
        1 + (i % 9),
        2 + (i % 7),
        0,
        2 + (i % 40),
        true,
        true,
      );
      b.more(() => b.use(MAT.GLASS, 3, 7).cyl(((i * 53) % 900) - 450, ((i * 17) % 900) - 450, 1 + (i % 3), 1, 0, 9, 7));
      if (i % 5 === 0) b.use(MAT.STEEL, 1, 2).cap([[i % 400, 0], [i % 400, 2], [(i % 400) + 3, 0]], 5); // prettier-ignore
    }
    const m = { ...b.done('size'), rough: 3003 },
      p = pack(m),
      { v } = pack({ ...m, idx: new Uint16Array(0), count: 65535 }),
      corner = (a: Uint32Array, i: number) => a.subarray(i * WORDS, (i + 1) * WORDS).join(),
      // which triangles the shared list of indices makes of the first corners, from where each starts
      quad = [0, 1, 2, 0, 2, 3];
    expect(m.count).toBeGreaterThan(65536);
    expect(p.idx).toBeNull();
    expect(transfer(p)).toEqual([p.v.buffer]);
    expect(p.v.length).toBe(p.count * WORDS);
    expect(p.total).toBe((p.count / 4) * 6);
    expect(p.v.byteLength).toBeLessThan((m.count * WORDS + m.idx.length) * 4 * 0.86);
    const drawn = (from: number, to: number) => {
        const o: string[] = [];
        for (let t = from; t < to; t += 3) {
          const c = [0, 1, 2].map((k) => Math.floor((t + k) / 6) * 4 + quad[(t + k) % 6]);
          if (corner(p.v, c[1]) === corner(p.v, c[2])) continue; // the empty half of a triangle on its own
          const w = c.map((i) => corner(p.v, i)),
            s = [0, 1, 2].sort((x, y) => (w[x] < w[y] ? -1 : 1))[0];
          o.push([w[s], w[(s + 1) % 3], w[(s + 2) % 3]].join(' '));
        }
        return o;
      },
      made = (from: number, to: number) => {
        const o: string[] = [];
        for (let t = from; t < to; t += 3) {
          const w = [0, 1, 2].map((k) => (m.idx[t + k] < 65535 ? corner(v, m.idx[t + k]) : late(m.idx[t + k]))),
            s = [0, 1, 2].sort((x, y) => (w[x] < w[y] ? -1 : 1))[0];
          o.push([w[s], w[(s + 1) % 3], w[(s + 2) % 3]].join(' '));
        }
        return o;
      },
      /** corners beyond those that a small mesh can have */
      rest = pack({
        ...m,
        idx: new Uint16Array(0),
        count: m.count - 65535,
        pos: m.pos.slice(65535 * 4),
        nrm: m.nrm.slice(65535 * 4),
        uv: m.uv.slice(65535 * 2),
        ids: m.ids.slice(65535 * 4),
      }).v,
      late = (i: number) => corner(rest, i - 65535);
    expect(drawn(0, p.total)).toEqual(made(0, m.idx.length));
    for (const d of [0, 20, 30, 40, 50, STEPS - 1]) expect(drawn(0, p.cuts![d]).length, `${d}`).toBe(m.cuts![d] / 3);
    expect(drawn(p.total - p.rough!, p.total)).toEqual(made(m.idx.length - 3003, m.idx.length));
    expect(QUADS * 6).toBeGreaterThanOrEqual(p.total);
  });
  it('keep their directions on two bytes', () => {
    const sb = (v: number) => ((v << 24) >> 24) / 127;
    let worst = 0,
      sum = 0;
    for (let i = 0; i < 20000; i++) {
      const y = 1 - (2 * (i + 0.5)) / 20000,
        a = i * 2.399963,
        r = Math.sqrt(1 - y * y),
        v = [r * Math.cos(a), y, r * Math.sin(a)],
        f = folded(v[0], v[1], v[2]),
        n = unfold(sb(f & 255), sb(f >> 8));
      const off = (Math.acos(Math.min(1, v[0] * n[0] + v[1] * n[1] + v[2] * n[2])) * 180) / Math.PI;
      worst = Math.max(worst, off);
      sum += off;
    }
    expect(worst).toBeLessThan(0.67);
    expect(sum / 20000).toBeLessThan(0.33);
    for (const v of [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 1, 0],
      [0, -1, 0],
      [0, 0, 1],
      [0, 0, -1],
    ]) {
      const f = folded(v[0], v[1], v[2]);
      unfold(sb(f & 255), sb(f >> 8)).forEach((q, k) => expect(q).toBeCloseTo(v[k], 6));
    }
  });
  it('use no more kinds and colours than six bits hold', () => {
    expect(Math.max(...Object.values(MAT))).toBeLessThan(64);
    // 63 stands for the paint of vehicles
    expect(PALETTE.length).toBeLessThan(64);
  });
});
