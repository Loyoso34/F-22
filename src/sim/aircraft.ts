import {
  DEG,
  G0,
  clamp,
  cross,
  damp,
  eulerOf,
  lerp,
  qfromEuler,
  qintegrate,
  rotate,
  sat,
  slew,
  unrotate,
  hyp,
  hyp3,
} from '../core/math';
import type { Q4, V3 } from '../core/math';
import { ACT, F22, GEAR } from './config';
import { aeroTotal, alphaForCL, newCoeffs, newSurfaces } from './aero';
import type { Surfaces } from './aero';
import { Engine, THR } from './engine';
import { Fcs, actuate } from './fcs';
import type { Sensors } from './fcs';
import { FRICTION, GearSequencer, SURF, Wheel } from './gear';
import type { GroundHit, SimWorld } from './gear';
import { casFromQc, impactPressure, isa } from './isa';
import type { Air } from './isa';
import { Systems } from './systems';
import type { Wind } from './wind';

/** Everything the pilot can move. */
export interface PilotInput {
  pitch: number;
  roll: number;
  yaw: number; // -1..1: stick aft, stick right, right pedal
  thrL: number;
  thrR: number; // lever 0..1
  brakeL: number;
  brakeR: number;
  airbrake: number;
  gearDown: boolean;
}
export const newInput = (): PilotInput => ({
  pitch: 0,
  roll: 0,
  yaw: 0,
  thrL: 0,
  thrR: 0,
  brakeL: 0,
  brakeR: 0,
  airbrake: 0,
  gearDown: true,
});

export type SimEvent =
  | { type: 'touchdown'; wheel: number; sink: number; speed: number; surf: number }
  | { type: 'ablight'; engine: number }
  | { type: 'gear'; what: 'unlock' | 'downlock' | 'uplock' }
  | { type: 'collapse'; wheel: number }
  | { type: 'crash'; reason: CrashReason; speed: number; vel: V3 }
  | { type: 'scrape'; force: number };
export type CrashReason = 'terrain' | 'water' | 'structure' | 'hardlanding';

/** Structural points checked against terrain and buildings (model axes, metres about the CG). */
const HULL: readonly V3[] = [
  [0, -0.12, -10.45],
  [0, -0.92, -5.6],
  [0, -0.93, -1.0],
  [0.75, -0.9, 1.5],
  [-0.75, -0.9, 1.5],
  [0.7, -0.42, 6.2],
  [-0.7, -0.42, 6.2],
  [6.75, -0.03, 2.7],
  [-6.75, -0.03, 2.7],
  [4.38, 0.22, 8.2],
  [-4.38, 0.22, 8.2],
  [2.95, 2.98, 7.6],
  [-2.95, 2.98, 7.6],
  [0, 1.45, -5.0],
];
const HULL_K = 1.9e6,
  HULL_C = 9.0e4;

/** Six-degree-of-freedom rigid body with all aircraft subsystems. */
export class Aircraft {
  // ---- state
  readonly pos: V3 = [0, 1.81, 0];
  readonly vel: V3 = [0, 0, 0];
  readonly q: Q4 = [0, 0, 0, 1];
  p = 0;
  qr = 0;
  r = 0; // body rates: roll right, pitch up, yaw right (rad/s)
  fuel: number = F22.fuelMax;
  time = 0;
  crashed: CrashReason | null = null;
  /** the impact was hard enough to break up the airframe */
  destroyed = false;
  // ---- subsystems
  readonly eng = [new Engine(), new Engine()];
  readonly fcs = new Fcs();
  readonly sys = new Systems();
  readonly gear = new GearSequencer();
  readonly wheels = [new Wheel(GEAR.nose, 0, 1.6), new Wheel(GEAR.main, -1, 11), new Wheel(GEAR.main, 1, 11)];
  readonly surf: Surfaces = newSurfaces();
  readonly tv = [0, 0];
  /** movable leading parts of the root extensions, droop in rad; the F-22 has none */
  readonly lvc = [0, 0];
  readonly thr = [0, 0]; // lever positions after pilot smoothing
  // ---- derived
  mass = 0;
  alpha = 0;
  beta = 0;
  V = 0;
  mach = 0;
  qbar = 0;
  cas = 0;
  tas = 0;
  nz = 1;
  ny = 0;
  nx = 0;
  agl = 0;
  groundH = 0;
  /** surface class below the aircraft */
  below = 1;
  vs = 0;
  theta = 0;
  phi = 0;
  psi = 0;
  gamma = 0;
  track = 0;
  groundSpeed = 0;
  buffet = 0;
  sep = 0;
  CL = 0;
  CD = 0;
  stress = 0;
  windBody: V3 = [0, 0, 0];
  readonly air: Air = isa(0);
  readonly events: SimEvent[] = [];
  tempOffset = 0;
  /** 0..1, set by the weather system when flying inside cloud */
  cloudiness = 0;
  private readonly hit: GroundHit = { h: 0, nx: 0, ny: 1, nz: 0, surf: 0 };
  private readonly co = newCoeffs();
  private readonly s = {} as Sensors;
  private wasDown = true;
  private wasUp = false;
  private scrapeT = 0;

