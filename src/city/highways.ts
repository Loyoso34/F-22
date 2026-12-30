/** Streams main roads and bridges around the camera and answers collision queries for them. */
import * as THREE from 'three/webgpu';
import type { V3 } from '../core/math';
import { discard, put } from '../render/gpu';
import type { Placed } from '../render/graph';
import type { LightSprites } from '../render/lights';
import { WIRE_BYTES, makeWires, wireMaterial } from '../render/wires';
import { SEC } from '../world/roads';
import type { Path } from '../world/roads';
import { room, surplus } from '../world/stock';
import type { Stocked } from '../world/stock';
import type { World } from '../world/world';
import type { StructureKit } from './material';
import { roadLamps } from './roadmesh';
import type { Sent } from './mesh';
import type { RoadOut } from './roadmesh';
import type { Traffic } from './traffic';
import { hyp3 } from '../core/math';

interface Part extends Stocked {
  state: 0 | 1 | 2;
  o: THREE.Object3D | null;
  lamps: THREE.Mesh | null;
  solids: Float32Array | null;
  x: number;
  y: number;
  z: number;
  cars: Float32Array | null;
}
interface Item {
  path: Path;
  sec: number;
  bridge: number;
  x: number;
  y: number;
  z: number;
  r: number;
  up: boolean;
  /** drawn within this distance; ground roads are painted on the terrain beyond it */
  far: number;
  lods: Part[];
}
/** Roads carry lamps of their own up to this distance. */
const LAMPS = 4200;
/** Room for stretches that are out of use. */
const SPARE = room(5);
const part = (): Part => ({
  state: 0,
  o: null,
  lamps: null,
  solids: null,
  used: 0,
  bytes: 0,
  x: 0,
  y: 0,
  z: 0,
  cars: null,
});

