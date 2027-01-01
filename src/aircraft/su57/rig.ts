import { DEG, clamp, lerp, sat, smooth } from '../../core/math';
import { GEAR57 } from '../../sim/su57/config';
import { CH } from '../../sim/snapshot';
import type { Snapshot } from '../../sim/snapshot';
import { PartRig } from '../parts';
import type { CockpitPose } from '../parts';
import type { Manifest57 } from './manifest';

type V = readonly number[];
const sub = (a: V, b: V) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  add = (a: V, b: V, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k],
  dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross = (a: V, b: V) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len = (a: V) => Math.hypot(a[0], a[1], a[2]),
  unit = (a: V) => add([0, 0, 0], a, 1 / (len(a) || 1)),
  turn = (v: V, k: V, a: number) => {
    const c = Math.cos(a),
      s = Math.sin(a),
      x = cross(k, v),
      d = dot(k, v) * (1 - c);
    return [0, 1, 2].map((i) => v[i] * c + x[i] * s + k[i] * d);
  };
/** degrees the exhaust flaps open from the narrowest to the widest exit, and the travel of stick and throttle in the cockpit */
const FLAPS = 13.7,
  STICK = { aft: 7, side: 5.5 },
  LEVER = [19, -19];

/** Moves the parts of the Su-57: the same snapshot as for the F-22, other hinges. */
export class Rig57 extends PartRig {
  private readonly man: Manifest57;
  constructor(man: Manifest57) {
    super(man);
    this.man = man;
  }
  override update(v: Snapshot, ck: CockpitPose, dt: number) {
    const g = (c: keyof typeof CH) => v[CH[c]],
      M = this.man;
    // --- control surfaces: trailing edge down and leading edge down count positive, the fins as rudders: trailing edge left
    this.bent = Math.max(
      ...(['lef', 'flapL', 'flapR', 'ailL', 'ailR', 'rudL', 'rudR'] as const).map((c) => Math.abs(g(c))),
    );
    for (const s of ['L', 'R'] as const) {
      const R = s === 'R';
      this.about('lef_' + s, -g('lef'));
      this.about('levcon_' + s, -g(R ? 'lvcR' : 'lvcL'));
      this.about('flaperon_' + s, g(R ? 'flapR' : 'flapL'));
      this.about('aileron_' + s, g(R ? 'ailR' : 'ailL'));
      this.about('stab_' + s, g(R ? 'stabR' : 'stabL'));
      this.about('fin_' + s, R ? -g('rudR') : g('rudL'));
      // the nozzle turns as a whole in its own plane; its flaps, hinged on it, set the opening
      const noz = this.idx('nozzle_' + s).d,
        open = lerp(0, FLAPS, sat(g(R ? 'nozR' : 'nozL'))) * DEG;
      this.set(noz.id, noz.pivot, noz.axis, -g(R ? 'tvR' : 'tvL'));
      for (let k = 0; k < M.nozzle.flaps; k++) {
        const f = this.idx(`petal${k < 10 ? '0' : ''}${k}_${s}`).d;
        this.set(f.id, f.pivot, f.axis, open, 0, 0, 0, noz.id);
      }
      // --- undercarriage
      const D = M.gear.doors,
        door = smooth(0, 1, g(R ? 'doorR' : 'doorL')),
        front = smooth(0, 1, g('doorF')),
        rear = smooth(0, 1, g('doorN'));
      this.about('ng_door_' + s, front * D.ng_door * DEG);
      this.about('ng_door_r_' + s, rear * D.ng_door_r * DEG);
      for (const k of ['mg_door_l', 'mg_door_u', 'mg_door_c']) this.about(`${k}_${s}`, door * D[k] * DEG);
      this.main(s, smooth(0, 1, g(R ? 'legR' : 'legL')), g(R ? 'strutR' : 'strutL'), g(R ? 'spinR' : 'spinL'));
      const i = R ? 1 : 0;
      this.fan[i] = (this.fan[i] + g(R ? 'n1R' : 'n1L') * 37 * dt) % (Math.PI * 2);
      this.about('fan_' + s, this.fan[i]);
    }
    {
      const l = smooth(0, 1, g('legN')),
        leg = this.idx('ng_leg').d,
        ol = this.idx('ng_oleo').d,
        wh = this.idx('ng_wheel').d,
        a = ol.axis!,
        ext = (GEAR57.nose.statX - g('strutN')) * l + M.gear.ng_slide * (1 - l);
      this.set(leg.id, leg.pivot, leg.axis, (1 - l) * M.gear.ng_fold * DEG);
      // steering turns the strut about its axis, which points down
      this.set(ol.id, ol.pivot, a, g('steer') * l, a[0] * ext, a[1] * ext, a[2] * ext, leg.id);
      this.set(wh.id, wh.pivot, wh.axis, -g('spinN'), 0, 0, 0, ol.id);
      this.brace('ng_brace_u', 'ng_brace_l', M.gear.ng_brace, leg.id);
    }
    // --- hood: it rises out of its seal and runs back
    const c = g('canopy'),
      h = M.hood.slide;
    this.set(this.idx('hood').d.id, null, null, 0, 0, h[1] * smooth(0, 0.22, c), h[2] * smooth(0.14, 1, c));
    this.cockpit(g, ck);
  }
  private main(s: 'L' | 'R', l: number, strut: number, spin: number) {
    const G = this.man.gear,
      sg = s === 'R' ? 1 : -1,
      leg = this.idx('mg_leg_' + s).d,
      ol = this.idx('mg_oleo_' + s).d,
      wh = this.idx('mg_wheel_' + s).d,
      d = [G.mg_dir[0] * sg, G.mg_dir[1], G.mg_dir[2]],
      ext = ((GEAR57.main.statX - strut) / -d[1]) * l + G.mg_slide * (1 - l);
    this.set(leg.id, leg.pivot, leg.axis, (1 - l) * G.mg_fold * DEG);
    this.set(ol.id, null, null, 0, d[0] * ext, d[1] * ext, d[2] * ext, leg.id);
    // the wheel rolls about its axle, which turns on the strut on the way up
    const k = [G.mg_twist_axis[0], G.mg_twist_axis[1] * sg, G.mg_twist_axis[2] * sg],
      tw = (1 - l) * G.mg_twist * DEG;
    this.frame(
      wh.id,
      wh.pivot!,
      [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ].map((e) => turn(turn(e, [1, 0, 0], -spin), k, tw)),
      // the axle turns on the end of the strut, inboard of the wheel
      add(add(wh.pivot!, [-G.mg_offset * sg, 0, 0]), turn([G.mg_offset * sg, 0, 0], k, tw)),
      ol.id,
    );
    const mirror = (p: V) => [p[0] * sg, p[1], p[2]];
    this.brace(`mg_brace_u_${s}`, `mg_brace_l_${s}`, G.mg_brace.map(mirror), leg.id);
  }
  /** A brace of two links between the airframe and a leg. Its middle joint breaks aft and up while the leg folds. */
  private brace(upper: string, lower: string, [A, E0, Q0]: V[], leg: number) {
    const m = this.m,
      o = leg * 12,
      Q = [0, 4, 8].map((r) => m[o + r] * Q0[0] + m[o + r + 1] * Q0[1] + m[o + r + 2] * Q0[2] + m[o + r + 3]),
      pole = this.man.gear.brace_pole,
      a = len(sub(E0, A)),
      b = len(sub(Q0, E0)),
      w = sub(Q, A),
      d = Math.min(len(w), a + b - 1e-5),
      u = unit(w),
      p = unit(add(pole, u, -dot(pole, u))),
      x = (a * a - b * b + d * d) / (2 * d),
      E = add(add(A, u, x), p, Math.sqrt(Math.max(0, a * a - x * x))),
      basis = (v: V) => {
        const e = unit(v),
          h = unit(cross(pole, e));
        return [e, h, cross(e, h)];
      },
      link = (name: string, from: V, v0: V, at: V, v1: V) => {
        const B0 = basis(v0),
          B1 = basis(v1);
        this.frame(
          this.idx(name).d.id,
          from,
          [0, 1, 2].map((c) => [0, 1, 2].map((r) => B1[0][r] * B0[0][c] + B1[1][r] * B0[1][c] + B1[2][r] * B0[2][c])),
          at,
        );
      };
    link(upper, A, sub(E0, A), A, sub(E, A));
    link(lower, E0, sub(Q0, E0), E, sub(Q, E));
  }
  /** Carry the point `p` to `to` and turn the axes of the model into `E`, all under a parent. */
  private frame(i: number, p: V, E: V[], to: V, parent = -1) {
    const m = this.m,
      o = i * 12,
      R = [0, 1, 2].map((r) => E.map((e) => e[r])),
      t = R.map((r, k) => to[k] - dot(r, p));
    if (parent < 0)
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 3; c++) m[o + r * 4 + c] = R[r][c];
        m[o + r * 4 + 3] = t[r];
      }
    else
      for (let r = 0, q = parent * 12; r < 3; r++, q += 4) {
        for (let c = 0; c < 3; c++) m[o + r * 4 + c] = m[q] * R[0][c] + m[q + 1] * R[1][c] + m[q + 2] * R[2][c];
        m[o + r * 4 + 3] = m[q] * t[0] + m[q + 1] * t[1] + m[q + 2] * t[2] + m[q + 3];
      }
  }
  protected override cockpit(g: (c: keyof typeof CH) => number, ck: CockpitPose) {
    super.cockpit(g, ck);
    // a central stick with its foot on the floor, and throttles that turn about theirs
    const P = this.man.stick,
      st = this.idx('stick').d,
      pit = clamp(g('stickP'), -1, 1) * STICK.aft * DEG,
      rol = clamp(g('stickR'), -1, 1) * STICK.side * DEG,
      stick = (v: V) => turn(turn(v, [1, 0, 0], pit), [0, 0, 1], -rol);
    this.frame(
      st.id,
      P,
      [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ].map(stick),
      P,
    );
    const lev = (c: 'levL' | 'levR') => lerp(LEVER[0], LEVER[1], sat(g(c))) * DEG;
    this.about('throttle_l', lev('levL'));
    this.about('throttle_r', lev('levR'));
    // the hands stay on them
    const A = this.man.arms,
      T = this.man.throttle;
    this.arm('r', add(P, stick(sub(A.r[2], P))));
    this.arm('l', add(T, turn(sub(A.l[2], T), [1, 0, 0], 0.5 * (lev('levL') + lev('levR')))));
  }
  /** Bend an arm so that the hand arrives at `to`; the elbow keeps to the side it hangs on. */
  private arm(s: 'r' | 'l', to: V) {
    const [S, E0, H0] = this.man.arms[s],
      a = len(sub(E0, S)),
      b = len(sub(H0, E0)),
      dir0 = unit(sub(H0, S)),
      want = sub(to, S),
      d = clamp(len(want), Math.abs(a - b) + 0.01, a + b - 0.002),
      dir = unit(want),
      // carry the plane of the arm along with the line from the shoulder to the hand
      k = cross(dir0, dir),
      n = len(k),
      pole0 = unit(add(sub(E0, S), dir0, -dot(sub(E0, S), dir0))),
      pole = n > 1e-6 ? turn(pole0, unit(k), Math.atan2(n, dot(dir0, dir))) : pole0,
      x = (a * a - b * b + d * d) / (2 * d),
      E = add(add(S, dir, x), pole, Math.sqrt(Math.max(0, a * a - x * x))),
      H = add(S, dir, d),
      basis = (u: V, q: V) => {
        const e = unit(u),
          w = unit(cross(e, q));
        return [e, w, cross(w, e)];
      },
      move = (name: string, from: V, u0: V, at: V, u1: V) => {
        const B0 = basis(u0, pole0),
          B1 = basis(u1, pole),
          // rotation that turns the one frame into the other, as the images of the axes
          R = [0, 1, 2].map((c) => [0, 1, 2].map((r) => B1[0][r] * B0[0][c] + B1[1][r] * B0[1][c] + B1[2][r] * B0[2][c]));
        this.frame(this.idx(name).d.id, from, R, at);
      };
    move('armu_' + s, S, sub(E0, S), S, sub(E, S));
    move('armf_' + s, E0, sub(H0, E0), E, sub(H, E));
  }
  override seal(k: number) {
    const s = this.man.gap.shift * k;
    this.set(this.idx('gap_fwd').d.id, null, null, 0, 0, 0, -s);
    this.set(this.idx('gap_aft').d.id, null, null, 0, 0, 0, s);
  }
}
