import * as THREE from 'three/webgpu';
import { clamp, damp, hyp3, lerp, sat, smooth } from '../core/math';
import type { V3 } from '../core/math';
import { CH } from '../sim/snapshot';
import type { Snapshot } from '../sim/snapshot';
import type { SimEvent } from '../sim/aircraft';
import type { Follower, Session } from '../app/session';
import { hash01 } from '../world/noise';
import { SURF, dusty } from '../sim/gear';
import { NIT } from '../render/units';
import { moisture, newMoisture } from './moist';
import { Plumes } from './plume';
import { Puffs } from './puffs';
import { Rain } from './rain';
import { Sparks } from './sparks';
import type { PuffKind } from './puffs';
import { Debris } from './debris';
import { Trails } from './trails';
import { Vapour } from './vapour';

/** Everything the aircraft does to the air and ground around it. Reads only the snapshot, so it also plays in replays. */
export class Effects implements Follower {
  readonly plumes: Plumes;
  readonly vapour: Vapour;
  readonly tips: Trails;
  readonly contrails: Trails;
  readonly puffs: Puffs;
  readonly sparks: Sparks;
  readonly debris: Debris;
  readonly rain: Rain;
  readonly wet = newMoisture();
  private patch = 0.5;
  private run = 0;
  /** nothing has been drawn of this flight yet */
  private fresh = true;
  private seed = 7;
  private acc = [0, 0, 0, 0];
  private readonly q = new THREE.Quaternion();
  private readonly v = new THREE.Vector3();
  private readonly at: V3[] = Array.from({ length: 2 }, () => [0, 0, 0] as V3);
  private readonly ends: V3[] = TIPS.map(() => [0, 0, 0] as V3);
  private readonly spin = TIPS.map(() => 0);
  /** seconds the wreck keeps burning, and since the impact */
  private burn = 0;
  private blaze = 0;
  private readonly wreck: V3 = [0, 0, 0];
  constructor(s: Session) {
    const { e, ac } = s;
    this.plumes = new Plumes(e, ac, s.sprites);
    this.vapour = new Vapour(e, ac);
    this.puffs = new Puffs(e);
    this.sparks = new Sparks(e);
    this.debris = new Debris(e, ac);
    this.rain = new Rain(e);
    this.tips = new Trails(
      e,
      TIPS.length,
      { n: 84, gap: 3.2, w0: 0.11, grow: 0.22, depth: 1.4, twist: 0.85, onset: 0.01 },
      'tip vortices',
      TIPS.map((t) => t[3]),
    );
    this.contrails = new Trails(
      e,
      2,
      { n: 200, gap: 60, w0: 0.9, grow: 1.9, depth: 5, twist: 0, onset: 0.13 },
      'contrails',
    );
    this.plumes.haze.add(this.vapour.hold);
    e.beforeMain.push((r) => this.plumes.distort(r));
  }
  private rnd() {
    return ((this.seed = (this.seed * 48271) % 2147483647) & 0xfffff) / 0x100000;
  }
  private world(v: Snapshot, p: readonly number[], o: V3) {
    this.v.set(p[0], p[1], p[2]).applyQuaternion(this.q);
    o[0] = v[CH.x] + this.v.x;
    o[1] = v[CH.y] + this.v.y;
    o[2] = v[CH.z] + this.v.z;
    return o;
  }
  reset() {
    this.fresh = true;
    this.plumes.reset();
    this.tips.reset();
    this.contrails.reset();
    this.puffs.reset();
    this.sparks.reset();
    this.debris.reset();
    this.burn = 0;
    this.wet.wing = this.wet.edge = this.wet.core = this.wet.shock = 0;
  }

