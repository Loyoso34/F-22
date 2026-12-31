/// <reference types="node" />
/** The large airport as a pilot uses it: every runway from both ends, and the way from each of them to the stands and back. */
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildField } from '../src/airfield/build';
import { STANDS, TAXI } from '../src/airfield/hub/plan';
import { exitLine } from '../src/airfield/markings';
import { inSolid } from '../src/airfield/solid';
import { DEG, KT, clamp, wrapPi } from '../src/core/math';
import { Aircraft, newInput } from '../src/sim/aircraft';
import type { SimEvent } from '../src/sim/aircraft';
import { SURF } from '../src/sim/gear';
import type { GroundHit, SimWorld } from '../src/sim/gear';
import { Wind } from '../src/sim/wind';
import { threshold } from '../src/world/design';
import { simWorld } from '../src/world/ground';
import { HUB, HUB_FIELD } from '../src/world/hub';
import { WORLD_FILES, decodeWorld } from '../src/world/protocol';
import { WorldShape } from '../src/world/shape';
import { Pilot } from './pilot';

let S: WorldShape, world: SimWorld;
beforeAll(async () => {
  const f: Record<string, Uint8Array> = {};
  for (const n of WORLD_FILES) f[n] = new Uint8Array(readFileSync('public/assets/world/' + n));
  S = new WorldShape(await decodeWorld(f));
  const { solids } = buildField(HUB_FIELD, S);
  world = simWorld(S, [(x, y, z) => inSolid(solids, x, y, z), (x, y, z) => S.roads.hit(x, y, z)]);
});
type P2 = readonly number[];
const hit: GroundHit = { h: 0, nx: 0, ny: 1, nz: 0, surf: 0 };
/** An aircraft with its pilot, and what happened to it. */
function crew(from: number) {
  const ac = new Aircraft(),
    u = newInput(),
    wind = new Wind(),
    P = new Pilot(ac, u),
    log = { stray: 0, events: [] as SimEvent[] };
  wind.settings = { speed: 5, from, turbulence: 0.15, gust: 0.1 };
  const fly = (limit: number, step: () => boolean) => {
    let done = false;
    for (let n = 0; n < limit * 120 && !ac.crashed && !(done = n > 1 && step()); n++) {
      ac.step(1 / 120, u, world, wind);
      log.events.push(...ac.events);
      ac.events.length = 0;
      if (!ac.wow) continue;
      const s = world.ground(ac.pos[0], ac.pos[2], hit).surf;
      if (s !== SURF.CONCRETE && s !== SURF.ASPHALT) log.stray++;
    }
    return ac.crashed
      ? `crashed: ${ac.crashed} at ${ac.pos.map(Math.round)}`
      : done || `too late at ${ac.pos.map(Math.round)}`;
  };
  return { ac, u, P, log, fly };
}