  get wowMain() {
    return this.wheels[1].onGround || this.wheels[2].onGround;
  }
  get wow() {
    return this.wowMain || this.wheels[0].onGround;
  }
  get onGround() {
    return this.wheels[0].onGround && this.wowMain;
  }

  massProps() {
    this.mass = F22.emptyMass + F22.crewMass + this.fuel;
    return this.mass;
  }

  /** Place the aircraft at rest on its wheels or in stabilised flight. */
  init(o: {
    pos: V3;
    heading: number;
    speed?: number;
    gamma?: number;
    fuel?: number;
    running?: boolean;
    gearDown?: boolean;
    throttle?: number;
    bank?: number;
  }) {
    const speed = o.speed ?? 0,
      flying = speed > 1;
    this.crashed = null;
    this.destroyed = false;
    this.time = 0;
    this.events.length = 0;
    this.fuel = clamp(o.fuel ?? 1, 0, 1) * F22.fuelMax;
    this.massProps();
    this.pos[0] = o.pos[0];
    this.pos[1] = o.pos[1];
    this.pos[2] = o.pos[2];
    this.p = this.qr = this.r = 0;
    Object.assign(this.surf, newSurfaces());
    this.tv[0] = this.tv[1] = 0;
    const running = o.running ?? true;
    this.sys.reset(running);
    this.gear.set(o.gearDown ?? !flying);
    this.wasDown = this.gear.down;
    this.wasUp = !this.gear.down;
    for (const w of this.wheels) w.reset();
    this.fcs.reset(flying);
    isa(this.pos[1], this.air, this.tempOffset);
    const gam = o.gamma ?? 0;
    let a = 0;
    if (flying) {
      const M = speed / this.air.a,
        qb = 0.5 * this.air.rho * speed * speed;
      a = alphaForCL((this.mass * G0 * Math.cos(gam)) / (qb * F22.S) / Math.cos(o.bank ?? 0), M);
      if (this.gear.down) a -= 0.055;
    }
    qfromEuler(this.q, o.heading, gam + a, o.bank ?? 0);
    this.vel[0] = Math.sin(o.heading) * Math.cos(gam) * speed;
    this.vel[1] = Math.sin(gam) * speed;
    this.vel[2] = -Math.cos(o.heading) * Math.cos(gam) * speed;
    const still = unrotate(_b, this.q, this.vel);
    this.sense(-still[2], still[0], -still[1]);
    this.nz = 1;
    this.nx = this.ny = 0;
    const th = o.throttle ?? (flying ? this.trimThrottle(speed, a) : 0);
    this.thr[0] = this.thr[1] = th;
    for (const e of this.eng) {
      if (running) e.setRunning(th);
      else e.setOff(this.air.T);
    }
    if (!flying) {
      this.wheels[0].x = GEAR.nose.statX;
      this.wheels[1].x = this.wheels[2].x = GEAR.main.statX;
    }
    if (running) {
      this.sys.sw.eng_l = this.sys.sw.eng_r = true;
    }
  }