  event(ev: SimEvent, s: Session) {
    const v = s.view;
    this.q.set(v[CH.qx], v[CH.qy], v[CH.qz], v[CH.qw]);
    if (ev.type === 'touchdown') {
      const g = s.ac.man.gear,
        a = ev.wheel ? g.mg_axle : g.ng_axle,
        p: V3 = this.world(v, [ev.wheel === 1 ? -a[0] : a[0], g.ground + 0.1, a[2]], [0, 0, 0]),
        k = sat(ev.speed / 70) * (ev.wheel ? 1 : 0.55);
      if (k > 0.25) this.tyre(v, p, k, ev.surf, 10);
    }
    if (ev.type === 'scrape') {
      const p: V3 = [0, 0, 0],
        n = Math.min(9, 2 + Math.floor(v[CH.gs] / 12));
      if (v[CH.gs] < 4) return;
      for (let i = 0; i < n; i++) {
        this.world(v, [(this.rnd() - 0.5) * 1.6, -0.9, 1 + this.rnd() * 5], p);
        p[1] = v[CH.groundH] + 0.05;
        const f = 0.55 + this.rnd() * 0.35;
        this.sparks.add(
          [...p] as V3,
          [v[CH.vx] * f + (this.rnd() - 0.5) * 7, 1 + this.rnd() * 6, v[CH.vz] * f + (this.rnd() - 0.5) * 7],
          0.35 + this.rnd() * 0.7,
        );
      }
      if (this.rnd() < 0.5) this.tyre(v, p, 0.7, v[CH.surf], 1);
    }
    if (ev.type === 'crash' && ev.speed > 20) this.impact(v, ev.vel, ev.speed);
  }
  /** Hard impact: fireball, smoke and whatever the ground or the sea throws up, while the airframe goes to pieces. */
  private impact(v: Snapshot, vel: V3, speed: number) {
    const W = this.wreck,
      sea = v[CH.surf] === SURF.WATER,
      low = v[CH.agl] < 14,
      floor = v[CH.groundH],
      E = clamp(speed / 170, 0.45, 1.15),
      r = (a: number, b: number) => a + (b - a) * this.rnd();
    W[0] = v[CH.x];
    W[1] = v[CH.y];
    W[2] = v[CH.z];
    this.burn = sea ? 5 : 16;
    this.blaze = 0;
    this.debris.burst(W, this.q, vel, sea);
    const put = (
      kind: PuffKind,
      n: number,
      out: [number, number],
      up: [number, number],
      life: [number, number],
      r0: number,
      r1: [number, number],
      a: number,
      drag: number,
      rise: number,
      carry: number,
    ) => {
      for (let i = 0; i < n; i++) {
        const w = this.rnd() * 6.283,
          u = r(...out) * E,
          k = carry * r(0.4, 1);
        this.puffs.add({
          p: [W[0] + Math.cos(w) * u * 0.12, W[1], W[2] + Math.sin(w) * u * 0.12],
          v: [Math.cos(w) * u + vel[0] * k, r(...up) * E, Math.sin(w) * u + vel[2] * k],
          life: r(...life),
          r0,
          r1: r(...r1),
          a,
          kind,
          floor,
          drag,
          rise,
        });
      }
    };
    // drawn in this order: smoke behind, flames in front
    if (sea) {
      put('soot', 10, [2, 8], [10, 22], [6, 10], 2.5, [12, 17], 0.72, 1.1, 3.2, 0.08);
      put('spray', 40, [12, 30], [4, 13], [1.3, 2.7], 1, [3, 5.5], 0.62, 1.5, -3, 0.08);
      put('spray', 22, [2, 8], [6, 20], [1.8, 3.2], 1.2, [4, 7], 0.66, 0.9, -4, 0.38);
      put('spray', 40, [1, 8], [16, 64], [2.2, 4.2], 1.2, [4, 8], 0.7, 0.9, -7, 0.05);
      put('fire', 14, [3, 12], [8, 24], [1.2, 2.2], 2.2, [7, 11], 0.9, 1.3, 3, 0.12);
    } else {
      if (low)
        put(this.kind(v[CH.surf], this.wetness), 26, [14, 34], [3, 14], [3, 5.5], 1.6, [9, 14], 0.7, 1.3, 0.4, 0.18);
      put('soot', 20, [2, 18], [8, 28], [8, 13], 2.5, [13, 20], 0.82, 1.1, 3, 0.12);
      put('fire', 30, [4, 24], [6, 28], [1.6, 3], 2, [7, 11], 0.95, 1.3, 3, 0.16);
    }
    for (let i = sea ? 24 : 70; i > 0; i--) {
      const w = this.rnd() * 6.283,
        u = r(8, 55) * E,
        k = r(0, 0.35);
      this.sparks.add(
        [W[0], W[1] + 0.5, W[2]],
        [Math.cos(w) * u + vel[0] * k, r(5, 45) * E, Math.sin(w) * u + vel[2] * k],
        r(0.5, 2.4),
      );
    }
  }
  private kind(surf: number, wet: number): PuffKind {
    return surf === SURF.WATER
      ? 'spray'
      : dusty(surf)
        ? wet > 0.6
          ? 'spray'
          : 'dust'
        : wet > 0.35
          ? 'spray'
          : 'smoke';
  }
  private wetness = 0;
  private tyre(v: Snapshot, p: V3, k: number, surf: number, n: number) {
    const kind = this.kind(surf, this.wetness);
    for (let i = 0; i < n; i++) {
      const back = this.rnd() / 40;
      this.puffs.add({
        p: [
          p[0] - v[CH.vx] * back + (this.rnd() - 0.5) * 0.4,
          p[1] + 0.05,
          p[2] - v[CH.vz] * back + (this.rnd() - 0.5) * 0.4,
        ],
        v: [
          v[CH.vx] * (0.16 + 0.22 * this.rnd()) + (this.rnd() - 0.5) * 2,
          0.7 + this.rnd() * 1.6,
          v[CH.vz] * (0.16 + 0.22 * this.rnd()) + (this.rnd() - 0.5) * 2,
        ],
        life: (kind === 'spray' ? 0.8 : 1.5) + this.rnd() * 1.4,
        r0: 0.24,
        r1: (1.3 + this.rnd() * 1.9) * (0.6 + k * 0.7),
        a: 0.3 * k,
        kind,
        floor: p[1] - 0.12,
        drag: 1.9,
      });
    }
  }

