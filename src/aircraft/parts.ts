import { DEG, clamp, lerp, sat, smooth } from '../core/math';
import { GEAR } from '../sim/config';
import { CH } from '../sim/snapshot';
import type { Snapshot } from '../sim/snapshot';

/** Manifest written by the asset pipeline. */
export interface PartDef {
  id: number;
  pivot: [number, number, number] | null;
  axis: [number, number, number] | null;
  parent: string | null;
}
export interface ControlDef {
  id: string;
  kind: 'toggle' | 'push' | 'knob' | 'lever';
  p: number[];
  n: number[];
  states: string[] | null;
  label: string;
}
export interface DisplayDef {
  c: number[];
  r: number[];
  u: number[];
  w: number;
  h: number;
}
export interface Manifest {
  parts: Record<string, PartDef>;
  materials: string[];
  /** `near`, `far`: indices at the start and at the end of the finest mesh that are only drawn with open or with closed hinge gaps */
  groups: Record<string, { verts: number; lods: number[]; near: number; far: number }>;
  lights: Record<string, [number, number, number]>;
  eye: [number, number, number];
  positionScale: number;
  cockpit: { displays: Record<string, DisplayDef>; controls: ControlDef[]; eye: number[]; srp: number[] };
  /** gaps along the hinges of the control surfaces: how far their edges move to close them (along the aircraft, and up the right fin below the rudder), and the hinge lines of the right side */
  gap: {
    shift: number;
    up: number[];
    hinges: number[][][];
  };
  nozzle: { hinge: number[]; exit: number[] };
  gear: { ng_axle: number[]; mg_axle: number[]; ng_radius: number; mg_radius: number; ground: number };
}

/** Cockpit details that are not part of the flight snapshot. */
export interface CockpitPose {
  /** switch positions 0..1 by control id; knobs 0..1 */
  sw: Record<string, number>;
  head: { yaw: number; pitch: number; roll: number };
  press: Record<string, number>;
}

/**
 * Turns a flight snapshot into one rigid 3x4 matrix per part.
 * Every hinge, strut and lever moves about the axis measured from the model, so parts cannot drift apart.
 */
export class PartRig {
  /** rows of the 3x4 matrices, 12 floats per part */
  readonly m: Float32Array;
  readonly n: number;
  protected readonly defs: { name: string; d: PartDef; parent: number }[];
  protected fan = [0, 0];
  /** largest deflection of a hinged surface */
  bent = 0;
  private readonly gap: Manifest['gap'];
  constructor(man: Manifest) {
    this.defs = Object.entries(man.parts)
      .map(([name, d]) => ({ name, d, parent: d.parent ? man.parts[d.parent].id : -1 }))
      .sort((a, b) => a.d.id - b.d.id);
    this.gap = man.gap;
    this.n = this.defs.length;
    this.m = new Float32Array(this.n * 12);
    for (let i = 0; i < this.n; i++) this.identity(i);
  }
  private identity(i: number) {
    this.m.fill(0, i * 12, i * 12 + 12);
    this.m[i * 12] = this.m[i * 12 + 5] = this.m[i * 12 + 10] = 1;
  }