/** Middle lines of everything that aircraft roll on, as a net in which these places are knots, too. */
function net(goals: readonly P2[]) {
  const lines: { a: P2; b: P2; cost: number; cut: number[] }[] = [],
    add = (p: readonly P2[], cost: number) => {
      for (let i = 1; i < p.length; i++) lines.push({ a: p[i - 1], b: p[i], cost, cut: [0, 1] });
    };
  for (const r of HUB_FIELD.runways) {
    const [x, z, h] = [r.x * 1000, r.z * 1000, r.len / 2];
    add([[x - h, z], [x + h, z]], 8); // prettier-ignore
  }
  for (const t of HUB_FIELD.taxiways) add(t.pts.map((p) => [p[0] * 1000, p[1] * 1000]), 1); // prettier-ignore
  for (const t of TAXI) add(t, 1);
  const along = (p: P2, a: P2, b: P2) => {
    const [ex, ez] = [b[0] - a[0], b[1] - a[1]],
      s = clamp(((p[0] - a[0]) * ex + (p[1] - a[1]) * ez) / (ex * ex + ez * ez), 0, 1);
    return [s, Math.hypot(p[0] - a[0] - ex * s, p[1] - a[1] - ez * s)];
  };
  for (const g of goals) {
    const l = lines.reduce((m, q) => (along(g, q.a, q.b)[1] < along(g, m.a, m.b)[1] ? q : m)),
      [s, d] = along(g, l.a, l.b);
    expect(d, `line to ${g}`).toBeLessThan(1);
    l.cut.push(s);
  }
  for (const p of lines)
    for (const q of lines) {
      if (p === q) continue;
      const [dx, dz, ex, ez] = [p.b[0] - p.a[0], p.b[1] - p.a[1], q.b[0] - q.a[0], q.b[1] - q.a[1]],
        D = dx * ez - dz * ex,
        l = Math.hypot(dx, dz);
      if (Math.abs(D) < 1e-4 * l * Math.hypot(ex, ez)) continue;
      const s = ((q.a[0] - p.a[0]) * ez - (q.a[1] - p.a[1]) * ex) / D,
        t = ((q.a[0] - p.a[0]) * dz - (q.a[1] - p.a[1]) * dx) / D,
        e = 3 / Math.hypot(ex, ez);
      if (t > -e && t < 1 + e && s > -3 / l && s < 1 + 3 / l) p.cut.push(clamp(s, 0, 1));
    }
  const at: P2[] = [],
    to: { k: number; d: number }[][] = [],
    node = (p: P2) => {
      let k = at.findIndex((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 4);
      if (k < 0) {
        k = at.push(p) - 1;
        to.push([]);
      }
      return k;
    };
  for (const { a, b, cost, cut } of lines) {
    const c = cut.sort((p, q) => p - q).map((s) => node([a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s]));
    for (let i = 1; i < c.length; i++) {
      if (c[i] === c[i - 1]) continue;
      const d = Math.hypot(at[c[i]][0] - at[c[i - 1]][0], at[c[i]][1] - at[c[i - 1]][1]) * cost;
      to[c[i]].push({ k: c[i - 1], d });
      to[c[i - 1]].push({ k: c[i], d });
    }
  }
  /**
   * The shortest way without turning back on the spot; `dir` is the direction in which the aircraft stands. What has been reached is not a
   * knot but a stretch between two of them, for from there it depends on where one comes from.
   */
  return (p: P2, q: P2, dir?: P2): P2[] => {
    const [start, end, n] = [node(p), node(q), at.length],
      dist = new Map<number, number>(),
      from = new Map<number, number>(),
      open = new Set<number>(),
      go = (k: number, d0: number, u: P2 | undefined, last: number) => {
        for (const e of to[k]) {
          const v = [at[e.k][0] - at[k][0], at[e.k][1] - at[k][1]];
          if (u && u[0] * v[0] + u[1] * v[1] < -0.3 * Math.hypot(...u) * Math.hypot(...v)) continue;
          const s = k * n + e.k,
            d = d0 + e.d;
          if (d >= (dist.get(s) ?? 1e9)) continue;
          dist.set(s, d);
          from.set(s, last);
          open.add(s);
        }
      };
    go(start, 0, dir, -1);
    while (open.size) {
      let s = -1;
      for (const o of open) if (s < 0 || dist.get(o)! < dist.get(s)!) s = o;
      open.delete(s);
      const [a, b] = [at[Math.floor(s / n)], at[s % n]];
      if (s % n === end) {
        const o: P2[] = [];
        for (let k = s; k >= 0; k = from.get(k)!) o.unshift(at[k % n]);
        return [at[start], ...o];
      }
      go(s % n, dist.get(s)!, [b[0] - a[0], b[1] - a[1]], s);
    }
    return [];
  };
}
/** Corners as the painted lines take them. */
function smooth(p: readonly P2[]): P2[] {
  const o: P2[] = [p[0]];
  for (let i = 1; i < p.length - 1; i++) {
    const [a, c, b] = [p[i - 1], p[i], p[i + 1]],
      [l, m] = [Math.hypot(a[0] - c[0], a[1] - c[1]), Math.hypot(b[0] - c[0], b[1] - c[1])],
      r = Math.min(34, l / 2, m / 2);
    for (let k = 0; k <= 6; k++) {
      const t = k / 6,
        [x, y] = [((1 - t) ** 2 * r) / l, (t * t * r) / m];
      o.push([c[0] + (a[0] - c[0]) * x + (b[0] - c[0]) * y, c[1] + (a[1] - c[1]) * x + (b[1] - c[1]) * y]);
    }
  }
  o.push(p[p.length - 1]);
  return o;
}
/** Where the line of a stand leaves the lane, and that line's points as far as the nose wheel goes. */
const mouth = (s: (typeof STANDS)[number]): P2 => [s.x - Math.sin(s.hdg) * s.lane, s.z + Math.cos(s.hdg) * s.lane],
  stop = (s: (typeof STANDS)[number]): P2 => [s.x - Math.sin(s.hdg) * 13, s.z + Math.cos(s.hdg) * 13];

describe('Meridian International in use', () => {
  it('can be landed on from both ends of every runway', () => {
    for (const r of HUB_FIELD.runways)
      for (const e of [0, 1] as const) {
        const name = r.names[e],
          h = (r.hdg + e * 180) * DEG,
          u = [Math.sin(h), -Math.cos(h)],
          T = threshold(r, e),
          { ac, u: c, P, log, fly } = crew(r.hdg + e * 180 + 20),
          along = () => (ac.pos[0] - T[0]) * u[0] + (ac.pos[2] - T[1]) * u[1],
          right = () => -(ac.pos[0] - T[0]) * u[1] + (ac.pos[2] - T[1]) * u[0],
          track = (k: number, most: number) => h - clamp(right() * k, -most, most);
        ac.init({
          pos: [
            T[0] - u[0] * 2600 - u[1] * 25,
            HUB.elev + 1.8 + 2900 * Math.tan(3 * DEG),
            T[1] - u[1] * 2600 + u[0] * 25,
          ],
          heading: h,
          speed: 84,
          gamma: -3 * DEG,
          fuel: 0.3,
          gearDown: true,
          throttle: 0.2,
        });
        c.gearDown = true;
        expect(
          fly(90, () => {
            const low = (300 - along()) * Math.tan(3 * DEG) + HUB.elev + 1.8 - ac.pos[1];
            P.fly(track(0.0022, 0.3), clamp(-3 * DEG + low * 0.004, -6 * DEG, 2 * DEG), 30 * DEG);
            P.speed(150);
            return ac.agl < 15;
          }),
          name,
        ).toBe(true);
        expect(
          fly(20, () => {
            P.fly(
              track(0.004, 0.1),
              Math.max(-3.2 * DEG, (-0.5 - Math.max(0, ac.agl - 1.8) / 3.6) / ac.tas),
              8 * DEG,
              1.7,
            );
            c.thrL = c.thrR = ac.agl > 6 ? 0.1 : 0;
            return ac.wheels[1].load > 0 && ac.wheels[2].load > 0;
          }),
          name,
        ).toBe(true);
        expect(along(), name).toBeGreaterThan(80);
        expect(along(), name).toBeLessThan(1100);
        expect(
          fly(60, () => {
            c.roll = 0;
            c.airbrake = 1;
            c.pitch = ac.cas > 95 * KT ? clamp((11 * DEG - ac.theta) * 3, -0.3, 0.3) : -0.1;
            c.yaw = clamp(right() * -0.02 + wrapPi(h - ac.psi) * 3, -1, 1);
            c.brakeL = c.brakeR = ac.cas < 110 * KT ? 0.8 : 0;
            return ac.groundSpeed < 0.1;
          }),
          name,
        ).toBe(true);
        for (const v of log.events) if (v.type === 'touchdown') expect(v.sink, name).toBeLessThan(2.8);
        expect(Math.abs(right()), name).toBeLessThan(8);
        expect(along(), name).toBeLessThan(r.len - 700);
        expect(log.stray, name).toBe(0);
      }
  }, 60000);
  it('leads from every fast exit to every stand and from there to every runway, on even ground and with room for the wings', () => {
    const outs = HUB_FIELD.taxiways.filter((t) => t.rapid).map((t) => exitLine(HUB_FIELD, t)),
      starts = HUB_FIELD.runways.flatMap((r) =>
        [1, -1].map((e) => [r.x * 1000 - e * (r.len / 2 - 250), r.z * 1000, e] as const),
      ),
      stands = STANDS.filter((s) => s.lane < 300),
      way = net([...outs.map((o) => o[o.length - 1]), ...starts, ...stands.map(mouth)]),
      h: GroundHit = { ...hit };
    expect(outs.length).toBe(14);
    let metres = 0;
    /** rolls along a line and looks at the ground below the wheels and at the space around the aircraft */
    const roll = (p: P2[], name: string) => {
      for (let i = 1; i < p.length; i++) {
        const [ax, az] = p[i - 1],
          l = Math.hypot(p[i][0] - ax, p[i][1] - az);
        if (l < 0.01) continue;
        const [ux, uz] = [(p[i][0] - ax) / l, (p[i][1] - az) / l];
        metres += l;
        for (let t = 0; t < l; t += 5) {
          const [x, z] = [ax + ux * t, az + uz * t];
          for (const [f, r] of [
            [0, -1.7],
            [0, 1.7],
            [6, 0],
          ] as const) {
            // prettier-ignore
            world.ground(x + ux * f - uz * r, z + uz * f + ux * r, h);
            if (h.surf !== SURF.CONCRETE && h.surf !== SURF.ASPHALT) throw new Error(`${name}: off the pavement at ${x | 0}, ${z | 0}`); // prettier-ignore
            if (Math.abs(h.h - HUB.elev) > 0.02) throw new Error(`${name}: ${h.h} m high at ${x | 0}, ${z | 0}`);
          }
          for (const [f, r] of [
            [9, 0],
            [2, -7],
            [2, 7],
            [-3, -7],
            [-3, 7],
            [-9, -4],
            [-9, 4],
          ] as const)
            // prettier-ignore
            for (const y of [0.8, 3])
              if (world.solid(x + ux * f - uz * r, h.h + y, z + uz * f + ux * r))
                throw new Error(`${name}: something stands at ${x | 0}, ${z | 0}`);
        }
      }
    };
    for (const [i, o] of outs.entries()) roll(o, `fast exit ${i}`);
    const end = (o: P2[]) => {
      const [a, b] = o.slice(-2);
      return [b[0] - a[0], b[1] - a[1]];
    };
    stands.forEach((s, i) => {
      const o = outs[i % outs.length],
        w = way(o[o.length - 1], mouth(s), end(o));
      expect(w.length, `way to ${s.name}`).toBeGreaterThan(1);
      roll(smooth([...w, stop(s)]).slice(0, s.plane < 0 ? undefined : -3), `to ${s.name}`);
      const t = starts[(i * 5) % starts.length],
        v = way(mouth(s), t);
      expect(v.length, `way from ${s.name}`).toBeGreaterThan(1);
      roll(smooth([...v, [t[0] + t[2] * 200, t[1]]]), `from ${s.name}`);
    });
    expect(metres).toBeGreaterThan(300e3);
  }, 60000);
  it('is rolled on by the F-22 from the landing to a free stand and on to the next take-off', () => {
    const o = exitLine(
        HUB_FIELD,
        HUB_FIELD.taxiways.find((t) => t.name === 'A6')!,
      ),
      s = STANDS.find((q) => q.name.startsWith('F') && q.plane < 0 && q.lane < 300)!,
      r = HUB_FIELD.runways[0],
      start: P2 = [r.x * 1000 - r.len / 2 + 250, r.z * 1000],
      way = net([o[o.length - 1], mouth(s), start]),
      { ac, u, P, log, fly } = crew(100),
      place = (x: number, z: number, h: number) => {
        ac.init({ pos: [x, HUB.elev + 1.81, z], heading: h, fuel: 0.4, gearDown: true });
        ac.sys.sw.pbrake = false;
        u.gearDown = true;
      },
      roll = (p: P2[], name: string) => {
        P.next();
        let far = 0,
          worst = '';
        const l = p.reduce((m, q, i) => m + (i ? Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) : 0), 0),
          done = fly(l / 4 + 60, () => {
            let d = 1e9;
            for (let i = 1; i < p.length; i++) {
              const [ex, ez] = [p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]],
                [x, z] = [ac.pos[0] - p[i - 1][0], ac.pos[2] - p[i - 1][1]],
                t = clamp((x * ex + z * ez) / (ex * ex + ez * ez || 1), 0, 1);
              d = Math.min(d, Math.hypot(x - ex * t, z - ez * t));
            }
            if (d > far && process.env.WAY)
              worst = `${ac.pos.map(Math.round)} off ${d.toFixed(1)} at ${ac.groundSpeed.toFixed(1)} m/s hdg ${(ac.psi / DEG).toFixed(0)}`;
            far = Math.max(far, d);
            return P.taxi(p as [number, number][], 13) < 9;
          });
        expect(done, name).toBe(true);
        if (process.env.WAY) console.log(name, worst, Math.round(l), 'm');
        else expect(far, name).toBeLessThan(6);
        expect(
          fly(20, () => P.halt() < 0.05),
          name,
        ).toBe(true);
        u.brakeL = u.brakeR = 0;
      };
    place(o[0][0] + 160, r.z * 1000, 270 * DEG);
    roll([[ac.pos[0], ac.pos[2]], ...o], 'fast exit');
    const [a, b] = o.slice(-2);
    roll(
      [[ac.pos[0], ac.pos[2]], ...smooth([...way(b, mouth(s), [b[0] - a[0], b[1] - a[1]]), stop(s)])],
      `to ${s.name}`,
    );
    // pushed back onto the lane
    const w = way(mouth(s), start);
    place(w[0][0], w[0][1], Math.atan2(w[1][0] - w[0][0], w[0][1] - w[1][1]));
    roll(smooth([...w, [start[0] + 150, start[1]]]), 'to the runway');
    expect(log.stray).toBe(0);
    expect(Math.abs(ac.pos[2] - start[1])).toBeLessThan(3);
    P.next();
    expect(
      fly(40, () => {
        u.thrL = u.thrR = 1;
        u.yaw = clamp((ac.pos[2] - start[1]) * -0.02 + wrapPi(90 * DEG - ac.psi) * 3, -1, 1);
        u.pitch = ac.cas > 138 * KT ? 0.35 : 0;
        return ac.agl > 60;
      }),
      'take-off',
    ).toBe(true);
    expect(log.stray).toBe(0);
  }, 60000);
});
