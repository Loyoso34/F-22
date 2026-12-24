import * as THREE from 'three/webgpu';
import { DEG, RAD, clamp, wrap360, wrapPi, hyp } from '../core/math';
import { CH } from '../sim/snapshot';
import type { Snapshot } from '../sim/snapshot';
import { LAYER } from '../render/shadows';
import type { FlightData } from './data';
import { group, mmss, pad } from './data';
import { CHAR_W, HudMaterial, VectorBatch } from './vector';

/** Tangent of one degree: HUD coordinates below are written in degrees. */
const D = Math.tan(DEG);
/** Approach reference angle of attack, degrees. */
const ON_SPEED = 11.5;

/** Head-up display: conformal through the combiner glass in the cockpit, or a compact screen overlay outside. */
export class Hud {
  readonly batch = new VectorBatch(1400);
  readonly mat = new HudMaterial();
  readonly mesh: THREE.Mesh;
  /** 0 full, 1 reduced, 2 minimum */
  declutter = 0;
  /** true: conformal symbology; false: overlay for outside views */
  conformal = true;
  brightness = 1;
  private blink = 0;
  private readonly m = new THREE.Matrix4();
  private readonly r = new THREE.Matrix4();
  private readonly qa = new THREE.Quaternion();
  constructor() {
    this.mesh = new THREE.Mesh(this.batch.geometry, this.mat.material);
    this.mesh.frustumCulled = false;
    this.mesh.layers.set(LAYER.MAIN);
    this.mesh.renderOrder = 10;
    this.mesh.name = 'hud';
  }

  /** `eye` is the camera position in the aircraft frame, needed to clip symbology to the glass. */
  update(
    v: Snapshot,
    f: FlightData,
    cam: THREE.PerspectiveCamera,
    outH: number,
    eye: THREE.Vector3 | null,
    dt: number,
    night: number,
  ) {
    this.blink = (this.blink + dt) % 1;
    const b = this.batch.begin(),
      lit = v[CH.ess] > 0.5;
    const M = this.mat;
    M.flat.value = this.conformal ? 0 : 1;
    M.confine.value = this.conformal ? 1 : 0;
    M.aspect.value = cam.aspect;
    if (this.conformal) {
      this.qa.set(v[CH.qx], v[CH.qy], v[CH.qz], v[CH.qw]);
      this.r.makeRotationFromQuaternion(this.qa);
      this.m.copy(cam.matrixWorldInverse).setPosition(0, 0, 0).multiply(this.r);
      (M.clip.value as THREE.Matrix4).multiplyMatrices(cam.projectionMatrix, this.m);
      M.pixel.value = (2 * Math.tan((cam.fov * DEG) / 2)) / outH;
      if (eye) (M.center.value as THREE.Vector3).set(0 - eye.x, 1.121 - eye.y, -7.006 - eye.z);
      M.gain.value = this.brightness * (1.15 - 0.62 * night);
      M.bold.value = 0.7;
      if (lit) this.symbols(b, f, v);
    } else {
      M.pixel.value = 2 / outH;
      M.gain.value = 1;
      M.bold.value = 0.55;
      this.flat(b, f, v, cam.aspect, night);
    }
    b.end();
    this.mesh.visible = b.n > 0;
  }

