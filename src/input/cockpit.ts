import * as THREE from 'three/webgpu';
import type { Session } from '../app/session';
import { hyp } from '../core/math';

const _p = new THREE.Vector3(),
  _d = new THREE.Vector3(),
  _c = new THREE.Vector3(),
  _r = new THREE.Vector3(),
  _u = new THREE.Vector3(),
  _m = new THREE.Matrix4();
/** Lets a tap work the switches, knobs, keys, displays and gear handle of the 3D cockpit. */
export class CockpitTouch {
  onSwitch?: (id: string, on: boolean) => void;
  onGear?: () => void;
  onHud?: () => void;
  constructor(private readonly s: Session) {}
  /** Try a tap at a screen position in CSS pixels. Returns the control that moved. */
  tap(x: number, y: number, W: number, H: number): string | null {
    const { s } = this,
      C = s.ac.man.cockpit as unknown as {
        controls: { id: string; kind: string; p: number[]; n: number[] }[];
        displays: Record<string, { c: number[]; r: number[]; u: number[]; w: number; h: number }>;
      },
      cam = s.e.camera,
      root = s.ac.root.matrix;
    if (!s.rig.inside) return null;
    let best: { id: string; kind: string } | null = null,
      bd = 27;
    for (const c of C.controls) {
      _p.set(c.p[0], c.p[1], c.p[2]).applyMatrix4(root);
      _d.copy(_p).sub(cam.position);
      if (_d.dot(_u.set(0, 0, -1).applyQuaternion(cam.quaternion)) < 0.05) continue;
      _p.project(cam);
      const px = (_p.x * 0.5 + 0.5) * W,
        py = (0.5 - _p.y * 0.5) * H,
        d = hyp(px - x, py - y);
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    // displays: intersect the finger's ray with each screen
    _d.set((x / W) * 2 - 1, 1 - (y / H) * 2, 0.5)
      .unproject(cam)
      .sub(cam.position)
      .normalize();
    _m.copy(root).invert();
    const o = _p.copy(cam.position).applyMatrix4(_m),
      dir = _d.transformDirection(_m);
    let hit = '',
      hd = 0.024; // the keys of a display's frame work like the screen next to them
    for (const [k, q] of Object.entries(C.displays)) {
      _c.fromArray(q.c);
      _r.fromArray(q.r);
      _u.fromArray(q.u);
      const n = _r.clone().cross(_u),
        t = _c.clone().sub(o).dot(n) / dir.dot(n);
      if (!(t > 0)) continue;
      const w = o.clone().addScaledVector(dir, t).sub(_c),
        out = hyp(Math.max(Math.abs(w.dot(_r)) - q.w / 2, 0), Math.max(Math.abs(w.dot(_u)) - q.h / 2, 0));
      if (out < hd) {
        hd = out;
        hit = k + (w.dot(_u) > 0 ? '+' : '-');
      }
    }
    if (hit && (!best || bd > 14)) return this.display(hit);
    return best ? this.operate(best.id, best.kind) : null;
  }
  private display(h: string) {
    const D = this.s.displays,
      up = h.endsWith('+'),
      k = h.slice(0, -1);
    if (k === 'pmfd') D.zoom(up ? 1 : -1);
    else if (k === 'smfd_l') D.cycle(0);
    else if (k === 'smfd_r') D.cycle(1);
    else if (k === 'smfd_c') D.cycle(2);
    else return null;
    return k;
  }
  private operate(id: string, kind: string): string | null {
    const { s } = this,
      sys = s.sim.ac.sys,
      sw = sys.sw as unknown as Record<string, boolean | number>,
      ap = s.sim.ap,
      ac = s.sim.ac;
    if (s.replay.playing) return null;
    if (kind === 'lever') {
      this.onGear?.();
      return id;
    }
    if (kind === 'knob') {
      const v = (sw[id] as number) + 0.25;
      sw[id] = v > 1.01 ? 0 : Math.min(1, v);
      return id;
    }
    if (kind === 'toggle') {
      sw[id] = !sw[id];
      this.onSwitch?.(id, !!sw[id]);
      return id;
    }
    s.pose.press[id] = 1;
    switch (id) {
      case 'ap':
      case 'icp_att':
        if (ap.on) ap.off(ac);
        else ap.engage(ac);
        break;
      case 'icp_alt':
        if (ap.on || ap.engage(ac)) ap.toggleAlt(ac);
        break;
      case 'icp_hdg':
        if (ap.on || ap.engage(ac)) ap.toggleHdg(ac);
        break;
      case 'icp_wpp':
        s.data.step(-1);
        break;
      case 'icp_wpn':
        s.data.step(1);
        break;
      case 'icp_map':
        s.displays.zoom(s.displays.range >= 5 ? -5 : 1);
        break;
      case 'icp_dcl':
        s.hud.declutter = (s.hud.declutter + 1) % 3;
        break;
      case 'icp_hud':
        this.onHud?.();
        break;
      case 'icp_cat':
        s.data.acknowledge();
        break;
    }
    return id;
  }
}
