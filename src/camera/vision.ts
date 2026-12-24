import * as THREE from 'three/webgpu';
import type { Follower, Session } from '../app/session';
import { DEG, clamp, damp, hyp3 } from '../core/math';
import { CH } from '../sim/snapshot';
import type { Snapshot } from '../sim/snapshot';
import { Strain } from '../sim/strain';

/** Exposure of the virtual film camera in seconds: a half-open shutter at 60 pictures per second. */
const SHUTTER = 1 / 120;
const _i = new THREE.Quaternion(),
  _d = new THREE.Quaternion();

/** Effects of motion on the picture: blur of the surroundings in outside views, the pilot's vision under load inside. */
export class Vision implements Follower {
  readonly strain = new Strain();
  /** strength of the vision effects */
  gain = 1;
  private readonly q0 = new THREE.Quaternion();
  private mode = '';
  private readonly w = new THREE.Vector3();
  reset() {
    this.strain.reset();
    this.mode = '';
  }
  update(v: Snapshot, s: Session, dt: number, live: boolean) {
    const { rig, e } = s,
      p = e.post,
      flow = p.flow.value as THREE.Vector3,
      pan = p.pan.value as THREE.Vector4,
      c = e.camera;
    if (dt > 0) this.strain.update(v[CH.nz], dt);
    const inside = rig.inside && live && !v[CH.crashed];
    p.blackout.value = inside ? this.strain.grey * this.gain : 0;
    p.redout.value = inside ? this.strain.red * this.gain : 0;
    (s.hud.mat.veil.value as THREE.Vector2).set(p.blackout.value as number, p.redout.value as number);
    // how fast the camera itself turns, in its own axes; a cut starts afresh
    const key = rig.mode + (rig.script ? '*' : ''),
      cut = key !== this.mode;
    this.mode = key;
    if (dt > 0) {
      _i.copy(this.q0).invert();
      _d.copy(_i).multiply(rig.q);
      if (_d.w < 0) _d.set(-_d.x, -_d.y, -_d.z, -_d.w);
      const k = cut || hyp3(_d.x, _d.y, _d.z) > 0.12 ? 0 : 2 / dt;
      this.w.x = damp(this.w.x, _d.x * k, 20, dt);
      this.w.y = damp(this.w.y, _d.y * k, 20, dt);
      this.w.z = damp(this.w.z, _d.z * k, 20, dt);
      if (cut) this.w.set(0, 0, 0);
    }
    this.q0.copy(rig.q);
    const on = s.motionBlur * (dt > 0 && !rig.script && rig.mode !== 'cockpit' ? 1 : 0),
      ty = Math.tan((c.fov * DEG) / 2),
      tx = ty * c.aspect;
    p.moving = on > 0;
    if (on <= 0) {
      flow.set(0, 0, 0);
      pan.set(0, 0, 0, c.aspect);
      return;
    }
    // the camera travels with the aircraft, except for the two that stand on the ground
    const fixed = rig.mode === 'runway' || rig.mode === 'flyby',
      high = Math.max(2.5, rig.pos[1] - v[CH.groundH]);
    _i.copy(rig.q).invert();
    (p.down.value as THREE.Vector3).set(0, -1, 0).applyQuaternion(_i);
    flow
      .set(v[CH.vx], v[CH.vy], v[CH.vz])
      .applyQuaternion(_i)
      .multiplyScalar(fixed ? 0 : (SHUTTER * on) / high);
    pan.set(
      clamp((this.w.y * SHUTTER) / tx / 2, -0.02, 0.02) * on,
      clamp((this.w.x * SHUTTER) / ty / 2, -0.03, 0.03) * on,
      clamp(this.w.z * SHUTTER, -0.02, 0.02) * on,
      c.aspect,
    );
  }
}
