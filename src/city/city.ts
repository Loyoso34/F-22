import * as THREE from 'three/webgpu';
import type { V3 } from '../core/math';
import { discard, put } from '../render/gpu';
import type { Placed, Sight } from '../render/graph';
import type { LightSprites } from '../render/lights';
import { LAYER } from '../render/shadows';
import { room, surplus } from '../world/stock';
import type { Stocked } from '../world/stock';
import type { World } from '../world/world';
import { BALCONIES, CELL, MESH_K, SOLID_N } from './chunk';
import { HOUSES as LOTS, degree, partly, rungs, weight } from './mesh';
import type { ChunkOut } from './chunk';
import type { Sent } from './mesh';
import type { UrbanGround } from './ground';
import { mayBeBuilt } from './lattice';
import type { StructureKit } from './material';
import type { Traffic } from './traffic';
import { damp, hyp, hyp3, sat } from '../core/math';
import { roofline } from './towers/plan';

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
  /** the space all of them are in, from west to east, from north to south and up to its top; an aircraft is outside of most */
  bounds: Float64Array;
  /** empty, being built, ready, built but still in the line for the graphics processor */
  state: 0 | 1 | 2 | 3;
  tris: number;
  cars: Float32Array | null;
  parked: Float32Array | null;
  /** how much of the mesh to draw at every degree of fullness, and how far away it is */
  cuts?: Uint32Array;
  /** see `rungs` */
  rung?: Uint8Array;
  /** how many of its indices are for rough pictures, see `ROUGH` */
  rough?: number;
  /** see `Packed.total` */
  total?: number;
  /** how much there is of what the mesh for 4 x 4 km lacks, from 0 to 1; see `SKYLINE` */
  share: number;
  d: number;
  top?: number;
  heavy?: boolean;
  dry?: boolean;
}
/** The space a cell's boxes are in, see `Node.bounds`. */
function around(s: Float32Array, x: number, z: number) {
  const b = Float64Array.from(NOWHERE);
  for (let k = 0; k < s.length; k += SOLID_N) {
    const r = s[k + 3] + s[k + 4];
    b[0] = Math.min(b[0], x + s[k] - r);
    b[1] = Math.max(b[1], x + s[k] + r);
    b[2] = Math.min(b[2], z + s[k + 1] - r);
    b[3] = Math.max(b[3], z + s[k + 1] + r);
    b[4] = Math.max(b[4], s[k + 6]);
  }
  return b;
}
const EMPTY = new Float32Array(0),
  NOWHERE = Float64Array.of(Infinity, -Infinity, Infinity, -Infinity, -Infinity),
  cellAt = (i: number, j: number) => (i + 2048) * 4096 + j + 2048;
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
  DOT = 2.5;
/** Breakwaters built of single stones are only drawn in full up to here. */
const HEAVY = 720;
/**
 * The mirror of the water and shadow maps with texels of more metres than this show next to nothing of what makes the finest meshes so large:
 * there the simple shapes at their end do.
 */
const ROUGH = 1.5;
/**
 * From the second distance on a single mesh stands for 4 x 4 km of town; it is fetched from the first on, and kept no nearer. It has nothing but
 * the towers, and the ground is painted with the rest. Up to the first distance low buildings come one by one, those of the nearest of
 * the sixteen cells first: STAGGER is by how much of the way the last one is late.
 */
const SKYLINE = [6000, 7500],
  STAGGER = 0.4;
/** In what water mirrors, low buildings go one by one between these distances: there they would be a line of one point, drawn out by the waves. */
const DROWN = [2500, 4500];
/**
 * Between these distances the walls of towers draw back behind their balconies, whose slabs and balustrades are modelled then (see
 * `Facades.moved`). They come in cells of their own, fetched from FETCH metres on, whose towers may stand up to OVER metres outside.
 */
const RELIEF = [430, 290],
  OVER = 90,
  FETCH = 600;
