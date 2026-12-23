import * as THREE from 'three/webgpu';
import type { Follower, Session } from '../app/session';
import { DEG, clamp, damp, sat, hyp3 } from '../core/math';
import { CH } from '../sim/snapshot';
import type { Snapshot } from '../sim/snapshot';
import { Strain } from '../sim/strain';

/** Exposure of the virtual film camera in seconds: a half-open shutter at 60 pictures per second. */
const SHUTTER = 1 / 120, WING = 9.6;
const _i = new THREE.Quaternion(), _d = new THREE.Quaternion(), _v = new THREE.Vector3();

/** Effects of motion on the picture: blur of the surroundings in outside views, the pilot's vision under load inside. */
export class Vision implements Follower {
  readonly strain = new Strain(); /** strength of the vision effects */ gain = 1;
  private readonly q0 = new THREE.Quaternion(); private mode = ''; private readonly w = new THREE.Vector3(); private radial = 0;
  reset() { this.strain.reset(); this.mode = ''; }
  update(v: Snapshot, s: Session, dt: number, live: boolean) {
    const { rig, e } = s, p = e.post, m = p.motion.value as THREE.Vector4, pan = p.pan.value as THREE.Vector3, still = p.still.value as THREE.Vector3, c = e.camera;
    if (dt > 0) this.strain.update(v[CH.nz], dt); const inside = rig.inside && live && !v[CH.crashed]; p.blackout.value = inside ? this.strain.grey * this.gain : 0; p.redout.value = inside ? this.strain.red * this.gain : 0;
    // how fast the camera itself turns, in its own axes; a cut starts afresh
    const key = rig.mode + (rig.script ? '*' : ''), cut = key !== this.mode; this.mode = key; if (dt > 0) { _i.copy(this.q0).invert(); _d.copy(_i).multiply(rig.q); if (_d.w < 0) _d.set(-_d.x, -_d.y, -_d.z, -_d.w); const k = cut || hyp3(_d.x, _d.y, _d.z) > 0.12 ? 0 : 2 / dt; this.w.x = damp(this.w.x, _d.x * k, 20, dt); this.w.y = damp(this.w.y, _d.y * k, 20, dt); this.w.z = damp(this.w.z, _d.z * k, 20, dt); if (cut) this.w.set(0, 0, 0); } this.q0.copy(rig.q);
    const on = s.motionBlur * (dt > 0 && !rig.script && rig.mode !== 'cockpit' ? 1 : 0), ty = Math.tan((c.fov * DEG) / 2), tx = ty * c.aspect; if (on <= 0) { m.set(0.5, 0.5, 0, 0); pan.set(0, 0, 0); return; }
    // scenery streams away from the point the aircraft flies towards, faster the closer it is
    const fixed = rig.mode === 'runway' || rig.mode === 'flyby', near = Math.max(22, v[CH.agl] * 0.9 + 14); this.radial = damp(this.radial, fixed ? 0 : clamp((v[CH.tas] * SHUTTER * 1.1) / near, 0, 0.045), 4, dt);
    _v.set(v[CH.vx], v[CH.vy], v[CH.vz]).normalize().applyQuaternion(_i.copy(rig.q).invert()); const z = Math.abs(_v.z) < 0.35 ? 0.35 * (_v.z > 0 ? 1 : -1) : _v.z, fx = 0.5 - (_v.x / z / tx) * 0.5, fy = 0.5 + (_v.y / z / ty) * 0.5;
    m.set(fx, fy, this.radial * on * (z < 0 ? 1 : -1), clamp(this.w.z * SHUTTER, -0.02, 0.02) * on); pan.set(clamp((this.w.y * SHUTTER) / tx / 2, -0.02, 0.02) * on, clamp((this.w.x * SHUTTER) / ty / 2, -0.03, 0.03) * on, c.aspect);
    // the aircraft moves with the camera and stays sharp
    const a = s.acPos, d = a.distanceTo(c.position), n = _v.copy(a).project(c); still.set(n.x * 0.5 + 0.5, 0.5 - n.y * 0.5, d < WING * 1.2 ? 2 : (WING / d / ty) * 0.5 * (1 + sat(12 / d) * 0.3));
  }
}
