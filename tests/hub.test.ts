/** Meridian International: room for the aircraft, closed surfaces, and nothing in the way of anybody who flies or rolls there. */
import { describe, expect, it } from 'vitest';
import { MeshBuf } from '../src/city/mesh';
import type { MeshData } from '../src/city/mesh';
import { DEG } from '../src/core/math';
import { LightList } from '../src/render/lights';
import { PARTS } from '../src/airfield/hub';
import { NARROW, STANDS, TAXI, WIDE } from '../src/airfield/hub/plan';
import type { Ctx } from '../src/airfield/kit';
import { inSolid } from '../src/airfield/solid';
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
const outline = (s: (typeof STANDS)[number]) => {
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
  it('shows no back of any surface', () => {
    for (const p of pieces)
      expect(holes(p.m, 1, 220).share, `${p.part} ${p.x.toFixed(0)} ${p.z.toFixed(0)}`).toBeLessThan(6.5);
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
});
