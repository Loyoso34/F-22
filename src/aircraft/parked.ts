import * as THREE from 'three/webgpu';
import { DEG, hyp3 } from '../core/math';
import type { V3 } from '../core/math';
import { LAYER } from '../render/shadows';
import { GEAR } from '../sim/config';
import { CH, newSnapshot } from '../sim/snapshot';
import type { Channel } from '../sim/snapshot';
import { AIRFIELDS, FLEET } from '../world/design';
import type { World } from '../world/world';
import { PartRig } from './parts';
import type { AircraftVisual } from './visual';

interface Jet {
  o: THREE.Group;
  x: number;
  y: number;
  z: number;
  body: THREE.Mesh[][];
  cast: THREE.Mesh[][];
  lod: number;
}
/** pixels per metre above which each finer level of detail is drawn; the finest one is kept for the flown aircraft */
const STEPS = [21, 8, 0.5];

/** Raptors on the flight line and in the hangar: the same model, paint and markings as the flown aircraft, cold and standing on their wheels. */
export class ParkedFleet {
  private readonly jets: Jet[] = [];
  private readonly root = new THREE.Group();
  constructor(
    private readonly w: World,
    ac: AircraftVisual,
  ) {
    const v = newSnapshot(),
      set = (o: Partial<Record<Channel, number>>) => {
        for (const [k, x] of Object.entries(o)) v[CH[k as Channel]] = x!;
      };
    // gear out on compressed struts, doors open; without hydraulic pressure the surfaces droop a little
    set({
      qw: 1,
      legN: 1,
      legL: 1,
      legR: 1,
      doorN: 1,
      doorL: 1,
      doorR: 1,
      strutN: GEAR.nose.statX,
      strutL: GEAR.main.statX,
      strutR: GEAR.main.statX,
      flapL: 7 * DEG,
      flapR: 7 * DEG,
      ailL: 5 * DEG,
      ailR: 5 * DEG,
      stabL: -4 * DEG,
      stabR: -4 * DEG,
      nozL: 0.3,
      nozR: 0.3,
    });
    const rig = new PartRig(ac.man);
    rig.update(v, { sw: {}, head: { yaw: 0, pitch: 0, roll: 0 }, press: {} }, 0);
    rig.seal(1);
    const m = ac.standing(rig.m, w.deps),
      R = 11 / ac.man.positionScale;
    const share = (name: string) => {
      const g = ac.assets.geo.get(name);
      if (!g) return null;
      const c = new THREE.BufferGeometry();
      for (const [k, a] of Object.entries(g.attributes)) c.setAttribute(k, a);
      c.setIndex(g.index);
      c.boundingSphere = new THREE.Sphere(new THREE.Vector3(), R * ac.man.positionScale);
      return c;
    };
    const level = [1, 2, 3].map((k) =>
      ['air', 'gear', 'glass'].map((g) => ({ g, geo: share(`${g}_lod${k}`) ?? share(`${g}_lod2`)! })),
    );
    for (const p of FLEET) {
      const o = new THREE.Group(),
        y = AIRFIELDS.find((a) => a.id === 'halcyon')!.elev + 1.81;
      o.rotation.y = -p.hdg * DEG;
      o.name = 'standing aircraft';
      const mesh = (geo: THREE.BufferGeometry, mat: THREE.Material) => {
        const q = new THREE.Mesh(geo, mat);
        q.userData.indoor = p.indoor ? 1 : 0;
        q.visible = false;
        q.renderOrder = -5;
        o.add(q);
        return q;
      };
      const body = level.map((L) =>
        L.map(({ g, geo }) => {
          const q = mesh(geo, g === 'glass' ? m.glass : m.skin);
          q.layers.set(LAYER.MAIN);
          q.layers.enable(LAYER.MIRROR);
          return q;
        }),
      );
      const cast = p.indoor
        ? level.map(() => [])
        : level.map((_, k) =>
            level[Math.min(2, k + 1)].slice(0, 2).map(({ geo }) => {
              const q = mesh(geo, m.shadow);
              q.layers.set(LAYER.SHADOW_NEAR);
              q.layers.enable(LAYER.SHADOW_MID);
              return q;
            }),
          );
      this.root.add(o);
      this.jets.push({ o, x: p.x, y, z: p.z, body, cast, lod: -1 });
    }
    this.root.name = 'fleet';
    w.e.scene.add(this.root);
    w.e.onOrigin.push(() => this.place());
    this.place();
    w.onUpdate.push((c) => this.update(c));
  }
  private place() {
    const o = this.w.e.origin;
    for (const j of this.jets) j.o.position.set(j.x - o[0], j.y, j.z - o[2]);
  }
  private update(c: V3) {
    const e = this.w.e,
      scale = e.height / (2 * Math.tan((e.camera.fov * DEG) / 2));
    for (const j of this.jets) {
      const px = scale / Math.max(5, hyp3(j.x - c[0], j.y - c[1], j.z - c[2]));
      let l = 0;
      while (l < 3 && px < STEPS[l] * (j.lod > l ? 1.12 : 1)) l++;
      if (l === j.lod) continue;
      j.lod = l;
      j.o.visible = l < 3;
      for (const set of [j.body, j.cast])
        set.forEach((L, k) => {
          for (const q of L) q.visible = k === l;
        });
    }
  }
}
