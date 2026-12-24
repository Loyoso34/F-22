/// <reference types="node" />
/** The dry lake at Mirage Flats: level clay without a plant on it, hard enough to land on. And the rivers of the country around it. */
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { useRoads } from '../src/city/corridor';
import { BlockMap } from '../src/city/lattice';
import { hyp } from '../src/core/math';
import { Rng } from '../src/core/rng';
import { plantCell } from '../src/nature/place';
import { SURF } from '../src/sim/gear';
import type { GroundHit } from '../src/sim/gear';
import { AIRFIELDS, LAKE_RUNWAY, PLAYA, ROSE } from '../src/world/design';
import { simWorld } from '../src/world/ground';
import { WORLD_FILES, decodeWorld } from '../src/world/protocol';
import { WorldShape } from '../src/world/shape';
import { rig } from './helpers';

let S: WorldShape, map: BlockMap, rivers: Uint8Array;
beforeAll(async () => {
  const f: Record<string, Uint8Array> = {};
  for (const n of WORLD_FILES)
    f[n] = new Uint8Array(readFileSync(new URL('../public/assets/world/' + n, import.meta.url)));
  const d = await decodeWorld(f);
  S = new WorldShape(d);
  map = BlockMap.from((d as never as { blocks: never }).blocks);
  rivers = f['rivers.bin'];
  useRoads(S.roads);
});
const hit: GroundHit = { h: 0, nx: 0, ny: 1, nz: 0, surf: 0 };
/** Random places on the floor, at least `inside` metres from the shore. */
const floor = (n: number, inside: number) => {
  const r = new Rng(5),
    out: [number, number][] = [];
  while (out.length < n) {
    const x = -174000 + r.next() * 14000,
      z = 46000 + r.next() * 11500;
    if (S.clay(x, z) > inside) out.push([x, z]);
  }
  return out;
};

describe('the dry lake', () => {
  it('is level clay, but for the concrete of the runway', () => {
    const world = simWorld(S, []);
    let paved = 0;
    for (const [x, z] of floor(1500, 12)) {
      const g = world.ground(x, z, hit);
      expect(Math.abs(g.h - PLAYA.level)).toBeLessThan(0.1);
      if (g.surf === SURF.CLAY) expect(g.ny).toBeGreaterThan(0.999);
      else paved++;
    }
    expect(paved).toBeLessThan(60);
  });
  it('bears no plants', () => {
    const cells = new Set(
      floor(60, 0).map(([x, z]) => (Math.floor(x / 512) + 0.5) * 512 + ',' + (Math.floor(z / 512) + 0.5) * 512),
    );
    let around = 0;
    for (const c of cells) {
      const [cx, cz] = c.split(',').map(Number),
        { pos } = plantCell(S, map, cx, cz);
      for (let i = 0; i < pos.length; i += 4) {
        const d = S.clay(cx + pos[i], cz + pos[i + 2]);
        expect(d).toBeLessThan(-20);
        if (d > -400) around++;
      }
    }
    expect(around).toBeGreaterThan(20); // but brush grows along the shore
  });
  it('has its runway and compass rose on clay, clear of the road and of the concrete', () => {
    const world = simWorld(S, []),
      { x, z, hdg, len, wid } = LAKE_RUNWAY,
      t = (hdg * Math.PI) / 180,
      spots: [number, number][] = [];
    for (let u = -len / 2; u <= len / 2; u += 50)
      for (const v of [-wid / 2 - 40, 0, wid / 2 + 40])
        spots.push([x + Math.sin(t) * u + Math.cos(t) * v, z - Math.cos(t) * u + Math.sin(t) * v]);
    for (let a = 0; a < 6.28; a += 0.1)
      for (const r of [100, 240, 340]) spots.push([ROSE.x + Math.cos(a) * r, ROSE.z + Math.sin(a) * r]);
    for (const [a, b] of spots) {
      expect(S.clay(a, b)).toBeGreaterThan(60);
      expect(world.ground(a, b, hit).surf).toBe(SURF.CLAY);
      expect(S.roads.paths.every((p) => p.x.every((v, i) => hyp(v - a, p.z[i] - b) > 60))).toBe(true);
    }
    const m = AIRFIELDS.find((a) => a.id === 'mirage')!.runways[0],
      s = (m.hdg * Math.PI) / 180;
    // the concrete one crosses the shore neither at its ends nor on the way
    for (let u = -0.5; u <= 0.5; u += 0.05)
      expect(S.clay(m.x * 1000 + Math.sin(s) * u * m.len, m.z * 1000 - Math.cos(s) * u * m.len)).toBeGreaterThan(-400);
  });
  it('is hard enough to land on, but asks for a longer roll', () => {
    const stop = (surf: number) => {
      const { ac, u, world, run } = rig({ ground: true, throttle: 0, fuel: 0.3 }),
        concrete = world.ground.bind(world);
      world.ground = (x, z, o) => Object.assign(concrete(x, z, o), { surf });
      run(1);
      ac.vel[2] = -66;
      const z0 = ac.pos[2];
      u.brakeL = u.brakeR = 1;
      run(45);
      expect(ac.crashed).toBeFalsy();
      expect(ac.wheels.some((w) => w.failed)).toBe(false);
      expect(ac.groundSpeed).toBeLessThan(0.2);
      return z0 - ac.pos[2];
    };
    const a = stop(SURF.CONCRETE),
      b = stop(SURF.CLAY);
    expect(b / a).toBeGreaterThan(1.05);
    expect(b / a).toBeLessThan(1.7);
    expect(b).toBeLessThan(1800);
  });
  it('is dry: no river comes near it', () => {
    for (const [x, z] of floor(800, -160)) {
      S.at(x, z);
      expect(S.inland).toBe(false);
    }
  });
});

