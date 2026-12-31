/** The city around a moving camera: what is drawn when, without a graphics processor and with made-up buildings. */
import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { City } from '../src/city/city';
import { STEPS } from '../src/city/mesh';
import type { Placed, Sight } from '../src/render/graph';

interface Job {
  level: number;
  cx: number;
  cz: number;
  done: (r: unknown) => void;
}
/** Every cell has one triangle for every degree of fullness, and `least` more in any case; behind them `rough` for rough pictures. */
const cell = (least = 0, rough = 0) => ({
  m: {
    tris: STEPS - 1 + least,
    y: 0,
    cuts: Uint32Array.from({ length: STEPS }, (_, i) => (i + least) * 3),
    v: new Uint32Array(12),
    idx: null,
    total: (STEPS - 1 + least + rough) * 3,
    ...(rough && { rough: rough * 3 }),
  },
  solids: new Float32Array(0),
  lights: new Float32Array(0),
  cars: null,
  parked: null,
});
function world() {
  const jobs: Job[] = [],
    e = {
      scene: new THREE.Scene(),
      keep: () => {},
      onOrigin: [] as (() => void)[],
      origin: [0, 0, 0],
      fresh: false,
      frame: { night: { value: 0 } },
    },
    w = {
      e,
      onUpdate: [] as ((c: number[]) => void)[],
      solids: [] as ((x: number, y: number, z: number) => boolean)[],
      pool: {
        run: (j: Omit<Job, 'done'>, _: unknown, done: Job['done']) => void jobs.push({ ...j, done }),
      },
      high: 0,
      uploadsPerFrame: 3,
      horizon: { hides: () => false },
      shape: { base: () => 0 },
    },
    kit = {
      facades: { relief: { value: new THREE.Vector2() } },
      specimen: () => new THREE.Group(),
      make: (_m: unknown, _: number, name: string) => {
        const g = new THREE.BufferGeometry(),
          o = new THREE.Group();
        // large meshes share a list that is longer than any of them, see `quads`
        g.setIndex(new THREE.BufferAttribute(new Uint16Array(999 * 3), 1));
        o.name = name;
        o.add(new THREE.Mesh(g), new THREE.Mesh(g));
        return o;
      },
    },
    ground = { houseFar: { value: 0 }, bigFar: { value: 0 }, update: () => {} },
    traffic = { show: () => {} },
    city = new City(w as never, kit as never, kit as never, ground as never, traffic as never);
  /** What is drawn in one picture: the meshes for the picture itself with the number of their triangles. */
  const drawn = (angle = 0.0012, stretch = 1, width = 0) => {
    const o: { name: string; n: number; from: number; g: THREE.BufferGeometry; free: boolean; x: number; z: number }[] =
        [],
      into: Sight = { width, angle, stretch, shore: false };
    for (const c of (e.scene.getObjectByName('city') as Placed).shown!) {
      const m = c.children[0] as THREE.Mesh & Placed;
      expect(c.visible && m.visible).toBe(true);
      if (m.fit!(into))
        o.push({
          name: c.name,
          n: Math.floor(m.geometry.drawRange.count / 3),
          from: m.geometry.drawRange.start / 3,
          g: m.geometry,
          free: !m.frustumCulled,
          x: c.position.x,
          z: c.position.z,
        });
    }
    return o;
  };
  return { w, e, jobs, city, drawn };
}

