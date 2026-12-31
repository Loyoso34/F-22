/** Airfields around a moving camera: which meshes are drawn into which kind of picture, without a graphics processor. */
import * as THREE from 'three/webgpu';
import { describe, expect, it, vi } from 'vitest';
import { Airfields } from '../src/airfield/fields';
import type { Placed, Sight } from '../src/render/graph';
import { Views } from '../src/render/graph';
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
/** the large airport as a row of pieces 700 m apart, some small things beside them, and the piece that can stand for the whole row */
function build() {
  const mesh = (tris: number, rad: number) => ({
      tris,
      rad,
      total: tris * 3,
      bytes: tris * 46,
      z: new Uint8Array(tris * 5),
    }),
    parts: object[] = [];
  for (let i = -3; i <= 3; i++) parts.push({ x: X + i * 700, z: Z, m: mesh(4000, 300), r: 14000, group: 0 });
  parts.push({ x: X, z: Z - 400, m: mesh(50, 100), r: 2400 });
  parts.push({ x: X, z: Z, m: mesh(9000, 2400), r: 45000, scale: 2, group: 0, least: 150 });
  return parts;
}
/** how much of the view one point of the picture takes */
const PIXEL = 0.0012;
function world() {
  const empty = new Float32Array(0),
    scene = new THREE.Scene(),
    /** parcels that somebody is about to open */
    jobs: (() => void)[] = [],
    w = {
      e: {
        scene,
        keep: () => {},
        onOrigin: [],
        origin: [0, 0, 0],
        frame: { night: { value: 0 }, pixel: { value: PIXEL } },
        fresh: false,
      },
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
/** one of the row, the large piece, something small */
const KIND: Record<number, number> = { 4000: 1, 9000: 2, 50: 3 };
/** kinds of all meshes that a picture on this layer would show, as `Views` finds them; one that is only being handed over shows nothing */
function drawn(o: THREE.Object3D, layer: number, sight: Partial<Sight>): number[] {
  if (!o.visible) return [];
  const into = { width: 0, angle: 0, stretch: 1, shore: false, ...sight },
    m = o as THREE.Mesh & Placed,
    own = m.isMesh && m.layers.isEnabled(layer as never) && m.fit?.(into) && m.geometry.drawRange.count !== 1;
  // the list of indices may be longer than what belongs to the mesh
  if (own) expect(m.geometry.drawRange.count).toBeLessThanOrEqual(o.userData.tris * 3);
  return [...(own ? [KIND[o.userData.tris]] : []), ...o.children.flatMap((c) => drawn(c, layer, sight))];
}

/** The same as a picture finds it: `Views` keeps lists of what stays as it is, so they have to be told of every change. */
const views = new Views(),
  camera = new THREE.OrthographicCamera(-1e6, 1e6, 1e6, -1e6, -1e6, 1e6);
camera.coordinateSystem = THREE.WebGPUCoordinateSystem;
camera.updateProjectionMatrix();
function found(scene: THREE.Scene, layer: number, sight: Partial<Sight>): number[] {
  const out: number[] = [],
    push = (o: THREE.Mesh) => {
      if (o.userData.tris && o.geometry.drawRange.count !== 1) out.push(KIND[o.userData.tris]);
    };
  Object.assign(views.sight, { width: 0, angle: 0, stretch: 1, shore: false }, sight);
  camera.layers.set(layer);
  views.renderer = { sortObjects: false } as never;
  views.gather(scene);
  views.begin(camera, {} as never);
  views.project(scene, camera, 0, { push } as never, null as never);
  views.release();
  return out.sort((a, b) => a - b);
}

describe('meshes of a large airport', () => {
  const wide = { width: (2 * 2400) / 1024 },
    middle = { width: (2 * 330) / 1024 },
    main = { angle: PIXEL },
    mirror = { angle: PIXEL, stretch: 1.4 },
    zoomed = { angle: PIXEL / 4 },
    ONE = [2],
    ALL = Array(7).fill(1);
  it('are drawn one by one or as one large piece, never both and never with a gap', async () => {
    const { w, scene, fields, jobs } = world();
    await fields.load();
    /** what of the row is in a picture: every way of looking for it has to find the same */
    const row = (layer: number, sight: Partial<Sight>) => {
      const all = drawn(scene, layer, sight).sort((a, b) => a - b);
      expect(found(scene, layer, sight)).toEqual(all);
      return all.filter((v) => v !== 3);
    };
    let there = false;
    const go = (x: number, pictures: number, each?: () => void) => {
      for (let k = 0; k < pictures; k++) {
        w.clock += 1 / 60;
        for (const f of w.onUpdate) f([X + x, 100, Z]);
        for (const open of jobs.splice(0, 2)) open();
        const seen = [main, mirror, zoomed].map((s) => row(LAYER.MAIN, s));
        there ||= seen.some((l) => l.includes(2));
        // as soon as the large piece is there nothing may be missing any more
        for (const l of seen) if (there) expect(l.includes(2) ? ONE : ALL).toEqual(l);
        // and all that is seen from close by throws its shadow
        const cast = row(LAYER.SHADOW_FAR, wide);
        if (x < 3000 && seen[0].length) expect(cast.includes(2) || cast.length >= seen[0].length).toBe(true);
        // a flight begins with everything in its place
        if (x < 3000 && !fields.loading) expect(seen).toEqual([ALL, ALL, ALL]);
        each?.();
      }
    };
    go(400, 40);
    expect(fields.loading).toBe(0);
    expect(row(LAYER.MAIN, main)).toEqual(ALL);
    expect(drawn(scene, LAYER.MAIN, main)).toContain(3);
    expect(row(LAYER.SHADOW_MID, middle)).toEqual(ALL);
    // no small thing on its own in a map too wide to show it
    expect(drawn(scene, LAYER.SHADOW_FAR, wide)).toEqual(ONE);
    // four kilometres from the nearest piece only the picture in the water can do without what the large piece lacks, and six from it every one
    go(2400 + 4000, 40);
    expect([main, mirror, zoomed].map((s) => row(LAYER.MAIN, s))).toEqual([ALL, ONE, ALL]);
    go(2400 + 6000, 40);
    expect([main, mirror, zoomed].map((s) => row(LAYER.MAIN, s))).toEqual([ONE, ONE, ALL]);
    // from beyond the widest map: no shadows
    expect(row(LAYER.SHADOW_FAR, wide)).toEqual([]);
    // still farther out nobody asks for the others, and they go
    go(2400 + 9000, FAR * 60 * 2);
    expect([main, mirror, zoomed].map((s) => row(LAYER.MAIN, s))).toEqual([ONE, ONE, ONE]);
    expect(scene.children[0].children.flatMap((f) => f.children.filter((o) => o.children.length)).length).toBe(1);
    // unless the camera has a long lens: then they come back, and are drawn when the last of them is there
    w.e.frame.pixel.value = PIXEL / 4;
    let first = 0,
      n = 0;
    go(2400 + 9000, 40, () => {
      n++;
      if (!first && row(LAYER.MAIN, zoomed).length > 1) first = n;
    });
    expect(first).toBeGreaterThan(3);
    expect(row(LAYER.MAIN, zoomed)).toEqual(ALL);
    // and from very far away there is only the one
    go(25000, FAR * 60 * 2);
    expect([main, mirror, zoomed].map((s) => row(LAYER.MAIN, s))).toEqual([ONE, ONE, ONE]);
  });
});