  /** Lever position that balances drag in level flight at the current atmosphere. */
  trimThrottle(V: number, alpha: number): number {
    const M = V / this.air.a,
      qb = 0.5 * this.air.rho * V * V;
    const c = aeroTotal(
      { alpha, beta: 0, V, mach: M, qbar: qb, p: 0, q: 0, r: 0, hb: 10, gear: this.gear.down ? 1 : 0 },
      this.surf,
      this.co,
    );
    const need = (c.CD * qb * F22.S) / Math.cos(alpha) / 2;
    const probe = new Engine();
    let lo = 0,
      hi = 1;
    for (let i = 0; i < 12; i++) {
      const m = 0.5 * (lo + hi);
      probe.setRunning(m);
      for (let k = 0; k < 60; k++) probe.step(0.05, m, this.air, M, true, 0, true);
      if (probe.thrust < need) lo = m;
      else hi = m;
    }
    const t = 0.5 * (lo + hi);
    return t > THR.MIL && t < THR.AB + 0.01 ? THR.MIL : t;
  }

  /** Air data and attitude readings from the velocity through the air in body axes: forward, right, down. */
  private sense(ub: number, vb: number, wb: number) {
    const { vel } = this,
      V = Math.sqrt(ub * ub + vb * vb + wb * wb);
    this.V = this.tas = V;
    this.alpha = V > 1.5 ? Math.atan2(wb, ub) : 0;
    this.beta = V > 1.5 ? Math.asin(clamp(vb / V, -1, 1)) : 0;
    this.mach = V / this.air.a;
    this.qbar = 0.5 * this.air.rho * V * V;
    this.cas = casFromQc(impactPressure(Math.max(0, ub / this.air.a), this.air.p));
    const e = eulerOf(this.q);
    this.theta = e.pitch;
    this.phi = e.roll;
    this.psi = e.heading;
    this.groundSpeed = hyp(vel[0], vel[2]);
    this.vs = vel[1];
    this.gamma = Math.atan2(vel[1], this.groundSpeed);
    this.track = Math.atan2(vel[0], -vel[2]);
  }
  /** Height above ground without advancing time. */
  measureGround(world: SimWorld) {
    const g = world.ground(this.pos[0], this.pos[2], this.hit, this.pos[1]);
    this.groundH = g.h;
    this.agl = this.pos[1] - g.h;
    this.below = g.surf;
  }