describe('the city around the camera', () => {
  it('sends one cell per picture to the graphics processor, unseen, before it is shown', () => {
    const { w, jobs, city, drawn } = world(),
      sent = new Set<THREE.BufferGeometry>();
    let most = 0;
    for (let i = 0; i < 1500; i++) {
      // jobs come back in bursts
      if (i % 7 === 0) for (const j of jobs.splice(0, 9)) j.done(cell());
      w.onUpdate[0]([i * 5, 200, 0]);
      let now = 0;
      for (const { g, n, free } of drawn())
        if (!sent.has(g)) {
          sent.add(g);
          now++;
          expect(n).toBe(0);
          expect(free).toBe(true);
        }
      most = Math.max(most, now);
    }
    expect(most).toBe(1);
    expect(sent.size).toBeGreaterThan(300);
    for (let i = 0; i < 2000 && city.loading; i++) {
      for (const j of jobs.splice(0)) j.done(cell());
      w.onUpdate[0]([7500, 200, 0]);
    }
    expect(city.loading).toBe(0);
  });
  it('sends everything at once behind the loading screen', () => {
    const { w, e, jobs, city } = world();
    e.fresh = true;
    for (let i = 0; i < 8; i++) {
      for (const j of jobs.splice(0)) j.done(cell());
      w.onUpdate[0]([0, 200, 0]);
    }
    expect(city.loading).toBe(0);
  });
  it('draws a building the fuller the nearer it is, and leaves out what a picture cannot show', () => {
    const { w, e, jobs, drawn } = world();
    e.fresh = true;
    for (let i = 0; i < 8; i++) {
      for (const j of jobs.splice(0)) j.done(cell());
      w.onUpdate[0]([0, 200, 0]);
    }
    const count = (angle: number) => {
      const o = drawn(angle);
      return [0, 1, 2, 3].map((l) => o.filter((c) => c.name === 'city' + l).map((c) => c.n));
    };
    const all = count(0);
    expect(Math.max(...all[0])).toBe(STEPS - 1);
    expect(Math.min(...all[0])).toBeLessThan(STEPS / 2);
    expect(Math.max(...all[1])).toBe(STEPS - 1);
    expect(Math.min(...all[2], ...all[3])).toBe(STEPS - 1);
    // in a coarse picture small pieces are gone and far cells hold large buildings only
    const some = count(0.0012),
      sum = (a: number[]) => a.reduce((q, v) => q + v, 0);
    for (const l of [0, 2, 3]) expect(sum(some[l])).toBeLessThan(sum(all[l]));
    expect(sum(some[3]) / some[3].length).toBeLessThan(sum(some[2]) / some[2].length);
  });
  it('knows whether a point is inside a building', () => {
    const { w, e, jobs } = world(),
      boxes = new Map<string, number[]>();
    let seed = 5;
    const rnd = (s: number) => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * s;
    e.fresh = true;
    for (let i = 0; i < 8; i++) {
      for (const j of jobs.splice(0)) {
        const c = cell(),
          at = `${j.cx} ${j.cz}`;
        if (j.level < 2) {
          // both distances have the same buildings, some of which stand across the edge of their cell
          let b = boxes.get(at);
          if (!b) {
            b = [];
            for (let k = 0; k < 6; k++)
              b.push(rnd(560), rnd(560), rnd(6), 25 + rnd(40), 25 + rnd(40), rnd(20) - 9, 150 + rnd(280));
            boxes.set(at, b);
          }
          c.solids = Float32Array.from(b);
        }
        j.done(c);
      }
      w.onUpdate[0]([0, 200, 0]);
    }
    let inside = 0;
    for (let i = 0; i < 20000; i++) {
      const p = [rnd(1500), 150 + rnd(340), rnd(1500)];
      let is = false;
      for (const [at, b] of boxes) {
        const [cx, cz] = at.split(' ').map(Number);
        if (Math.abs(p[0] - cx) > 900 || Math.abs(p[2] - cz) > 900) continue;
        for (let k = 0; k < b.length; k += 7) {
          const [bx, bz, h, hw, hd, y0, y1] = b.slice(k, k + 7).map(Math.fround),
            dx = p[0] - cx - bx,
            dz = p[2] - cz - bz,
            u = dx * Math.cos(h) + dz * Math.sin(h),
            v = dz * Math.cos(h) - dx * Math.sin(h);
          is ||= p[1] >= y0 && p[1] <= y1 && Math.abs(u) < hw && Math.abs(v) < hd;
        }
      }
      expect(w.solids[0](p[0], p[1], p[2])).toBe(is);
      inside += Number(is);
    }
    expect(inside).toBeGreaterThan(300);
  });
  /** How often each square of 512 m within `R` metres of a place is covered by what is drawn. */
  const cover = (o: ReturnType<ReturnType<typeof world>['drawn']>, x: number, z: number, R: number) => {
    const n = new Map<string, number>(),
      size = [512, 512, 1024, 4096];
    for (const c of o) {
      const l = +c.name.slice(4),
        k = size[l] / 512;
      if (l > 3 || c.free) continue; // balconies, and what is on its way to the graphics processor
      for (let a = 0; a < k; a++)
        for (let b = 0; b < k; b++) {
          const p = c.x + (a - (k - 1) / 2) * 512,
            q = c.z + (b - (k - 1) / 2) * 512;
          if (Math.hypot(p - x, q - z) < R) n.set(p + ' ' + q, (n.get(p + ' ' + q) ?? 0) + 1);
        }
    }
    return n;
  };
  it('draws the simple shapes of the finest cells in the mirror and on the farthest shadow map, and nowhere else', () => {
    const { w, e, jobs, drawn } = world(),
      R = 7;
    e.fresh = true;
    for (let i = 0; i < 8; i++) {
      for (const j of jobs.splice(0)) j.done(j.level ? cell(1) : cell(1, R));
      w.onUpdate[0]([0, 200, 0]);
    }
    const main = drawn(0),
      fine = (o: typeof main) => o.filter((c) => c.name === 'city0'),
      rest = (o: typeof main) => o.filter((c) => c.name !== 'city0').length;
    expect(fine(main).length).toBeGreaterThan(8);
    for (const o of [main, drawn(0, 1, 0.43)]) expect(fine(o).every((c) => c.from === 0 && c.n <= STEPS)).toBe(true);
    for (const o of [drawn(0.0035, 1.4), drawn(0, 1, 3.1)]) {
      expect(fine(o).length).toBe(fine(main).length);
      expect(fine(o).every((c) => c.from === STEPS && c.n === R)).toBe(true);
      expect(rest(o)).toBe(rest(main));
    }
    // either way everything is there once
    const n = cover(main, 0, 0, 5000);
    expect(n.size).toBeGreaterThan(200);
    expect([...n.values()].every((v) => v === 1)).toBe(true);
  });
  it('never shows a hole on the way out of town, however long the workers take', () => {
    const { w, e, jobs, drawn } = world();
    e.fresh = true;
    for (let i = 0; i < 8; i++) {
      for (const j of jobs.splice(0)) j.done(cell(1));
      w.onUpdate[0]([0, 200, 0]);
    }
    e.fresh = false;
    const all = cover(drawn(0), 0, 0, 4000);
    let least = Infinity;
    for (let i = 1; i < 900; i++) {
      // 340 m/s, and every job takes four seconds and more
      if (i % 30 === 0) for (const j of jobs.splice(0, 5)) j.done(cell(1));
      w.onUpdate[0]([i * 11, 200, 0]);
      const now = cover(drawn(0), 0, 0, 4000);
      least = Math.min(least, now.size);
      expect([...now.values()].every((n) => n === 1)).toBe(true);
    }
    expect(least).toBe(all.size);
  });
});
