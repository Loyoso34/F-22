import * as THREE from 'three/webgpu';
import { clamp, damp, lerp, sat, smooth } from '../core/math';
import type { V3 } from '../core/math';
import { CH } from '../sim/snapshot';
import type { Snapshot } from '../sim/snapshot';
import type { SimEvent } from '../sim/aircraft';
import type { Follower, Session } from '../app/session';
import { hash01 } from '../world/noise';
import { SURF } from '../sim/gear';
import { moisture, newMoisture } from './moist';
import { Plumes } from './plume';
import { Puffs } from './puffs';
import { Rain } from './rain';
import { Sparks } from './sparks';
import type { PuffKind } from './puffs';
import { Trails } from './trails';
import { Vapour } from './vapour';

/** Everything the aircraft does to the air and ground around it. Reads only the snapshot, so it also plays in replays. */
export class Effects implements Follower {
  readonly plumes: Plumes; readonly vapour: Vapour; readonly tips: Trails; readonly contrails: Trails; readonly puffs: Puffs; readonly sparks: Sparks; readonly rain: Rain; readonly wet = newMoisture(); private patch = 0.5; private run = 0; private seed = 7; private acc = [0, 0, 0, 0]; private readonly q = new THREE.Quaternion(); private readonly v = new THREE.Vector3(); private readonly at: V3[] = Array.from({ length: 4 }, () => [0, 0, 0] as V3); private burn = 0; private readonly wreck: V3 = [0, 0, 0];
  constructor(s: Session) {
    const { e, ac } = s; this.plumes = new Plumes(e, ac, s.sprites); this.vapour = new Vapour(e, ac); this.puffs = new Puffs(e); this.sparks = new Sparks(e); this.rain = new Rain(e);
    this.tips = new Trails(e, 2, { n: 84, gap: 3.2, w0: 0.10, grow: 0.26, depth: 1.5, twist: 0.10, onset: 0.012 }, 'tip vortices'); this.contrails = new Trails(e, 2, { n: 200, gap: 60, w0: 2.6, grow: 1.7, depth: 2.6, twist: 0, onset: 0.32 }, 'contrails');
    e.beforeMain.push((r) => this.plumes.distort(r));
  }
  private rnd() { return ((this.seed = (this.seed * 48271) % 2147483647) & 0xfffff) / 0x100000; }
  private world(v: Snapshot, p: readonly number[], o: V3) { this.v.set(p[0], p[1], p[2]).applyQuaternion(this.q); o[0] = v[CH.x] + this.v.x; o[1] = v[CH.y] + this.v.y; o[2] = v[CH.z] + this.v.z; return o; }
  reset() { this.tips.reset(); this.contrails.reset(); this.puffs.reset(); this.sparks.reset(); this.burn = 0; this.wet.wing = this.wet.core = this.wet.shock = 0; }

