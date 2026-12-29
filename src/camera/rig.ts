import * as THREE from 'three/webgpu';
import { DEG, clamp, damp, lerp, sat, smooth, hyp, hyp3 } from '../core/math';
import type { V3 } from '../core/math';
import { CH } from '../sim/snapshot';
import type { Snapshot } from '../sim/snapshot';

export type CamMode = 'cockpit' | 'chase' | 'close' | 'far' | 'wing' | 'tail' | 'orbit' | 'runway' | 'flyby';
export const CAMERAS: CamMode[] = ['cockpit', 'chase', 'close', 'far', 'wing', 'tail', 'orbit', 'runway', 'flyby'];
/** What the camera needs to know about its surroundings. */
export interface CamWorld {
  ground(x: number, z: number): number;
  blocked(x: number, y: number, z: number): boolean;
  observer(x: number, z: number, o: V3): void;
}

const _v = new THREE.Vector3(),
  _w = new THREE.Vector3(),
  _u = new THREE.Vector3(),
  _m = new THREE.Matrix4(),
  _q = new THREE.Quaternion(),
  _e = new THREE.Euler();
/** Two incommensurate sines per axis: smooth, bounded and frame-rate independent shake. */
const wobble = (t: number, s: number) => Math.sin(t * 31.7 + s * 5.1) * 0.6 + Math.sin(t * 47.3 + s * 11.7) * 0.4;

/**
 * All views of the aircraft. Outside cameras are masses on springs that follow the aircraft in its own
 * accelerating frame, so they swing with manoeuvres and never lag at speed.
 */
export class CameraRig {
  mode: CamMode = 'cockpit';
  readonly pos: V3 = [0, 0, 0];
  readonly q = new THREE.Quaternion();
  fov = 60;
  /** eye position in the aircraft frame, valid in the cockpit */
  readonly eye = new THREE.Vector3(0, 1.185, -6.35);
  /** pilot's field of view, look angles and orbit distance; set by touch */
  cockpitFov = 54;
  lookYaw = 0;
  lookPitch = 0;
  orbitYaw = 0;
  orbitPitch = 0;
  zoom = 1;
  looking = false;
  recentre = true;
  shake = 1;
  /** sudden shock that dies away, 0..1 */
  jolt = 0;
  private wreck = 0;
  private yv = 0;
  private pv = 0;
  private readonly head = new THREE.Vector3();
  private readonly headV = new THREE.Vector3();
  private readonly frame = new THREE.Quaternion();
  private readonly off = new THREE.Vector3(0, 3, 20);
  private readonly offV = new THREE.Vector3();
  private primed = false;
  private t = 0;
  private readonly fixed: V3 = [0, 0, 0];
  private fixedAge = 1e9;
  private side = 1;
  private blend = 1;
  private readonly from = new THREE.Vector3();
  private readonly fromQ = new THREE.Quaternion();
  private fromFov = 60;
  private readonly rel = new THREE.Vector3();
  /** a scripted camera takes over completely while set: the menu uses this */
  script: ((r: CameraRig, v: Snapshot, dt: number) => void) | null = null;
  constructor(readonly world: CamWorld) {}

  get inside() {
    return this.mode === 'cockpit' && !this.script;
  }
  set(m: CamMode, cut = false) {
    if (m === this.mode && !cut) return;
    const wasIn = this.inside;
    this.from.copy(this.rel);
    this.fromQ.copy(this.q);
    this.fromFov = this.fov;
    this.mode = m;
    this.fixedAge = 1e9;
    this.lookYaw = this.lookPitch = 0;
    this.yv = this.pv = 0;
    // moving into or out of the canopy, or to a ground camera, is a cut; everything else glides
    this.blend = cut || wasIn || m === 'cockpit' || m === 'flyby' || m === 'runway' ? 1 : 0;
    if (cut || wasIn) this.primed = false;
  }
  next() {
    this.set(CAMERAS[(CAMERAS.indexOf(this.mode) + 1) % CAMERAS.length]);
  }
  /** Look straight ahead again, or at the aircraft from right behind it, and stop turning. */
  straight() {
    this.lookYaw = this.lookPitch = this.orbitYaw = this.orbitPitch = this.yv = this.pv = 0;
  }
  /** Touch look: pixels already scaled to radians. */
  drag(dx: number, dy: number) {
    if (this.mode === 'orbit' || this.mode === 'chase' || this.mode === 'close' || this.mode === 'far') {
      this.orbitYaw += dx;
      this.orbitPitch = clamp(this.orbitPitch + dy, -1.25, 1.35);
      this.yv = dx;
      this.pv = dy;
    } else {
      this.lookYaw = clamp(this.lookYaw + dx * 0.9, -2.65, 2.65);
      this.lookPitch = clamp(this.lookPitch - dy * 0.9, -0.95, 1.25);
    }
  }
  pinch(k: number) {
    if (this.inside) this.cockpitFov = clamp(this.cockpitFov / k, 26, 84);
    else this.zoom = clamp(this.zoom / k, 0.45, 5);
  }