  private symbols(b: VectorBatch, f: FlightData, v: Snapshot) {
    const w = 0.1,
      XL = -13.3,
      XR = 13.3,
      G = () => b.color(0.1, 1.0, 0.34),
      wow = v[CH.wow] !== 0,
      dn = v[CH.gearCmd] > 0.5;
    G();
    b.frame(0, 0, 0, D);
    // --- waterline
    b.path([-1.15, 0, -0.55, 0, -0.28, -0.42, 0, 0, 0.28, -0.42, 0.55, 0, 1.15, 0], w);
    // --- flight path marker
    const flying = f.gs > 45;
    let fx = 0,
      fy = -2,
      lim = false;
    if (flying) {
      fx = f.vb[0] / Math.max(0.05, -f.vb[2]) / D;
      fy = f.vb[1] / Math.max(0.05, -f.vb[2]) / D;
      const cx = clamp(fx, -9.5, 9.5),
        cy = clamp(fy, -10.6, 2.2);
      lim = cx !== fx || cy !== fy || f.vb[2] > -1;
      fx = cx;
      fy = cy;
      b.circle(fx, fy, 0.5, w, 16)
        .line(fx - 1.35, fy, fx - 0.5, fy, w)
        .line(fx + 0.5, fy, fx + 1.35, fy, w)
        .line(fx, fy + 0.5, fx, fy + 1.05, w);
      if (lim) b.line(fx - 0.6, fy - 0.6, fx + 0.6, fy + 0.6, w).line(fx - 0.6, fy + 0.6, fx + 0.6, fy - 0.6, w);
      // energy caret: acceleration along the flight path, one degree per 0.1 g
      const acc = clamp((v[CH.nx] - Math.sin(f.pitch)) * 6, -3, 3);
      if (this.declutter < 2 && !wow)
        b.path([fx - 2.1, fy + acc + 0.28, fx - 1.65, fy + acc, fx - 2.1, fy + acc - 0.28], w);
    }
    // --- pitch ladder, drawn in the horizon's frame and centred on the flight path
    const up = hyp(f.ub[0], f.ub[1]),
      a = up > 0.02 ? Math.atan2(f.ub[0], f.ub[1]) : 0,
      th = f.pitch * RAD,
      ca = Math.cos(a),
      sa = Math.sin(a),
      lx = flying ? fx * ca - fy * sa : 0,
      low = dn || v[CH.airbrake] > 0.1;
    b.frame(0, 0, -a, D);
    if (this.declutter < 2 || Math.abs(f.pitch) < 12 * DEG)
      for (let e = Math.ceil((th - 16) / 5) * 5; e <= th + 9; e += 5) {
        // rungs that would cross the heading scale or the gear and speed brake captions are left out
        if (e < -90 || e > 90) continue;
        const y = Math.tan((e - th) * DEG) / D;
        if (e === 0) {
          b.line(lx - 6.6, y, lx - 1.65, y, w * 1.1).line(lx + 1.65, y, lx + 6.6, y, w * 1.1);
          continue;
        }
        if (y * ca > 0.9 || (low && y * ca < -10.3)) continue;
        if (this.declutter === 2 && Math.abs(e) > 10) continue;
        const t = -Math.sign(e) * 0.42,
          s = [-1, 1];
        for (const k of s) {
          const x0 = lx + k * 1.7,
            x1 = lx + k * 4.3,
            sl = e < 0 ? Math.tan(e * 0.5 * DEG) * 2.6 : 0;
          if (e > 0) b.line(x0, y, x1, y, w);
          else b.dash(x0, y, x1, y + sl * -1 * 0.55, w, 5);
          b.line(x1, y + (e < 0 ? sl * -0.55 : 0), x1, y + (e < 0 ? sl * -0.55 : 0) + t, w);
          b.text(String(Math.abs(e)), x1 + k * 1.05, y + (e < 0 ? sl * -0.55 : 0) + t * 0.6, 0.78, 0);
        }
      }
    // glide path reference with the gear down
    if (dn && flying) {
      const y = Math.tan((-3 - th) * DEG) / D;
      b.dash(lx - 5.2, y, lx - 1.7, y, w, 6).dash(lx + 1.7, y, lx + 5.2, y, w, 6);
    }
    // --- bank scale
    if (this.declutter < 1) {
      b.frame(0, -4.2 * D, 0, D);
      for (const q of dn || v[CH.airbrake] > 0.1
        ? [-30, -20, -10, 0, 10, 20, 30]
        : [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) {
        const t = (180 - q) * DEG,
          r0 = 6.9,
          r1 = q % 30 === 0 ? 7.6 : 7.25;
        b.line(Math.sin(t) * r0, Math.cos(t) * r0, Math.sin(t) * r1, Math.cos(t) * r1, w);
      }
      const ph = clamp(f.roll * RAD, -65, 65),
        t = (180 + ph) * DEG,
        sx = Math.sin(t),
        cy = Math.cos(t);
      b.path(
        [
          sx * 6.8,
          cy * 6.8,
          sx * 6.25 + cy * 0.32,
          cy * 6.25 - sx * 0.32,
          sx * 6.25 - cy * 0.32,
          cy * 6.25 + sx * 0.32,
        ],
        w,
        true,
      );
    }
    // --- heading scale
    b.frame(0, 0, 0, D);
    {
      const y = 2.75,
        k = 0.24;
      for (let h = Math.ceil((f.hdg - 27) / 5) * 5; h <= f.hdg + 27; h += 5) {
        const x = (h - f.hdg) * k;
        if (Math.abs(x) > 6.4) continue;
        b.line(x, y, x, y + (h % 10 === 0 ? 0.42 : 0.24), w);
        if (h % 10 === 0) b.text(pad(wrap360(h) / 10, 2), x, y + 0.98, 0.76);
      }
      b.path([-0.3, y - 0.45, 0, y - 0.08, 0.3, y - 0.45], w);
      b.text(pad(wrap360(Math.round(f.hdg)) || 360, 3), 0, y - 1.42, 1.0);
      if (f.route[f.leg]) {
        const x = clamp(wrapPi((f.wpBrg - f.hdg) * DEG) * RAD * k, -6.4, 6.4);
        b.path([x - 0.32, y - 0.42, x, y - 0.06, x + 0.32, y - 0.42, x, y - 0.78], w, true);
      }
    }
    // --- airspeed and altitude dials
    const dial = (x: number, y: number, r: number, frac: number, s: string, h: number) => {
      for (let i = 0; i < 10; i++) {
        const t = i * 36 * DEG;
        b.line(
          x + Math.sin(t) * r,
          y + Math.cos(t) * r,
          x + Math.sin(t) * (r + 0.13),
          y + Math.cos(t) * (r + 0.13),
          0.13,
        );
      }
      const t = frac * 2 * Math.PI;
      b.line(
        x + Math.sin(t) * (r - 0.12),
        y + Math.cos(t) * (r - 0.12),
        x + Math.sin(t) * (r + 0.55),
        y + Math.cos(t) * (r + 0.55),
        w * 1.9,
      );
      b.text(s, x, y, h);
    };
    dial(-10.6, -2.5, 2.2, (f.ias / 100) % 1, String(Math.round(f.ias)), 1.35);
    {
      const s = group(Math.round(f.alt / 10) * 10);
      dial(10.2, -2.5, 2.6, (f.alt / 1000) % 1, s, s.length > 5 ? 0.92 : 1.1);
    }
    if (this.declutter < 2) {
      const L = (i: number) => -6.2 - i * 1.28,
        at = XL + 1.25;
      b.text('M', XL, L(0), 0.86, -1).text(f.mach.toFixed(2), at, L(0), 0.94, -1);
      b.text('G', XL, L(1), 0.86, -1).text(f.g.toFixed(1), at, L(1), 0.94, -1);
      if (flying) b.text('A', XL, L(2), 0.86, -1).text(f.aoa.toFixed(1), at, L(2), 0.94, -1);
      b.text(
        (Math.abs(f.vs) < 5 ? '' : f.vs > 0 ? '+' : '-') +
          String(Math.round(Math.min(99990, Math.abs(f.vs)) / 10) * 10),
        XR,
        L(0),
        0.9,
        1,
      );
      if (f.ralt < 5000)
        b.text('R ' + group(Math.round(f.ralt / (f.ralt < 200 ? 1 : 10)) * (f.ralt < 200 ? 1 : 10)), XR, L(1), 0.9, 1);
      const ab = Math.max(v[CH.abL], v[CH.abR]) > 0.05;
      b.text(f.power, XL, -10.15, 0.92, -1);
      if (ab) b.rect(XL - 0.2, -10.82, XL + f.power.length * 0.92 * CHAR_W + 0.12, -9.48, w);
      b.text('F ' + (f.fuel / 1000).toFixed(1), XL, -11.5, 0.9, -1);
      // on an approach the runway replaces the waypoint
      const ils = f.app && dn && !wow ? f.app : null,
        wp = f.route[f.leg];
      if (ils)
        b.text('ILS ' + ils.name, XR, -8.95, 0.78, 1)
          .text((ils.dist / 1852).toFixed(1) + ' NM', XR, -10.15, 0.9, 1)
          .text(mmss(ils.dist / Math.max(20, f.gs * 0.514444)), XR, -11.5, 0.9, 1);
      else if (wp)
        b.text(wp.name.toUpperCase(), XR, -8.95, Math.min(0.78, 7.7 / wp.name.length), 1)
          .text(f.wpDist.toFixed(f.wpDist < 100 ? 1 : 0) + ' NM', XR, -10.15, 0.9, 1)
          .text(mmss(f.wpTtg), XR, -11.5, 0.9, 1);
      if (dn || v[CH.legN] > 0.02) {
        const ok = v[CH.legN] > 0.99 && v[CH.legL] > 0.99 && v[CH.legR] > 0.99;
        if (ok || this.blink < 0.5) b.text(ok ? 'GEAR DN' : 'GEAR', -5.9, -11.5, 0.78, 0);
      }
      if (v[CH.airbrake] > 0.1) b.text('SPD BRK', 5.9, -11.5, 0.78, 0);
      if (f.ap.on) b.text('AP' + (f.ap.alt ? ' ALT' : '') + (f.ap.hdg ? ' HDG' : ''), -10.6, 0.95, 0.74, 0);
    }
    // --- landing aids: angle of attack bracket and runway guidance
    if (dn && flying && !wow) {
      const o = clamp((f.aoa - ON_SPEED) * 0.42, -2.4, 2.4),
        x = fx - 1.85,
        y = fy + o;
      b.path([x + 0.35, y + 0.95, x, y + 0.95, x, y - 0.95, x + 0.35, y - 0.95], w).line(x, y, x + 0.35, y, w);
    }
    if (f.app && !wow) this.landing(b, f, fx, fy, w, dn);
    // --- alerts
    const al = f.alerts.find((x) => x.sev === 'W');
    if (al && (this.blink * 4) % 1 < 0.62) {
      b.color(0.1, 1, 0.34);
      if (al.id === 'pullup') b.line(-3.4, -4.2, 3.4, 1.2, 0.2).line(-3.4, 1.2, 3.4, -4.2, 0.2);
      b.text(al.text, 0, -7.7, 1.05);
      const W = al.text.length * 1.05 * CHAR_W * 0.5 + 0.35;
      b.rect(-W, -8.55, W, -6.85, 0.1);
    } else if (f.master === 'C') {
      const c = f.alerts.find((x) => x.sev === 'C')!;
      b.text(c.text, 0, -7.7, 0.9);
    }
  }
  /** Conformal runway outline with localiser and glide path needles. */
  private landing(b: VectorBatch, f: FlightData, fx: number, fy: number, w: number, dn: boolean) {
    const ap = f.app!,
      r = ap.rwy,
      t = ap.hdg * DEG,
      ux = Math.sin(t),
      uz = -Math.cos(t),
      q = f.q,
      P = (al: number, ac: number) => {
        const x = ap.thr[0] + ux * al - uz * ac - f.pos[0],
          y = ap.thr[1] - f.pos[1] - 1.0,
          z = ap.thr[2] + uz * al + ux * ac - f.pos[2];
        const X = -q[0],
          Y = -q[1],
          Z = -q[2],
          W = q[3],
          tx = 2 * (Y * z - Z * y),
          ty = 2 * (Z * x - X * z),
          tz = 2 * (X * y - Y * x),
          bx = x + W * tx + Y * tz - Z * ty,
          by = y + W * ty + Z * tx - X * tz,
          bz = z + W * tz + X * ty - Y * tx;
        return bz < -5 ? [bx / -bz / D, by / -bz / D] : null;
      };
    const c = [P(0, -r.wid / 2), P(0, r.wid / 2), P(r.len, r.wid / 2), P(r.len, -r.wid / 2)];
    if (c.every(Boolean) && ap.dist > 150) {
      const k = c as number[][];
      b.path(k.flat(), w * 0.9, true);
    }
    if (!dn) return;
    const lx = clamp(-ap.loc / 2.5, -1, 1) * 2.4,
      gy = clamp(-ap.gs / 0.7, -1, 1) * 2.4;
    b.line(fx + lx, fy - 1.5, fx + lx, fy + 1.5, w).line(fx - 1.5, fy + gy, fx + 1.5, fy + gy, w);
    for (const s of [-1, -0.5, 0.5, 1]) {
      b.circle(fx + s * 2.4, fy, 0.09, w, 6).circle(fx, fy + s * 2.4, 0.09, w, 6);
    }
  }

  /** Screen overlay for outside views; units are half screen heights. */
  private flat(b: VectorBatch, f: FlightData, v: Snapshot, aspect: number, night: number) {
    const w = 0.0045,
      T = () => b.color(0.93, 0.97, 1, 0.94),
      X = Math.min(0.66, aspect * 0.34);
    T();
    b.reset();
    if (this.declutter === 2) return;
    // street lamps are as large and as bright as the letters: a soft shade parts the writing from a city at night
    const dark = 0.04 + 0.48 * night * night;
    b.shade(0, 0.83, 0.52, 0.17, dark)
      .shade(-X - 0.1, -0.05, 0.3, 0.2, dark)
      .shade(X + 0.16, -0.05, 0.3, 0.2, dark);
    if (this.declutter < 1) b.shade(0, -0.78, 0.66, 0.1, dark);
    // heading
    {
      const y = 0.86,
        k = 0.0125;
      for (let h = Math.ceil((f.hdg - 32) / 5) * 5; h <= f.hdg + 32; h += 5) {
        const x = (h - f.hdg) * k,
          fade = clamp((0.4 - Math.abs(x)) * 9, 0, 1);
        b.color(0.93, 0.97, 1, 0.9 * fade);
        b.line(x, y, x, y + (h % 10 === 0 ? 0.028 : 0.016), w);
        if (h % 30 === 0) {
          const q = wrap360(h),
            s = q === 0 ? 'N' : q === 90 ? 'E' : q === 180 ? 'S' : q === 270 ? 'W' : pad(q / 10, 2);
          b.text(s, x, y + 0.055, 0.034);
        }
      }
      T();
      b.tri(0, y - 0.006, 0.024, 0).text(pad(wrap360(Math.round(f.hdg)) || 360, 3), 0, y - 0.066, 0.042);
      if (f.route[f.leg]) {
        const x = clamp(wrapPi((f.wpBrg - f.hdg) * DEG) * RAD * k, -0.4, 0.4);
        b.color(0.45, 0.9, 1, 0.95).tri(x, y + 0.002, 0.022, 2);
        T();
      }
    }
    // speed and altitude
    b.text(String(Math.round(f.ias)), -X, 0.02, 0.066, 1)
      .color(0.93, 0.97, 1, 0.62)
      .text('KT', -X + 0.022, 0.006, 0.026, -1);
    T();
    b.text('M ' + f.mach.toFixed(2), -X, -0.082, 0.034, 1);
    b.text(f.g.toFixed(1) + ' G', -X, -0.146, 0.034, 1);
    b.text(group(Math.round(f.alt / 10) * 10), X + 0.27, 0.02, 0.066, 1)
      .color(0.93, 0.97, 1, 0.62)
      .text('FT', X + 0.292, 0.006, 0.026, -1);
    T();
    b.text(
      (Math.abs(f.vs) < 25 ? '' : f.vs > 0 ? '+' : '-') + group(Math.round(Math.abs(f.vs) / 50) * 50),
      X + 0.27,
      -0.082,
      0.034,
      1,
    );
    if (f.ralt < 5000) b.text('R ' + group(f.ralt), X + 0.27, -0.146, 0.034, 1);
    if (this.declutter < 1) {
      // attitude at a glance: horizon bar around a fixed reference
      b.frame(0, -0.78, 0, 1).path([-0.05, 0, -0.018, 0, 0, -0.016, 0.018, 0, 0.05, 0], w);
      const y = clamp((f.gamma - 0) * -0.18, -0.05, 0.05);
      b.frame(0, -0.78, f.roll, 1).line(-0.15, y, -0.065, y, w).line(0.065, y, 0.15, y, w);
      b.reset();
      b.color(0.93, 0.97, 1, 0.8)
        .text(f.power, -0.24, -0.78, 0.034, 1)
        .text((f.fuel / 1000).toFixed(1) + ' KLB', 0.24, -0.78, 0.034, -1);
      if (v[CH.legN] > 0.02 || v[CH.gearCmd] > 0.5) {
        const ok = v[CH.legN] > 0.99 && v[CH.legL] > 0.99 && v[CH.legR] > 0.99;
        if (ok) b.color(0.45, 1, 0.62, 0.95);
        else b.color(1, 0.75, 0.25, this.blink < 0.5 ? 1 : 0.35);
        b.text('GEAR', 0, -0.885, 0.028);
      }
      if (f.route[f.leg])
        b.color(0.45, 0.9, 1, 0.9).text(
          f.route[f.leg].name.toUpperCase().slice(0, 14) + '  ' + f.wpDist.toFixed(1) + ' NM  ' + mmss(f.wpTtg),
          0,
          0.73,
          0.03,
        );
    }
    const al = f.alerts.find((x) => x.sev === 'W') ?? f.alerts.find((x) => x.sev === 'C');
    if (al && (al.sev === 'C' || (this.blink * 4) % 1 < 0.62)) {
      if (al.sev === 'W') b.color(1, 0.22, 0.14);
      else b.color(1, 0.76, 0.2);
      b.text(al.text, 0, 0.42, 0.06);
    }
  }
}
