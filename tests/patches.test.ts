/// <reference types="node" />
import { readFileSync } from 'node:fs';
import * as THREE from 'three/webgpu';
import { beforeAll, describe, expect, it } from 'vitest';
import type { V3 } from '../src/core/math';
import { GRID } from '../src/world/patch';
import { WORLD_FILES, decodeWorld } from '../src/world/protocol';
import { PatchList, STRIDE, TileTree, holds } from '../src/world/quadtree';
import { WorldShape } from '../src/world/shape';
import { HN, QUADS } from '../src/world/tilegen';

let S: WorldShape;
beforeAll(async () => {
  const f: Record<string, Uint8Array> = {};
  for (const n of WORLD_FILES)
    f[n] = new Uint8Array(readFileSync(new URL('../public/assets/world/' + n, import.meta.url)));
  S = new WorldShape(await decodeWorld(f));
});

interface Job {
  x0: number;
  z0: number;
  size: number;
}
/** Visible heights of a tile at its 65 x 65 corners (water where a river covers the ground), evaluated when asked for: own level and the parent's level, linear in between. */
class Heights {
  private readonly own = new Map<number, number>();
  lo = 1e9;
  hi = -1e9;
  constructor(readonly j: Job) {
    for (let b = 0; b < HN; b += 4)
      for (let a = 0; a < HN; a += 4) {
        const h = this.at(a, b);
        this.lo = Math.min(this.lo, h);
        this.hi = Math.max(this.hi, h);
      }
  }
  at(i: number, k: number): number {
    const n = k * HN + i,
      st = this.j.size / (HN - 1);
    let h = this.own.get(n);
    if (h === undefined) {
      h = S.at(this.j.x0 + i * st, this.j.z0 + k * st, this.j.size / QUADS);
      if (S.inland) h = Math.max(h, S.water);
      this.own.set(n, h);
    }
    return h;
  }
  up(i: number, k: number): number {
    return i & 1
      ? (this.up(i - 1, k) + this.up(i + 1, k)) / 2
      : k & 1
        ? (this.up(i, k - 1) + this.up(i, k + 1)) / 2
        : this.at(i, k);
  }
  sample(u: number, v: number, f: (i: number, k: number) => number) {
    const a = Math.min(Math.max(u * (HN - 1), 0), HN - 1.0001),
      b = Math.min(Math.max(v * (HN - 1), 0), HN - 1.0001),
      i = Math.floor(a),
      k = Math.floor(b),
      x = a - i,
      y = b - k;
    return (
      (f(i, k) * (1 - x) + (x ? f(i + 1, k) : 0) * x) * (1 - y) +
      (y ? f(i, k + 1) * (1 - x) + (x ? f(i + 1, k + 1) : 0) * x : 0) * y
    );
  }
}
/** One side of a patch as the vertex shader draws it: position along the side and height. */
type Edge = [number, number][];
interface Patch {
  x: number;
  z: number;
  s: number;
  skirt: number;
  edges: Edge[];
}

