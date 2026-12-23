import * as THREE from 'three/webgpu';
import { clamp, damp, sat, smooth, hyp, hyp3 } from '../core/math';
import type { V3 } from '../core/math';
import { CH } from '../sim/snapshot';
import type { Snapshot } from '../sim/snapshot';
import type { SimEvent } from '../sim/aircraft';
import { SURF } from '../sim/gear';
import type { Follower, Session } from '../app/session';
import { P, PARAMS, WARN } from './dsp/params';
import type { AudioMessage, Param, ShotKind } from './dsp/params';
import { SOUND_SPEED, SoundPath, bladeBeam, jetBeam } from './path';

const MOVING: (keyof typeof CH)[] = ['stabL', 'stabR', 'ailL', 'ailR', 'flapL', 'flapR', 'rudL', 'rudR'];
const GEAR: (keyof typeof CH)[] = ['legN', 'legL', 'legR', 'doorN', 'doorL', 'doorR'];
/** Translates the state of the flight into controls and events for the synthesiser. */
export class Director implements Follower {
  /** receives messages for the audio thread */
  send: (m: AudioMessage) => void = () => {};
  readonly volume = { master: 1, engine: 1, systems: 1, ambience: 1 };
  silent = false;
  private readonly c = new Float32Array(PARAMS.length);
  private readonly path = new SoundPath();
  private readonly was = new Float32Array(MOVING.length + GEAR.length);
  private act = 0;
  private gear = 0;
  private scrape = 0;
  private readonly f = new THREE.Vector3();
  private readonly d = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private mode = '';
  private master = '';
  private placeT = 0;
  private readonly place = { sea: 0, town: 0, land: 0 };
  private readonly out = { r: 20, gain: 1 };
  reset() {
    this.path.reset();
    this.act = this.gear = this.scrape = 0;
    this.master = '';
    this.mode = '';
  }
  private set(k: Param, v: number) {
    this.c[P[k]] = Number.isFinite(v) ? v : 0;
  }
  shot(shot: ShotKind, level: number, tone = 1, wait = 0) {
    if (level > 0.01 && !this.silent) this.send({ shot, level: Math.min(1.4, level), tone, wait });
  }

  event(e: SimEvent, s: Session) {
    const near = s.rig.inside ? 1 : Math.min(1, this.out.gain),
      wait = this.fixed(s) ? this.out.r / SOUND_SPEED : 0,
      paved =
        e.type === 'touchdown' && (e.surf === SURF.CONCRETE || e.surf === SURF.ASPHALT || e.surf === SURF.STRUCTURE);
    const t = 0.92 + Math.random() * 0.16;
    if (e.type === 'touchdown') {
      if (paved) this.shot('chirp', sat(e.speed / 78) * (e.wheel ? 0.62 : 0.4) * near, t * (e.wheel ? 1 : 1.25), wait);
      this.shot('thump', (0.22 + 0.8 * sat(e.sink / 3.2)) * near, e.wheel ? 1 : 1.3, wait);
    } else if (e.type === 'ablight') this.shot('ignite', (s.rig.inside ? 0.75 : 1) * near, t, wait);
    else if (e.type === 'gear')
      this.shot(
        e.what === 'uplock' ? 'thump' : 'clunk',
        (e.what === 'unlock' ? 0.35 : 0.6) * near,
        e.what === 'uplock' ? 1.5 : t,
        wait,
      );
    else if (e.type === 'collapse') this.shot('crunch', near, t, wait);
    else if (e.type === 'scrape') this.scrape = 1;
    else if (e.type === 'crash') {
      if (e.speed > 20) this.shot('blast', Math.max(0.5, near), 1, wait);
      this.shot('crunch', near, 0.8, wait);
    }
  }
  /** Views from a fixed place hear the aircraft pass; attached views fly along with it. */
  private fixed(s: Session) {
    return !!s.rig.script || s.rig.mode === 'runway' || s.rig.mode === 'flyby';
  }