/** Cells are asked for as many seconds of flight ahead of their time. */
const AHEAD = 2.5;
/** Buildings farther away throw no shadow. */
const SHADE = 3500;
/** Room for cells that are out of use. */
const SPARE = room(10);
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
  /** where the camera will be before long, and its smoothed velocity */
  private readonly soon: V3 = [0, 0, 0];
  private readonly vel: V3 = [0, 0, 0];
  /** heights of the topmost points of the finest cells, by their place in the grid */
  private readonly peaks = new Map<number, number>();
  private relief = 0;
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
    w.onUpdate.push((c, dt) => this.update(c, dt));
    w.solids.push((x, y, z) => this.hit(x, y, z));
  }
  private node(lv: number, i: number, j: number): Node {
    const s = CELL[lv],
      key = cellAt(i, j) * 8 + lv;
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
        bounds: NOWHERE,
        state: 0,
        used: 0,
        bytes: 0,
        tris: 0,
        cars: null,
        parked: null,
        share: 0,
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
    const near = [4000, 3000, 2000, 6000, 3500][n.lv];
    this.w.pool.run<Sent<ChunkOut>>(
      { kind: 'chunk', level: n.lv, cx: n.x, cz: n.z } as never,
      () => (this.w.clock - n.used > 0.7 ? -1 : 3e5 + near - hyp(n.x - this.soon[0], n.z - this.soon[2]) * 0.2),
      (r) => {
        n.state = r.m ? 3 : 2;
        n.solids = r.solids;
        n.bounds = around(r.solids, n.x, n.z);
        n.y = r.m?.y ?? 0;
        n.cars = r.cars;
        n.parked = r.parked;
        if (r.m) {
          n.o = this.kit.make(r.m, MESH_K[n.lv], 'city' + n.lv, n.lv < 3);
          [n.body, n.shade] = n.o.children as [THREE.Mesh, THREE.Mesh?];
          (n.body as Placed).fit = (into) => this.fits(n, into);
          if (n.shade) (n.shade as Placed).fit = (into) => n.d < SHADE && this.fits(n, into);
          n.tris = r.m.tris;
          n.total = r.m.total;
          n.bytes = weight(r.m) + r.lights.byteLength;
          n.cuts = r.m.cuts;
          n.rung = n.cuts && rungs(n.cuts);
          n.rough = r.m.rough;
          n.heavy = r.heavy;
          n.dry = r.dry;
          if (n.lv === BALCONIES) n.body.layers.disable(LAYER.MIRROR);
          else if (n.lv < 2 && r.m.top !== undefined)
            this.peaks.set(Math.floor(n.key / 8), r.m.top - Math.max(0, this.w.shape.base(n.x, n.z)));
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
  /** Metres to a cell around x, z of size s, or how many it will be before long. */
  private dist(x: number, z: number, s: number, up: number, c = this.cam) {
    return hyp3(Math.max(0, Math.abs(x - c[0]) - s / 2), Math.max(0, Math.abs(z - c[2]) - s / 2), up);
  }
  /** Metres to one of the finest cells; its towers may reach up to the camera. */
  private close(x: number, z: number, s: number, c = this.cam) {
    const top = this.peaks.get(cellAt(Math.floor(x / 512), Math.floor(z / 512))) ?? roofline(x, z);
    return this.dist(x, z, s, Math.max(0, this.w.high - Math.max(top * 0.85, this.w.high * 0.1)), c);
  }
  /**
   * Finest cells first try the detail that suits their distance and fall back to whichever is loaded. The full mesh is fetched ahead of time and
   * kept a little longer than needed: from its limit on it looks like the plain one, so that this can't be seen.
   */
  private leaf(i: number, j: number): boolean {
    const key = cellAt(i, j) * 8,
      x = (i + 0.5) * 512,
      z = (j + 0.5) * 512,
      d = this.close(x, z, 512),
      e = Math.min(d, this.close(x, z, 512, this.soon)),
      full = this.nodes.get(key),
      far = (full?.heavy ? HEAVY : FULL[1]) * this.k,
      a = this.node(e < far || (full?.state === 2 && d < far * 1.12) ? 0 : 1, i, j);
    if (this.want(a)) {
      this.show(a);
      return true;
    }
    const o = this.nodes.get(key + (a.lv ^ 1));
    if (o?.state === 2) {
      o.used = this.w.clock;
      this.show(o);
      return true;
    }
    return false;
  }
  /** Balconies around the camera, and how far from it walls may draw back: only where their balconies are there to stay behind. */
  private balconies(dt: number) {
    const s = CELL[BALCONIES],
      { k, cam, soon } = this,
      R = FETCH * k,
      from = (a: number) => Math.floor((Math.min(cam[a], soon[a]) - R) / s),
      to = (a: number) => Math.floor((Math.max(cam[a], soon[a]) + R) / s);
    let far = RELIEF[0] * k;
    for (let j = from(2); j <= to(2); j++)
      for (let i = from(0); i <= to(0); i++) {
        const x = (i + 0.5) * s,
          z = (j + 0.5) * s,
          d = this.close(x, z, s);
        if (Math.min(d, this.close(x, z, s, soon)) > R || !mayBeBuilt(x, z, s)) continue;
        const n = this.node(BALCONIES, i, j);
        if (!this.want(n)) far = Math.min(far, d - OVER);
        else if (n.o && d < RELIEF[0] * k + OVER) this.show(n);
      }
    this.relief = far < this.relief || this.w.e.fresh ? far : Math.min(far, this.relief + 120 * dt);
    const q = Math.max(1, this.relief);
    this.kit.facades.relief.value.set(q, (q * RELIEF[1]) / RELIEF[0]);
  }
  /** What there is of 4 x 4 km of town, as long as the mesh that shows all of it is not ready. */
  private linger(i: number, j: number) {
    for (let b = 0; b < 4; b++)
      for (let a = 0; a < 4; a++) {
        const n = this.nodes.get(cellAt(i * 4 + a, j * 4 + b) * 8 + 2);
        if (n?.state !== 2) continue;
        n.used = this.w.clock;
        n.share = 0;
        this.show(n);
      }
  }
  /** Where the camera is heading. */
  private lead(c: V3, dt: number) {
    const still = dt <= 0 || hyp3(c[0] - this.cam[0], c[1] - this.cam[1], c[2] - this.cam[2]) > 900 * dt + 50;
    for (let i = 0; i < 3; i++) {
      this.vel[i] = still ? 0 : damp(this.vel[i], (c[i] - this.cam[i]) / dt, 4, dt);
      this.cam[i] = c[i];
      this.soon[i] = c[i] + this.vel[i] * AHEAD;
    }
  }
  private update(c: V3, dt = 0) {
    this.lead(c, dt);
    this.tick++;
    if (this.w.e.fresh || Math.abs(this.detail - this.k) < 0.002) this.k = this.detail;
    const k = (this.k += (this.detail - this.k) * 0.03);
    this.ground.houseFar.value = ((HOUSES[0] + HOUSES[1]) / 2) * k;
    this.ground.bigFar.value = SKYLINE[0] * k;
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
      up = this.w.high * 0.9,
      i0 = Math.floor((c[0] - R) / 4096),
      i1 = Math.floor((c[0] + R) / 4096),
      j0 = Math.floor((c[2] - R) / 4096),
      j1 = Math.floor((c[2] + R) / 4096);
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const x = (i + 0.5) * 4096,
          z = (j + 0.5) * 4096;
        if (!mayBeBuilt(x, z, 4096)) continue;
        const d = this.dist(x, z, 4096, up);
        if (d > R) continue;
        const top = d > SKYLINE[0] * k ? this.node(3, i, j) : null,
          ready = top && this.want(top);
        if (d > SKYLINE[1] * k) {
          if (ready) this.show(top);
          else this.linger(i, j);
          continue;
        }
        const near = (SKYLINE[1] * k - d) / ((SKYLINE[1] - SKYLINE[0]) * k);
        for (let b = 0; b < 4; b++)
          for (let a = 0; a < 4; a++) {
            const p = i * 4 + a,
              q = j * 4 + b,
              mx = (p + 0.5) * 1024,
              mz = (q + 0.5) * 1024;
            if (!mayBeBuilt(mx, mz, 1024)) continue;
            const e = this.dist(mx, mz, 1024, up),
              mid = this.node(2, p, q),
              mr = this.want(mid);
            mid.share = sat((near - STAGGER * sat((e - d) / 4096)) / (1 - STAGGER));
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
    this.balconies(dt);
    const night = this.w.e.frame.night.value as number;
    const hz = this.w.horizon;
    for (const n of this.shown) {
      const s = CELL[n.lv],
        d = n.lv === 2 || n.lv === 3 ? this.dist(n.x, n.z, s, up) : this.close(n.x, n.z, s);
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
  private fits(n: Node, { width, angle, stretch, shore }: Sight): boolean {
    if (n.state !== 2) return true;
    if (shore && n.dry) return false;
    const g = n.body!.geometry,
      into = g.drawRange;
    into.start = 0;
    if (!n.cuts) {
      into.count = n.total!;
      return true;
    }
    if (n.rough && (stretch > 1 || width > ROUGH)) {
      into.start = n.total! - n.rough;
      into.count = n.rough;
      return true;
    }
    let c = degree((n.lv > 1 ? DOT : SPECK) * (width + angle * n.d) ** 2);
    if (n.lv === 1 || n.lv === 2) c = partly(c);
    if (n.lv < 3) {
      const q = n.lv ? HOUSES : FULL,
        f =
          n.lv < 2
            ? sat((q[1] - (n.d * stretch) / this.k) / (q[1] - q[0]))
            : stretch > 1
              ? Math.min(n.share, sat((DROWN[1] - n.d) / (DROWN[1] - DROWN[0])))
              : n.share;
      if (f < 1) c = Math.min(c, Math.round(f * (n.lv ? LOTS : FINE)));
    }
    return (into.count = n.cuts[n.rung![c]]) > 0;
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
          const n = this.nodes.get(cellAt(i + a, j + b) * 8 + lv),
            s = n?.solids;
          if (!n || !s) continue;
          const o = n.bounds;
          if (x < o[0] || x > o[1] || z < o[2] || z > o[3] || y > o[4]) break;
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