export class Highways {
  detail = 1;
  loading = 0;
  private readonly items: Item[] = [];
  private readonly root: Placed = Object.assign(new THREE.Group(), { shown: [] });
  private readonly wire: THREE.NodeMaterial;
  private readonly shown: Part[] = [];
  /** what has been built and not been let go */
  private readonly built = new Set<Part>();
  /** lamps of all roads, seen from where their stretch of road is drawn without them */
  private readonly afar: THREE.Mesh;
  private tick = 0;
  private readonly cam: V3 = [0, 0, 0];
  constructor(
    private readonly w: World,
    private readonly kit: StructureKit,
    private readonly sprites: LightSprites,
    private readonly traffic: Traffic,
  ) {
    for (const p of w.shape.roads.paths) {
      for (let s = 0; s * SEC < p.n - 1; s++) {
        const a = s * SEC,
          b = Math.min(p.n - 1, a + SEC),
          c = Math.min(p.n - 1, a + SEC / 2);
        let up = false,
          wet = false;
        for (let i = a; i < b; i++) {
          up ||= p.mode[i] === 1;
          wet ||= p.wet[i] === 1;
        }
        // nothing paints a causeway on the sea, and the deck of a great bridge has to last as long as its towers
        const deck = p.bridges.some((q) => q.type !== 'girder' && q.i0 < b && q.i1 > a);
        this.items.push({
          path: p,
          sec: s,
          bridge: -1,
          x: p.x[c],
          y: p.y[c],
          z: p.z[c],
          r: 345,
          up,
          far: deck ? 60000 : up && wet ? 28000 : up ? 16000 : 5200,
          lods: [part(), part(), part()],
        });
      }
      p.bridges.forEach((b, k) => {
        if (b.type === 'girder') return;
        const c = Math.round((b.i0 + b.i1) / 2);
        this.items.push({
          path: p,
          sec: 0,
          bridge: k,
          x: p.x[c],
          y: p.y[c],
          z: p.z[c],
          r: (b.i1 - b.i0) * 10,
          up: true,
          far: 60000,
          lods: [part(), part()],
        });
      });
    }
    this.wire = wireMaterial(w.deps);
    w.e.keep(makeWires(Float32Array.of(0, 0, 0, 1, 0, 0, 0.01, 1), this.wire, 1));
    this.root.name = 'roads';
    w.e.scene.add(this.root);
    this.afar = sprites.make(roadLamps(w.shape.roads.paths), 1e6);
    this.root.add(this.afar);
    const settle = (o: V3) => {
      put(this.afar, -o[0], 0, -o[2]);
      for (const i of this.items) for (const p of i.lods) this.place(i, p);
    };
    settle(w.e.origin);
    w.e.onOrigin.push(settle);
    w.onUpdate.push((c) => this.update(c));
    w.solids.push((x, y, z) => this.hit(x, y, z));
  }
  private place(i: Item, p: Part) {
    const o = this.w.e.origin;
    if (p.o) put(p.o, i.x - o[0], p.y, i.z - o[2]);
    if (p.lamps) put(p.lamps, i.x - o[0], 0, i.z - o[2]);
  }
  private want(i: Item, lod: number, d: number): boolean {
    const p = i.lods[lod];
    p.used = this.w.clock;
    if (!p.state) this.load(i, p, lod, d);
    return p.state === 2;
  }
  private load(i: Item, p: Part, lod: number, d: number) {
    p.state = 1;
    this.loading++;
    const big = i.bridge >= 0;
    this.w.pool.run<Sent<RoadOut>>(
      { kind: big ? 'bridge' : 'road', path: i.path.id, n: big ? i.bridge : i.sec, lod } as never,
      () => (this.w.clock - p.used > 0.7 ? -1 : 3.02e5 - d * 0.3),
      (r) => {
        this.loading--;
        p.state = 2;
        this.built.add(p);
        p.solids = r.solids;
        p.cars = r.cars;
        p.x = i.x;
        p.y = r.m?.y ?? 0;
        p.z = i.z;
        const g = r.m ? this.kit.make(r.m, big ? 8 : 1, 'road' + lod, big || lod < 2) : new THREE.Group();
        if (r.wires.length) g.add(makeWires(r.wires, this.wire, i.r + 300));
        if (g.children.length) {
          p.o = g;
          g.visible = false;
          this.root.add(g);
        }
        if (r.lights.length) {
          p.lamps = this.sprites.make(r.lights, i.r + 60);
          p.lamps.visible = false;
          this.root.add(p.lamps);
        }
        p.bytes = (r.m ? r.m.v.byteLength + r.m.idx.byteLength : 0) + r.lights.byteLength + r.wires.length * WIRE_BYTES;
        this.place(i, p);
      },
      () => {
        this.loading--;
        p.state = 0;
      },
    );
  }
  private update(c: V3) {
    this.tick++;
    this.cam[0] = c[0];
    this.cam[1] = c[1];
    this.cam[2] = c[2];
    for (const p of this.shown) {
      if (p.o) p.o.visible = false;
      if (p.lamps) p.lamps.visible = false;
    }
    this.shown.length = 0;
    const k = this.detail,
      night = (this.w.e.frame.night.value as number) > 0.02,
      seen = this.root.shown!;
    seen.length = 0;
    this.afar.visible = night;
    if (night) seen.push(this.afar);
    // every lamp nearer than this belongs to a stretch of road that is drawn with its lamps, see `lod` below
    this.sprites.reach.value = LAMPS * k - 100;
    for (const i of this.items) {
      const d = Math.max(0, hyp3(i.x - c[0], i.y - c[1], i.z - c[2]) - i.r),
        big = i.bridge >= 0;
      if (d > i.far * (i.far < 50000 ? k : 1)) continue;
      const lod = big ? (d < 4500 * k ? 0 : 1) : d < 700 * k ? 0 : d < LAMPS * k || !i.up ? 1 : 2;
      let p: Part | null = this.want(i, lod, d) ? i.lods[lod] : null;
      if (!p) p = i.lods.find((q) => q.state === 2) ?? null;
      if (!p) continue;
      p.used = this.w.clock;
      if (p.o) {
        p.o.visible = true;
        seen.push(p.o);
      }
      if (p.lamps && night) {
        p.lamps.visible = true;
        seen.push(p.lamps);
      }
      this.shown.push(p);
      if (!big && d < 2400) this.traffic.show(p);
    }
    if (this.tick % 12 === 0)
      for (const p of surplus(this.built, this.w.clock, SPARE)) {
        for (const m of [p.o, p.lamps]) if (m) discard(m);
        p.o = p.lamps = null;
        p.solids = p.cars = null;
        p.state = p.bytes = 0;
        this.built.delete(p);
      }
  }
  private hit(x: number, y: number, z: number): boolean {
    if (this.w.shape.roads.hit(x, y, z)) return true;
    for (const i of this.items) {
      if (i.bridge < 0 || Math.abs(x - i.x) > i.r + 60 || Math.abs(z - i.z) > i.r + 60) continue;
      const s = i.lods[0].solids ?? i.lods[1].solids;
      if (!s) continue;
      for (let k = 0; k < s.length; k += 7) {
        if (y < s[k + 5] || y > s[k + 6]) continue;
        const dx = x - i.x - s[k],
          dz = z - i.z - s[k + 1],
          c = Math.cos(s[k + 2]),
          t = Math.sin(s[k + 2]);
        if (Math.abs(dx * c + dz * t) < s[k + 3] && Math.abs(-dx * t + dz * c) < s[k + 4]) return true;
      }
    }
    return false;
  }
  get count() {
    return this.shown.length;
  }
}
