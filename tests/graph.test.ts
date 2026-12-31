/** What each view of a picture draws, compared with what three.js would have drawn. */
import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { discard, put } from '../src/render/gpu';
import type { Placed, Sight } from '../src/render/graph';
import { Views } from '../src/render/graph';

type Seen = { object: THREE.Object3D; z: number }[];
function look(p: THREE.StandardDrawingPipeline, scene: THREE.Scene, camera: THREE.Camera) {
  const out: Seen = [],
    list = {
      push: (object: THREE.Object3D, _g: unknown, _m: unknown, _o: number, z: number) => void out.push({ object, z }),
    };
  p.renderer = { sortObjects: true } as never;
  p.begin(camera, {} as never);
  p.project(scene, camera, 0, list as never, null as never);
  return out;
}
/** Names of what is drawn, in alphabetical order. */
const names = (s: Seen) => s.map((o) => o.object.name).sort();
let seed = 1;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647,
  spread = (s: number) => (rnd() - 0.5) * s,
  spot = () => [spread(300), spread(80), spread(300)] as const,
  kinds = [new THREE.BoxGeometry(4, 9, 3), new THREE.SphereGeometry(5, 8, 6), new THREE.PlaneGeometry(20, 20)];
kinds[0].translate(3, 7, -2);
let made = 0;
function thing() {
  const m = new THREE.Mesh(kinds[Math.floor(rnd() * 3)]);
  m.name = `${made++}`;
  m.frustumCulled = rnd() < 0.9;
  m.layers.set(rnd() < 0.7 ? 0 : 1);
  return m;
}
function shake(o: THREE.Object3D) {
  o.position.set(...spot());
  o.rotation.set(spread(6), spread(6), spread(6));
  o.scale.set(1 + rnd(), 1 + rnd() * 2, 1 + rnd());
}
/** Things in groups in groups, some of them hidden, some for other cameras, some to be drawn wherever they are. */
function heap() {
  const all: THREE.Object3D[] = [];
  const grow = (o: THREE.Object3D, depth: number) => {
    for (let i = 0; i < 5; i++) {
      const c = depth && rnd() < 0.6 ? new THREE.Group() : thing();
      shake(c);
      c.visible = rnd() < 0.8;
      all.push(c);
      o.add(c);
      if (!(c instanceof THREE.Mesh)) grow(c, depth - 1);
    }
  };
  const top = new THREE.Group();
  grow(top, 4);
  return { top, all };
}
/** Cells that are put in their place and wait there until they are shown. */
function cell() {
  const o = new THREE.Group();
  o.add(thing(), thing());
  put(o, ...spot());
  return o;
}
function eye() {
  const c = new THREE.PerspectiveCamera(50, 2, 1, 400);
  c.coordinateSystem = THREE.WebGPUCoordinateSystem;
  c.position.set(spread(200), spread(60), spread(200));
  c.rotation.set(spread(1), spread(6), 0);
  c.updateMatrixWorld();
  c.updateProjectionMatrix();
  const k = rnd();
  if (k < 0.3) c.layers.enable(1);
  else if (k < 0.5) c.layers.set(1);
  return c;
}

