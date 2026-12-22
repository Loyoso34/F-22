import * as THREE from 'three/webgpu';
import { lerp, smooth } from '../core/math';
import { CH } from '../sim/snapshot';
import type { Snapshot } from '../sim/snapshot';
import type { CameraRig } from './rig';

type P = readonly [number, number, number];
interface Shot { sec: number; a: P; b: P; ta: P; tb: P; fa: number; fb: number; }
/** Slow moves around the parked aircraft, in its own axes (x right, y up, z aft, metres). The left third stays clear for the menu. */
const SHOTS: Shot[] = [
  { sec: 17, a: [-9.5, -0.62, -15.8], b: [-7.2, -0.30, -17.4], ta: [-3.1, 0.35, -2], tb: [-3.0, 0.42, -2.4], fa: 38, fb: 36 },
  { sec: 15, a: [11.8, 0.35, 13.2], b: [13.4, 0.75, 10.4], ta: [1.2, 0.5, 1.5], tb: [1.5, 0.5, 0.6], fa: 40, fb: 39 },
  { sec: 14, a: [-3.4, 1.05, -11.6], b: [-2.7, 1.25, -11.3], ta: [-0.9, 0.95, -6.2], tb: [-0.85, 0.95, -6.1], fa: 27, fb: 25 },
  { sec: 16, a: [-17.5, 2.6, 7.5], b: [-15.8, 3.3, 11.2], ta: [1.4, 0.1, -1.5], tb: [1.0, 0.1, -0.5], fa: 36, fb: 35 },
];
const FADE = 0.75;
const _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _t = new THREE.Vector3(), _m = new THREE.Matrix4(), _u = new THREE.Vector3(0, 1, 0);

/** Menu camera: dollies through a loop of shots and dips to black between them. */
export class MenuCamera {
  private i = 0; private t = 0; onFade?: (f: number) => void; onCut?: () => void;
  reset() { this.i = 0; this.t = 0; }
  readonly run = (r: CameraRig, v: Snapshot, dt: number) => {
    this.t += dt; let s = SHOTS[this.i]; if (this.t > s.sec) { this.t = 0; this.i = (this.i + 1) % SHOTS.length; s = SHOTS[this.i]; this.onCut?.(); }
    const k = this.t / s.sec, e = lerp(k, smooth(0, 1, k), 0.5), L = (a: P, b: P, o: THREE.Vector3) => o.set(lerp(a[0], b[0], e), lerp(a[1], b[1], e), lerp(a[2], b[2], e)); _q.set(v[CH.qx], v[CH.qy], v[CH.qz], v[CH.qw]);
    L(s.a, s.b, _p).applyQuaternion(_q); L(s.ta, s.tb, _t).applyQuaternion(_q); const w = this.i * 7 + this.t; _p.y += Math.sin(w * 0.8) * 0.006; _t.y += Math.sin(w * 0.57 + 1) * 0.01; _t.x += Math.sin(w * 0.43) * 0.012;
    _m.lookAt(_p, _t, _u); r.q.setFromRotationMatrix(_m); r.fov = lerp(s.fa, s.fb, e); r.pos[0] = v[CH.x] + _p.x; r.pos[1] = v[CH.y] + _p.y; r.pos[2] = v[CH.z] + _p.z;
    this.onFade?.(smooth(0, FADE, this.t) * smooth(0, FADE, s.sec - this.t));
  };
}
