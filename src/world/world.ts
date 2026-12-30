import * as THREE from 'three/webgpu';
import { damp, hyp3 } from '../core/math';
import type { V3 } from '../core/math';
import { dataTexture } from '../render/gpu';
import type { RenderEngine } from '../render/engine';
import type { SimWorld } from '../sim/gear';
import { simWorld } from './ground';
import { WorkerPool, workerCount } from './pool';
import { decodeWorld } from './protocol';
import { WorldShape } from './shape';
import { PatchList, TileTree } from './quadtree';
import { Horizon } from './horizon';
import { TileStore } from './store';
import { Terrain } from './terrain';
import type { SurfaceDeps } from './terrain';
import { TerrainShade } from './shade';
import { Ocean, ripples } from './ocean';
import { Waves } from './waves';
import { DETAIL_N } from './detail';

/** Terrain, sea and everything standing on them, streamed around the camera. */
export class World {
  private readonly planes = Array.from({ length: 6 }, () => new THREE.Plane());
  /** what the camera sees, relative to the origin */
  readonly sight = new THREE.Frustum();
  private readonly m = new THREE.Matrix4();
  /** hooks for modules that place things in the world */
  readonly onUpdate: ((cam: V3, dt: number, time: number) => void)[] = [];
  uploadsPerFrame = 3;
  private readonly eye: V3 = [0, 0, 0];
  private constructor(
    readonly e: RenderEngine,
    readonly pool: WorkerPool,
    readonly shape: WorldShape,
    readonly store: TileStore,
    readonly tree: TileTree,
    readonly land: PatchList,
    readonly water: PatchList,
    readonly terrain: Terrain,
    readonly ocean: Ocean,
    readonly waves: Waves,
    readonly shade: TerrainShade,
    readonly horizon: Horizon,
    readonly deps: SurfaceDeps,
  ) {
    this.sim = simWorld(shape, this.solids);
    e.scene.add(terrain.mesh, ocean.mesh);
    e.onOrigin.push((o) => shade.setOrigin(o));
    e.groundAt = (x, z) => Math.max(0, shape.base(x, z));
    e.prePasses.push((r, dt) =>
      waves.update(
        r,
        e.frame.time.value as number,
        dt,
        !water.count ? 0 : ripples(e.camAbs[1], e.frame.pixel.value as number) ? 3 : 2,
      ),
    );
  }
  static async create(e: RenderEngine, files: Record<string, Uint8Array>, o: { layers?: number } = {}): Promise<World> {
    const pool = new WorkerPool(
      workerCount(),
      () => new Worker(new URL('../workers/world.worker.ts', import.meta.url), { type: 'module' }),
    );
    pool.onError = (x) => console.error('world worker: ' + x);
    pool.init(files);
    const shapeP = decodeWorld(files).then((d) => new WorldShape(d)),
      detail = await pool.request<{ a: Uint8Array; b: Uint8Array; c: Uint8Array }>({ kind: 'detail' } as never, 2e9),
      shape = await shapeP;
    const store = new TileStore(e.renderer, Math.min(o.layers ?? 512, e.maxLayers), 4),
      horizon = new Horizon(pool),
      tree = new TileTree(store, pool, horizon),
      shade = new TerrainShade(pool),
      waves = new Waves();
    e.light.occluders.push((p) => shade.visibility(p));
    const deps: SurfaceDeps = { light: e.light, shadows: e.shadows, atm: e.atm, ...e.noises, store, mirror: e.mirror },
      foam = dataTexture(detail.c, DETAIL_N, DETAIL_N, THREE.RGBAFormat, THREE.UnsignedByteType, {
        once: true,
        repeat: true,
        mip: true,
        aniso: 4,
      });
    const land = new PatchList(900),
      water = new PatchList(900);
    return new World(
      e,
      pool,
      shape,
      store,
      tree,
      land,
      water,
      new Terrain(deps, land, detail),
      new Ocean(deps, waves, water, foam),
      waves,
      shade,
      horizon,
      deps,
    );
  }
  /** Materials are finalised after every light occluder and reflection source has been registered. */
  build() {
    this.terrain.build();
    this.ocean.build();
  }

  /** Choose and stream detail for the current camera. Call after RenderEngine.setCamera. */
  update(dt: number, time: number) {
    const { e } = this,
      c = e.camera;
    this.m.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
    this.sight.setFromProjectionMatrix(this.m, c.coordinateSystem, c.reversedDepth);
    let n = 0;
    for (const p of this.sight.planes)
      if (Math.abs(p.constant) < 5e7 && Number.isFinite(p.constant)) this.planes[n++] = p;
    const c0 = e.camAbs,
      l = this.eye,
      lead: V3 = [0, 0, 0],
      jump = hyp3(c0[0] - l[0], c0[1] - l[1], c0[2] - l[2]) > 900 * dt + 50;
    if (dt > 0)
      for (let i = 0; i < 3; i++) {
        const v = (c0[i] - l[i]) / dt;
        lead[i] = Math.abs(v) < 900 ? v * 0.12 : 0;
        l[i] = c0[i];
      }
    // detail counts from the tops around the camera, so a ridge beside it is as sharp as the ground below
    this.high = Math.max(0, c0[1] - Math.max(0, this.shape.base(c0[0], c0[2])));
    const above = Math.max(0, c0[1] - this.crest(c0[0], c0[2]));
    this.clear = jump ? above : damp(this.clear, above, 1.5, dt);
    this.horizon.look(c0);
    this.horizon.update(c0, lead);
    this.tree.pump(this.uploadsPerFrame);
    this.tree.select(
      { cam: e.camAbs, planes: this.planes.slice(0, n), origin: e.origin, clear: this.clear },
      this.land,
      this.water,
    );
    this.terrain.sync();
    this.ocean.sync();
    this.shade.update(e.camAbs, e.light.dir.value, e.origin);
    this.pool.pump();
    this.clock += Math.max(dt, 1e-4);
    for (const f of this.onUpdate) f(e.camAbs, dt, time);
  }

  /** Sea, a river or a lake may be in view. */
  get watery() {
    return this.water.count > 0 || this.tree.lakes;
  }
  /** Seconds of flight; every update has a time of its own. */
  clock = 0;
  /** Height of the camera above the ground below it. */
  high = 0;
  private clear = 0;
  private top = 0;
  private topKey = NaN;
  /** Highest ground within three kilometres. */
  private crest(x: number, z: number): number {
    const i = Math.round(x / 1000),
      j = Math.round(z / 1000),
      k = i * 8192 + j;
    if (k !== this.topKey) {
      this.topKey = k;
      this.top = 0;
      for (let b = -3; b <= 3; b++)
        for (let a = -3; a <= 3; a++) this.top = Math.max(this.top, this.shape.base((i + a) * 1000, (j + b) * 1000));
    }
    return this.top;
  }

  readonly solids: ((x: number, y: number, z: number) => boolean)[] = [];
  readonly sim: SimWorld;
}
