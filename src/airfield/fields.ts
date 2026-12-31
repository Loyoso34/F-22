import * as THREE from 'three/webgpu';
import type { V3 } from '../core/math';
import { AIRFIELDS } from '../world/design';
import { HUB } from '../world/hub';
import type { Airfield } from '../world/design';
import type { World } from '../world/world';
import type { StructureKit } from '../city/material';
import type { LightSprites } from '../render/lights';
import { discard, put } from '../render/gpu';
import type { Placed, Sight } from '../render/graph';
import { LAYER } from '../render/shadows';
import { room, surplus } from '../world/stock';
import type { Stocked } from '../world/stock';
import { AirfieldSurface } from './surface';
import { degree, rungs } from '../city/mesh';
import type { Packed } from '../city/mesh';
import type { Parcel } from '../city/parcel';
import type { FieldSent } from './build';
import { Solids } from './solid';
import { Windsocks } from './windsock';
import { makeWires, wireMaterial } from '../render/wires';
import { hyp, hyp3 } from '../core/math';

/** A piece of an airfield, drawn from `r0` to `r` metres away. */
export interface Item {
  o: THREE.Object3D;
  x: number;
  z: number;
  y: number;
  r: number;
  r0?: number;
  detail: boolean;
}
/** No shadow map reaches further than this. */
const SHADOWS = 3200;
/** Show the pieces made for the distance they are seen from, and draw their shadows only where a shadow map can hold them. */
export function showItems(items: readonly Item[], eye: Readonly<V3>) {
  for (const i of items)
    if (i.detail) {
      const d = hyp3(i.x - eye[0], i.y - eye[1], i.z - eye[2]);
      i.o.visible = d < i.r && d >= (i.r0 ?? 0);
      for (const m of i.o.children) if (!m.layers.isEnabled(LAYER.MAIN)) m.visible = d < SHADOWS;
    }
}
/**
 * A mesh of an airfield. It waits here until it may soon be seen, and leaves the graphics processor again when that was some time ago:
 * from the middle of the city three airfields would otherwise take their share of its memory for nothing.
 */
interface Piece extends Stocked {
  m: Parcel;
  /** what was in it, from the moment it has been opened until the graphics processor has it */
  got?: Packed;
  scale: number;
  x: number;
  y: number;
  z: number;
  /** drawn from r0 to r metres away */
  r: number;
  r0: number;
  /** metres to its middle, and to the nearest point it can have */
  far: number;
  d: number;
  o: THREE.Group | null;
  dry?: boolean;
  /** the large piece it is a part of */
  by?: Group;
  /** not there, being opened or in the line for the graphics processor, being handed over, ready */
  state: 0 | 1 | 2 | 3;
  rung?: Uint8Array;
}
/**
 * A large piece that shows the same as many others, but for things with a surface of less than `least` square metres. Where none of those is to be
 * seen it is drawn in their place; and it throws the shadows of all of them where the shadow map is so wide that nothing small is to be seen in it.
 */
interface Group extends Piece {
  least: number;
  of: Piece[];
  /** these are all there to be drawn */
  full: boolean;
}
/** Pieces are asked for this many metres before they are needed. */
const AHEAD = 1500,
  /** things with less surface than this many points of a picture stay out of it */
  SPECK = 4,
  /** a shadow map with texels of more metres than this is a wide one, see `Group` */
  WIDE = 1.5,
  SPARE = room(6);
