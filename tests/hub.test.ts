/** Meridian International: room for the aircraft, closed surfaces, and nothing in the way of anybody who flies or rolls there. */
import { describe, expect, it } from 'vitest';
import { MeshBuf } from '../src/city/mesh';
import type { MeshData } from '../src/city/mesh';
import { DEG } from '../src/core/math';
import { LightList } from '../src/render/lights';
import { PARTS } from '../src/airfield/hub';
import { NARROW, STANDS, TAXI, WIDE } from '../src/airfield/hub/plan';
import type { Stand } from '../src/airfield/hub/plan';
import type { Ctx } from '../src/airfield/kit';
import { Solids, inSolid } from '../src/airfield/solid';
import type { Solid } from '../src/airfield/solid';
import { HUB, HUB_FIELD, HUB_TREES } from '../src/world/hub';
import { Poly } from '../src/world/shape';
import { holes } from './holes';

const solids: Solid[] = [],
  /** the same without the aircraft on their stands */
  fixed: Solid[] = [],
  pieces: { part: string; x: number; z: number; m: MeshData }[] = [];
for (const [part, make] of Object.entries(PARTS))
  make((x: number, z: number, f: (c: Ctx) => void) => {
    const b = new MeshBuf(1),
      S: Solid[] = [];
    f({ b, far: new MeshBuf(1), skip: [], L: new LightList(), S, M: [], ox: x, oz: z, y: HUB.elev });
    solids.push(...S);
    if (part !== 'stands') fixed.push(...S);
    if (!b.empty) pieces.push({ part, x, z, m: b.done('far') });
  }, []);
