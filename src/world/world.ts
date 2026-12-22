import * as THREE from 'three/webgpu';
import type { V3 } from '../core/math';
import { dataTexture } from '../render/gpu';
import type { RenderEngine } from '../render/engine';
import type { GroundHit, SimWorld } from '../sim/gear';
import { SURF } from '../sim/gear';
import { WorkerPool, workerCount } from './pool';
import { decodeWorld } from './protocol';
import { WorldShape } from './shape';
import { PatchList, TileTree } from './quadtree';
import { Horizon } from './horizon';
import { TileStore } from './store';
import { Terrain } from './terrain';
import type { SurfaceDeps } from './terrain';
import { TerrainShade } from './shade';
import { Ocean } from './ocean';
import { Waves } from './waves';
import { DETAIL_N } from './detail';

/** Terrain, sea and everything standing on them, streamed around the camera. */
export class World {
  private readonly planes = Array.from({ length: 6 }, () => new THREE.Plane()); private readonly fr = new THREE.Frustum(); private readonly m = new THREE.Matrix4();
  /** hooks for modules that place things in the world */
  readonly onUpdate: ((cam: V3, dt: number, time: number) => void)[] = [];
  uploadsPerFrame = 3; private readonly eye: V3 = [0, 0, 0];
  private constructor(readonly e: RenderEngine, readonly pool: WorkerPool, readonly shape: WorldShape, readonly store: TileStore, readonly tree: TileTree, readonly land: PatchList, readonly water: PatchList, readonly terrain: Terrain, readonly ocean: Ocean, readonly waves: Waves, readonly shade: TerrainShade, readonly horizon: Horizon, readonly deps: SurfaceDeps) {
    e.scene.add(terrain.mesh, ocean.mesh); e.onOrigin.push((o) => shade.setOrigin(o)); e.prePasses.push((r, dt) => waves.update(r, e.frame.time.value as number, dt));
  }
  static async create(e: RenderEngine, files: Record<string, Uint8Array>, o: { layers?: number } = {}): Promise<World> {
    const pool = new WorkerPool(workerCount(), () => new Worker(new URL('../workers/world.worker.ts', import.meta.url), { type: 'module' })); pool.onError = (x) => console.error('world worker: ' + x);
    pool.init(files);
    const shapeP = decodeWorld(files).then((d) => new WorldShape(d)), detail = await pool.request<{ a: Uint8Array; b: Uint8Array; c: Uint8Array }>({ kind: 'detail' } as never, 2e9), shape = await shapeP;
    const store = new TileStore(e.renderer, Math.min(o.layers ?? 512, e.maxLayers), 4), horizon = new Horizon(pool), tree = new TileTree(store, pool, horizon), shade = new TerrainShade(pool), waves = new Waves();
    e.light.occluders.push((p) => shade.visibility(p));
    const deps: SurfaceDeps = { light: e.light, shadows: e.shadows, atm: e.atm, noise: e.noise, store, mirror: e.mirror }, foam = dataTexture(detail.c, DETAIL_N, DETAIL_N, THREE.RGBAFormat, THREE.UnsignedByteType, { repeat: true, mip: true, aniso: 4 });
    const land = new PatchList(900), water = new PatchList(900);
    return new World(e, pool, shape, store, tree, land, water, new Terrain(deps, land, detail), new Ocean(deps, waves, water, foam), waves, shade, horizon, deps);
  }
  /** Materials are finalised after every light occluder and reflection source has been registered. */
  build() { this.terrain.build(); this.ocean.build(); }

  /** Choose and stream detail for the current camera. Call after RenderEngine.setCamera. */
  update(dt: number, time: number) {
    const { e } = this, c = e.camera; this.m.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse); this.fr.setFromProjectionMatrix(this.m, c.coordinateSystem, c.reversedDepth);
    let n = 0; for (const p of this.fr.planes) if (Math.abs(p.constant) < 5e7 && Number.isFinite(p.constant)) this.planes[n++] = p;
    const c0 = e.camAbs, l = this.eye, lead: V3 = [0, 0, 0]; if (dt > 0) for (let i = 0; i < 3; i++) { const v = (c0[i] - l[i]) / dt; lead[i] = Math.abs(v) < 900 ? v * 0.12 : 0; l[i] = c0[i]; }
    this.horizon.look(c0); this.horizon.update(c0, lead); this.tree.pump(this.uploadsPerFrame); this.tree.select({ cam: e.camAbs, planes: this.planes.slice(0, n), origin: e.origin }, this.land, this.water);
    this.terrain.sync(); this.ocean.sync(); this.shade.update(e.camAbs, e.light.dir.value, e.origin); this.pool.pump();
    for (const f of this.onUpdate) f(e.camAbs, dt, time);
  }

  readonly solids: ((x: number, y: number, z: number) => boolean)[] = [];
  readonly sim: SimWorld = {
    ground: (x: number, z: number, o: GroundHit, y?: number) => {
      const S = this.shape, h = S.at(x, z), wet = S.inland ? S.water : 0, top = y === undefined ? -1e9 : S.roads.deck(x, z, y + 1.5); if (top > Math.max(h, wet) - 0.6) { o.h = top; o.nx = o.nz = 0; o.ny = 1; o.surf = SURF.ASPHALT; return o; }
      const inWater = h < wet, pv = inWater ? -1 : S.paved(x, z);
      if (inWater) { o.h = wet; o.nx = 0; o.ny = 1; o.nz = 0; o.surf = SURF.WATER; }
      else if (pv >= 0) { o.h = h; o.nx = 0; o.ny = 1; o.nz = 0; o.surf = pv; }
      else { const e = 3, sx = (S.at(x + e, z) - S.at(x - e, z)) / (2 * e), sz = (S.at(x, z + e) - S.at(x, z - e)) / (2 * e), l = 1 / Math.hypot(sx, 1, sz); o.h = h; o.nx = -sx * l; o.ny = l; o.nz = -sz * l; o.surf = h < 1.4 ? SURF.SAND : l < 0.8 ? SURF.ROCK : h > 2900 ? SURF.SNOW : S.biome.sample(x, z)[0] < 0.25 ? SURF.DIRT : SURF.GRASS; }
      return o;
    },
    solid: (x: number, y: number, z: number) => { for (const f of this.solids) if (f(x, y, z)) return true; return false; },
  };
}
