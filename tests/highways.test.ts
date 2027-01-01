/** Roads around a moving camera: which stretches are asked for and drawn, with the real roads and without a graphics processor. */
import { readFileSync } from 'node:fs';
import * as THREE from 'three/webgpu';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { Highways } from '../src/city/highways';
import { buildRoad } from '../src/city/roadmesh';
import type { Placed } from '../src/render/graph';
import { WORLD_FILES, decodeWorld } from '../src/world/protocol';
import { WorldShape } from '../src/world/shape';

vi.mock('../src/render/wires', () => ({
  WIRE_BYTES: 0,
  wireMaterial: () => null,
  makeWires: () => new THREE.Object3D(),
}));

interface Job {
  kind: string;
  path: number;
  n: number;
  lod: number;
  count: number;
}
let S: WorldShape;
beforeAll(async () => {
  const f: Record<string, Uint8Array> = {};
  for (const n of WORLD_FILES) f[n] = new Uint8Array(readFileSync(`public/assets/world/${n}`));
  S = new WorldShape(await decodeWorld(f));
});
function world() {
  const jobs: Job[] = [],
    e = {
      scene: new THREE.Scene(),
      keep: () => {},
      onOrigin: [],
      origin: [0, 0, 0],
      frame: { night: { value: 1 } },
    },
    w = {
      e,
      shape: S,
      clock: 0,
      deps: null,
      onUpdate: [] as ((c: number[]) => void)[],
      solids: [],
      pool: {
        run: (j: Job, _: unknown, done: (r: unknown) => void) => {
          jobs.push(j);
          const empty = new Float32Array(0),
            r = j.kind === 'road' ? buildRoad(S, j.path, j.n, j.lod, j.count) : null;
          done({ m: { y: 0, tris: r?.m?.tris ?? 0, v: empty, idx: empty }, lights: r?.lights ?? empty, wires: empty });
        },
      },
    },
    kit = {
      make: (m: { tris: number }) => {
        const o = new THREE.Group();
        o.userData.tris = m.tris;
        return o.add(new THREE.Mesh());
      },
    },
    sprites = {
      reach: { value: 0 },
      make: (l: Float32Array) => Object.assign(new THREE.Mesh(), { userData: { lamps: l.length / 12 } }),
    },
    roads = new Highways(w as never, kit as never, sprites as never, { show: () => {} } as never);
  return { w, jobs, roads, root: e.scene.getObjectByName('roads') as Placed };
}

describe('streaming of the main roads', () => {
  it('draws the raised roads far away as long bands without lamps of their own', () => {
    const { w, jobs, root } = world(),
      at = [1500, 160, -1200];
    for (let k = 0; k < 40; k++) {
      w.clock += 1 / 60;
      for (const f of w.onUpdate) f([at[0] + k, at[1], at[2]]);
    }
    const rows = jobs.filter((j) => j.count > 1);
    expect(rows.length).toBeGreaterThan(20);
    for (const r of rows) expect(r.lod).toBe(2);
    // everything beyond the lamps is worth less than a few of the stretches close by
    let near = 0,
      far = 0,
      lamps = 0;
    for (const o of root.shown!) {
      const d = Math.hypot(o.position.x - at[0], o.position.z - at[2]);
      if (d < 5500) near += o.userData.tris ?? 0;
      else {
        far += o.userData.tris ?? 0;
        lamps += o.userData.lamps ?? 0;
      }
    }
    expect(near).toBeGreaterThan(20000);
    expect(far).toBeLessThan(30000);
    expect(lamps).toBe(0);
  });
});