interface Live {
  group: THREE.Group & Placed;
  name: string;
  surface: AirfieldSurface;
  items: Item[];
  /** the smaller ones first */
  pieces: Piece[];
  groups: Group[];
  lights: THREE.Mesh;
  /** those that burn by day, too */
  signals: THREE.Mesh | null;
  solids: Solids;
  cx: number;
  cz: number;
}
/** The airfields. All are built while the game loads and kept in place on the floating origin. */
export class Airfields {
  /** pieces that will be needed soon and are not there yet */
  loading = 0;
  private readonly line: [Live, Piece][] = [];
  private readonly sent: [Live, Piece][] = [];
  private readonly live: Live[] = [];
  private readonly root = new THREE.Group();
  private readonly wire: THREE.NodeMaterial;
  readonly socks: Windsocks;
  constructor(
    private readonly w: World,
    private readonly kit: StructureKit,
    private readonly sprites: LightSprites,
  ) {
    this.wire = wireMaterial(w.deps);
    this.socks = new Windsocks(kit, w.e.frame);
    w.e.scene.add(this.root);
    w.e.keep(kit.specimen());
    w.e.onOrigin.push(() => {
      for (const l of this.live) this.place(l);
    });
    w.onUpdate.push((c) => this.update(c));
    w.solids.push((x, y, z) => this.hit(x, y, z));
  }
  /** Resolves when every field is on the GPU. */
  load(progress?: (f: number) => void): Promise<unknown> {
    let n = 0;
    return (this.all ??= Promise.all(
      AIRFIELDS.map((a) => this.build(a).then(() => progress?.(++n / AIRFIELDS.length))),
    ));
  }
  private all?: Promise<unknown>;
  private async build(a: Airfield) {
    // the largest one takes longer than anything else at the start: begun last, everybody would wait for it alone
    const b = await this.w.pool.request<FieldSent>(
        { kind: 'field', field: a.id } as never,
        a.id === HUB.id ? 2e9 : 8e5,
      ),
      g = new THREE.Group(),
      l: Live = {
        group: g,
        name: 'field ' + a.id,
        surface: new AirfieldSurface(this.w.deps, a, b.sdf, b.glow),
        items: [],
        groups: [],
        pieces: b.parts.map((p) => ({
          m: p.m,
          scale: p.scale ?? 1,
          x: p.x,
          y: a.elev,
          z: p.z,
          r: p.r,
          r0: p.r0 ?? 0,
          dry: p.dry,
          far: 0,
          d: 0,
          o: null,
          state: 0,
          used: -1,
          bytes: p.m.bytes,
          rung: p.m.cuts && rungs(p.m.cuts),
        })),
        lights: this.sprites.make(b.lights, 9000),
        signals: b.signals.length ? this.sprites.make(b.signals, 5000) : null,
        solids: new Solids(b.solids),
        cx: a.runways[0].x * 1000,
        cz: a.runways[0].z * 1000,
      };
    b.parts.forEach(({ group, least }, i) => {
      if (!least) return;
      const of = l.pieces.filter((_, k) => k !== i && b.parts[k].group === group),
        g = Object.assign(l.pieces[i], { least, of, full: false });
      for (const p of of) p.by = g;
      l.groups.push(g);
    });
    for (const p of b.decals) {
      const o = this.kit.makePaint(p.m, p.scale ?? 8, 'lines ' + a.id);
      l.items.push({ o, x: p.x, z: p.z, y: a.elev, r: p.r ?? 9000, detail: true });
      g.add(o);
    }
    for (const c of b.wires) {
      const o = makeWires(c.w, this.wire, 760);
      l.items.push({ o, x: c.x, z: c.z, y: a.elev, r: 2600, detail: true });
      g.add(o);
    }
    for (const p of a.socks) {
      const o = this.socks.make();
      l.items.push({ o, x: p[0] * 1000, z: p[1] * 1000, y: a.elev, r: 2600, detail: true });
      g.add(o);
    }
    for (const o of [l.lights, l.signals])
      if (o) {
        l.items.push({ o, x: b.lx, z: b.lz, y: 0, r: 80000, detail: false });
        g.add(o);
      }
    g.add(l.surface.mesh);
    this.live.push(l);
    this.place(l);
    this.list(l);
    this.root.add(g);
  }
  /** What is to be seen of a field stays on a list until the next look around, so that no picture has to ask hundreds of things again. */
  private list(l: Live) {
    l.group.shown = l.group.children.filter((o) => o.visible);
    l.group.stale = true;
  }
  /** the field whose puddles the painted lines share */
  private near: Live | null = null;
  private place(l: Live) {
    const o = this.w.e.origin;
    l.surface.setOrigin(o);
    if (l === this.near) this.kit.paved.value.copy(l.surface.corner.value);
    for (const i of l.items) put(i.o, i.x - o[0], i.y, i.z - o[2]);
    for (const p of l.pieces) if (p.o) put(p.o, p.x - o[0], p.y, p.z - o[2]);
    l.group.stale = true;
  }
  /** Find out which pieces to draw from here, and which to have ready. */
  private pick(l: Live, c: V3) {
    const now = this.w.clock,
      pixel = this.w.e.frame.pixel.value as number;
    for (const p of l.pieces) {
      p.far = hyp3(p.x - c[0], p.y - c[1], p.z - c[2]);
      p.d = Math.max(0, p.far - p.m.rad);
    }
    for (const g of l.groups) {
      g.d = Infinity;
      for (const p of g.of) g.d = Math.min(g.d, p.d);
    }
    for (const p of l.pieces) {
      if (
        p.far < p.r + AHEAD &&
        p.far >= p.r0 - AHEAD &&
        // a little sooner than the large piece is no longer enough
        (!p.by || p.by.d < (1.1 * Math.sqrt(p.by.least / SPECK)) / pixel + AHEAD)
      ) {
        p.used = now;
        if (!p.state) this.open(l, p);
      }
      if (p.state === 3) this.show(p);
    }
    for (const p of surplus(l.pieces, now, SPARE))
      if (p.state === 3) {
        discard(p.o!);
        p.o = null;
        p.state = 0;
      }
    this.count(l);
  }
  private count(l: Live) {
    for (const g of l.groups) g.full = g.of.every((p) => p.state === 3 && p.o!.visible);
  }
  private open(l: Live, p: Piece) {
    p.state = 1;
    this.loading++;
    this.w.pool.run<Pick<Packed, 'v' | 'idx'>>(
      { kind: 'open', m: p.m } as never,
      () => 4e5 - p.d,
      ({ v, idx }) => {
        p.got = { ...p.m, v, idx };
        this.line.push([l, p]);
      },
      () => {
        p.state = 0;
        this.loading--;
      },
    );
  }
  private show(p: Piece) {
    const shade = p.o!.children[1];
    if (shade) shade.visible = p.d < SHADOWS;
    p.o!.visible = p.far < p.r && p.far >= p.r0;
  }
  /**
   * A mesh goes to the graphics processor when it is first drawn. So that no quick turn brings many of them at once, they are drawn in advance,
   * a few per picture, the nearest first and with nothing to be seen, and count as ready afterwards.
   */
  private send(c: V3) {
    for (const [l, p] of this.sent) {
      p.state = 3;
      p.o!.children[0].frustumCulled = true;
      p.far = hyp3(p.x - c[0], p.y - c[1], p.z - c[2]);
      this.show(p);
      this.count(l);
      this.list(l);
    }
    this.loading -= this.sent.length;
    this.sent.length = 0;
    if (!this.line.length) return;
    this.line.sort((a, b) => b[1].d - a[1].d);
    for (let i = this.w.e.fresh ? Infinity : Math.ceil(this.w.uploadsPerFrame / 3); i > 0 && this.line.length; i--) {
      const [l, p] = this.line.pop()!,
        group = l.groups.includes(p as Group),
        o = (p.o = this.kit.make(p.got!, p.scale, l.name, p.scale === 1 || group)),
        [body, shade] = o.children as (THREE.Mesh & Placed)[],
        at = this.w.e.origin;
      body.fit = (into) => this.fits(l, p, body, into);
      if (shade) {
        if (group) shade.layers.set(LAYER.SHADOW_FAR);
        shade.fit = body.fit;
        shade.visible = false;
      }
      body.geometry.setDrawRange(0, 1);
      body.frustumCulled = false;
      put(o, p.x - at[0], p.y, p.z - at[2]);
      l.group.add(o);
      p.got = undefined;
      p.state = 2;
      this.sent.push([l, p]);
      this.list(l);
    }
  }
  /** Is a group drawn as one large piece in this kind of picture? */
  private one(g: Group, { width, angle, stretch }: Sight): boolean {
    if (g.state !== 3) return false;
    return width ? width > WIDE : !g.full || SPECK * (angle * g.d * stretch) ** 2 >= g.least;
  }
  /** Before a piece is drawn into a picture: leave out what cannot be made out in it. */
  private fits(l: Live, p: Piece, { geometry: g }: THREE.Mesh, into: Sight): boolean {
    const { width, angle, stretch, shore } = into;
    if (p.state !== 3) return true;
    if (shore && p.dry) return false;
    if ((p as Group).of) {
      if (!this.one(p as Group, into)) return false;
    } else if (p.by ? this.one(p.by, into) : width > WIDE && l.groups.length) return false;
    if (!p.rung) g.drawRange.count = p.m.total;
    else {
      const { cuts } = p.m,
        c = degree(SPECK * (width + angle * p.d * stretch) ** 2);
      // where none of its things is large enough, the next smaller ones need not make a draw of their own
      g.drawRange.count = cuts![c] && cuts![p.rung[c]];
    }
    return g.drawRange.count > 0;
  }
  private tick = 0;
  private readonly seen: V3 = [1e9, 0, 0];
  private update(c: V3) {
    this.send(c);
    const s = this.seen;
    if (this.tick++ % 12 && hyp3(c[0] - s[0], c[1] - s[1], c[2] - s[2]) < 40) return;
    s[0] = c[0];
    s[1] = c[1];
    s[2] = c[2];
    const night = this.w.e.frame.night.value as number,
      on = Math.max(night, this.lowVis);
    let best = 90000;
    for (const l of this.live) {
      const far = hyp(l.cx - c[0], l.cz - c[2]);
      l.group.visible = far < 90000;
      if (!l.group.visible) {
        this.pick(l, c); // lets go of what is left of it
        continue;
      }
      if (far < best) {
        best = far;
        this.near = l;
        this.kit.paved.value.copy(l.surface.corner.value);
      }
      l.surface.lightsOn = on;
      l.lights.visible = on > 0.02;
      if (l.signals) l.signals.visible = far < 26000;
      showItems(l.items, c);
      this.pick(l, c);
      this.list(l);
    }
  }
  /** raised by the weather system when lights would be switched on by day */
  lowVis = 0;
  private hit(x: number, y: number, z: number) {
    for (const l of this.live)
      if (Math.abs(x - l.cx) < 5000 && Math.abs(z - l.cz) < 5000 && l.solids.hit(x, y, z)) return true;
    return false;
  }
}