  /** Advance one fixed time step. */
  step(dt: number, u: PilotInput, world: SimWorld, wind: Wind) {
    if (this.crashed) return;
    this.time += dt;
    const { pos, vel, q } = this;
    const mass = this.massProps();
    const ixx = F22.kxx * mass,
      iyy = F22.kyy * mass,
      izz = F22.kzz * mass,
      ixz = F22.kxz * mass;
    const cgz = lerp(0.05, -0.04, this.fuel / F22.fuelMax); // fuel burn moves the CG slightly aft

    // ------------------------------------------------------------------ air data
    this.measureGround(world);
    isa(pos[1], this.air, this.tempOffset);
    wind.step(dt, pos[1], this.agl, this.V, this.cloudiness);
    const rel = _a;
    rel[0] = vel[0] - wind.mean[0];
    rel[1] = vel[1] - wind.mean[1];
    rel[2] = vel[2] - wind.mean[2];
    const m = unrotate(_b, q, rel);
    const calm = sat(this.V / 25);
    const ub = -m[2] - wind.turb[0] * calm,
      vb = m[0] - wind.turb[1] * calm,
      wb = -m[1] - wind.turb[2] * calm;
    this.sense(ub, vb, wb);
    const V = this.V;

    // ------------------------------------------------------------------ systems, engines, fuel
    const [EL, ER] = this.eng;
    this.sys.step(dt, EL, ER);
    const sw = this.sys.sw;
    const fuel = this.fuel > 0.5 && this.sys.essential;
    this.thr[0] = slew(this.thr[0], u.thrL, 2.5, dt);
    this.thr[1] = slew(this.thr[1], u.thrR, 2.5, dt);
    for (let i = 0; i < 2; i++) {
      const en = this.eng[i],
        lit = en.abLit;
      en.step(
        dt,
        this.thr[i],
        this.air,
        this.mach,
        i ? sw.eng_r : sw.eng_l,
        this.sys.bleed(this.eng[1 - i]),
        fuel || (this.fuel > 0.5 && en.running),
      );
      if (en.abLit && !lit) this.events.push({ type: 'ablight', engine: i });
    }
    this.fuel = Math.max(0, this.fuel - (EL.fuelFlow + ER.fuelFlow) * dt);

    // ------------------------------------------------------------------ landing gear sequencing
    const hyd = this.sys.hyd;
    if (!u.gearDown && this.wow) this.gear.down = true;
    else this.gear.down = u.gearDown;
    this.gear.step(dt, hyd > 0.2 ? sat(hyd * 1.2) : 0);
    if (this.gear.allDown !== this.wasDown) {
      this.wasDown = this.gear.allDown;
      this.events.push({ type: 'gear', what: this.wasDown ? 'downlock' : 'unlock' });
    }
    if (this.gear.allUp !== this.wasUp) {
      this.wasUp = this.gear.allUp;
      this.events.push({ type: 'gear', what: this.wasUp ? 'uplock' : 'unlock' });
    }

    // ------------------------------------------------------------------ flight control system
    const s = this.s;
    s.alpha = this.alpha;
    s.beta = this.beta;
    s.V = V;
    s.mach = this.mach;
    s.qbar = this.qbar;
    s.p = this.p;
    s.q = this.qr;
    s.r = this.r;
    s.hb = this.agl / F22.b;
    s.gear = this.gear.drag;
    s.theta = this.theta;
    s.phi = this.phi;
    s.gamma = this.gamma;
    s.nz = this.nz;
    s.ny = this.ny;
    s.mass = mass;
    s.ixx = ixx;
    s.iyy = iyy;
    s.izz = izz;
    s.ixz = ixz;
    s.thrustL = EL.thrust;
    s.thrustR = ER.thrust;
    s.armZ = F22.nozzleZ - cgz;
    s.wowMain = this.wowMain;
    s.wowNose = this.wheels[0].onGround;
    s.ias = this.cas;
    s.mainArm = GEAR.main.z - cgz;
    this.fcs.tvc = sw.tvc;
    const c = this.fcs.update(dt, s, u, this.gear.leg[1]);
    const load = 1 / (1 + (this.qbar / 160000) ** 2);
    const S = this.surf,
      hp = this.sys.essential ? Math.max(hyd, 0.12 * sat(V / 60)) : hyd * 0.3;
    S.stabL = actuate(S.stabL, c.stabL, ACT.stab, hp, load, dt);
    S.stabR = actuate(S.stabR, c.stabR, ACT.stab, hp, load, dt);
    S.ailL = actuate(S.ailL, c.ailL, ACT.aileron, hp, load, dt);
    S.ailR = actuate(S.ailR, c.ailR, ACT.aileron, hp, load, dt);
    S.flapL = actuate(S.flapL, c.flapL, ACT.flaperon, hp, load, dt);
    S.flapR = actuate(S.flapR, c.flapR, ACT.flaperon, hp, load, dt);
    S.rudL = actuate(S.rudL, c.rudL, ACT.rudder, hp, load, dt);
    S.rudR = actuate(S.rudR, c.rudR, ACT.rudder, hp, load, dt);
    S.lef = actuate(S.lef, c.lef, ACT.lef, hp, load, dt);
    for (let i = 0; i < 2; i++)
      this.tv[i] = actuate(this.tv[i], this.eng[i].phase === 'off' ? 0 : c.tv, ACT.tv, hp, 1, dt);

    // ------------------------------------------------------------------ aerodynamic forces (model axes)
    const F = _f,
      M = _m;
    s.p += wind.rot[0] * calm;
    s.q += wind.rot[1] * calm;
    s.r += wind.rot[2] * calm;
    const k = aeroTotal(s, S, this.co);
    this.CL = k.CL;
    this.CD = k.CD;
    this.sep = k.sep;
    this.buffet = k.buffet * sat(this.qbar / 9000);
    const qS = this.qbar * F22.S,
      sa = Math.sin(this.alpha),
      ca = Math.cos(this.alpha);
    const iV = V > 0.5 ? 1 / V : 0;
    const Dv = k.CD * qS,
      Lv = k.CL * qS,
      Yv = k.CY * qS;
    // drag opposes the relative wind; lift is perpendicular to it in the plane of symmetry
    const Fxb = -Dv * ub * iV + Lv * sa,
      Fyb = -Dv * vb * iV + Yv,
      Fzb = -Dv * wb * iV - Lv * ca;
    F[0] = Fyb;
    F[1] = -Fzb;
    F[2] = -Fxb;
    let Mxb = k.Cl * qS * F22.b,
      Myb = k.Cm * qS * F22.c + Lv * ca * cgz * 1.0,
      Mzb = k.Cn * qS * F22.b - Fyb * cgz;
    M[0] = Myb;
    M[1] = -Mzb;
    M[2] = -Mxb;

    // ------------------------------------------------------------------ thrust, redirected by the nozzles
    for (let i = 0; i < 2; i++) {
      const T = this.eng[i].thrust,
        d = this.tv[i];
      _t[0] = 0;
      _t[1] = T * Math.sin(d);
      _t[2] = -T * Math.cos(d); // trailing edge down pushes the tail up
      _r[0] = i ? F22.engineY : -F22.engineY;
      _r[1] = F22.nozzleYUp;
      _r[2] = F22.nozzleZ - cgz;
      addForce(F, M, _t, _r);
    }

    // ------------------------------------------------------------------ wheels and hull contact
    this.contacts(dt, u, world, F, M, cgz);
    if (this.crashed) return;

    // ------------------------------------------------------------------ integrate
    const inv = 1 / mass;
    this.nx = (-F[2] * inv) / G0;
    this.ny = (F[0] * inv) / G0;
    const nz = (F[1] * inv) / G0;
    this.nz = nz;
    this.stress = Math.max(this.stress * (1 - dt * 0.5), Math.max(0, nz / F22.gMax, nz / F22.gMin));
    const A = rotate(_a, q, F);
    const ax = A[0] * inv,
      ay = A[1] * inv - G0,
      az = A[2] * inv;
    const L = -M[2],
      Mm = M[0],
      N = -M[1];
    const { p, qr: Q, r } = this;
    const l1 = L - Q * r * (izz - iyy) + ixz * p * Q,
      n1 = N - p * Q * (iyy - ixx) - ixz * Q * r;
    const G = ixx * izz - ixz * ixz;
    const np = p + ((izz * l1 + ixz * n1) / G) * dt;
    const nr = r + ((ixz * l1 + ixx * n1) / G) * dt;
    const nq = Q + ((Mm - p * r * (ixx - izz) - ixz * (p * p - r * r)) / iyy) * dt;
    const h = 0.5 * dt;
    pos[0] += vel[0] * dt + ax * h * dt;
    pos[1] += vel[1] * dt + ay * h * dt;
    pos[2] += vel[2] * dt + az * h * dt;
    vel[0] += ax * dt;
    vel[1] += ay * dt;
    vel[2] += az * dt;
    qintegrate(q, 0.5 * (Q + nq), -0.5 * (r + nr), -0.5 * (p + np), dt);
    this.p = np;
    this.qr = nq;
    this.r = nr;
    this.windBody[0] = wind.mean[0];
    this.windBody[1] = wind.mean[1];
    this.windBody[2] = wind.mean[2];
  }

