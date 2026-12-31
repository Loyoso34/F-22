/** Development page: single towers on an empty plate at sea, to look at from all sides. Not part of the production build. */
import * as THREE from 'three/webgpu';
import { BALCONIES, MESH_K } from '../city/chunk';
import { StructureKit } from '../city/material';
import { MAT, MeshBuf } from '../city/mesh';
import { Site, skyscraper } from '../city/towers';
import { arcade, boutique } from '../city/towers/low';
import type { Spec } from '../city/towers/plan';
import { signature } from '../city/towers/signature';
import type { Signature } from '../city/towers/signature';
import { FLOOR, TOWN, survey } from '../city/towers/town';
import type { FieldBuild } from '../airfield/build';
import { PARTS } from '../airfield/hub';
import type { Cluster } from '../airfield/kit';
import { LIGHT_STRIDE, LightList, LightSprites } from '../render/lights';
import { HUB } from '../world/hub';
import { AssetLoader } from '../core/assets';
import { DEG } from '../core/math';
import { RenderEngine } from '../render/engine';
import { put } from '../render/gpu';
import { QUADS } from '../world/tilegen';
import { World } from '../world/world';
import { WORLD_FILES } from '../world/protocol';

const qs = new URLSearchParams(location.search);
const state: { errors: string[]; ready: boolean } = { errors: [], ready: false };
(window as unknown as Record<string, unknown>).lab = state;
const oe = console.error.bind(console);
console.error = (...a) => {
  state.errors.push(a.map(String).join(' ').slice(0, 3000));
  oe(...a);
};
addEventListener('unhandledrejection', (e) => state.errors.push('rejection ' + (e.reason?.stack ?? e.reason)));