  update(v: Snapshot, s: Session, dt: number) {
    const { ac, env } = s,
      w = env.sky,
      pos: V3 = [v[CH.x], v[CH.y], v[CH.z]];
    this.q.set(v[CH.qx], v[CH.qy], v[CH.qz], v[CH.qw]);
    this.wetness = w.wet;
    this.plumes.update(v, s.acPos, this.q, dt);
    // uneven moisture along the way: smooth random values every 350 m
    this.run += v[CH.tas] * dt;
    const c = this.run / 350,
      i = Math.floor(c),
      f = c - i;
    this.patch = lerp(hash01(i, 3, 5), hash01(i + 1, 3, 5), f * f * (3 - 2 * f));
    const cl = s.cloudAt?.(pos) ?? 0;
    moisture(v, w, cl, this.patch, _m);
    const o = this.wet,
      dead = v[CH.crashed] > 0.5 ? 0 : 1;
    // vapour forms at once and lingers a moment
    for (const q of ['wing', 'edge', 'core', 'shock', 'tip', 'fin', 'trail'] as const)
      o[q] = dt > 0 ? damp(o[q], _m[q] * dead, _m[q] > o[q] ? 14 : 6, dt) : o[q];
    o.life = _m.life;
    o.rh = _m.rh;
    o.water = _m.water;
    o.sonic = _m.sonic;
    this.vapour.update(v, o, s.acPos, this.q, dt);
    const m = s.sim.wind.mean,
      wind: V3 = [m[0], -0.3, m[2]];
    const N0 = ac.man.nozzle;
    this.tips.sun.value = this.contrails.sun.value = 1;
    TIPS.forEach((t, i) => this.world(v, t, this.ends[i]));
    this.world(v, [-N0.exit[0], N0.exit[1], N0.exit[2]], this.at[0]);
    this.world(v, N0.exit, this.at[1]);
    const late = this.vapour.order > 0;
    this.plumes.nearer = this.tips.nearer = late;
    if (dt > 0) {
      const lean = clamp(v[CH.beta] * 1.2 + v[CH.p] * 0.06, -0.4, 0.4);
      TIPS.forEach((t, i) => (this.spin[i] = sat((i < 2 ? o.tip : o.fin) * (1 + (t[0] < 0 ? -lean : lean)))));
      this.tips.update(this.ends, this.spin, 0.5 + 1.3 * smooth(0.6, 0.95, o.rh), wind, dt);
      // a flight that begins at cruising height has a contrail behind it from the first moment
      const past =
        this.fresh && v[CH.tas] > 100 && Math.abs(v[CH.nz] - 1) < 0.4
          ? { v: [v[CH.vx], v[CH.vy], v[CH.vz]] as V3, k: _m.trail * dead }
          : undefined;
      this.fresh = false;
      if (past) o.trail = past.k;
      this.contrails.update(this.at, [o.trail, o.trail], o.life, wind, dt, past);
      this.ground(v, s, dt, pos);
    }
    // the fireball lights up its surroundings, then the flames flicker on
    if (this.burn > 0) {
      this.blaze += dt;
      const t = this.blaze,
        c =
          (9e5 * Math.exp(-t * 1.9) + 4e4 * sat(this.burn / 3) * (0.8 + 0.2 * Math.sin(t * 23) * Math.sin(t * 37))) *
          NIT *
          Math.min(s.e.frame.pre.value as number, 20),
        L = s.e.light;
      const g = L.glowPos.value as THREE.Vector3;
      s.e.rel(this.wreck, g);
      g.y += 5;
      (L.glowE.value as THREE.Color).setRGB(c, c * 0.48, c * 0.15);
    }
    this.debris.update(
      dt,
      v[CH.crashed] > 1.5,
      s.w.sim,
      (d) => {
        const u = hyp3(...d.v);
        if (u > 6)
          this.puffs.add({
            p: [d.p[0], 0.2, d.p[2]],
            v: [d.v[0] * 0.12, 3 + u * 0.09, d.v[2] * 0.12],
            life: 1 + this.rnd() * 0.7,
            r0: 0.4,
            r1: 1.4 + d.r * 1.1,
            a: 0.62,
            kind: 'spray',
            floor: 0,
            drag: 1.2,
            rise: -1.5,
          });
      },
      (d) => {
        if (this.rnd() < dt * 13)
          this.puffs.add({
            p: [...d.p],
            v: [d.v[0] * 0.1, 1, d.v[2] * 0.1],
            life: 1.4 + this.rnd(),
            r0: 0.35,
            r1: 1.8 + this.rnd() * 1.4,
            a: 0.5,
            kind: this.rnd() < 0.4 ? 'fire' : 'soot',
            floor: v[CH.groundH],
            drag: 1.4,
            rise: 1.4,
          });
      },
    );
    this.puffs.update(wind, dt);
    this.sparks.update(dt);
    // rain falls from the cloud base; on the canopy it beads when slow and streams aft with the airflow
    const cam = s.e.camAbs,
      fall = (y: number) => w.rain * smooth(w.base + 250, w.base - 350, y);
    this.rain.update(fall(cam[1]), wind, s.rig.inside, dt);
    const D = ac.drops.value as THREE.Vector4,
      flow = smooth(18, 60, v[CH.tas]);
    D.x = damp(
      D.x,
      Math.max(fall(pos[1]), cl > 0.05 && w.rain > 0 ? 0.5 : 0) * (1 - 0.35 * smooth(150, 320, v[CH.tas])),
      D.x < 0.05 ? 0.5 : 0.25,
      dt,
    );
    D.y = (D.y + flow * (0.4 + v[CH.tas] * 0.008) * dt) % 204.8;
    D.z = flow;
    D.w = (D.w + dt) % 4096;
  }
  /** Tyres, jet blast and wreckage. */
  private ground(v: Snapshot, s: Session, dt: number, pos: V3) {
    const g = s.ac.man.gear,
      wow = v[CH.wow],
      every = (i: number, rate: number) => {
        this.acc[i] += rate * dt;
        const n = Math.min(4, Math.floor(this.acc[i]));
        this.acc[i] -= Math.floor(this.acc[i]);
        return n;
      };
    for (let i = 0; i < 3; i++) {
      if (!(wow & (1 << i))) continue;
      const a = i ? g.mg_axle : g.ng_axle,
        slip = Math.abs(v[CH.slipN + i]),
        sp = v[CH.gs],
        kind = this.kind(v[CH.surf], this.wetness),
        k =
          kind === 'spray'
            ? smooth(12, 45, sp) * 0.8
            : kind === 'dust'
              ? smooth(6, 40, sp)
              : smooth(0.35, 0.95, slip) * smooth(9, 30, sp),
        n = every(i, 60 * k);
      if (n && k > 0.03)
        this.tyre(
          v,
          this.world(v, [i === 1 ? -a[0] : a[0], g.ground + 0.1, a[2] + 0.3], [0, 0, 0]),
          clamp(k, 0.2, 1),
          v[CH.surf],
          n,
        );
    }
    // jet blast lifts spray and dust when low, slow and at high power, or when passing just above the sea at speed
    const h = v[CH.agl],
      thr = (v[CH.thrustL] + v[CH.thrustR]) / 300000,
      ground = v[CH.surf],
      loose = ground === SURF.WATER || dusty(ground) || this.wetness > 0.5,
      fast = smooth(150, 330, v[CH.tas]) * smooth(26, 7, h),
      blast = smooth(14, 2, h) * sat(thr * 1.3),
      k = loose ? Math.max(fast * (ground === SURF.WATER ? 1 : 0.7), blast) : 0,
      n = k > 0.03 && !v[CH.crashed] ? every(3, 60 * k) : 0;
    for (let i = 0; i < n; i++) {
      const back = 7 + this.rnd() * 9,
        side = (this.rnd() - 0.5) * 5,
        V = Math.max(1, v[CH.tas]),
        ux = v[CH.vx] / V,
        uz = v[CH.vz] / V,
        p: V3 = [pos[0] - ux * back - uz * side, v[CH.groundH] + 0.2, pos[2] - uz * back + ux * side];
      this.puffs.add({
        p,
        v: [
          ux * V * 0.18 - ux * 26 * blast + (this.rnd() - 0.5) * 9,
          2 + this.rnd() * 6,
          uz * V * 0.18 - uz * 26 * blast + (this.rnd() - 0.5) * 9,
        ],
        life: 1.2 + this.rnd() * 1.5,
        r0: 0.7,
        r1: 4 + this.rnd() * 4,
        a: 0.32 * k,
        kind: this.kind(v[CH.surf], this.wetness),
        floor: v[CH.groundH],
        drag: 1.5,
      });
    }
    if (this.burn > 0) {
      this.burn -= dt;
      for (let n = every(3, 13); n > 0; n--) {
        const f = this.rnd() < 0.45;
        this.puffs.add({
          p: [this.wreck[0] + (this.rnd() - 0.5) * 8, v[CH.groundH] + 0.5, this.wreck[2] + (this.rnd() - 0.5) * 8],
          v: [(this.rnd() - 0.5) * 3, 4 + this.rnd() * 3, (this.rnd() - 0.5) * 3],
          life: f ? 1.3 + this.rnd() * 0.8 : 5 + this.rnd() * 2,
          r0: f ? 1.2 : 2,
          r1: f ? 3.5 + this.rnd() * 2 : 9 + this.rnd() * 5,
          a: 0.8,
          kind: f ? 'fire' : 'soot',
          floor: v[CH.groundH],
          drag: 0.6,
          rise: 3,
        });
      }
    }
  }
}
/** Where vortices leave the aircraft, in its axes, and how thick they are: ends of the wings, of the fins and of the tailplanes. */
const TIPS: [number, number, number, number][] = [
  [-6.77, -0.03, 3.35, 1],
  [6.77, -0.03, 3.35, 1],
  [-3.05, 3.26, 5.4, 0.45],
  [3.05, 3.26, 5.4, 0.45],
  [-4.42, 0.315, 7.85, 0.45],
  [4.42, 0.315, 7.85, 0.45],
];
const _m = newMoisture();
