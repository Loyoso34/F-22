import * as THREE from 'three/webgpu';
import type { V3 } from '../core/math';
import { AIRFIELDS } from '../world/design';
import type { Airfield } from '../world/design';
import type { World } from '../world/world';
import type { StructureKit } from '../city/material';
import type { LightSprites } from '../render/lights';
import { put } from '../render/gpu';
import { LAYER } from '../render/shadows';
import { AirfieldSurface } from './surface';
import type { Sent } from '../city/mesh';
import type { FieldBuild } from './build';
import { inSolid } from './solid';
import type { Solid } from './solid';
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
interface Live {
  group: THREE.Group;
  surface: AirfieldSurface;
  items: Item[];
  lights: THREE.Mesh;
  solids: Solid[];
  cx: number;
  cz: number;
}
/** The three airfields. All are built while the game loads, so that none of their materials has to be compiled in flight, and kept in place on the floating origin. */
export class Airfields {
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
    const b = await this.w.pool.request<Sent<FieldBuild>>({ kind: 'field', field: a.id } as never, 8e5),
      g = new THREE.Group(),
      l: Live = {
        group: g,
        surface: new AirfieldSurface(this.w.deps, a, b.sdf, b.glow),
        items: [],
        lights: this.sprites.make(b.lights, 9000),
        solids: b.solids,
        cx: a.runways[0].x * 1000,
        cz: a.runways[0].z * 1000,
      };
    for (const p of b.parts) {
      const o = this.kit.make(p.m, p.scale ?? 1, 'field ' + a.id, !p.scale);
      l.items.push({ o, x: p.x, z: p.z, y: a.elev, r: p.r, r0: p.r0, detail: true });
      g.add(o);
    }
    for (const p of b.decals) {
      const o = this.kit.makePaint(p.m, 8, 'lines ' + a.id);
      l.items.push({ o, x: p.x, z: p.z, y: a.elev, r: 9000, detail: true });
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
    l.items.push({ o: l.lights, x: b.lx, z: b.lz, y: 0, r: 80000, detail: false });
    g.add(l.surface.mesh, l.lights);
    this.live.push(l);
    this.place(l);
    this.root.add(g);
  }
  /** the field whose puddles the painted lines share */
  private near: Live | null = null;
  private place(l: Live) {
    const o = this.w.e.origin;
    l.surface.setOrigin(o);
    if (l === this.near) this.kit.paved.value.copy(l.surface.corner.value);
    for (const i of l.items) put(i.o, i.x - o[0], i.y, i.z - o[2]);
  }
  private tick = 0;
  private readonly seen: V3 = [1e9, 0, 0];
  private update(c: V3) {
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
      if (!l.group.visible) continue;
      if (far < best) {
        best = far;
        this.near = l;
        this.kit.paved.value.copy(l.surface.corner.value);
      }
      l.surface.lightsOn = on;
      l.lights.visible = on > 0.02;
      showItems(l.items, c);
    }
  }
  /** raised by the weather system when lights would be switched on by day */
  lowVis = 0;
  private hit(x: number, y: number, z: number) {
    for (const l of this.live)
      if (Math.abs(x - l.cx) < 5000 && Math.abs(z - l.cz) < 5000 && inSolid(l.solids, x, y, z)) return true;
    return false;
  }
}
