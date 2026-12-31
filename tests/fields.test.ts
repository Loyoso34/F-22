/** Airfields around a moving camera: which meshes are drawn into which kind of picture, without a graphics processor. */
import * as THREE from 'three/webgpu';
import { describe, expect, it, vi } from 'vitest';
import { Airfields } from '../src/airfield/fields';
import type { Placed, Sight } from '../src/render/graph';
import { LAYER } from '../src/render/shadows';
import { HUB } from '../src/world/hub';

vi.mock('../src/airfield/surface', () => ({
  AirfieldSurface: class {
    mesh = new THREE.Object3D();
    corner = { value: new THREE.Vector3() };
    setOrigin() {}
  },
}));
vi.mock('../src/airfield/windsock', () => ({
  Windsocks: class {
    make = () => new THREE.Object3D();
  },
}));
vi.mock('../src/render/wires', () => ({ wireMaterial: () => null, makeWires: () => new THREE.Object3D() }));

const X = HUB.x,
  Z = HUB.z,
  FAR = 6;
/** the large airport as a row of pieces 700 m apart and the mesh that stands for all of them */
function build() {
  const mesh = (tris: number, rad: number) => ({
      tris,
      rad,
      total: tris * 3,
      bytes: tris * 46,
      z: new Uint8Array(tris * 5),
    }),
    parts: object[] = [];
  for (let i = -3; i <= 3; i++) parts.push({ x: X + i * 700, z: Z, m: mesh(4000, 300), r: 14000 });
  parts.push({ x: X, z: Z, m: mesh(9000, 2400), r0: 11600, r: 45000, scale: 16, cast: true });
  return parts;
}
function world() {
  const empty = new Float32Array(0),
    scene = new THREE.Scene(),
    /** parcels that somebody is about to open */
    jobs: (() => void)[] = [],
    w = {
      e: { scene, keep: () => {}, onOrigin: [], origin: [0, 0, 0], frame: { night: { value: 0 } }, fresh: false },
      clock: 0,
      uploadsPerFrame: 3,
      onUpdate: [] as ((c: number[]) => void)[],
      solids: [],
      pool: {
        run: (j: { m: { z: Uint8Array } }, _: unknown, done: (r: object) => void) => {
          expect(j.m.z.byteLength).toBeGreaterThan(0);
          jobs.push(() => done({ v: new Uint32Array(4), idx: null }));
        },
        request: ({ field }: { field: string }) =>
          Promise.resolve({
            sdf: null,
            parts: field === HUB.id ? build() : [],
            decals: [],
            wires: [],
            lights: empty,
            signals: empty,
            lx: 0,
            lz: 0,
            solids: [],
            glow: null,
          }),
      },
    },
    kit = {
      paved: { value: new THREE.Vector3() },
      specimen: () => null,
      make: (m: { tris: number; v: Uint32Array }, scale: number, name: string, cast: boolean) => {
        expect(m.v.length).toBe(4);
        const o = new THREE.Group(),
          g = new THREE.BufferGeometry(); // both draw the same, as they do in the game
        o.name = name;
        for (let i = 0; i < (cast ? 2 : 1); i++) {
          const q = new THREE.Mesh(g);
          q.userData = { tris: m.tris, scale };
          q.layers.set(i ? LAYER.SHADOW_NEAR : LAYER.MAIN);
          if (i) {
            q.layers.enable(LAYER.SHADOW_MID);
            q.layers.enable(LAYER.SHADOW_FAR);
          }
          o.add(q);
        }
        return o;
      },
    },
    sprites = { specimen: () => null, make: () => new THREE.Mesh() },
    fields = new Airfields(w as never, kit as never, sprites as never);
  return { w, scene, fields, jobs };
}
/** scales of all meshes that a picture on this layer would show, as `Views` finds them; one that is only being handed over shows nothing */
function drawn(o: THREE.Object3D, layer: number, sight: Partial<Sight>): number[] {
  if (!o.visible) return [];
  const into = { width: 0, angle: 0, stretch: 1, shore: false, ...sight },
    m = o as THREE.Mesh & Placed,
    own = m.isMesh && m.layers.isEnabled(layer as never) && m.fit?.(into) && m.geometry.drawRange.count !== 1;
  // the list of indices may be longer than what belongs to the mesh
  if (own) expect(m.geometry.drawRange.count).toBeLessThanOrEqual(o.userData.tris * 3);
  return [...(own ? [o.userData.scale as number] : []), ...o.children.flatMap((c) => drawn(c, layer, sight))];
}

describe('meshes of a large airport', () => {
  const wide = { width: (2 * 2400) / 1024 },
    middle = { width: (2 * 330) / 1024 },
    main = { angle: 0.0006 };
  it('throw their shadows in one piece where the map is too wide to show more', async () => {
    const { w, scene, fields, jobs } = world();
    await fields.load();
    const go = (x: number, y: number, pictures: number, each?: () => void) => {
      for (let k = 0; k < pictures; k++) {
        w.clock += 1 / 60;
        for (const f of w.onUpdate) f([x, y, Z]);
        for (const open of jobs.splice(0, 2)) open();
        each?.();
      }
    };
    // on the way in there is a shadow of every piece in every picture, be it its own or that of the whole
    go(X + 400, 100, 40, () => {
      const own = drawn(scene, LAYER.MAIN, main).length,
        cast = drawn(scene, LAYER.SHADOW_FAR, wide);
      if (own) expect(cast.includes(16) || cast.length >= own).toBe(true);
    });
    expect(fields.loading).toBe(0);
    expect(drawn(scene, LAYER.MAIN, main)).toEqual(Array(7).fill(1));
    expect(drawn(scene, LAYER.SHADOW_FAR, wide)).toEqual([16]);
    expect(drawn(scene, LAYER.SHADOW_MID, middle)).toEqual(Array(7).fill(1));
    // from beyond the widest map: no shadows
    go(X + 9000, 100, 40);
    expect(drawn(scene, LAYER.MAIN, main)).toEqual(Array(7).fill(1));
    expect(drawn(scene, LAYER.SHADOW_FAR, wide)).toEqual([]);
    // and from far away the one mesh is what is seen
    go(X + 20000, 100, FAR * 60);
    expect(drawn(scene, LAYER.MAIN, main)).toEqual([16]);
    expect(drawn(scene, LAYER.SHADOW_FAR, wide)).toEqual([]);
  });
});