  update(v: Snapshot, s: Session, dt: number) {
    const g = (k: keyof typeof CH) => v[CH[k]],
      { rig } = s,
      menu = !!rig.script,
      inside = rig.inside,
      still = this.fixed(s),
      run = dt > 0,
      V = this.volume,
      on = this.silent ? 0 : 1,
      crashed = g('crashed') > 0.5,
      L = rig.pos;
    const cut = this.mode !== rig.mode + (menu ? 'm' : '');
    this.mode = rig.mode + (menu ? 'm' : '');
    this.set('master', V.master * on);
    this.set('gEngine', V.engine * (run ? 1 : 0));
    this.set('gSystems', V.systems * (run || menu ? 1 : 0.8));
    this.set('gAmbience', V.ambience * (run || menu ? 1 : 0));
    // --- engines
    for (const k of ['L', 'R'] as const) {
      const n1 = g(('n1' + k) as never),
        n2 = g(('n2' + k) as never),
        lit = smooth(0.32, 0.6, n2);
      this.set(('n1' + k) as Param, n1);
      this.set(('n2' + k) as Param, n2);
      this.set(('ab' + k) as Param, g(('ab' + k) as never));
      this.set(('jet' + k) as Param, lit * (0.05 + 0.95 * Math.pow(sat((n1 - 0.3) / 0.7), 1.6)));
    }
    // --- path to a listener outside
    const p: V3 = [g('x'), g('y'), g('z')];
    if (run) this.path.move(p, dt);
    let r = Math.max(4, hyp3(p[0] - L[0], p[1] - L[1], p[2] - L[2])),
      x = p[0],
      y = p[1],
      z = p[2],
      delay = r / SOUND_SPEED,
      heard = 1;
    if (still && !menu && run) {
      const a = this.path.hear(L, cut);
      if (a.heard) {
        ({ x, y, z, r, delay } = a);
      } else heard = 0;
      if (a.boom) this.shot('boom', clamp(0.25 + 0.75 * Math.sqrt(500 / a.r), 0.2, 1), sat(a.r / 9000));
    }
    const gain = Math.min(1.1, Math.pow(30 / r, 0.82));
    this.out.r = r;
    this.out.gain = gain;
    this.f.set(0, 0, 1).applyQuaternion(this.q.set(g('qx'), g('qy'), g('qz'), g('qw')));
    this.d.set(L[0] - x, L[1] - y, L[2] - z).divideScalar(r);
    const th = Math.acos(clamp(this.f.dot(this.d), -1, 1));
    this.d.negate().applyQuaternion(this.q.copy(rig.q).invert());
    this.set('dirRoar', jetBeam(th));
    this.set('dirWhine', bladeBeam(th));
    this.set('delay', delay);
    this.set('gain', gain * heard * (menu ? 0 : 1));
    this.set('cut', 16000 / (1 + r / 220));
    this.set('pan', this.d.x);
    this.set('behind', sat(this.d.z));
    this.set('wet', 0.1 + 0.38 * sat(r / 2400));
    this.set('inside', inside ? 1 : 0);
    // --- cockpit
    const q = g('qbar'),
      ess = g('ess') > 0.5;
    this.set('wind', q / 30000);
    this.set('mach', g('mach'));
    this.set('buffet', g('buffet'));
    this.set('open', g('canopy'));
    this.set('power', g('main') > 0.5 ? 1 : ess ? 0.4 : 0);
    this.set('breath', crashed || g('canopy') > 0.1 || !ess ? 0 : 1);
    this.set('load', Math.max(0, g('nz') - 1));
    this.set('wash', still || inside ? 0 : 0.05 * smooth(20, 260, g('tas')));
    let da = 0,
      dg = 0;
    MOVING.forEach((k, i) => {
      da += Math.abs(g(k) - this.was[i]);
      this.was[i] = g(k);
    });
    GEAR.forEach((k, i) => {
      const j = i + MOVING.length;
      dg += Math.abs(g(k) - this.was[j]);
      this.was[j] = g(k);
    });
    if (run) {
      this.act = damp(this.act, sat(da / dt / 6), 8, dt);
      this.gear = damp(this.gear, dg / dt > 0.05 ? 1 : 0, 9, dt);
      this.scrape = Math.max(0, this.scrape - dt * 5);
    }
    const hyd = g('hyd'),
      near = inside ? 1 : gain * 0.9;
    this.set('hyd', hyd * (0.25 + 1.6 * this.act));
    this.set('gearMove', this.gear * near);
    this.set('scrape', this.scrape * near);
    // --- wheels, rain, starter turbine
    const wow = g('wow'),
      load = wow ? sat((g('loadL') + g('loadR') + g('loadN')) / 230000) : 0,
      surf = g('surf');
    this.set('gearAir', ((g('legN') + g('legL') + g('legR')) / 3) * sat(q / 9000) * near);
    this.set('roll', load * near * smooth(0.5, 4, g('gs')));
    this.set('speed', wow ? g('gs') : g('tas'));
    this.set('joints', surf === SURF.CONCRETE ? 1 : 0.12);
    this.set('skid', wow ? sat((Math.max(g('slipL'), g('slipR'), g('slipN')) - 1.2) / 10) * near : 0);
    this.set('brake', wow ? g('brake') * near : 0);
    this.set('apu', g('apu') * (menu ? 0 : 1));
    const w = s.env.now,
      wet = w.rain * smooth(w.base + 250, w.base - 350, L[1]);
    this.set('rain', wet * (inside ? 1 : 0.35));
    // --- surroundings matter for a listener who stands still or in a silent aircraft
    if ((this.placeT -= dt || 0.016) < 0) {
      this.placeT = 0.6;
      this.look(s, L);
    }
    const slow = menu || still ? 1 : 1 - smooth(15, 70, g('tas')),
      quiet = slow * (menu ? 1 : 1 - 0.75 * sat(g('n2L') + g('n2R'))) * (inside ? 0.25 + 0.75 * g('canopy') : 1),
      h = Math.max(0, L[1] - Math.max(0, s.w.shape.at(L[0], L[2]))),
      low = Math.exp(-h / 70),
      sun = (s.e.sun as THREE.Vector3).y,
      dry = 1 - sat(w.rain * 2);
    this.set('sea', this.place.sea * low * slow * (menu ? 0.42 : 0.55));
    this.set('town', this.place.town * Math.exp(-h / 400) * slow * 0.5);
    this.set('birds', smooth(-0.03, 0.12, sun) * dry * low * quiet * this.place.land * 0.6);
    this.set('crickets', smooth(0.0, -0.12, sun) * dry * low * quiet * this.place.land * 0.7);
    this.set('breeze', sat(w.wind / 14) * slow * 0.45);
    this.set('music', menu ? 0.9 : 0);
    // --- warnings
    let m = 0;
    if (run && !menu && !crashed && !s.replay.playing) {
      for (const a of s.data.alerts) {
        if (s.data.silenced(a.id)) continue;
        m |=
          a.id === 'pullup'
            ? WARN.pullup
            : a.id === 'aoa'
              ? WARN.aoa
              : a.id === 'overg'
                ? WARN.overg
                : a.id === 'vne'
                  ? WARN.speed
                  : a.id === 'gear'
                    ? WARN.gear
                    : 0;
      }
      const M = s.data.master;
      if (M !== this.master) {
        if (M === 'W' && !m) this.shot('alarm', 0.9);
        else if (M === 'C' && this.master !== 'W') this.shot('caution', 0.8);
        this.master = M;
      }
    }
    this.set('warn', crashed ? 0 : m);
    this.send({ p: this.c });
    if (cut) this.send({ flush: true });
  }
  /** What surrounds the listener: share of shore, town and land within earshot. */
  private look(s: Session, L: V3) {
    let wet = 0,
      n = 0;
    for (const r of [40, 130, 320])
      for (let a = 0; a < 6; a++) {
        const t = a * 1.047 + r;
        wet += s.w.shape.at(L[0] + Math.cos(t) * r, L[2] + Math.sin(t) * r) < 0 ? 1 : 0;
        n++;
      }
    const f = wet / n;
    this.place.sea = f < 0.01 ? 0 : 0.35 + 0.65 * Math.min(1, 4 * f * (1 - f) + (f > 0.5 ? 0.2 : 0));
    this.place.land = 1 - smooth(0.5, 1, f);
    this.place.town = smooth(9500, 2500, hyp(L[0], L[2]));
  }
}
