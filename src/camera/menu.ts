import * as THREE from 'three/webgpu';
import { lerp, smooth } from '../core/math';
import { CH } from '../sim/snapshot';
import type { Snapshot } from '../sim/snapshot';
import type { CameraRig } from './rig';

type P = readonly [number, number, number];
/** Viewpoint of the loading picture. */
export const HERO: { at: P; to: P; fov: number } = { at: [-13.2, -0.78, -25.8], to: [3.0, 0.62, -1.8], fov: 21 };
interface Shot {
  sec: number;
  a: P;
  b: P;
  ta: P;
  tb: P;
  fa: number;
  fb: number;
  /** exposure relative to the meter */
  ev: number;
}
/**
 * Slow moves around the parked aircraft, in its own axes (x right, y up, z aft, metres), through long lenses.
 * The aircraft stays right of centre because the menu occupies the left. The first shot starts exactly where the loading picture was taken.
 */
const SHOTS: Shot[] = [
  // against the evening sun: tail fins, water, skyline and the hangar by the sea
  { sec: 19, a: HERO.at, b: [-15.6, -0.62, -23.6], ta: HERO.to, tb: [1.7, 0.55, -1.2], fa: HERO.fov, fb: 20, ev: 1.9 },
  // nose on, with the open hangar glowing behind
  {
    sec: 15,
    a: [5.4, -0.95, -31.5],
    b: [3.0, -0.9, -29.5],
    ta: [3.4, 0.35, 4],
    tb: [3.6, 0.4, 4],
    fa: 19,
    fb: 18,
    ev: 1.25,
  },
  // from the water side, sun behind the camera
  {
    sec: 16,
    a: [21, 0.7, 20.5],
    b: [23.8, 1.1, 16.2],
    ta: [-3.4, 0.55, 0.4],
    tb: [-3.0, 0.5, 0.2],
    fa: 21,
    fb: 20,
    ev: 1.1,
  },
  // canopy close by
  {
    sec: 14,
    a: [-7.4, 0.95, -14.6],
    b: [-6.6, 1.2, -14.9],
    ta: [1.2, 1.0, -5.7],
    tb: [1.15, 1.0, -5.6],
    fa: 16,
    fb: 15,
    ev: 1.6,
  },
];
const FADE = 0.75;
const _q = new THREE.Quaternion(),
  _p = new THREE.Vector3(),
  _t = new THREE.Vector3(),
  _m = new THREE.Matrix4(),
  _u = new THREE.Vector3(0, 1, 0);

/** Menu camera: dollies through a loop of shots and dips to black between them. */
export class MenuCamera {
  private i = 0;
  private t = 0;
  onFade?: (f: number) => void;
  /** exposure wanted by the running shot */
  ev = 1;
  onCut?: () => void;
  reset() {
    this.i = 0;
    this.t = 0;
  }
  readonly run = (r: CameraRig, v: Snapshot, dt: number) => {
    this.t += dt;
    let s = SHOTS[this.i];
    if (this.t > s.sec) {
      this.t = 0;
      this.i = (this.i + 1) % SHOTS.length;
      s = SHOTS[this.i];
      this.onCut?.();
    }
    const k = this.t / s.sec,
      e = lerp(k, smooth(0, 1, k), 0.5),
      L = (a: P, b: P, o: THREE.Vector3) => o.set(lerp(a[0], b[0], e), lerp(a[1], b[1], e), lerp(a[2], b[2], e));
    _q.set(v[CH.qx], v[CH.qy], v[CH.qz], v[CH.qw]);
    L(s.a, s.b, _p).applyQuaternion(_q);
    L(s.ta, s.tb, _t).applyQuaternion(_q);
    const w = this.i * 7 + this.t;
    _p.y += Math.sin(w * 0.8) * 0.006;
    _t.y += Math.sin(w * 0.57 + 1) * 0.01;
    _t.x += Math.sin(w * 0.43) * 0.012;
    _m.lookAt(_p, _t, _u);
    r.q.setFromRotationMatrix(_m);
    r.fov = lerp(s.fa, s.fb, e);
    r.pos[0] = v[CH.x] + _p.x;
    r.pos[1] = v[CH.y] + _p.y;
    r.pos[2] = v[CH.z] + _p.z;
    this.ev = s.ev;
    this.onFade?.(smooth(0, FADE, this.t) * smooth(0, FADE, s.sec - this.t));
  };
}