  update(v: Snapshot, dt: number) {
    if (this.script) {
      this.script(this, v, dt);
      return;
    }
    const g = (c: keyof typeof CH) => v[CH[c]];
    this.t += dt;
    const ac = _q.set(g('qx'), g('qy'), g('qz'), g('qw')).clone(),
      px = g('x'),
      py = g('y'),
      pz = g('z'),
      V = g('tas');
    const ab = Math.max(g('abL'), g('abR'));
    // --- airframe vibration: buffet, afterburner, high dynamic pressure and rolling on the runway
    const rough =
      this.shake *
      (sat(g('buffet')) * 0.9 +
        ab * 0.16 +
        sat((g('qbar') - 30000) / 90000) * 0.22 +
        (g('wow') ? sat(g('gs') / 90) * 0.28 : 0));
    if (!this.looking && this.recentre && this.mode !== 'orbit') {
      this.lookYaw = damp(this.lookYaw, 0, 5, dt);
      this.lookPitch = damp(this.lookPitch, 0, 5, dt);
      this.orbitYaw = damp(this.orbitYaw, 0, 2.2, dt);
      this.orbitPitch = damp(this.orbitPitch, 0, 2.2, dt);
    }
    if (this.mode === 'orbit' && !this.looking) {
      this.orbitYaw += this.yv;
      this.orbitPitch = clamp(this.orbitPitch + this.pv, -1.25, 1.35);
      const k = Math.exp(-dt * 3.2);
      this.yv *= k;
      this.pv *= k;
    }
    this.jolt *= Math.exp(-dt * 1.9);
    this.wreck = g('crashed') > 1.5 ? this.wreck + dt : 0;
    const back = 1 - Math.exp(-this.wreck / 2.2); // the view draws back from an impact
    let fov = 50;
    const out = _v;
    if (this.mode === 'cockpit') {
      // the head is a damped mass: it sinks under load, leans back under thrust and sways with sideslip
      const tx = clamp(-g('ny') * 0.01, -0.03, 0.03),
        ty = clamp(-(g('nz') - 1) * 0.0065, -0.05, 0.03),
        tz = clamp((g('nx') - 0) * 0.03, -0.05, 0.04),
        h = this.head,
        hv = this.headV;
      for (const [a, tgt] of [
        ['x', tx],
        ['y', ty],
        ['z', tz],
      ] as const) {
        hv[a] += ((tgt - h[a]) * 160 - hv[a] * 19) * dt;
        h[a] += hv[a] * dt;
      }
      const yw = this.lookYaw,
        lean = smooth(1.2, 2.6, Math.abs(yw)) * Math.sign(yw);
      this.eye.set(
        h.x + Math.sin(yw) * 0.045 + lean * 0.1,
        1.185 + h.y + smooth(0.5, 1.2, this.lookPitch) * -0.03,
        -6.35 + h.z + (1 - Math.cos(yw)) * 0.05 - smooth(0.2, 0.9, -this.lookPitch) * 0.05,
      );
      const k = rough * 0.0026;
      this.eye.x += wobble(this.t, 1) * k;
      this.eye.y += wobble(this.t, 2) * k;
      out.copy(this.eye).applyQuaternion(ac);
      this.rel.copy(out);
      this.q
        .copy(ac)
        .multiply(_q.setFromEuler(_e.set(this.lookPitch - 0.055 + wobble(this.t, 3) * rough * 0.0012, -yw, 0, 'YXZ')));
      fov = this.cockpitFov;
    } else if (this.mode === 'wing' || this.mode === 'tail') {
      const w = this.mode === 'wing';
      out.set(w ? 6.1 : 0, w ? 0.62 : 3.35, w ? 3.6 : 10.8);
      out.x += wobble(this.t, 4) * rough * 0.004;
      out.y += wobble(this.t, 5) * rough * 0.006;
      const look = w
        ? _w
            .set(-0.6 + 6.1, 0.15, -14)
            .sub(out)
            .add(_u.set(-5.2, 0, 0))
        : _w.set(0, 0.6, -14).sub(out);
      _m.lookAt(_u.set(0, 0, 0), look, _e2.set(0, 1, 0));
      this.q.setFromRotationMatrix(_m).multiply(_q.setFromEuler(_e.set(this.lookPitch, -this.lookYaw, 0, 'YXZ')));
      this.q.premultiply(ac);
      out.applyQuaternion(ac);
      this.rel.copy(out);
      fov = clamp((w ? 62 : 66) * Math.sqrt(this.zoom), 30, 85);
    } else if (this.mode === 'runway' || this.mode === 'flyby') {
      this.fixedAge += dt;
      const dx = this.fixed[0] - px,
        dy = this.fixed[1] - py,
        dz = this.fixed[2] - pz,
        d = hyp3(dx, dy, dz);
      if (this.mode === 'runway') {
        if (this.fixedAge > 1e6 || (d > 26000 && this.fixedAge > 4)) {
          this.world.observer(px, pz, this.fixed);
          this.fixedAge = 0;
        }
      } else {
        const closing = (dx * g('vx') + dy * g('vy') + dz * g('vz')) / Math.max(1, d),
          lim = Math.max(140, V * 3.4);
        if (this.fixedAge > 1e6 || (closing < 0 && d > lim) || d > V * 9 + 900) this.placeFlyby(v);
      }
      this.fixed[1] = Math.max(this.fixed[1], this.world.ground(this.fixed[0], this.fixed[2]) + 1.7);
      this.rel.set(this.fixed[0] - px, this.fixed[1] - py, this.fixed[2] - pz);
      _m.lookAt(_u.set(0, 0, 0), _w.copy(this.rel).negate(), _e2.set(0, 1, 0));
      this.q.setFromRotationMatrix(_m);
      const dist = this.rel.length();
      fov = clamp((2 * Math.atan(((this.mode === 'runway' ? 17 : 15) * this.zoom) / Math.max(8, dist))) / DEG, 2.2, 62); // the operator's hands
      const hand = clamp(fov / 60, 0.06, 1) * 0.0022 * this.shake,
        near = sat(1 - dist / 320) * sat(V / 200) * 0.006 * this.shake * (0.4 + ab);
      this.q.multiply(
        _q.setFromEuler(
          _e.set(
            (Math.sin(this.t * 0.9) + Math.sin(this.t * 2.3) * 0.5) * hand + wobble(this.t, 6) * near,
            (Math.sin(this.t * 0.7 + 2) + Math.sin(this.t * 1.9) * 0.5) * hand + wobble(this.t, 7) * near,
            0,
          ),
        ),
      );
    } else {
      // --- spring-mounted outside cameras
      const [, by, bz, roll, pitchK, base] =
        this.mode === 'close'
          ? [0, 2.3, 14.5, 0.72, 0.9, 54]
          : this.mode === 'far'
            ? [0, 7.5, 46, 0.1, 0.55, 42]
            : this.mode === 'orbit'
              ? [0, 2.0, 24, 0, 0, 46]
              : [0, 3.9, 22, 0.32, 0.78, 50];
      // reference frame: heading and part of pitch and roll of the aircraft; near vertical it follows the airframe fully
      const f = _w.set(0, 0, -1).applyQuaternion(ac),
        steep = smooth(0.8, 0.97, Math.abs(f.y)),
        up = _u
          .set(0, 1, 0)
          .applyQuaternion(ac)
          .lerp(_e2.set(0, 1, 0), (1 - roll) * (1 - steep) * (up0(ac) > 0 || roll < 0.2 ? 1 : 0.35));
      if (up.lengthSq() < 0.02) up.set(0, 1, 0).applyQuaternion(ac);
      const dir = _e3.set(f.x, f.y * pitchK, f.z).normalize();
      if (this.mode === 'orbit') {
        dir.set(f.x, 0, f.z);
        // straight up or down the nose has no heading: that of the belly on the way up, of the back on the way down
        if (dir.lengthSq() < 0.05) {
          _e2.set(0, f.y > 0 ? -1 : 1, 0).applyQuaternion(ac);
          dir.set(_e2.x, 0, _e2.z);
        }
        dir.normalize();
        up.set(0, 1, 0);
      }
      _m.lookAt(_o, dir, up);
      const tq = _q.setFromRotationMatrix(_m),
        rate = this.mode === 'close' ? 6.5 : this.mode === 'far' ? 2.6 : this.mode === 'orbit' ? 1.6 : 4.2;
      if (!this.primed) this.frame.copy(tq);
      else this.frame.slerp(tq, 1 - Math.exp(-rate * dt));
      const dist = hyp(by, bz) * this.zoom * (1 + back * (28 / bz)),
        el = Math.atan2(by, bz) + this.orbitPitch + back * 0.1,
        ce = Math.cos(el);
      const tgt = _e3.set(
        Math.sin(this.orbitYaw) * ce * dist,
        Math.sin(el) * dist,
        Math.cos(this.orbitYaw) * ce * dist,
      );
      // thrust pulls the aircraft away from the camera, drag lets it catch up, load presses it down
      if (this.mode !== 'orbit') {
        tgt.z += clamp(g('nx') - Math.sin(Math.asin(clamp(f.y, -1, 1))) * 0, -1.2, 1.2) * 2.4;
        tgt.y -= clamp((g('nz') - 1) * 0.11, -0.5, 0.9) * (this.mode === 'close' ? 0.6 : 1);
      }
      const o = this.off,
        ov = this.offV;
      if (!this.primed) {
        o.copy(tgt);
        ov.set(0, 0, 0);
        this.primed = true;
      }
      const kS = 26,
        kD = 10.4;
      for (const a of ['x', 'y', 'z'] as const) {
        ov[a] += ((tgt[a] - o[a]) * kS - ov[a] * kD) * dt;
        o[a] += ov[a] * dt;
      }
      out.copy(o).applyQuaternion(this.frame);
      const k = rough * 0.02 + ab * 0.006;
      out.x += wobble(this.t, 8) * k;
      out.y += wobble(this.t, 9) * k;
      this.avoid(out, px, py, pz);
      this.rel.copy(out);
      const aim = _e3
        .set(0, this.mode === 'far' ? 1.2 : 0.9, this.mode === 'orbit' ? 0 : -6 * Math.cos(this.orbitYaw))
        .applyQuaternion(this.frame);
      aim.sub(out);
      _m.lookAt(_o, aim, _e2.set(0, 1, 0).applyQuaternion(this.frame));
      this.q.setFromRotationMatrix(_m);
      fov = base + sat(V / 700) * 7;
    }
    if (this.blend < 1) {
      this.blend = Math.min(1, this.blend + dt / 0.9);
      const k = smooth(0, 1, this.blend);
      _e3.copy(this.from).lerp(this.rel, k);
      this.rel.copy(_e3);
      this.q.slerp(this.fromQ, 1 - k);
      fov = lerp(this.fromFov, fov, k);
    }
    if (this.jolt > 0.004) {
      const k = this.jolt * this.shake * 0.016;
      this.q.multiply(
        _q.setFromEuler(_e.set(wobble(this.t, 10) * k, wobble(this.t, 11) * k * 0.7, wobble(this.t, 12) * k * 0.8)),
      );
    }
    this.fov = fov;
    this.pos[0] = px + this.rel.x;
    this.pos[1] = py + this.rel.y;
    this.pos[2] = pz + this.rel.z;
  }
  /** Keep the line of sight clear of ground and buildings by shortening the arm. */
  private avoid(o: THREE.Vector3, px: number, py: number, pz: number) {
    let k = 1;
    for (let i = 3; i <= 8; i++) {
      const s = i / 8;
      if (this.world.blocked(px + o.x * s, py + o.y * s, pz + o.z * s)) {
        k = (i - 1) / 8;
        break;
      }
    }
    if (k < 1) o.multiplyScalar(Math.max(0.36, k));
    const h = this.world.ground(px + o.x, pz + o.z) + 1.1;
    if (py + o.y < h) o.y = h - py;
  }
  private placeFlyby(v: Snapshot) {
    const g = (c: keyof typeof CH) => v[CH[c]],
      V = Math.max(30, g('tas')),
      s = Math.max(60, V * 2.6),
      vx = g('vx'),
      vy = g('vy'),
      vz = g('vz'),
      sp = Math.max(1, hyp3(vx, vy, vz)),
      hl = hyp(vx, vz) || 1;
    this.side = -this.side;
    const w = 16 + V * 0.09,
      rx = -vz / hl,
      rz = vx / hl;
    this.fixed[0] = g('x') + (vx / sp) * s + rx * w * this.side;
    this.fixed[1] = g('y') + (vy / sp) * s - 6 - V * 0.012;
    this.fixed[2] = g('z') + (vz / sp) * s + rz * w * this.side;
    this.fixed[1] = Math.max(this.fixed[1], this.world.ground(this.fixed[0], this.fixed[2]) + 2.2);
    this.fixedAge = 0;
  }
}
const _o = new THREE.Vector3(),
  _e2 = new THREE.Vector3(),
  _e3 = new THREE.Vector3();
const up0 = (q: THREE.Quaternion) => 1 - 2 * (q.x * q.x + q.z * q.z);