interface Item extends Partial<Spec> {
  x: number;
  z: number;
  seed: number;
  lod?: number;
  a?: number;
  W?: number;
  D?: number;
  /** one of the single towers instead of a family, or a low building */
  sign?: Signature;
  low?: 'arcade' | 'boutique';
}
interface Shot {
  items?: Item[];
  /** instead of towers parts of the large airport, by the names in src/airfield/hub; the middle of its terminal is that of the plate */
  hub?: string[];
  /** eye and target, metres around the middle of the plate */
  eye: number[];
  at: number[];
  fov?: number;
  sun?: [number, number];
  frames?: number;
  relief?: number;
}
/** where on the map of the town the towers are said to stand */
const HERE = [617.5, -427.5];
async function main() {
  const canvas = document.getElementById('c') as HTMLCanvasElement,
    e = await RenderEngine.create(canvas, {
      shadowAir: 1024,
      shadowWorld: 2048,
      samples: 4,
      force: qs.get('gl') ? 'webgl2' : undefined,
    });
  const a = new AssetLoader(),
    files: Record<string, Uint8Array> = {};
  await Promise.all(
    WORLD_FILES.map(async (f) => {
      files[f] = await a.bytes('world/' + f);
    }),
  );
  const w = await World.create(e, files),
    kit = new StructureKit(w.deps),
    sprites = new LightSprites(e.frame),
    O = [30000, 1, 0],
    mine: THREE.Object3D[] = [];
  e.mirror.seen = false;
  e.build();
  w.build();
  // nothing but the towers and the sky
  for (const c of e.scene.children) if (/ocean|terrain|forest|wake/i.test(c.name)) c.visible = false;
  const add = (level: number, make: (b: MeshBuf) => void) => {
    const b = new MeshBuf(MESH_K[level]);
    if (level === BALCONIES) b.only();
    make(b);
    if (b.empty) return 0;
    const g = kit.make(b.done(), MESH_K[level], 'lab', true);
    g.userData.at = O;
    e.scene.add(g);
    mine.push(g);
    return b.ni / 3;
  };
  /** The airport around its terminal, everything at once. */
  const airport = (names: string[]) => {
    for (const g of mine.splice(0)) e.scene.remove(g);
    let tris = 0;
    const put1 = (g: THREE.Object3D, x: number, z: number, y = 0) => {
      g.userData.at = [O[0] + x - HUB.x, O[1] + y, O[2] + z - HUB.z];
      e.scene.add(g);
      mine.push(g);
    };
    const decals: FieldBuild['decals'] = [],
      L = new LightList(),
      cluster: Cluster = (x, z, make) => {
        const b = new MeshBuf(1);
        make({ b, far: new MeshBuf(1), skip: [], L, S: [], M: [], ox: x, oz: z, y: 0 });
        if (b.empty) return;
        tris += b.ni / 3;
        put1(kit.make(b.done('far'), 1, 'lab', true), x, z);
      };
    for (const n of names) PARTS[n](cluster, decals);
    for (const d of decals) put1(kit.makePaint(d.m, d.scale ?? 8, 'lines'), d.x, d.z);
    const l = L.done();
    for (let i = 0; i < l.length; i += LIGHT_STRIDE) {
      l[i] -= HUB.x;
      l[i + 2] -= HUB.z;
    }
    if (l.length) put1(sprites.make(l, 2500), HUB.x, HUB.z);
    const b = new MeshBuf(8);
    b.use(MAT.APRON, 43, 1);
    b.flat(-2000, -1000, 1500, 1000, -0.05);
    // the two roads around the court
    for (const [r, w, y] of [
      [HUB.upper, 13.3, HUB.deck],
      [HUB.lower, 9.8, 0.05],
    ])
      for (let i = -8; i < 26; i++) {
        const P = (k: number, q: number) => {
          const t = Math.max(0, Math.min(18, k)) * 10 * DEG;
          return [-(q * Math.sin(t)) + (k < 0 ? -k * 37.5 : k > 18 ? (k - 18) * 37.5 : 0), y, -q * Math.cos(t)];
        };
        b.use(MAT.ROAD, 41, 1, 32 + 3);
        b.quad(P(i, r + w / 2), P(i, r - w / 2), P(i + 1, r - w / 2), P(i + 1, r + w / 2));
        b.quad(P(i, r - w / 2), P(i, r + w / 2), P(i + 1, r + w / 2), P(i + 1, r - w / 2));
      }
    put1(kit.make(b.done(), 8, 'lab', true), HUB.x, HUB.z);
    return tris;
  };
  async function shot(o: Shot) {
    let tris = o.hub ? airport(o.hub) : 0;
    if (o.items) {
      for (const g of mine.splice(0)) e.scene.remove(g);
      const trees: number[][] = [];
      const list = o.items;
      for (const lod of new Set(list.map((i) => i.lod ?? 0)))
        for (const level of lod ? [lod] : [0, BALCONIES])
          tris += add(level, (b) => {
            for (const i of list) {
              if ((i.lod ?? 0) !== lod) continue;
              b.frame(i.x, 0, i.z, i.a ?? 0);
              const q = {
                b,
                lod,
                solid() {},
                light() {},
                keep() {},
                tree: (x: number, y: number, z: number, _s: number, h: number) => {
                  const c = Math.cos(b.heading),
                    n = Math.sin(b.heading);
                  if (level < 4) trees.push([b.ox + x * c - z * n, y, b.oz + x * n + z * c, h]);
                },
              } as never;
              if (i.sign) signature(q, i.sign, i.seed, i.W ?? 72, i.D ?? 72);
              else if (i.low === 'arcade') arcade(new Site(q, i.seed), { w: i.W ?? 76, d: i.D ?? 75 });
              else if (i.low) boutique(new Site(q, i.seed), { w: i.W ?? 76, d: i.D ?? 75 }, i.H ?? 28);
              else
                skyscraper(q, i.seed, i.W ?? 66, i.D ?? 78, {
                  ...{ kind: 'tower', H: 170, home: false, family: 0, base: 0, turn: false },
                  ...i,
                });
            }
          });
      // what their glass mirrors: each other, paving, and a bay to the east
      const map = new Uint8Array(TOWN.nx * TOWN.nz * 8),
        side = QUADS * FLOOR.n,
        ground = new Uint8Array(side * side * 4);
      for (const i of list) {
        const b = new MeshBuf(1),
          q = { b, lod: 3, solid() {}, light() {}, keep() {} } as never;
        b.frame(i.x, 0, i.z, i.a ?? 0);
        if (i.low) continue;
        if (i.sign) signature(q, i.sign, i.seed, i.W ?? 72, i.D ?? 72);
        else
          skyscraper(q, i.seed, i.W ?? 66, i.D ?? 78, {
            ...{ kind: 'tower', H: 170, home: false, family: 0, base: 0, turn: false },
            ...i,
          });
        survey(b, 0, HERE[0], HERE[1], 0, map);
      }
      for (let k = 0; k < side * side; k++) {
        const x = FLOOR.x + ((k % side) + 0.5) * (FLOOR.tile / QUADS) - HERE[0],
          c = x > 220 ? [70, 122, 128, 255] : x > 150 ? [85, 105, 62, 0] : [122, 120, 114, 0];
        ground.set(c, k * 4);
      }
      kit.town.fill({ map, ground });
      add(0, (b) => {
        b.use(MAT.FLAT, 44, 1);
        b.flat(-500, -500, 500, 500, -0.05);
      });
      add(0, (b) => {
        for (const [x, y, z, h] of trees) {
          b.use(MAT.WOOD, 53, 3);
          b.cyl(x, z, 0.16, 0.1, y, y + h * 0.7, 5);
          b.use(MAT.LEAF, 34, 3);
          b.cyl(x, z, h * 0.3, h * 0.12, y + h * 0.55, y + h, 7);
        }
      });
    }
    const [az, el] = o.sun ?? [230, 42],
      se = el * DEG,
      sa = az * DEG;
    e.sun.set(Math.sin(sa) * Math.cos(se), Math.sin(se), -Math.cos(sa) * Math.cos(se));
    const eye = new THREE.Vector3(...(o.eye as [number, number, number])),
      m = new THREE.Matrix4().lookAt(
        eye,
        new THREE.Vector3(...(o.at as [number, number, number])),
        new THREE.Vector3(0, 1, 0),
      ),
      q = new THREE.Quaternion().setFromRotationMatrix(m);
    e.resize(innerWidth, innerHeight, devicePixelRatio, 1);
    e.setCamera([O[0] + eye.x, O[1] + eye.y, O[2] + eye.z], q, o.fov ?? 50);
    kit.town.origin([e.origin[0] - O[0] + HERE[0], 0, e.origin[2] - O[2] + HERE[1]]);
    kit.facades.relief.value.set(o.relief ?? 430, (o.relief ?? 430) * 0.67);
    e.cut();
    for (let i = 0; i < (o.frames ?? 3); i++) {
      for (const g of mine) {
        const at = (g.userData.at as number[] | undefined) ?? O;
        put(g, at[0] - e.origin[0], at[1], at[2] - e.origin[2]);
      }
      w.update(0.016, i * 0.016);
      e.shadowTarget = new THREE.Vector3(O[0] - e.origin[0] + o.at[0], O[1] + o.at[1], O[2] - e.origin[2] + o.at[2]);
      e.render(0.016, i * 0.016);
      await new Promise((r) => requestAnimationFrame(r));
    }
    await (e.renderer.backend as unknown as { device?: GPUDevice }).device?.queue.onSubmittedWorkDone();
    return { tris };
  }
  Object.assign(state, { e, w, kit, shot });
  await shot({ items: [], eye: [0, 100, 400], at: [0, 80, 0], frames: 1 });
  state.ready = true;
}
main().catch((x) => {
  state.errors.push('FATAL ' + (x?.stack ?? x));
  state.ready = true;
});