function patches(layers: number, cam: V3, heading: number, pitch: number) {
  const tiles = new Map<number, Heights>(),
    free = Array.from({ length: layers }, (_, i) => i);
  let jobs: (() => void)[] = [],
    made = 0;
  const store = {
    layers,
    take: () => free.pop() ?? -1,
    give: (s: number) => free.push(s),
    get available() {
      return free.length;
    },
    upload: (s: number, t: { h: Heights }) => {
      tiles.set(s, t.h);
    },
  };
  const pool = {
    run: (j: Job, _p: unknown, done: (t: unknown) => void) =>
      jobs.push(() => {
        made++;
        const h = new Heights({ x0: j.x0, z0: j.z0, size: j.size });
        done({ h, lo: h.lo, hi: h.hi, sea: h.lo < 0, land: h.hi >= 0 });
      }),
  };
  const tree = new TileTree(store as never, pool as never, { hides: () => false } as never),
    origin: V3 = [Math.round(cam[0] / 1024) * 1024, 0, Math.round(cam[2] / 1024) * 1024];
  let top = 0;
  for (let b = -3; b <= 3; b++)
    for (let a = -3; a <= 3; a++) top = Math.max(top, S.base(cam[0] + a * 1000, cam[2] + b * 1000));
  const c = new THREE.PerspectiveCamera(50, 2.17, 1, 9e5),
    view = { cam, planes: [] as THREE.Plane[], origin, clear: Math.max(0, cam[1] - top) },
    land = new PatchList(3000),
    water = new PatchList(3000);
  c.position.set(cam[0] - origin[0], cam[1], cam[2] - origin[2]);
  c.rotation.set((pitch * Math.PI) / 180, (-heading * Math.PI) / 180, 0, 'YXZ');
  c.updateMatrixWorld(true);
  view.planes = new THREE.Frustum().setFromProjectionMatrix(
    new THREE.Matrix4().multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse),
  ).planes;
  for (let i = 0; i < 60; i++) {
    tree.select(view, land, water);
    const q = jobs;
    jobs = [];
    q.forEach((j) => j());
    if (!q.length && !tree.loading) break;
    tree.pump(1e4);
  }
  const out: Patch[] = [],
    D = land.data;
  for (let n = 0; n < land.count; n++) {
    const o = n * STRIDE,
      [x0, z0, s, R] = D.subarray(o, o + 4),
      t = tiles.get(D[o + 7])!,
      start = D[o + 13];
    const vertex = (i: number, j: number) => {
      const d = Math.hypot(x0 + (i / GRID) * s - c.position.x, D[o + 14], z0 + (j / GRID) * s - c.position.z),
        k = Math.min(Math.max((d / R - start) / (0.98 - start), 0), 1),
        gx = (i - (i & 1) * k) / GRID,
        gz = (j - (j & 1) * k) / GRID;
      const u = D[o + 4] + gx * D[o + 6],
        v = D[o + 5] + gz * D[o + 6],
        a = t.sample(u, v, (p, q) => t.at(p, q)),
        b = t.sample(u, v, (p, q) => t.up(p, q));
      return { x: x0 + gx * s, z: z0 + gz * s, y: a + (b - a) * k * D[o + 12] };
    };
    const side = (f: (k: number) => [number, number], along: 'x' | 'z'): Edge =>
      Array.from({ length: GRID + 1 }, (_, k) => {
        const p = vertex(...f(k));
        return [p[along], p.y];
      });
    out.push({
      x: x0,
      z: z0,
      s,
      skirt: Math.min(0.018 * s + 0.3 * D[o + 15], 0.2 * s),
      edges: [
        side((k) => [0, k], 'z'),
        side((k) => [GRID, k], 'z'),
        side((k) => [k, 0], 'x'),
        side((k) => [k, GRID], 'x'),
      ],
    });
  }
  return { out, made, eye: c.position, resident: layers - free.length, sea: water };
}
const on = (e: Edge, t: number) => {
  let i = 0;
  while (i < e.length - 2 && e[i + 1][0] < t) i++;
  const [a, b] = [e[i], e[i + 1]],
    w = b[0] === a[0] ? 0 : Math.min(Math.max((t - a[0]) / (b[0] - a[0]), 0), 1);
  return a[1] + (b[1] - a[1]) * w;
};

describe('lakes in view', () => {
  it('are found by the sixteenth of a tile they lie in', () => {
    const lake = 1 << (2 * 4 + 1); // second column, third row
    expect(holds(lake, 0, 0, 1)).toBe(true);
    expect(holds(lake, 0, 0.5, 0.5)).toBe(true);
    expect(holds(lake, 0.25, 0.5, 0.25)).toBe(true);
    expect(holds(lake, 0.3125, 0.5625, 0.0625)).toBe(true);
    expect(holds(lake, 0, 0, 0.5)).toBe(false);
    expect(holds(lake, 0.5, 0.5, 0.5)).toBe(false);
    expect(holds(lake, 0.25, 0.75, 0.25)).toBe(false);
    expect(holds(0, 0, 0, 1)).toBe(false);
  });
});