  /** Compose rotation about an axis through a pivot, then a translation, under an optional parent. */
  protected set(
    i: number,
    p: readonly number[] | null,
    a: readonly number[] | null,
    ang: number,
    tx = 0,
    ty = 0,
    tz = 0,
    parent = -1,
  ) {
    const m = this.m,
      o = i * 12;
    let r00 = 1,
      r01 = 0,
      r02 = 0,
      r10 = 0,
      r11 = 1,
      r12 = 0,
      r20 = 0,
      r21 = 0,
      r22 = 1;
    if (a && ang !== 0) {
      const c = Math.cos(ang),
        s = Math.sin(ang),
        t = 1 - c,
        [x, y, z] = a;
      r00 = t * x * x + c;
      r01 = t * x * y - s * z;
      r02 = t * x * z + s * y;
      r10 = t * x * y + s * z;
      r11 = t * y * y + c;
      r12 = t * y * z - s * x;
      r20 = t * x * z - s * y;
      r21 = t * y * z + s * x;
      r22 = t * z * z + c;
    }
    const px = p ? p[0] : 0,
      py = p ? p[1] : 0,
      pz = p ? p[2] : 0;
    const dx = px - (r00 * px + r01 * py + r02 * pz) + tx,
      dy = py - (r10 * px + r11 * py + r12 * pz) + ty,
      dz = pz - (r20 * px + r21 * py + r22 * pz) + tz;
    if (parent < 0) {
      m[o] = r00;
      m[o + 1] = r01;
      m[o + 2] = r02;
      m[o + 3] = dx;
      m[o + 4] = r10;
      m[o + 5] = r11;
      m[o + 6] = r12;
      m[o + 7] = dy;
      m[o + 8] = r20;
      m[o + 9] = r21;
      m[o + 10] = r22;
      m[o + 11] = dz;
      return;
    }
    const q = parent * 12;
    for (let k = 0; k < 3; k++) {
      const a0 = m[q + k * 4],
        a1 = m[q + k * 4 + 1],
        a2 = m[q + k * 4 + 2],
        a3 = m[q + k * 4 + 3];
      m[o + k * 4] = a0 * r00 + a1 * r10 + a2 * r20;
      m[o + k * 4 + 1] = a0 * r01 + a1 * r11 + a2 * r21;
      m[o + k * 4 + 2] = a0 * r02 + a1 * r12 + a2 * r22;
      m[o + k * 4 + 3] = a0 * dx + a1 * dy + a2 * dz + a3;
    }
  }
  protected about(name: string, ang: number) {
    const e = this.idx(name);
    this.set(e.d.id, e.d.pivot, e.d.axis, ang);
  }
  private readonly byName = new Map<string, { name: string; d: PartDef; parent: number }>();
  protected idx(name: string) {
    let e = this.byName.get(name);
    if (!e) {
      e = this.defs.find((x) => x.name === name);
      if (!e) throw new Error('unknown part ' + name);
      this.byName.set(name, e);
    }
    return e;
  }

