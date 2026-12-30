import * as THREE from 'three/webgpu';
import type { V3 } from '../core/math';
import { discard, put } from '../render/gpu';
import type { Placed, Sight } from '../render/graph';
import type { LightSprites } from '../render/lights';
import { room, surplus } from '../world/stock';
import type { Stocked } from '../world/stock';
import type { World } from '../world/world';
import { CELL, MESH_K, SOLID_N } from './chunk';
import { STEPS, degree, rungs } from './mesh';
import type { ChunkOut } from './chunk';
import type { Sent } from './mesh';
import type { UrbanGround } from './ground';
import { mayBeBuilt } from './lattice';
import type { StructureKit } from './material';
import type { Traffic } from './traffic';
import { hyp, hyp3, sat } from '../core/math';

interface Node extends Stocked {
  lv: number;
  x: number;
  y: number;
  z: number;
  key: number;
  o: THREE.Group | null;
  /** what of it is seen, and what throws its shadow */
  body: THREE.Mesh | null;
  shade?: THREE.Mesh;
  lamps: THREE.Mesh | null;
  solids: Float32Array | null;
  /** empty, being built, ready, built but still in the line for the graphics processor */
  state: 0 | 1 | 2 | 3;
  tris: number;
  cars: Float32Array | null;
  parked: Float32Array | null;
  /** how much of the mesh to draw at every degree of fullness, and how far away it is */
  cuts?: Uint32Array;
  /** see `rungs` */
  rung?: Uint8Array;
  d: number;
  top?: number;
}
const EMPTY = new Float32Array(0);
/**
 * Metres up to which buildings show all their details, and up to which the first of them can be seen; the same for whole houses, which
 * are painted on the ground beyond. In between they come one by one, so that nobody sees a cell change.
 */
const FULL = [720, 1040],
  HOUSES = [2000, 2350];
/** At this degree of fullness a building has everything down to 0.7 m²; what is still smaller comes along with it. */
const FINE = 43;
/** Pieces with less surface than this many points of a picture stay out of it: details, and whole buildings far away. */
const SPECK = 4,
  DOT = 1.5;
/** Cells with more indices than this even without their extras, such as breakwaters built of single stones, are only drawn in full up to HEAVY metres. */
const LOAD = 36000,
  HEAVY = 720;