describe('terrain patches', () => {
  // where the ground is steepest: inside the canyon, beside mountains, and high above both
  const spots: [string, V3, number, number][] = [
    ['canyon', [-173960, 606, 6780], 268, -4],
    ['canyon bend', [-181900, 520, 1940], 300, -4],
    ['mountains', [-78000, 1800, -62000], 250, -6],
    ['above the canyon', [-170000, 4200, 9000], 285, -18],
    ['foothills', [-46000, 700, -30000], 250, -5],
  ];
  it('meet without gaps, however different their levels are', () => {
    for (const [name, cam, heading, pitch] of spots) {
      const { out, eye, made, resident } = patches(512, cam, heading, pitch),
        pixel = (2 * Math.tan((25 * Math.PI) / 180)) / 768;
      let open = 0,
        shared = 0,
        wide = 0;
      expect(out.length, name).toBeGreaterThan(150);
      expect(made, `${name}: tiles built, a crowded cache would build them again and again`).toBeLessThan(
        resident * 1.2,
      );
      for (const A of out)
        for (const B of out)
          for (const [ea, eb] of [
            [1, 0],
            [3, 2],
          ]) {
            const v = ea === 1,
              at = v ? A.x + A.s : A.z + A.s;
            if (Math.abs(at - (v ? B.x : B.z)) > 0.01) continue;
            const lo = Math.max(v ? A.z : A.x, v ? B.z : B.x),
              hi = Math.min((v ? A.z : A.x) + A.s, (v ? B.z : B.x) + B.s);
            if (hi - lo < 1) continue;
            for (const [t] of [...A.edges[ea], ...B.edges[eb]]) {
              if (t < lo || t > hi) continue;
              const a = on(A.edges[ea], t),
                b = on(B.edges[eb], t),
                gap = Math.abs(a - b),
                px = 1 / (Math.hypot((v ? at : t) - eye.x, (v ? t : at) - eye.z) * pixel);
              shared++;
              if (gap * px > 2) wide++;
              if ((gap - (a > b ? A.skirt : B.skirt)) * px > 0.3) open++;
            }
          }
      expect(open, `${name}: places where one could look through`).toBe(0);
      expect(wide / shared, `${name}: share of joints that need the skirt`).toBeLessThan(0.004);
    }
  }, 60000);
  // waves bend between the vertices, so patches of the sea need the same vertices on both sides of every joint, moved by equally smooth waves
  const seas: [string, V3, number, number][] = [
    ['wave tops', [30000, 14, 40000], 248, -4],
    ['above the islands', [24000, 120, 20000], 62, -30],
    ['high up', [24000, 6000, 20000], 62, -40],
    ['bay', [3000, 260, -5000], 40, -20],
  ];
  it('of the sea share their vertices', () => {
    for (const [name, cam, heading, pitch] of seas) {
      const { sea, eye } = patches(512, cam, heading, pitch),
        D = sea.data,
        P = Array.from({ length: sea.count }, (_, n) => n * STRIDE);
      expect(sea.count, name).toBeGreaterThan(30);
      let mixed = 0;
      /** vertices on one side of a patch, as the shader places them: position along the side and spacing of the grid there */
      const side = (o: number, e: number) => {
        const [x0, z0, s, R] = D.subarray(o, o + 4),
          step = D[o + 15],
          start = D[o + 13],
          found = new Map<number, number>();
        for (let n = 0; n <= GRID; n++) {
          const i = e === 0 ? 0 : e === 1 ? GRID : n,
            j = e === 2 ? 0 : e === 3 ? GRID : n,
            gi = i - (i % step),
            gj = j - (j % step),
            d = Math.hypot(x0 + (gi / GRID) * s - eye.x, D[o + 14], z0 + (gj / GRID) * s - eye.z),
            k = Math.min(Math.max((d / R - start) / (0.98 - start), 0), 1);
          const g = e < 2 ? gj : gi;
          found.set(
            Math.round(((e < 2 ? z0 : x0) + ((g - (g % (2 * step)) * k) / GRID) * s) * 1e3),
            Math.round((s / GRID) * step * (1 + k) * 1e3),
          );
        }
        return found;
      };
      for (const a of P)
        for (const b of P)
          for (const e of [1, 3]) {
            const v = e === 1,
              [ax, az, as] = D.subarray(a, a + 3),
              [bx, bz, bs] = D.subarray(b, b + 3);
            if (Math.abs((v ? ax : az) + as - (v ? bx : bz)) > 0.01) continue;
            const lo = Math.max(v ? az : ax, v ? bz : bx) * 1e3,
              hi = Math.min((v ? az : ax) + as, (v ? bz : bx) + bs) * 1e3;
            if (hi - lo < 1000) continue;
            if (as !== bs) mixed++;
            const pick = (m: Map<number, number>) =>
              [...m]
                .filter(([t]) => t >= lo - 1 && t <= hi + 1)
                .sort((p, q) => p[0] - q[0])
                .map((x) => x.join())
                .join(' ');
            expect(pick(side(a, e)), `${name}: ${ax} ${az} ${as} beside ${bx} ${bz} ${bs}`).toBe(pick(side(b, e - 1)));
          }
      expect(mixed, `${name}: joints between levels`).toBeGreaterThan(0);
    }
  }, 60000);
});