  private contacts(dt: number, u: PilotInput, world: SimWorld, F: V3, M: V3, cgz: number) {
    const { pos, vel, q } = this;
    const wm = _w;
    wm[0] = this.qr;
    wm[1] = -this.r;
    wm[2] = -this.p; // angular velocity, model axes
    const up = rotate(_up, q, UP);
    const sp = Math.abs(this.groundSpeed);
    const steerMax = lerp(58, 4.5, sat((sp - 3) / 32)) * DEG;
    const pb = this.sys.sw.pbrake ? 1 : 0;
    const low = this.agl < 60;
    const nws = this.fcs.steer(u, this.psi, this.track, this.r, sp, this.onGround);
    let scrape = 0;
    for (let i = 0; i < 3; i++) {
      const w = this.wheels[i],
        leg = w.leg;
      const ready = this.gear.leg[i] > 0.985 && !w.failed;
      const brake = i === 0 ? 0 : Math.max(pb, i === 1 ? u.brakeL : u.brakeR) * Math.max(this.sys.hyd, 0.25);
      if (i === 0)
        w.steer = slew(
          w.steer,
          this.gear.leg[0] > 0.98 ? clamp(nws * 1.05, -1, 1) * steerMax * (this.sys.hyd > 0.2 ? 1 : 0) : 0,
          1.3,
          dt,
        );
      let touching = false;
      if (ready && low) {
        const lp = _r;
        lp[0] = w.side * leg.x;
        lp[1] = -1.81 - leg.statX;
        lp[2] = leg.z - cgz;
        const wp = rotate(_t, q, lp);
        const px = pos[0] + wp[0],
          py = pos[1] + wp[1],
          pz = pos[2] + wp[2];
        const g = world.ground(px, pz, this.hit, py);
        const f = FRICTION[g.surf];
        // pavement and rough-field profile, felt through the struts
        const bump =
          f.rough *
          (Math.sin(px * 1.7 + pz * 2.3) + Math.sin(px * 0.61 - pz * 0.47) * 1.4 + Math.sin(px * 5.1 + 1.0) * 0.4);
        const nu = Math.max(0.35, up[0] * g.nx + up[1] * g.ny + up[2] * g.nz);
        const depth = ((g.h + bump - py) * g.ny) / nu;
        if (depth > 0 && up[1] > 0.3) {
          if (g.surf === SURF.WATER) {
            this.crash('water');
            return;
          }
          const x = Math.min(depth, leg.travel * 1.1);
          lp[1] += x; // contact patch on the ground
          const vm = cross(_c, wm, lp);
          const vw = rotate(_c, q, vm);
          vw[0] += vel[0];
          vw[1] += vel[1];
          vw[2] += vel[2];
          const vn = vw[0] * g.nx + vw[1] * g.ny + vw[2] * g.nz;
          const rate = -vn / nu;
          if (x >= w.x - 2.6 * dt) {
            touching = true;
            const N = w.strut(x, rate);
            if (!w.onGround && w.load === 0) {
              // a wheel that merely skips over a joint or lightens in a turn does not count as a landing
              if (w.air > 0.2 || rate > 0.6)
                this.events.push({
                  type: 'touchdown',
                  wheel: i,
                  sink: Math.max(0, rate),
                  speed: this.groundSpeed,
                  surf: g.surf,
                });
              w.air = 0;
              if (rate > 6.4) {
                if (rate > 9) {
                  this.crash('hardlanding');
                  return;
                }
                this.collapse(i);
              }
            }
            if (N > leg.stat * 6.2) this.collapse(i);
            // wheel heading projected on the ground plane
            const cs = Math.cos(w.steer),
              sn = Math.sin(w.steer);
            const fd = rotate(_d, q, setv(_e, sn, 0, -cs));
            const fn = fd[0] * g.nx + fd[1] * g.ny + fd[2] * g.nz;
            fd[0] -= fn * g.nx;
            fd[1] -= fn * g.ny;
            fd[2] -= fn * g.nz;
            const fl = hyp3(fd[0], fd[1], fd[2]) || 1;
            fd[0] /= fl;
            fd[1] /= fl;
            fd[2] /= fl;
            const sd = cross(_e, fd, setv(_g, g.nx, g.ny, g.nz));
            const vx = vw[0] * fd[0] + vw[1] * fd[1] + vw[2] * fd[2],
              vy = vw[0] * sd[0] + vw[1] * sd[1] + vw[2] * sd[2];
            w.tyre(dt, vx, vy, N, brake, f.mu, f.roll);
            const Fw = _g;
            for (let j = 0; j < 3; j++) Fw[j] = fd[j] * w.fx + sd[j] * w.fy;
            Fw[0] += g.nx * N;
            Fw[1] += g.ny * N;
            Fw[2] += g.nz * N;
            addForce(F, M, unrotate(_g, q, Fw), lp);
            w.x = x;
            w.load = N;
            w.onGround = true;
            w.surf = g.surf;
          }
        }
      }
      if (!touching) {
        w.x = slew(w.x, 0, 1.6, dt);
        w.spinDown(dt, this.gear.leg[i] < 0.95 ? 1 : 0);
      }
      w.angle += w.omega * dt;
    }
    // ---- airframe against terrain, water and structures
    if (low || this.structureNear(world)) {
      for (const h of HULL) {
        const lp = setv(_r, h[0], h[1], h[2] - cgz);
        const wp = rotate(_t, q, lp);
        const px = pos[0] + wp[0],
          py = pos[1] + wp[1],
          pz = pos[2] + wp[2];
        if (world.solid(px, py, pz)) {
          this.crash('structure');
          return;
        }
        const g = world.ground(px, pz, this.hit, py);
        const depth = (g.h - py) * g.ny;
        if (depth <= 0) continue;
        const vm = cross(_c, wm, lp);
        const vw = rotate(_c, q, vm);
        vw[0] += vel[0];
        vw[1] += vel[1];
        vw[2] += vel[2];
        const vn = vw[0] * g.nx + vw[1] * g.ny + vw[2] * g.nz;
        const speed = hyp3(vw[0], vw[1], vw[2]);
        if (g.surf === SURF.WATER && speed > 6) {
          this.crash('water');
          return;
        }
        const paved = g.surf === SURF.CONCRETE || g.surf === SURF.ASPHALT || g.surf === SURF.CLAY;
        if (vn < -5.2 || depth > 0.9 || (!paved && speed > 62)) {
          this.crash(paved && this.wheels[1].failed && this.wheels[2].failed ? 'hardlanding' : 'terrain');
          return;
        }
        const N = Math.max(0, HULL_K * depth - HULL_C * vn);
        const tx = vw[0] - vn * g.nx,
          ty = vw[1] - vn * g.ny,
          tz = vw[2] - vn * g.nz,
          ts = hyp3(tx, ty, tz);
        const mu = ((paved ? 0.34 : 0.55) * N) / Math.max(0.6, ts);
        const Fw = setv(_g, g.nx * N - tx * mu, g.ny * N - ty * mu, g.nz * N - tz * mu);
        addForce(F, M, unrotate(_g, q, Fw), lp);
        if (ts > 3) scrape = Math.max(scrape, N);
      }
    }
    // a wreck that has slid to a halt ends the flight
    if (low && sp < 1.2 && this.agl < 1.9 && this.wheels.some((w) => w.failed)) {
      this.crash('hardlanding');
      return;
    }
    this.scrapeT -= dt;
    if (scrape > 2000 && this.scrapeT <= 0) {
      this.scrapeT = 0.05;
      this.events.push({ type: 'scrape', force: scrape });
    }
  }
  private structureNear(world: SimWorld) {
    return this.agl < 700 && (world.solid(this.pos[0], this.pos[1], this.pos[2]) || this.agl < 420);
  }