  event(ev: SimEvent, s: Session) {
    const v = s.view; this.q.set(v[CH.qx], v[CH.qy], v[CH.qz], v[CH.qw]);
    if (ev.type === 'touchdown') { const g = s.ac.man.gear, a = ev.wheel ? g.mg_axle : g.ng_axle, p: V3 = this.world(v, [ev.wheel === 1 ? -a[0] : a[0], g.ground + 0.1, a[2]], [0, 0, 0]), k = sat(ev.speed / 70) * (ev.wheel ? 1 : 0.55); if (k > 0.25) this.tyre(v, p, k, ev.surf, 7); }
    if (ev.type === 'scrape') {
      const p: V3 = [0, 0, 0], n = Math.min(9, 2 + Math.floor(v[CH.gs] / 12)); if (v[CH.gs] < 4) return;
      for (let i = 0; i < n; i++) { this.world(v, [(this.rnd() - 0.5) * 1.6, -0.9, 1 + this.rnd() * 5], p); p[1] = v[CH.groundH] + 0.05; const f = 0.55 + this.rnd() * 0.35; this.sparks.add([...p] as V3, [v[CH.vx] * f + (this.rnd() - 0.5) * 7, 1 + this.rnd() * 6, v[CH.vz] * f + (this.rnd() - 0.5) * 7], 0.35 + this.rnd() * 0.7); }
      if (this.rnd() < 0.5) this.tyre(v, p, 0.7, v[CH.surf], 1);
    }
    if (ev.type === 'crash' && ev.speed > 20) { this.burn = 9; this.wreck[0] = v[CH.x]; this.wreck[1] = v[CH.y]; this.wreck[2] = v[CH.z]; for (let i = 0; i < 34; i++) { const a = this.rnd() * 6.283, u = 5 + this.rnd() * 26, f = i % 3 === 0; this.puffs.add({ p: [...this.wreck] as V3, v: [Math.cos(a) * u + v[CH.vx] * 0.12, 6 + this.rnd() * 24, Math.sin(a) * u + v[CH.vz] * 0.12], life: f ? 2.2 : 7 + this.rnd() * 5, r0: 2, r1: f ? 11 : 20, a: 0.95, kind: f || i % 3 === 1 ? 'fire' : 'soot', floor: v[CH.groundH], drag: 1.3, rise: 2.4 }); } }
  }
  private kind(surf: number, wet: number): PuffKind { const loose = surf >= SURF.GRASS && surf <= SURF.DIRT; return surf === SURF.WATER ? 'spray' : loose ? (wet > 0.6 ? 'spray' : 'dust') : wet > 0.35 ? 'spray' : 'smoke'; }
  private wetness = 0;
  private tyre(v: Snapshot, p: V3, k: number, surf: number, n: number) {
    const kind = this.kind(surf, this.wetness); for (let i = 0; i < n; i++) this.puffs.add({ p: [p[0] + (this.rnd() - 0.5) * 0.4, p[1] + 0.05, p[2] + (this.rnd() - 0.5) * 0.4], v: [v[CH.vx] * (0.16 + 0.22 * this.rnd()) + (this.rnd() - 0.5) * 2, 0.7 + this.rnd() * 1.6, v[CH.vz] * (0.16 + 0.22 * this.rnd()) + (this.rnd() - 0.5) * 2], life: (kind === 'spray' ? 0.8 : 1.5) + this.rnd() * 1.4, r0: 0.18, r1: (1.1 + this.rnd() * 1.5) * (0.6 + k * 0.7), a: 0.44 * k, kind, floor: p[1] - 0.12, drag: 1.9 });
  }

