/** The main apron of Meridian International: grass where nobody rolls or drives, roads that all lead to each other, lines that end in others. */
import { describe, expect, it } from 'vitest';
import { middles, TURN } from '../src/airfield/hub/lanes';
import { NARROW, STANDS, TAXI, WIDE } from '../src/airfield/hub/plan';
import { besideRoad, CROSSINGS, NET, rim, toRoad, WIDE as WIDTH } from '../src/airfield/hub/roads';
import { fieldFrame, fieldSdf, SDF_CELL } from '../src/airfield/surface';
import { HUB, HUB_FIELD, LANES } from '../src/world/hub';
import { Poly } from '../src/world/shape';

const lawns = HUB_FIELD.lawns!,
  polys = lawns.map((p) => new Poly(p));
const away = (p: readonly number[], a: readonly number[], b: readonly number[]) => {
  const [ex, ez] = [b[0] - a[0], b[1] - a[1]],
    t = Math.max(0, Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ez) / (ex * ex + ez * ez)));
  return Math.hypot(p[0] - a[0] - ex * t, p[1] - a[1] - ez * t);
};
/** Do two stretches of road cross? */
const cross = (a: readonly number[], b: readonly number[], c: readonly number[], d: readonly number[]) => {
  const side = (p: readonly number[], q: readonly number[], r: readonly number[]) =>
    Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
};
const sdf = fieldSdf(HUB_FIELD),
  f = fieldFrame(HUB_FIELD),
  /** metres inside the pavement and inside the concrete, as drawn */
  drawn = (x: number, z: number) => {
    const k = Math.round((z - f.z0) / SDF_CELL - 0.5) * f.nx + Math.round((x - f.x0) / SDF_CELL - 0.5);
    return [0, 1].map((n) => ((sdf[k * 2 + n] - 127.5) / 127.5) * 16);
  };

describe('grass on the apron', () => {
  it('stays clear of lanes, aircraft and roads', () => {
    expect(lawns.length).toBeGreaterThan(8);
    for (const l of lawns)
      for (const p of rim(l, 0)) {
        for (const [a, b] of TAXI) expect(away(p, a, b), `lane at ${p}`).toBeGreaterThan(38);
        expect(toRoad(p[0], p[1]), `road at ${p}`).toBeGreaterThan(WIDTH / 2 + 1.5);
      }
    for (const s of STANDS) {
      const { long, half } = s.wide ? WIDE : NARROW,
        c = Math.cos(s.hdg),
        n = Math.sin(s.hdg);
      for (const [r, a] of [
        [0, 0],
        [-half, -long / 2],
        [half, -long / 2],
        [0, -long],
      ])
        // prettier-ignore
        for (const p of polys) expect(p.sd(s.x + c * r + n * a, s.z + n * r - c * a), s.name).toBeLessThan(-12);
    }
  });
  it('is drawn as grass, with pavement around it, and never takes from a taxiway', () => {
    for (const [i, l] of lawns.entries()) {
      for (const [x, z] of rim(l, -4)) expect(drawn(x, z)[0], `grass ${i} ${x} ${z}`).toBeLessThan(0);
      for (const [x, z] of rim(l, 4)) {
        const [paved, concrete] = drawn(x, z);
        expect(paved, `pavement ${i} ${x} ${z}`).toBeGreaterThan(0);
        if (Math.abs(z - HUB.z) < 700) expect(concrete, `concrete ${i} ${x} ${z}`).toBeGreaterThan(0);
      }
    }
    for (const z of [LANES.L, LANES.B])
      for (let x = -5700; x < -3000; x += 25) expect(drawn(x, z)[0]).toBeGreaterThan(12);
  });
});
describe('roads and lanes on the apron', () => {
  it('has one net of roads, and a bar at every lane they cross', () => {
    const seen = new Set([0]);
    for (let more = true; more;) {
      more = false;
      NET.forEach((p, i) =>
        NET.forEach((q, j) => {
          if (seen.has(i) === seen.has(j)) return;
          // one ends at the other, or they cross
          const meets =
            [p, q].some((r, n) => {
              const other = n ? p : q;
              return [r[0], r[r.length - 1]].some((e) =>
                other.slice(1).some((b, k) => away(e, other[k], b) < WIDTH / 2 + 0.3),
              );
            }) || p.slice(1).some((b, k) => q.slice(1).some((d, m) => cross(p[k], b, q[m], d)));
          if (meets) {
            seen.add(i).add(j);
            more = true;
          }
        }),
      );
    }
    expect(seen.size).toBe(NET.length);
    expect(CROSSINGS.length).toBeGreaterThan(6);
    for (const c of CROSSINGS) expect(c.sin, `${c.x} ${c.z}`).toBeGreaterThan(0.7);
  });
  it('gives the same answer about a road whether all are asked or only those near a line', () => {
    let seed = 11,
      beside = 0;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 400; i++) {
      const not = i % 3 ? -1 : Math.floor(rnd() * NET.length),
        road = NET[Math.floor(rnd() * NET.length)],
        from = road[Math.floor(rnd() * road.length)],
        [px, pz] = [from[0] + (rnd() - 0.5) * 60, from[1] + (rnd() - 0.5) * 60],
        a = rnd() * 7,
        l = rnd() ** 2 * 300,
        [ex, ez] = [Math.sin(a) * l, Math.cos(a) * l],
        d = 1 + rnd() * 8,
        near = besideRoad([px, pz], [px + ex, pz + ez], d, not);
      for (let t = 0; t <= 1; t += 0.02) {
        const [x, z] = [px + ex * t, pz + ez * t],
          is = toRoad(x, z, not) < d;
        expect(near(x, z), `${x} ${z}`).toBe(is);
        beside += Number(is);
      }
    }
    expect(beside).toBeGreaterThan(1500);
  });
  it('leads every lane into another one or into a taxiway in curves', () => {
    const { line, bend } = middles();
    expect(line.length).toBe(TAXI.length);
    for (const [a, , b] of bend)
      for (const p of [a, b]) {
        const on = [...TAXI, ...[LANES.L, LANES.B].map((z) => [[-5750, z], [-2960, z]] as const)] // prettier-ignore
          .some(([q, r]) => away(p, q, r) < 0.5);
        expect(on, `${p}`).toBe(true);
      }
    // the rays between the piers end at the hall; both ends of all others lead on
    expect(bend.length).toBeGreaterThan(TAXI.length * 1.5);
    expect(TURN).toBeGreaterThan(30);
  });
});
