/// <reference types="node" />
/** One whole flight in the real world data, flown by a scripted pilot who has nothing but the player's controls. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { buildField } from '../src/airfield/build';
import { inSolid } from '../src/airfield/solid';
import { DEG, KT, clamp } from '../src/core/math';
import { Aircraft, newInput } from '../src/sim/aircraft';
import type { SimEvent } from '../src/sim/aircraft';
import { SURF } from '../src/sim/gear';
import type { GroundHit } from '../src/sim/gear';
import { Wind } from '../src/sim/wind';
import { AIRFIELDS, LINE } from '../src/world/design';
import { simWorld } from '../src/world/ground';
import { WORLD_FILES, decodeWorld } from '../src/world/protocol';
import { WorldShape } from '../src/world/shape';
import { Pilot } from './pilot';

it('goes from a cold flight line to a full stop on the runway it left', async () => {
  const f: Record<string, Uint8Array> = {};
  for (const n of WORLD_FILES) f[n] = new Uint8Array(readFileSync('public/assets/world/' + n));
  const S = new WorldShape(await decodeWorld(f)),
    solids = buildField(AIRFIELDS[0], S).solids,
    world = simWorld(S, [(x, y, z) => inSolid(solids, x, y, z), (x, y, z) => S.roads.hit(x, y, z)]);
  const ac = new Aircraft(),
    u = newInput(),
    wind = new Wind(),
    P = new Pilot(ac, u);
  wind.settings = { speed: 5.5, from: 110, turbulence: 0.2, gust: 0.1 };
  const X = LINE.x + 2 * LINE.pitch,
    Z = -14600,
    hit: GroundHit = { h: 0, nx: 0, ny: 1, nz: 0, surf: 0 },
    h0 = world.ground(X, LINE.z, hit).h;
  ac.init({ pos: [X, h0 + 1.81, LINE.z], heading: Math.PI, running: false, fuel: 0.45, gearDown: true });
  let t = 0,
    stray = 0;
  const events: SimEvent[] = [];
  const phase = (name: string, limit: number, step: () => boolean) => {
    const t0 = t;
    let done = false;
    while (!(done = step()) && t - t0 < limit && !ac.crashed) {
      ac.step(1 / 120, u, world, wind);
      t += 1 / 120;
      events.push(...ac.events);
      ac.events.length = 0;
      if (ac.agl < 2.3 && ac.groundSpeed > 0.5) {
        const s = world.ground(ac.pos[0], ac.pos[2], hit).surf;
        if (s !== SURF.CONCRETE && s !== SURF.ASPHALT) stray++;
      }
    }
    expect(`${name}: ${ac.crashed ?? (done ? 'done' : `not finished at ${ac.pos.map(Math.round)}`)}`).toBe(
      `${name}: done`,
    );
    return t - t0;
  };
  const centre = () => clamp((ac.pos[2] - Z) * -0.02 + (90 * DEG - ac.psi) * 3, -1, 1);

  ac.sys.autoStart();
  expect(phase('engine start', 90, () => ac.eng.every((e) => e.n2 > 0.6))).toBeLessThan(60);
  ac.sys.sw.pbrake = false;
  ac.sys.sw.canopy = false;
  const arc = (cx: number, cz: number, r: number, a0: number, a1: number) =>
    Array.from({ length: 6 }, (_, i) => {
      const a = (a0 + ((a1 - a0) * i) / 5) * DEG;
      return [cx + Math.sin(a) * r, cz - Math.cos(a) * r] as const;
    });
  const route = [
    [X, LINE.z + 24] as const,
    ...arc(X - 34, -12148, 34, 90, 180),
    [11500, -12114] as const,
    ...arc(11490, -12154, 40, 180, 270),
    [11450, -12250] as const,
    [11450, -12900] as const,
    [11485, -13250] as const,
    [11520, -13600] as const,
    [11620, -13830] as const,
    [11750, -14100] as const,
    [11950, -14240] as const,
    [12200, -14410] as const,
    [12298, -14410] as const,
    ...arc(12300, -14440, 30, 180, 90),
    [12330, -14560] as const,
    [12345, -14590] as const,
    [12375, Z] as const,
    [12420, Z] as const,
  ];
  P.next();
  phase('taxi', 600, () => P.taxi(route, 10) < 8);
  phase('hold', 20, () => P.halt() < 0.05);
  expect(stray).toBe(0);

  P.next();
  u.brakeL = u.brakeR = 0;
  const x0 = ac.pos[0];
  phase('take-off', 30, () => {
    u.thrL = u.thrR = 1;
    u.yaw = centre();
    u.pitch = ac.cas > 138 * KT ? 0.35 : 0;
    return ac.agl > 8;
  });
  expect(ac.pos[0] - x0).toBeLessThan(700);
  expect(Math.abs(ac.pos[2] - Z)).toBeLessThan(12);
  u.gearDown = false;
  phase('climb', 40, () => {
    P.fly(90 * DEG, 12 * DEG);
    u.thrL = u.thrR = 0.78;
    return ac.pos[1] > 500;
  });
  expect(ac.gear.leg.every((l) => l < 0.01)).toBe(true);
  P.next();
  phase('crosswind', 90, () => {
    P.fly(0, P.climbTo(700, 6 * DEG));
    P.speed(280);
    return ac.pos[2] < -18500;
  });
  phase('downwind', 180, () => {
    P.fly(270 * DEG, P.climbTo(700, 6 * DEG));
    P.speed(260);
    return ac.pos[0] < 3500;
  });
  phase('base', 120, () => {
    P.fly(180 * DEG, P.climbTo(620, 5 * DEG));
    P.speed(210);
    u.gearDown = ac.cas < 240 * KT;
    return ac.pos[2] > -16300;
  });
  phase('final', 240, () => {
    const e = Math.max(0, 12630 - ac.pos[0]) * Math.tan(3 * DEG) + 5.2 - ac.pos[1];
    P.fly(
      90 * DEG - clamp((ac.pos[2] - Z) * 0.0016, -0.5, 0.5),
      clamp(-3 * DEG + e * 0.0035, -6 * DEG, 2 * DEG),
      30 * DEG,
    );
    P.speed(150);
    return ac.agl < 15;
  });
  events.length = 0;
  phase('flare', 20, () => {
    P.fly(
      90 * DEG - clamp((ac.pos[2] - Z) * 0.004, -0.1, 0.1),
      Math.max(-3.2 * DEG, (-0.5 - Math.max(0, ac.agl - 1.8) / 3.6) / ac.tas),
      8 * DEG,
      1.7,
    );
    u.thrL = u.thrR = ac.agl > 6 ? 0.1 : 0;
    return ac.wheels[1].load > 0 && ac.wheels[2].load > 0;
  });
  const down = events.filter((e) => e.type === 'touchdown');
  expect(down.length).toBeGreaterThan(0);
  for (const e of down) expect(e.sink).toBeLessThan(2.5);
  expect(ac.pos[0]).toBeGreaterThan(12300);
  expect(ac.pos[0]).toBeLessThan(13300);
  phase('roll-out', 60, () => {
    u.roll = 0;
    u.airbrake = 1;
    u.pitch = ac.cas > 95 * KT ? clamp((11 * DEG - ac.theta) * 3, -0.3, 0.3) : -0.1;
    u.yaw = centre();
    u.brakeL = u.brakeR = ac.cas < 110 * KT ? 0.8 : 0;
    return ac.groundSpeed < 0.1;
  });
  expect(Math.abs(ac.pos[2] - Z)).toBeLessThan(6);
  expect(ac.pos[0]).toBeLessThan(14600);
  expect(stray).toBe(0);
  expect(events.some((e) => e.type === 'collapse')).toBe(false);
}, 60000);