  update(v: Snapshot, ck: CockpitPose, dt: number) {
    const g = (c: keyof typeof CH) => v[CH[c]];
    // --- flight control surfaces: positive deflection is trailing edge down (rudders: trailing edge left)
    this.bent = Math.max(
      ...(['lef', 'flapL', 'flapR', 'ailL', 'ailR', 'rudL', 'rudR'] as const).map((c) => Math.abs(g(c))),
    );
    this.about('lef_L', -g('lef'));
    this.about('lef_R', -g('lef'));
    this.about('flaperon_L', g('flapL'));
    this.about('flaperon_R', g('flapR'));
    this.about('aileron_L', g('ailL'));
    this.about('aileron_R', g('ailR'));
    this.about('stab_L', g('stabL'));
    this.about('stab_R', g('stabR'));
    this.about('rudder_L', g('rudL'));
    this.about('rudder_R', -g('rudR'));
    // --- nozzles: both flaps vector together and open against each other with the area schedule
    for (const [s, tv, nz] of [
      ['L', g('tvL'), g('nozL')],
      ['R', g('tvR'), g('nozR')],
    ] as const) {
      const open = lerp(5.2, -6.5, nz) * DEG;
      this.about('noz_u_' + s, tv + open);
      this.about('noz_l_' + s, tv - open);
    }
    // --- fans: slowed far below shaft speed so blades read as a blur instead of strobing
    for (let i = 0; i < 2; i++) {
      const n = i ? g('n1R') : g('n1L');
      this.fan[i] = (this.fan[i] + n * 37 * dt) % (Math.PI * 2);
      this.about(i ? 'fan_R' : 'fan_L', this.fan[i]);
    }
    this.about('canopy', smooth(0, 1, g('canopy')) * 39 * DEG);
    // --- landing gear
    const eDoor = (x: number) => smooth(0, 1, x);
    this.about('ng_door_L', eDoor(g('doorN')) * 88 * DEG);
    this.about('ng_door_R', eDoor(g('doorN')) * 88 * DEG);
    for (const s of ['L', 'R'] as const) {
      const d = eDoor(g(s === 'L' ? 'doorL' : 'doorR'));
      this.about('mg_door_u_' + s, d * 105 * DEG);
      this.about('mg_door_l_' + s, -d * 92 * DEG);
    }
    {
      const l = smooth(0, 1, g('legN')),
        leg = this.idx('ng_leg'),
        ol = this.idx('ng_oleo'),
        wh = this.idx('ng_wheel');
      this.set(leg.d.id, leg.d.pivot, leg.d.axis, (1 - l) * 82.5 * DEG);
      const ext = (GEAR.nose.statX - g('strutN')) * l,
        a = ol.d.axis!;
      this.set(
        ol.d.id,
        ol.d.pivot,
        a,
        -g('steer') * Math.sign(a[1]) * -1 * l,
        a[0] * ext,
        a[1] * ext,
        a[2] * ext,
        leg.d.id,
      );
      this.set(wh.d.id, wh.d.pivot, wh.d.axis, -g('spinN'), 0, 0, 0, ol.d.id);
    }
    for (const s of ['L', 'R'] as const) {
      const lin = g(s === 'L' ? 'legL' : 'legR'),
        l = smooth(0, 1, lin),
        sg = s === 'R' ? 1 : -1;
      const leg = this.idx('mg_leg_' + s),
        ol = this.idx('mg_oleo_' + s),
        wh = this.idx('mg_wheel_' + s),
        a = ol.d.axis!,
        sd = s === 'R' ? 1 : -1;
      this.set(leg.d.id, leg.d.pivot, leg.d.axis, (1 - l) * 79 * DEG);
      // the strut axis is stored for the right side with mirrored sense on the left
      const ax = [Math.abs(a[0]) * sd, -Math.abs(a[1]), Math.abs(a[2])];
      const ext = ((GEAR.main.statX - g(s === 'L' ? 'strutL' : 'strutR')) / 0.747) * l - 0.515 * smooth(1, 0.25, lin);
      this.set(ol.d.id, ol.d.pivot, null, 0, ax[0] * ext, ax[1] * ext, ax[2] * ext, leg.d.id);
      const tw = -130.7 * DEG * smooth(0.95, 0.15, lin) * sg,
        spin = -g(s === 'L' ? 'spinL' : 'spinR');
      this.wheel(wh.d.id, wh.d.pivot!, tw, spin, ol.d.id);
    }
    this.cockpit(g, ck);
  }
  /** Main wheel: rolls about its axle, and the axle twists about the fore-aft axis while stowing. */
  protected wheel(i: number, p: readonly number[], twist: number, spin: number, parent: number) {
    const ct = Math.cos(twist),
      st = Math.sin(twist),
      cs = Math.cos(spin),
      ss = Math.sin(spin),
      q = parent * 12,
      m = this.m,
      o = i * 12;
    const R = [ct, -st * cs, st * ss, st, ct * cs, -ct * ss, 0, ss, cs];
    const d = [0, 1, 2].map((k) => p[k] - (R[k * 3] * p[0] + R[k * 3 + 1] * p[1] + R[k * 3 + 2] * p[2]));
    for (let k = 0; k < 3; k++) {
      const a = m[q + k * 4],
        b = m[q + k * 4 + 1],
        c = m[q + k * 4 + 2],
        e = m[q + k * 4 + 3];
      for (let j = 0; j < 3; j++) m[o + k * 4 + j] = a * R[j] + b * R[3 + j] + c * R[6 + j];
      m[o + k * 4 + 3] = a * d[0] + b * d[1] + c * d[2] + e;
    }
  }
  protected cockpit(g: (c: keyof typeof CH) => number, ck: CockpitPose) {
    for (const e of this.defs) {
      if (!e.name.startsWith('sw_')) continue;
      const id = e.name.slice(3),
        s = ck.sw[id] ?? 0;
      this.set(e.d.id, e.d.pivot, e.d.axis, id.startsWith('kn_') ? -(s - 0.5) * 270 * DEG : (0.5 - s) * 44 * DEG);
    }
    this.about('gear_lever', (g('gearCmd') > 0.5 ? 16 : -16) * DEG);
    const st = this.idx('stick'),
      p = st.d.pivot!,
      pit = clamp(g('stickP'), -1, 1) * 9 * DEG,
      rol = clamp(g('stickR'), -1, 1) * 9 * DEG;
    const cp = Math.cos(pit),
      sp = Math.sin(pit),
      cr = Math.cos(-rol),
      sr = Math.sin(-rol),
      o = st.d.id * 12;
    const R = [cr, -sr, 0, cp * sr, cp * cr, -sp, sp * sr, sp * cr, cp];
    for (let k = 0; k < 3; k++) {
      for (let j = 0; j < 3; j++) this.m[o + k * 4 + j] = R[k * 3 + j];
      this.m[o + k * 4 + 3] = p[k] - (R[k * 3] * p[0] + R[k * 3 + 1] * p[1] + R[k * 3 + 2] * p[2]);
    }
    this.about('throttle_l', lerp(17, -33, sat(g('levL'))) * DEG);
    this.about('throttle_r', lerp(17, -33, sat(g('levR'))) * DEG);
    const hd = this.idx('pilot_head'),
      hp = hd.d.pivot!,
      { yaw, pitch, roll } = ck.head;
    const cy = Math.cos(-yaw),
      sy = Math.sin(-yaw),
      cx = Math.cos(pitch),
      sx = Math.sin(pitch),
      cz = Math.cos(-roll),
      sz = Math.sin(-roll);
    const H = [
        cy * cz + sy * sx * sz,
        -cy * sz + sy * sx * cz,
        sy * cx,
        cx * sz,
        cx * cz,
        -sx,
        -sy * cz + cy * sx * sz,
        sy * sz + cy * sx * cz,
        cy * cx,
      ],
      h = hd.d.id * 12;
    for (let k = 0; k < 3; k++) {
      for (let j = 0; j < 3; j++) this.m[h + k * 4 + j] = H[k * 3 + j];
      this.m[h + k * 4 + 3] = hp[k] - (H[k * 3] * hp[0] + H[k * 3 + 1] * hp[1] + H[k * 3 + 2] * hp[2]);
    }
  }
  /**
   * Seen from afar the gaps along the hinges are narrower than a pixel and would break up into crawling dots. There the edge of
   * the fixed skin closes them (`k` = 1), and a painted line, which can be filtered, takes their place.
   */
  seal(k: number) {
    const { shift, up } = this.gap,
      move = (name: string, x: number, y: number, z: number) =>
        this.set(this.idx(name).d.id, null, null, 0, x * k, y * k, z * k);
    move('gap_fwd', 0, 0, -shift);
    move('gap_aft', 0, 0, shift);
    for (const [s, x] of [
      ['_R', up[0]],
      ['_L', -up[0]],
    ] as const) {
      move('gap_up' + s, x, up[1], up[2]);
      move('gap_corner' + s, x, up[1], up[2] + shift);
    }
  }
  /** Transform a model point with its part, for lights and effects attached to moving pieces. */
  point(part: string, p: readonly number[], o: number[]) {
    const m = this.m,
      k = this.idx(part).d.id * 12;
    for (let i = 0; i < 3; i++)
      o[i] = m[k + i * 4] * p[0] + m[k + i * 4 + 1] * p[1] + m[k + i * 4 + 2] * p[2] + m[k + i * 4 + 3];
    return o;
  }
}