/** Buildings farther away throw no shadow. */
const SHADE = 3500;
/** Room for cells that are out of use. */
const SPARE = room(16);
/** Streams the built environment: a three-level tree of cells whose finest level comes in two degrees of detail. */
export class City {
  private readonly nodes = new Map<number, Node>();
  private readonly root: Placed = Object.assign(new THREE.Group(), { shown: [] });
  private tick = 0;
  private readonly shown: Node[] = [];
  /** see `send` */
  private readonly line: Node[] = [];
  private readonly sent: Node[] = [];
  /** scales every switching distance; set by the quality governor */
  detail = 1;
  /** follows `detail` without a jump */
  private k = 1;
  tris = 0;
  loading = 0;
  constructor(
    private readonly w: World,
    private readonly kit: StructureKit,
    private readonly sprites: LightSprites,
    private readonly ground: UrbanGround,
    private readonly traffic: Traffic,
  ) {
    w.e.scene.add(this.root);
    this.root.name = 'city';
    w.e.keep(kit.specimen());
    w.e.keep(sprites.specimen());
    w.e.onOrigin.push(() => {
      for (const n of this.nodes.values()) this.place(n);
    });
    w.onUpdate.push((c) => this.update(c));
    w.solids.push((x, y, z) => this.hit(x, y, z));
  }
  private node(lv: number, i: number, j: number): Node {
    const s = CELL[lv],
      key = ((i + 2048) * 4096 + (j + 2048)) * 4 + lv;
    let n = this.nodes.get(key);
    if (!n) {
      n = {
        lv,
        x: (i + 0.5) * s,
        y: 0,
        z: (j + 0.5) * s,
        key,
        o: null,
        body: null,
        lamps: null,
        solids: null,
        state: 0,
        used: 0,
        bytes: 0,
        tris: 0,
        cars: null,
        parked: null,
        d: 0,
      };
      if (!mayBeBuilt(n.x, n.z, s)) {
        n.state = 2;
        n.solids = EMPTY;
      }
      this.nodes.set(key, n);
    }
    n.used = this.w.clock;
    return n;
  }
  private want(n: Node) {
    if (n.state === 0) this.load(n);
    return n.state === 2;
  }
  private load(n: Node) {
    n.state = 1;
    this.loading++;
    const near = [4000, 3000, 2000, 6000][n.lv];
    this.w.pool.run<Sent<ChunkOut>>(
      { kind: 'chunk', level: n.lv, cx: n.x, cz: n.z } as never,
      () => (this.w.clock - n.used > 0.7 ? -1 : 3e5 + near - hyp(n.x - this.cam[0], n.z - this.cam[2]) * 0.2),
      (r) => {
        n.state = r.m ? 3 : 2;
        n.solids = r.solids;
        n.y = r.m?.y ?? 0;
        n.cars = r.cars;
        n.parked = r.parked;
        if (r.m) {
          n.o = this.kit.make(r.m, MESH_K[n.lv], 'city' + n.lv, n.lv < 3);
          [n.body, n.shade] = n.o.children as [THREE.Mesh, THREE.Mesh?];
          (n.body as Placed).fit = (into) => this.fits(n, into);
          if (n.shade) (n.shade as Placed).fit = (into) => n.d < SHADE && this.fits(n, into);
          n.tris = r.m.tris;
          n.bytes = r.m.v.byteLength + r.m.idx.byteLength + r.lights.byteLength;
          n.cuts = r.m.cuts;
          n.rung = n.cuts && rungs(n.cuts);
          n.o.visible = false;
          this.root.add(n.o);
          this.line.push(n);
        } else this.loading--;
        if (r.lights.length) {
          n.lamps = this.sprites.make(r.lights, CELL[n.lv] * 0.8 + 60);
          n.lamps.visible = false;
          this.root.add(n.lamps);
        }
        this.place(n);
      },
      () => {
        this.loading--;
        n.state = 0;
      },
    );
  }
  /**
   * A mesh goes to the graphics processor when it is first drawn. So that neither a new block of houses nor a quick turn brings many of them
   * at once, cells are drawn in advance, one per picture and with nothing to be seen, and count as ready afterwards.
   */
  private send() {
    if (this.sent.length || this.line.length) this.root.stale = true;
    for (const n of this.sent) {
      n.state = 2;
      n.o!.visible = false;
      n.body!.frustumCulled = true;
      if (n.shade) n.shade.visible = true;
    }
    this.loading -= this.sent.length;
    this.sent.length = 0;
    for (let i = this.w.e.fresh ? Infinity : Math.ceil(this.w.uploadsPerFrame / 3); i > 0 && this.line.length; i--) {
      const n = this.line.shift()!;
      if (!n.o!.parent) {
        this.loading--; // dropped in the meantime
        continue;
      }
      const a = n.body!;
      a.geometry.setDrawRange(0, 1); // makes no triangle, but browsers warn of a draw without any index
      a.frustumCulled = false;
      if (n.shade) n.shade.visible = false;
      n.o!.visible = true;
      this.sent.push(n);
    }
  }
  private readonly cam: V3 = [0, 0, 0];
  private place(n: Node) {
    const o = this.w.e.origin;
    if (n.o) put(n.o, n.x - o[0], n.y, n.z - o[2]);
    if (n.lamps) put(n.lamps, n.x - o[0], 0, n.z - o[2]);
  }
  private show(n: Node) {
    this.shown.push(n);
    this.tris += n.tris;
  }
  private dist(x: number, z: number, s: number) {
    const c = this.cam,
      dx = Math.max(0, Math.abs(x - c[0]) - s / 2),
      dz = Math.max(0, Math.abs(z - c[2]) - s / 2);
    return hyp3(dx, dz, this.w.high * 0.9);
  }
  /** Finest cells first try the detail that suits their distance and fall back to whichever is loaded. */
  private leaf(i: number, j: number): boolean {
    const d = this.dist((i + 0.5) * 512, (j + 0.5) * 512, 512),
      cuts = this.nodes.get(((i + 2048) * 4096 + (j + 2048)) * 4)?.cuts,
      far = cuts && cuts[0] > LOAD ? HEAVY : FULL[1],
      a = this.node(d < far * this.k ? 0 : 1, i, j),
      ok = this.want(a);
    if (ok) {
      this.show(a);
      return true;
    }
    const o = this.nodes.get(((i + 2048) * 4096 + (j + 2048)) * 4 + (a.lv ^ 1));
    if (o?.state === 2) {
      o.used = this.w.clock;
      this.show(o);
      return true;
    }
    return false;
  }
  private update(c: V3) {
    this.cam[0] = c[0];
    this.cam[1] = c[1];
    this.cam[2] = c[2];
    this.tick++;
    if (this.w.e.fresh || Math.abs(this.detail - this.k) < 0.002) this.k = this.detail;
    const k = (this.k += (this.detail - this.k) * 0.03);
    this.ground.houseFar.value = ((HOUSES[0] + HOUSES[1]) / 2) * k;
    this.ground.bigFar.value = 7500 * k;
    this.ground.update(this.w.e.origin, c);
    this.send();
    for (const n of this.shown) {
      if (n.o) n.o.visible = false;
      if (n.lamps) n.lamps.visible = false;
    }
    this.shown.length = 0;
    const seen = this.root.shown!;
    seen.length = 0;
    for (const n of this.sent) seen.push(n.o!);
    this.tris = 0;
    const R = 70000,
      i0 = Math.floor((c[0] - R) / 4096),
      i1 = Math.floor((c[0] + R) / 4096),
      j0 = Math.floor((c[2] - R) / 4096),
      j1 = Math.floor((c[2] + R) / 4096);
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const x = (i + 0.5) * 4096,
          z = (j + 0.5) * 4096;
        if (!mayBeBuilt(x, z, 4096)) continue;
        const d = this.dist(x, z, 4096);
        if (d > R) continue;
        const top = this.node(3, i, j),
          ready = this.want(top);
        if (d > 7500 * k) {
          if (ready) this.show(top);
          continue;
        }
        for (let b = 0; b < 4; b++)
          for (let a = 0; a < 4; a++) {
            const p = i * 4 + a,
              q = j * 4 + b,
              mx = (p + 0.5) * 1024,
              mz = (q + 0.5) * 1024;
            if (!mayBeBuilt(mx, mz, 1024)) continue;
            const e = this.dist(mx, mz, 1024),
              mid = this.node(2, p, q),
              mr = this.want(mid);
            if (e < HOUSES[1] * k) {
              let all = true;
              const n0 = this.shown.length,
                t0 = this.tris;
              for (let u = 0; u < 4; u++) if (!this.leaf(p * 2 + (u & 1), q * 2 + (u >> 1))) all = false;
              if (!all && mr) {
                this.shown.length = n0;
                this.tris = t0;
                this.show(mid);
              }
            } else if (mr) this.show(mid);
          }
      }
    const night = this.w.e.frame.night.value as number;
    const hz = this.w.horizon;
    for (const n of this.shown) {
      const s = CELL[n.lv],
        d = this.dist(n.x, n.z, s);
      if (d > 1500 && hz.hides(n.x - s / 2, n.z - s / 2, s, this.top(n))) continue;
      n.d = d;
      if (n.o) {
        n.o.visible = true;
        seen.push(n.o);
      }
      if (n.lamps && night > 0.02) {
        n.lamps.visible = true;
        seen.push(n.lamps);
      }
      if (n.lv < 2) this.traffic.show(n);
    }
    if (this.tick % 12 === 0)
      for (const n of surplus(this.nodes.values(), this.w.clock, SPARE)) if (n.state !== 1) this.drop(n);
  }
  /** Before a cell is drawn into a picture: leave out what cannot be made out in it. False if nothing remains. */
  private fits(n: Node, { width, angle, stretch }: Sight): boolean {
    if (n.state !== 2 || !n.cuts) return true;
    let c = n.lv === 1 ? STEPS - 1 : degree((n.lv ? DOT : SPECK) * (width + angle * n.d) ** 2);
    if (n.lv < 2) {
      const q = n.lv ? HOUSES : FULL,
        f = sat((q[1] - (n.d * stretch) / this.k) / (q[1] - q[0]));
      if (f < 1) c = Math.min(c, Math.round(f * (n.lv ? STEPS - 1 : FINE)));
    }
    return (n.body!.geometry.drawRange.count = n.cuts[n.rung![c]]) > 0;
  }
  private drop(n: Node) {
    this.nodes.delete(n.key);
    for (const m of [n.o, n.lamps]) if (m) discard(m);
  }
  /** Nothing built in a cell reaches higher than this. */
  private top(n: Node) {
    return (n.top ??=
      Math.max(0, this.w.shape.base(n.x, n.z)) +
      60 +
      CELL[n.lv] * 0.08 +
      (n.x > -9000 && n.x < 10000 && Math.abs(n.z) < 12000 ? 400 : 90));
  }
  /** Is a point inside a building? */
  private hit(x: number, y: number, z: number): boolean {
    if (y > 420 && y - Math.max(0, this.w.shape.base(x, z)) > 420) return false;
    const i = Math.floor(x / 512),
      j = Math.floor(z / 512);
    for (let b = -1; b <= 1; b++)
      for (let a = -1; a <= 1; a++)
        for (const lv of [1, 0]) {
          const n = this.nodes.get(((i + a + 2048) * 4096 + (j + b + 2048)) * 4 + lv),
            s = n?.solids;
          if (!n || !s) continue;
          for (let k = 0; k < s.length; k += SOLID_N) {
            if (y < s[k + 5] || y > s[k + 6]) continue;
            const dx = x - n.x - s[k],
              dz = z - n.z - s[k + 1];
            if (dx * dx + dz * dz > (s[k + 3] + s[k + 4]) ** 2) continue;
            const c = Math.cos(s[k + 2]),
              t = Math.sin(s[k + 2]);
            if (Math.abs(dx * c + dz * t) < s[k + 3] && Math.abs(-dx * t + dz * c) < s[k + 4]) return true;
          }
          break;
        }
    return false;
  }
  get cells() {
    return this.shown.length;
  }
  dispose() {
    for (const n of [...this.nodes.values()]) this.drop(n);
    this.w.e.scene.remove(this.root);
  }
}
