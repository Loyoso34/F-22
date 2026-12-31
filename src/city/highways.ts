/** Streams main roads and bridges around the camera and answers collision queries for them. */
import * as THREE from 'three/webgpu';
import type { V3 } from '../core/math';
import { discard, put } from '../render/gpu';
import type { Placed } from '../render/graph';
import type { LightSprites } from '../render/lights';
import { LAYER } from '../render/shadows';
import { WIRE_BYTES, makeWires, wireMaterial } from '../render/wires';
import { SEC } from '../world/roads';
import type { Path } from '../world/roads';
import { room, surplus } from '../world/stock';
import type { Stocked } from '../world/stock';
import type { World } from '../world/world';
import type { StructureKit } from './material';
import { LONG_K, roadLamps } from './roadmesh';
import { weight } from './mesh';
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
  /** how many stretches it consists of; more than one from afar */
  count: number;
  bridge: number;
  x: number;
  y: number;
  z: number;
  r: number;
  up: boolean;
  /** drawn within this distance; ground roads are painted on the terrain beyond it */
  far: number;
  lods: Part[];
  /** the row it belongs to, which is drawn in its place from afar */
  row?: Row;
}
/** Raised roads far away are nothing but long bands: up to ROW stretches of one share a mesh as long as the nearest point is beyond `LAMPS`. */
interface Row extends Item {
  parts: Item[];
  /** is drawn at present, and all that belongs to it is not */
  on: boolean;
}
const ROW = 5;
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
  /** those of them that are great bridges, whose towers and cables are in the way */
  private readonly bridges: Item[] = [];
  private readonly rows: Row[] = [];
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
          count: 1,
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
      this.gather(p);
      p.bridges.forEach((b, k) => {
        if (b.type === 'girder') return;
        const c = Math.round((b.i0 + b.i1) / 2);
        this.items.push({
          path: p,
          sec: 0,
          count: 1,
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
    this.bridges.push(...this.items.filter((i) => i.bridge >= 0));
    this.wire = wireMaterial(w.deps);
    w.e.keep(makeWires(Float32Array.of(0, 0, 0, 1, 0, 0, 0.01, 1), this.wire, 1));
    this.root.name = 'roads';
    w.e.scene.add(this.root);
    this.afar = sprites.make(roadLamps(w.shape.roads.paths), 1e6);
    this.root.add(this.afar);
    const settle = (o: V3) => {
      put(this.afar, -o[0], 0, -o[2]);
      for (const l of [this.items, this.rows]) for (const i of l) for (const p of i.lods) this.place(i, p);
    };
    settle(w.e.origin);
    w.e.onOrigin.push(settle);
    w.onUpdate.push((c) => this.update(c));
    w.solids.push((x, y, z) => this.hit(x, y, z));
  }
  /** Finds the rows among the stretches of a road. */
  private gather(p: Path) {
    const all = this.items.filter((i) => i.path === p);
    for (let a = 0, e; a < all.length; a = e) {
      const { up, far } = all[a];
      for (e = a + 1; e < all.length && e < a + ROW && up && all[e].up && all[e].far === far;) e++;
      const parts = all.slice(a, e);
      if (parts.length < 2) continue;
      const c = Math.min(p.n - 1, all[a].sec * SEC + (SEC * parts.length) / 2),
        [x, y, z] = [p.x[c], p.y[c], p.z[c]],
        r = Math.max(...parts.map((i) => hyp3(i.x - x, i.y - y, i.z - z) + i.r)),
        row: Row = { ...all[a], x, y, z, r, count: parts.length, lods: [part()], parts, on: false };
      for (const i of parts) i.row = row;
      this.rows.push(row);
    }
  }
  private place(i: Item, p: Part) {
    const o = this.w.e.origin;
    if (p.o) put(p.o, i.x - o[0], p.y, i.z - o[2]);
    if (p.lamps) put(p.lamps, i.x - o[0], 0, i.z - o[2]);
  }
  private want(i: Item, lod: number, d: number): boolean {
    const p = i.lods[lod];
    p.used = this.w.clock;
    // rows only exist in the simplest form
    if (!p.state) this.load(i, p, i.count > 1 ? 2 : lod, d);
    return p.state === 2;
  }
  private load(i: Item, p: Part, lod: number, d: number) {
    p.state = 1;
    this.loading++;
    const big = i.bridge >= 0;
    this.w.pool.run<Sent<RoadOut>>(
      { kind: big ? 'bridge' : 'road', path: i.path.id, n: big ? i.bridge : i.sec, lod, count: i.count } as never,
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
        const g = r.m
          ? this.kit.make(r.m, big ? 8 : i.count > 1 ? LONG_K : 1, 'road' + lod, big || lod < 2)
          : new THREE.Group();
        // rails and posts beside a road on the ground throw no shadow that could be made out in the widest map
        if (!i.up) g.children[1]?.layers.disable(LAYER.SHADOW_FAR);
        if (r.dry) for (const m of g.children) (m as Placed).fit = ({ shore }) => !shore;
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
        p.bytes = (r.m ? weight(r.m) : 0) + r.lights.byteLength + r.wires.length * WIRE_BYTES;
        this.place(i, p);
      },
      () => {
        this.loading--;
        p.state = 0;
      },
    );
  }
  /** Metres from the camera to the nearest point of a stretch of road. */
  private metres(i: Item) {
    const c = this.cam;
    return Math.max(0, hyp3(i.x - c[0], i.y - c[1], i.z - c[2]) - i.r);
  }
  private lod(i: Item, d: number) {
    const k = this.detail;
    if (i.bridge >= 0) return d < 4500 * k ? 0 : 1;
    return d < 700 * k ? 0 : d < LAMPS * k || !i.up ? 1 : 2;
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
    const show = (p: Part) => {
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
    };
    for (const r of this.rows) {
      const d = this.metres(r);
      r.on = false;
      if (d > r.far * (r.far < 50000 ? k : 1)) continue;
      // on the way in the row stays until all its stretches are there
      let all = d < LAMPS * k + 700;
      if (all) for (const i of r.parts) all = this.want(i, this.lod(i, this.metres(i)), d) && all;
      const there = d < LAMPS * k ? r.lods[0].state === 2 : this.want(r, 0, d);
      if (there && (d > LAMPS * k || !all)) {
        r.on = true;
        show(r.lods[0]);
      }
    }
    for (const i of this.items) {
      if (i.row?.on) continue;
      const d = this.metres(i),
        big = i.bridge >= 0;
      if (d > i.far * (i.far < 50000 ? k : 1)) continue;
      const lod = this.lod(i, d);
      // as long as a row is on its way, whatever is there of its stretches stands in for it
      let p: Part | null = (i.row && lod === 2 ? i.lods[lod].state === 2 : this.want(i, lod, d)) ? i.lods[lod] : null;
      if (!p) p = i.lods.find((q) => q.state === 2) ?? null;
      if (!p) continue;
      show(p);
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
    for (const i of this.bridges) {
      if (Math.abs(x - i.x) > i.r + 60 || Math.abs(z - i.z) > i.r + 60) continue;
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