/** Metres from a point to the middle line between two others. */
const off = (x: number, z: number, a: readonly number[], b: readonly number[], k = 1) => {
  const ex = (b[0] - a[0]) * k,
    ez = (b[1] - a[1]) * k,
    px = x - a[0] * k,
    pz = z - a[1] * k,
    t = Math.max(0, Math.min(1, (px * ex + pz * ez) / (ex * ex + ez * ez)));
  return Math.hypot(px - ex * t, pz - ez * t);
};
/** Runways and taxiways with the ground beside them that has to stay free: how far a place is outside of it. */
const free = (x: number, z: number, runway: number, taxiway: number) => {
  let d = 1e9;
  for (const r of HUB_FIELD.runways) {
    const h = r.hdg * DEG,
      [dx, dz] = [((r.len / 2 + 60) * Math.sin(h)) / 1000, (-(r.len / 2 + 60) * Math.cos(h)) / 1000];
    d = Math.min(d, off(x, z, [r.x - dx, r.z - dz], [r.x + dx, r.z + dz], 1000) - r.wid / 2 - runway);
  }
  for (const t of HUB_FIELD.taxiways)
    for (let i = 1; i < t.pts.length; i++) d = Math.min(d, off(x, z, t.pts[i - 1], t.pts[i], 1000) - t.w / 2 - taxiway);
  return d;
};
const outline = (s: Stand) => {
  const { long, half } = s.wide ? WIDE : NARROW,
    c = Math.cos(s.hdg),
    n = Math.sin(s.hdg),
    at = (r: number, a: number) => [s.x + c * r + n * a, s.z + n * r - c * a],
    o: number[][] = [];
  for (let a = 0; a >= -long; a -= 3) o.push(at(0, a));
  for (let r = -half; r <= half; r += 3) o.push(at(r, -long * 0.5 - Math.abs(r) * 0.35));
  return o;
};
describe('Meridian International', () => {
  it('has a way to every stand, and room between the aircraft', () => {
    expect(STANDS.length).toBeGreaterThan(150);
    const all = STANDS.map(outline);
    STANDS.forEach((s, i) => {
      expect(s.ways.length, s.name).toBeGreaterThan(0);
      for (const p of all[i]) for (const [a, b] of TAXI) expect(off(p[0], p[1], a, b)).toBeGreaterThan(20);
      for (let j = 0; j < i; j++) {
        if (Math.hypot(s.x - STANDS[j].x, s.z - STANDS[j].z) > 130) continue;
        let d = 1e9;
        for (const p of all[i]) for (const q of all[j]) d = Math.min(d, Math.hypot(p[0] - q[0], p[1] - q[1]));
        expect(d, `${s.name} and ${STANDS[j].name}`).toBeGreaterThan(7.5);
      }
    });
  });
  it('lets aircraft of the right size roll onto every stand with 4.5 m to spare', () => {
    const size = (s: Stand) => (s.wide ? WIDE : NARROW),
      parked = solids.filter((b) => !fixed.includes(b)),
      /** the stand an aircraft's box belongs to */
      owner = new Map(
        parked.map((b) => {
          const d = (s: Stand) => {
            const l = size(s).long / 2;
            return Math.hypot(b.x - s.x + Math.sin(s.hdg) * l, b.z - s.z - Math.cos(s.hdg) * l);
          };
          return [b, STANDS.reduce((m, s) => (d(s) < d(m) ? s : m))];
        }),
      ),
      gap = (b: Solid, x: number, z: number) => {
        const [c, n, dx, dz] = [Math.cos(b.hdg), Math.sin(b.hdg), x - b.x, z - b.z],
          u = Math.abs(dx * c + dz * n) - b.hw,
          w = Math.abs(-dx * n + dz * c) - b.hd;
        return Math.hypot(Math.max(u, 0), Math.max(w, 0)) + Math.min(Math.max(u, w), 0);
      };
    let ways = 0;
    for (const s of STANDS) {
      const { long, half, k } = size(s),
        /** from the nose to the nose wheel and from there to the main wheels */
        [nose, base, R] = [5.1 * k, s.wide ? 25 : 15.6, 34],
        P = (a: number) => [s.x - Math.sin(s.hdg) * a, s.z + Math.cos(s.hdg) * a],
        o = P(s.lane),
        near = solids.filter(
          (b) => b.y0 < HUB.elev + 6 * k && owner.get(b) !== s && Math.hypot(b.x - o[0], b.z - o[1]) < 330,
        );
      for (const [wx, wz, l] of s.ways) {
        ways++;
        const e = Math.min(R, l),
          a = [o[0] + wx * e, o[1] + wz * e],
          q = P(s.lane - R),
          line: number[][] = [];
        for (let t = Math.min(l, 160); t > e; t -= 3) line.push([o[0] + wx * t, o[1] + wz * t]);
        for (let t = 0; t <= 1; t += 1 / 18)
          line.push([0, 1].map((i) => (1 - t) ** 2 * a[i] + 2 * t * (1 - t) * o[i] + t * t * q[i]));
        for (let t = s.lane - R; t > nose; t -= 3) line.push(P(t));
        line.push(P(nose));
        // the main wheels follow the nose wheel
        let m = [line[0][0] + wx * base, line[0][1] + wz * base];
        for (const p of line) {
          const d = Math.hypot(p[0] - m[0], p[1] - m[1]),
            [ux, uz] = [(p[0] - m[0]) / d, (p[1] - m[1]) / d],
            at = (r: number, f: number) => [p[0] + ux * (nose + f) - uz * r, p[1] + uz * (nose + f) + ux * r],
            edge = [0, 0.33, 0.66, 1].map((f) => at(0, -long * f));
          m = [p[0] - ux * base, p[1] - uz * base];
          for (let r = -4; r <= 4; r++) edge.push(at((r * half) / 4, -long * 0.5 - (Math.abs(r) * half * 0.35) / 4));
          for (const b of near)
            for (const v of edge)
              if (gap(b, v[0], v[1]) < 4.5)
                throw new Error(`${s.name}: ${gap(b, v[0], v[1])} m to ${b.x}, ${b.z} when the nose wheel is at ${p}`);
        }
      }
    }
    expect(ways).toBeGreaterThan(300);
  }, 20000);
  it('shows no back of any surface', () => {
    for (const p of pieces)
      expect(holes(p.m, 1, 700).share, `${p.part} ${p.x.toFixed(0)} ${p.z.toFixed(0)}`).toBeLessThan(5);
  });
  it('keeps buildings, masts and trees away from runways, taxiways and aircraft', () => {
    for (const s of solids) {
      if (s.y0 > HUB.elev + 25) continue;
      for (const [a, b] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
        [0, 0],
      ]) {
        const c = Math.cos(s.hdg),
          n = Math.sin(s.hdg),
          x = s.x + c * a * s.hw - n * b * s.hd,
          z = s.z + n * a * s.hw + c * b * s.hd;
        expect(free(x, z, 60, 14), `${s.x.toFixed(0)} ${s.z.toFixed(0)}`).toBeGreaterThan(0);
      }
    }
    for (const s of STANDS)
      for (const p of outline(s)) expect(inSolid(fixed, p[0], HUB.elev + 3, p[1]), s.name).toBe(false);
    const aprons = HUB_FIELD.aprons.map((a) => new Poly(a.pts));
    for (const [x, z] of HUB_TREES) {
      expect(free(x, z, 100, 20), `tree ${x} ${z}`).toBeGreaterThan(0);
      for (const a of aprons) expect(a.sd(x, z), `tree ${x} ${z}`).toBeLessThan(-0.5);
      expect(inSolid(solids, x, HUB.elev + 2, z), `tree ${x} ${z}`).toBe(false);
    }
  });
  it('is asked for obstacles by squares of ground, with the same answer as from the whole list', () => {
    const all = new Solids(solids);
    let seed = 3,
      inside = 0;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 60000; i++) {
      // half of the points close to some obstacle, where a mistake would show
      const s = solids[Math.floor(rnd() * solids.length)],
        near = i % 2 ? 1.6 * (s.hw + s.hd) : 2500,
        x = (i % 2 ? s.x : HUB.x) + (rnd() - 0.5) * 2 * near,
        z = (i % 2 ? s.z : HUB.z) + (rnd() - 0.5) * 2 * near,
        y = HUB.elev + rnd() ** 2 * 60,
        is = inSolid(solids, x, y, z);
      expect(all.hit(x, y, z)).toBe(is);
      inside += Number(is);
    }
    expect(inside).toBeGreaterThan(3000);
  });
});
