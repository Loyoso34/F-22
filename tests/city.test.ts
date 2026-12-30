/** The city around a moving camera: what is drawn when, without a graphics processor and with made-up buildings. */
import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { City } from '../src/city/city';
import { STEPS } from '../src/city/mesh';
import type { Placed, Sight } from '../src/render/graph';

interface Job {
  level: number;
  done: (r: unknown) => void;
}
/** Every cell has one triangle for every degree of fullness. */
const cell = () => ({
  m: {
    tris: STEPS - 1,
    y: 0,
    cuts: Uint32Array.from({ length: STEPS }, (_, i) => i * 3),
    v: new Uint32Array(15),
    idx: new Uint16Array((STEPS - 1) * 3),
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
      solids: [],
      pool: {
        run: (j: { level: number }, _: unknown, done: Job['done']) => void jobs.push({ level: j.level, done }),
      },
      high: 0,
      uploadsPerFrame: 3,
      horizon: { hides: () => false },
      shape: { base: () => 0 },
    },
    kit = {
      facades: { relief: { value: new THREE.Vector2() } },
      specimen: () => new THREE.Group(),
      make: (m: { tris: number }, _: number, name: string) => {
        const g = new THREE.BufferGeometry(),
          o = new THREE.Group();
        g.setIndex(new THREE.BufferAttribute(new Uint16Array(m.tris * 3), 1));
        o.name = name;
        o.add(new THREE.Mesh(g), new THREE.Mesh(g));
        return o;
      },
    },
    ground = { houseFar: { value: 0 }, bigFar: { value: 0 }, update: () => {} },
    traffic = { show: () => {} },
    city = new City(w as never, kit as never, kit as never, ground as never, traffic as never);
  /** What is drawn in one picture: the meshes for the picture itself with the number of their triangles. */
  const drawn = (angle = 0.0012) => {
    const o: { name: string; n: number; g: THREE.BufferGeometry; free: boolean }[] = [],
      into: Sight = { width: 0, angle, stretch: 1 };
    for (const c of (e.scene.getObjectByName('city') as Placed).shown!) {
      const m = c.children[0] as THREE.Mesh & Placed;
      expect(c.visible && m.visible).toBe(true);
      if (m.fit!(into))
        o.push({ name: c.name, n: Math.floor(m.geometry.drawRange.count / 3), g: m.geometry, free: !m.frustumCulled });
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
});
