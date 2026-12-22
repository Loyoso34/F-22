import * as THREE from 'three/webgpu';
import type { V3 } from '../core/math';
import { AIRFIELDS } from '../world/design';
import type { World } from '../world/world';
import type { StructureKit } from '../city/material';
import type { LightSprites } from '../render/lights';
import { AirfieldSurface } from './surface';
import type { FieldBuild, Solid } from './build';
import { Windsocks } from './windsock';
import { makeWires, wireMaterial } from '../render/wires';

interface Live { id: string; group: THREE.Group; surface: AirfieldSurface; items: { o: THREE.Object3D; x: number; z: number; y: number; r: number; detail: boolean }[]; lights: THREE.Mesh; solids: Solid[]; cx: number; cz: number; }
/** Loads airfields as the camera approaches and keeps them positioned on the floating origin. */
export class Airfields {
  private readonly live = new Map<string, Live>(); private readonly busy = new Set<string>(); private readonly root = new THREE.Group(); private readonly wire: THREE.NodeMaterial; readonly socks: Windsocks;
  constructor(private readonly w: World, private readonly kit: StructureKit, private readonly sprites: LightSprites) {
    this.wire = wireMaterial(w.deps); this.socks = new Windsocks(kit, w.e.frame); w.e.scene.add(this.root); w.e.onOrigin.push(() => { for (const l of this.live.values()) this.place(l); }); w.onUpdate.push((c) => this.update(c)); w.solids.push((x, y, z) => this.hit(x, y, z));
  }
  /** Load every field within range of a point. Resolves when they are on the GPU. */
  async prepare(x: number, z: number, range = 45000) { await Promise.all(AIRFIELDS.filter((a) => Math.hypot(a.runways[0].x * 1000 - x, a.runways[0].z * 1000 - z) < range).map((a) => this.load(a.id))); }
  private async load(id: string) {
    if (this.live.has(id) || this.busy.has(id)) return; this.busy.add(id); const a = AIRFIELDS.find((q) => q.id === id)!;
    const b = await this.w.pool.request<FieldBuild>({ kind: 'field', field: id } as never, 8e5), g = new THREE.Group(), l: Live = { id, group: g, surface: new AirfieldSurface(this.w.deps, a, b.sdf, b.glow), items: [], lights: this.sprites.make(b.lights, 9000), solids: b.solids, cx: a.runways[0].x * 1000, cz: a.runways[0].z * 1000 };
    for (const p of b.parts) { const o = this.kit.make(p.m, 1, 'field ' + id, 520); l.items.push({ o, x: p.x, z: p.z, y: a.elev, r: p.r ?? 14000, detail: true }); g.add(o); }
    for (const p of b.decals) { const o = this.kit.makePaint(p.m, 8, 'lines ' + id, 4000); l.items.push({ o, x: p.x, z: p.z, y: a.elev, r: 9000, detail: true }); g.add(o); }
    for (const c of b.wires) { const o = makeWires(c.w, this.wire, 760); l.items.push({ o, x: c.x, z: c.z, y: a.elev, r: 2600, detail: true }); g.add(o); }
    for (const p of a.socks) { const o = this.socks.make(); l.items.push({ o, x: p[0] * 1000, z: p[1] * 1000, y: a.elev, r: 2600, detail: true }); g.add(o); }
    l.items.push({ o: l.lights, x: b.lx, z: b.lz, y: 0, r: 80000, detail: false }); g.add(l.surface.mesh, l.lights); this.live.set(id, l); this.busy.delete(id); this.place(l); this.root.add(g);
  }
  private place(l: Live) { const o = this.w.e.origin; l.surface.setOrigin(o); for (const i of l.items) i.o.position.set(i.x - o[0], i.y, i.z - o[2]); }
  private update(c: V3) {
    for (const a of AIRFIELDS) { const d = Math.hypot(a.runways[0].x * 1000 - c[0], a.runways[0].z * 1000 - c[2]); if (d < 60000) void this.load(a.id); else if (d > 90000 && this.live.has(a.id)) this.unload(this.live.get(a.id)!); }
    const night = this.w.e.frame.night.value as number, on = Math.max(night, this.lowVis);
    for (const l of this.live.values()) { l.surface.lightsOn = on; l.lights.visible = on > 0.02; for (const i of l.items) if (i.detail) { const d = Math.hypot(i.x - c[0], c[1], i.z - c[2]); i.o.visible = d < i.r; for (const m of i.o.children) if (m.layers.mask !== 1) m.visible = d < 3200; } }
  }
  /** raised by the weather system when lights would be switched on by day */
  lowVis = 0;
  private unload(l: Live) { this.root.remove(l.group); this.live.delete(l.id); l.group.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose(); }); (l.surface.mesh.material as THREE.Material).dispose(); }
  private hit(x: number, y: number, z: number) {
    for (const l of this.live.values()) { if (Math.abs(x - l.cx) > 5000 || Math.abs(z - l.cz) > 5000) continue; for (const s of l.solids) { if (y < s.y0 || y > s.y1) continue; const dx = x - s.x, dz = z - s.z, c = Math.cos(s.hdg), n = Math.sin(s.hdg); if (Math.abs(dx * c + dz * n) < s.hw && Math.abs(-dx * n + dz * c) < s.hd) return true; } } return false;
  }
}