describe('the views of a picture', () => {
  it('draw what three.js would draw, whatever moves, comes and goes', () => {
    const scene = new THREE.Scene(),
      { top, all } = heap(),
      root: Placed = Object.assign(new THREE.Group(), { shown: [] }),
      ours = new Views(),
      theirs = new THREE.StandardDrawingPipeline();
    let cells = Array.from({ length: 60 }, cell),
      some = 0,
      kept = 0;
    scene.add(top, root.add(...cells));
    expect(all.length).toBeGreaterThan(80);
    // small groups of things that a view sees all of or nothing of
    const heaps = Array.from({ length: 12 }, () => {
      const g: Placed = new THREE.Group(),
        [x, y, z] = spot();
      for (let i = 0; i < 4; i++) {
        const m = thing();
        m.layers.set(i ? 0 : 1);
        g.add(m);
        put(m, x + spread(12), y + spread(12), z + spread(12));
      }
      g.shown = [...g.children];
      return g;
    });
    let none = 0,
      whole = 0;
    scene.add(...heaps);
    for (let i = 0; i < 80; i++) {
      for (const o of all) {
        if (rnd() < 0.05) shake(o);
        if (rnd() < 0.05) o.visible = !o.visible;
        if (rnd() < 0.02 && o instanceof THREE.Mesh) o.geometry = new THREE.SphereGeometry(1 + rnd() * 9, 8, 6);
      }
      if (rnd() < 0.3) root.shown = cells.filter(() => rnd() < 0.6);
      if (rnd() < 0.2) put(cells[7], ...spot());
      if (rnd() < 0.2) {
        discard(cells[0]);
        const c = cell();
        cells = [...cells.slice(1), c];
        root.add(c);
      }
      if (rnd() < 0.2) put(heaps[3].children[1], ...spot());
      if (rnd() < 0.1) shake(heaps[5]);
      if (rnd() < 0.3) heaps[5].shown = heaps[5].children.filter(() => rnd() < 0.6);
      if (rnd() < 0.1) for (const c of cells) put(c, c.position.x + 9, c.position.y, c.position.z - 9);
      if (rnd() < 0.1) root.visible = !root.visible;
      if (rnd() < 0.1) {
        cells[9].children[1].visible = !cells[9].children[1].visible;
        root.stale = true;
      }
      const f = root.found?.of.length;
      ours.gather(scene);
      kept += Number(!!f && root.visible && !root.stale);
      const kept5 = heaps[5].children;
      for (const c of cells) c.visible = root.shown!.includes(c);
      for (const c of kept5) c.visible = heaps[5].shown!.includes(c);
      const same = scene.clone();
      same.updateMatrixWorld();
      for (const c of [...cells, ...kept5]) c.visible = true;
      for (const c of [eye(), eye()]) {
        const s = names(look(ours, scene, c));
        expect(s).toEqual(names(look(theirs, same, c)));
        some += s.length;
        for (const h of heaps) {
          const n = h.children.filter((o) => s.includes(o.name)).length;
          none += Number(!n);
          whole += Number(n > 2);
        }
      }
      ours.release();
    }
    expect(some).toBeGreaterThan(1500);
    expect(kept).toBeGreaterThan(20);
    expect(none).toBeGreaterThan(200);
    expect(whole).toBeGreaterThan(200);
  });
  it('do not look again at what stays as it is', () => {
    const scene = new THREE.Scene(),
      cells = Array.from({ length: 5 }, cell),
      root: Placed = Object.assign(new THREE.Group(), { shown: cells.slice(1) }),
      v = new Views();
    let asked = 0;
    for (const c of cells)
      Object.defineProperty(c, 'visible', {
        get: () => {
          asked++;
          return true;
        },
      });
    scene.add(root.add(...cells));
    const count = () => {
      asked = 0;
      v.gather(scene);
      return asked;
    };
    expect(count()).toBe(4);
    expect(count()).toBe(0);
    root.shown = [...root.shown!];
    expect(count()).toBe(0);
    root.shown.pop();
    expect(count()).toBe(3);
    // whoever draws them has to look at a matrix again only where the number has changed
    const at = () => root.shown!.flatMap((o) => o.children as Placed[]).map((m) => m.at);
    let was = at();
    expect(was.every((n) => n! > 0)).toBe(true);
    put(cells[2], 1, 2, 3);
    expect(count()).toBe(3);
    expect(at().map((n, i) => n !== was[i])).toEqual([false, false, true, true, false, false]);
    was = at();
    expect(count()).toBe(0);
    root.position.x = 5;
    expect(count()).toBe(3);
    expect(at().every((n, i) => n !== was[i])).toBe(true);
  });
  it('leave out what is too small for the picture', () => {
    const scene = new THREE.Scene(),
      box = new THREE.BoxGeometry(),
      things = [0, 1, 2].map((i) => {
        const m: THREE.Mesh & Placed = new THREE.Mesh(box);
        m.name = 'thing' + i;
        m.position.z = -10 + 3 * i;
        return m;
      }),
      v = new Views(),
      c = new THREE.PerspectiveCamera(50, 2, 1, 400),
      asked: Sight[] = [];
    c.updateMatrixWorld();
    scene.add(...things);
    const seen = () => {
      v.gather(scene);
      const s = look(v, scene, c).sort((a, b) => a.z - b.z);
      v.release();
      return s.map((o) => o.object.name);
    };
    // sorted from near to far
    expect(seen()).toEqual(['thing2', 'thing1', 'thing0']);
    things[1].fit = (into) => {
      asked.push({ ...into });
      return into.angle < 0.1;
    };
    Object.assign(v.sight, { width: 3, angle: 0.05, stretch: 1.4 });
    expect(seen()).toEqual(['thing2', 'thing1', 'thing0']);
    v.sight.angle = 0.2;
    expect(seen()).toEqual(['thing2', 'thing0']);
    expect(asked).toEqual([
      { width: 3, angle: 0.05, stretch: 1.4, shore: false },
      { width: 3, angle: 0.2, stretch: 1.4, shore: false },
    ]);
    // nobody asks about a thing behind the camera
    things[1].position.z = 50;
    seen();
    expect(asked.length).toBe(2);
  });
});