  private collapse(i: number) {
    if (this.wheels[i].failed) return;
    this.wheels[i].failed = true;
    this.gear.broken[i] = true;
    this.events.push({ type: 'collapse', wheel: i });
  }
  crash(reason: CrashReason) {
    const speed = Math.hypot(...this.vel);
    this.crashed = reason;
    this.destroyed = speed > 20;
    this.events.push({ type: 'crash', reason, speed, vel: [...this.vel] });
    // the simulation ends here: everything has come to rest and the engines have stopped
    this.vel.fill(0);
    this.p = this.qr = this.r = 0;
    this.nz = 1;
    this.V =
      this.tas =
      this.cas =
      this.mach =
      this.qbar =
      this.vs =
      this.groundSpeed =
      this.alpha =
      this.beta =
      this.nx =
      this.ny =
      this.buffet =
        0;
    for (const e of this.eng) e.setOff(this.air.T);
  }
  /** Smoothed pilot-body reaction used by the cockpit camera and pilot animation. */
  readonly reaction: V3 = [0, 0, 0];
  updateReaction(dt: number) {
    this.reaction[0] = damp(this.reaction[0], this.ny, 6, dt);
    this.reaction[1] = damp(this.reaction[1], this.nz - 1, 6, dt);
    this.reaction[2] = damp(this.reaction[2], this.nx, 6, dt);
  }
}

function addForce(F: V3, M: V3, f: V3, r: V3) {
  F[0] += f[0];
  F[1] += f[1];
  F[2] += f[2];
  M[0] += r[1] * f[2] - r[2] * f[1];
  M[1] += r[2] * f[0] - r[0] * f[2];
  M[2] += r[0] * f[1] - r[1] * f[0];
}
function setv(o: V3, x: number, y: number, z: number): V3 {
  o[0] = x;
  o[1] = y;
  o[2] = z;
  return o;
}
const UP: V3 = [0, 1, 0];
const _a: V3 = [0, 0, 0],
  _b: V3 = [0, 0, 0],
  _c: V3 = [0, 0, 0],
  _d: V3 = [0, 0, 0],
  _e: V3 = [0, 0, 0],
  _f: V3 = [0, 0, 0],
  _g: V3 = [0, 0, 0];
const _m: V3 = [0, 0, 0],
  _r: V3 = [0, 0, 0],
  _t: V3 = [0, 0, 0],
  _w: V3 = [0, 0, 0],
  _up: V3 = [0, 0, 0];
