import * as THREE from 'three/webgpu';
import { sat, hyp } from '../core/math';
import { CH } from '../sim/snapshot';
import type { Snapshot } from '../sim/snapshot';
import { NIT } from '../city/material';
import type { RenderEngine } from '../render/engine';
import { LIGHT_STRIDE } from '../render/lights';
import type { LightSprites } from '../render/lights';
import type { AircraftVisual } from './visual';

/** Position, anti-collision, formation and landing lights: lamp glow on the skin, visible points and light cast on the ground. */
export class AircraftLamps {
  readonly mesh: THREE.Mesh;
  private readonly d = new Float32Array(LIGHT_STRIDE * 7);
  private readonly buf: THREE.InstancedInterleavedBuffer;
  private readonly v = new THREE.Vector3();
  private t = 0;
  /** film light on the parked aircraft: position in its axes and intensity in candela */
  flood: {
    at: readonly [number, number, number];
    cd: number;
  } | null = null;
  constructor(
    private readonly e: RenderEngine,
    private readonly ac: AircraftVisual,
    sprites: LightSprites,
  ) {
    this.mesh = sprites.make(this.d, 60, true);
    this.buf = (this.mesh.geometry.getAttribute('l0') as THREE.InterleavedBufferAttribute)
      .data as THREE.InstancedInterleavedBuffer;
    this.mesh.frustumCulled = false;
    this.mesh.name = 'aircraft lamps';
    e.scene.add(this.mesh);
  }
  update(v: Snapshot, pos: THREE.Vector3, q: THREE.Quaternion, dt: number) {
    this.t += dt;
    const { ac, e, d } = this,
      L = ac.man.lights,
      pre = e.frame.pre.value as number,
      night = e.frame.night.value as number,
      whole = v[CH.crashed] < 1.5,
      ess = whole && v[CH.ess] > 0.5,
      nav = ess && v[CH.nav] > 0.5 ? 1 : 0,
      land = whole && v[CH.main] > 0.5 && v[CH.land] > 0.5 && v[CH.legN] > 0.95 ? 1 : 0;
    // anti-collision: a double flash every 1.1 s, upper and lower alternating
    const ph = (this.t % 1.1) / 1.1,
      fl = (a: number) => Math.exp(-(((ph - a) * 26) ** 2)) + Math.exp(-(((ph - a - 0.13) * 26) ** 2)),
      stb = ess && v[CH.strobe] > 0.5 ? 1 : 0,
      top = stb * fl(0.12),
      bot = stb * fl(0.62);
    const put = (
      i: number,
      p: readonly number[],
      r: number,
      g: number,
      b: number,
      cd: number,
      beam = 0,
      dx = 0,
      dz = -1,
    ) => {
      const k = i * LIGHT_STRIDE;
      this.v.set(p[0], p[1], p[2]).applyQuaternion(q);
      d[k] = this.v.x;
      d[k + 1] = this.v.y;
      d[k + 2] = this.v.z;
      d[k + 3] = r;
      d[k + 4] = g;
      d[k + 5] = b;
      d[k + 6] = cd;
      d[k + 7] = 0;
      if (beam) {
        this.v.set(dx, 0, dz).applyQuaternion(q);
        const l = hyp(this.v.x, this.v.z) || 1;
        d[k + 8] = this.v.x / l;
        d[k + 9] = this.v.z / l;
      }
      d[k + 10] = 0;
      d[k + 11] = beam;
    };
    put(0, L.nav_L, 1, 0.05, 0.02, 32 * nav, 1.05, -0.77, -0.64);
    put(1, L.nav_R, 0.04, 1, 0.34, 32 * nav, 1.05, 0.77, -0.64);
    put(2, L.nav_tail, 1, 0.92, 0.8, 22 * nav, 1.2, 0, 1);
    put(3, L.beacon_top, 1, 0.12, 0.06, 900 * top);
    put(4, L.beacon_bot, 1, 0.12, 0.06, 900 * bot);
    put(5, L.landing, 1, 0.95, 0.86, 60000 * land, 0.42);
    put(6, L.landing, 1, 0.95, 0.86, 120 * land);
    this.buf.needsUpdate = true;
    this.mesh.position.copy(pos);
    this.mesh.visible = nav + land + top + bot > 0.01;
    const k = pre * NIT;
    ac.navData[0].set(1, 0.05, 0.02).multiplyScalar(nav * 9000 * k);
    ac.navData[1].set(0.04, 1, 0.34).multiplyScalar(nav * 9000 * k);
    ac.navData[2].set(1, 0.92, 0.8).multiplyScalar(nav * 7000 * k);
    ac.navData[3].set(1, 0.1, 0.05).multiplyScalar((top + bot) * 60000 * k);
    ac.formation.value = ess && v[CH.form] > 0.5 ? 14 * k * sat(night * 1.4) : 0;
    ac.landing.value = land * 90000 * k;
    // landing light beam on the ground
    const li = e.light;
    (li.spotPos.value as THREE.Vector3)
      .copy(this.v.set(L.landing[0], L.landing[1], L.landing[2]).applyQuaternion(q))
      .add(pos);
    (li.spotDir.value as THREE.Vector3).set(0, -0.1, -1).normalize().applyQuaternion(q);
    const c = 52000 * land * k * night;
    (li.spotE.value as THREE.Color).setRGB(c, c * 0.95, c * 0.86);
    if (this.flood) {
      const { at, cd } = this.flood,
        f = cd * k;
      this.v.set(...at).applyQuaternion(q);
      (li.spotPos.value as THREE.Vector3).copy(pos).add(this.v);
      (li.spotDir.value as THREE.Vector3).copy(this.v).normalize().negate();
      (li.spotE.value as THREE.Color).setRGB(f, f * 0.84, f * 0.62);
    }
  }
}