  update(v: Snapshot, s: Session, dt: number, live: boolean) {
    const { ac, env } = s, w = env.now, pos: V3 = [v[CH.x], v[CH.y], v[CH.z]]; this.q.set(v[CH.qx], v[CH.qy], v[CH.qz], v[CH.qw]); this.wetness = w.wet; void live; void ac;
    this.plumes.update(v, s.acPos, this.q, dt);
    // uneven moisture along the way: smooth random values every 350 m
    this.run += v[CH.tas] * dt; const c = this.run / 350, i = Math.floor(c), f = c - i; this.patch = lerp(hash01(i, 3, 5), hash01(i + 1, 3, 5), f * f * (3 - 2 * f)); const cl = s.cloudAt?.(pos) ?? 0, k = moisture(v, w, cl, this.patch, _m), o = this.wet, dead = v[CH.crashed] > 0.5 ? 0 : 1; void k;
    // vapour forms at once and lingers a moment
    for (const q of ['wing', 'core', 'shock', 'tip', 'trail'] as const) o[q] = dt > 0 ? damp(o[q], _m[q] * dead, _m[q] > o[q] ? 14 : 6, dt) : o[q]; o.life = _m.life; o.rh = _m.rh;
    this.vapour.update(o, v[CH.alpha], v[CH.beta], v[CH.tas], dt);
    const wx = v[CH.windx], wz = v[CH.windz], m = s.sim.wind.mean, wind: V3 = [m[0], -0.3, m[2]]; void wx; void wz; const L = ac.man.lights, N0 = ac.man.nozzle; this.tips.sun.value = this.contrails.sun.value = 1;
    this.world(v, [L.nav_L[0] + 0.05, L.nav_L[1], L.nav_L[2] + 1.1], this.at[0]); this.world(v, [L.nav_R[0] - 0.05, L.nav_R[1], L.nav_R[2] + 1.1], this.at[1]); this.world(v, [-N0.exit[0], N0.exit[1], N0.exit[2]], this.at[2]); this.world(v, N0.exit, this.at[3]);
    if (dt > 0) { this.tips.update(this.at, [o.tip, o.tip], 0.5 + 1.3 * smooth(0.6, 0.95, o.rh), wind, dt); this.contrails.update([this.at[2], this.at[3]], [o.trail, o.trail], o.life, wind, dt); this.ground(v, s, dt, pos); }
    this.puffs.update(wind, dt); this.sparks.update(dt);
    // rain falls from the cloud base; on the canopy it beads when slow and streams aft with the airflow
    const cam = s.e.camAbs, fall = (y: number) => w.rain * smooth(w.base + 250, w.base - 350, y); this.rain.update(fall(cam[1]), wind, s.rig.inside, dt); const D = ac.drops.value as THREE.Vector4, flow = smooth(18, 60, v[CH.tas]); D.x = damp(D.x, Math.max(fall(pos[1]), cl > 0.05 && w.rain > 0 ? 0.5 : 0) * (1 - 0.35 * smooth(150, 320, v[CH.tas])), D.x < 0.05 ? 0.5 : 0.25, dt); D.y = (D.y + flow * 0.42 * dt) % 64; D.z = flow; D.w = (D.w + dt) % 4096;
  }
  /** Tyres, jet blast and wreckage. */
  private ground(v: Snapshot, s: Session, dt: number, pos: V3) {
    const g = s.ac.man.gear, wow = v[CH.wow], every = (i: number, rate: number) => { this.acc[i] += rate * dt; const n = Math.min(4, Math.floor(this.acc[i])); this.acc[i] -= Math.floor(this.acc[i]); return n; };
    for (let i = 0; i < 3; i++) {
      if (!(wow & (1 << i))) continue; const a = i ? g.mg_axle : g.ng_axle, slip = Math.abs(v[CH.slipN + i]), sp = v[CH.gs], kind = this.kind(v[CH.surf], this.wetness), k = kind === 'spray' ? smooth(12, 45, sp) * 0.8 : kind === 'dust' ? smooth(6, 40, sp) : smooth(0.35, 0.95, slip) * smooth(9, 30, sp), n = every(i, 34 * k); if (n && k > 0.03) this.tyre(v, this.world(v, [i === 1 ? -a[0] : a[0], g.ground + 0.1, a[2] + 0.3], [0, 0, 0]), clamp(k, 0.2, 1), v[CH.surf], n);
    }
    // jet blast lifts spray and dust when low, slow and at high power, or when passing just above the sea at speed
    const h = v[CH.agl], thr = (v[CH.thrustL] + v[CH.thrustR]) / 300000, ground = v[CH.surf], loose = ground === SURF.WATER || (ground >= SURF.GRASS && ground <= SURF.DIRT) || this.wetness > 0.5, fast = smooth(150, 330, v[CH.tas]) * smooth(26, 7, h), blast = smooth(14, 2, h) * sat(thr * 1.3), k = loose ? Math.max(fast * (ground === SURF.WATER ? 1 : 0.7), blast) : 0, n = k > 0.03 && !v[CH.crashed] ? every(3, 60 * k) : 0;
    for (let i = 0; i < n; i++) { const back = 7 + this.rnd() * 9, side = (this.rnd() - 0.5) * 5, V = Math.max(1, v[CH.tas]), ux = v[CH.vx] / V, uz = v[CH.vz] / V, p: V3 = [pos[0] - ux * back - uz * side, v[CH.groundH] + 0.2, pos[2] - uz * back + ux * side]; this.puffs.add({ p, v: [ux * V * 0.18 - ux * 26 * blast + (this.rnd() - 0.5) * 9, 2 + this.rnd() * 6, uz * V * 0.18 - uz * 26 * blast + (this.rnd() - 0.5) * 9], life: 1.2 + this.rnd() * 1.5, r0: 0.7, r1: 4 + this.rnd() * 4, a: 0.32 * k, kind: this.kind(v[CH.surf], this.wetness), floor: v[CH.groundH], drag: 1.5 }); }
    if (this.burn > 0) { this.burn -= dt; if (every(3, 9)) this.puffs.add({ p: [this.wreck[0] + (this.rnd() - 0.5) * 5, this.wreck[1], this.wreck[2] + (this.rnd() - 0.5) * 5], v: [0, 5, 0], life: 6, r0: 2.5, r1: 15, a: 0.8, kind: this.rnd() < 0.35 ? 'fire' : 'soot', floor: v[CH.groundH], drag: 0.6, rise: 3 }); }
  }
}
const _m = newMoisture();