describe('rivers', () => {
  it('wind over level ground, never uphill and never across themselves', () => {
    const v = new DataView(rivers.buffer, rivers.byteOffset),
      n = v.getUint32(0, true),
      at = (i: number, k: number) => v.getFloat32(12 + n * 4 + (i * 4 + k) * 4, true);
    let straight = 0;
    for (let r = 0; r < n; r++) {
      const i0 = v.getUint32(8 + r * 4, true),
        i1 = v.getUint32(12 + r * 4, true),
        P: number[][] = [];
      let s = 0;
      for (let i = i0; i < i1; i++) {
        if (i > i0) {
          expect(at(i, 3)).toBeLessThanOrEqual(at(i - 1, 3) + 1e-3);
          s += hyp(at(i, 0) - at(i - 1, 0), at(i, 1) - at(i - 1, 1));
        }
        P.push([at(i, 0), at(i, 1), at(i, 2), s]);
      }
      // the longest way within 60 m of a straight line
      for (let a = 0, b = 1; b < P.length; b++) {
        const ex = P[b][0] - P[a][0],
          ez = P[b][1] - P[a][1],
          l = hyp(ex, ez) || 1;
        for (let k = a + 1; k < b; k++)
          if (Math.abs((P[k][0] - P[a][0]) * ez - (P[k][1] - P[a][1]) * ex) / l > 60) {
            a = b - 1;
            break;
          }
        straight = Math.max(straight, hyp(P[b][0] - P[a][0], P[b][1] - P[a][1]));
      }
      for (let a = 0; a < P.length; a++)
        for (let b = a + 2; b < P.length && P[b][3] - P[a][3] < 9000; b++)
          if (P[b][3] - P[a][3] > 5 * P[a][2] + 60)
            expect(hyp(P[b][0] - P[a][0], P[b][1] - P[a][1])).toBeGreaterThan(P[a][2]);
    }
    expect(straight).toBeLessThan(9000);
  });
});
