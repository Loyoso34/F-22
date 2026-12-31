/**
 * The terminal hall: bent round the court between the garages, with the road to the departures on a deck in front of it and the arrivals below.
 * Its roof is a row of white shells, each like the blade of a palm leaf, that reach out over the kerb on one side and over the apron on the
 * other. Between them daylight falls in through long strips of glass.
 */
import { LC } from '../../render/lights';
import { MAT } from '../../city/mesh';
import type { MeshBuf } from '../../city/mesh';
import { machines } from '../../city/towers/kit';
import { RX } from '../../city/towers/recipes';
import { oval } from '../../city/towers/shell';
import { HUB } from '../../world/hub';
import type { Cluster, Ctx } from '../kit';
import { band, board, curve, letters, mix, rod, sheet, shelf } from './shapes';
import type { P2 } from './shapes';
import { site } from './site';

const { x: X, z: Z, r: R, deck: DECK } = HUB,
  HALF = HUB.deep / 2,
  ARM = HUB.arm - X,
  BEND = Math.PI * R,
  LONG = 2 * ARM + BEND,
  /** the pavement of the upper level */
  FLOOR = DECK + 0.15;
/** Point of the hall: `s` metres along its middle line from the end of the southern arm round to that of the northern one, `o` metres outwards. */
export function place(s: number, o: number): number[] {
  if (s < ARM) return [HUB.arm - s, Z + R + o];
  const a = (s - ARM) / R;
  if (a < Math.PI) return [X - (R + o) * Math.sin(a), Z + (R + o) * Math.cos(a)];
  return [X + (s - ARM - BEND), Z - R - o];
}
/** Direction outwards there, as a heading. */
const outward = (s: number) => {
  const p = place(s, 0),
    q = place(s, 1);
  return Math.atan2(q[0] - p[0], -(q[1] - p[1]));
};
/** Where the piers meet the hall. */
const PIERS = HUB.piers.map((_, i) => ARM + BEND * (1 - i / 4));

// ---------------------------------------------------------------- roof
/** Shells from one end to the other: where each begins and ends. Those around the bend lie so that every pier is in the middle of one. */
const SHELLS = (() => {
  const step = BEND / 12,
    arm = (ARM - step / 2) / 6,
    at = [0];
  for (let i = 1; i <= 6; i++) at.push(i * arm);
  for (let i = 1; i <= 13; i++) at.push(ARM - step / 2 + i * step);
  for (let i = 1; i <= 6; i++) at.push(ARM + BEND + step / 2 + i * arm);
  return at.slice(1).map((e, i, all) => [i ? at[i] + 1.6 : -7, i < all.length - 1 ? e - 1.6 : LONG + 7]);
})();
/** Height of the roof between two shells and how much higher a shell is in its middle, by the distance outwards. */
const valley = curve([-66, 19.6], [-50, 16.9], [-36, 17.4], [-15, 23], [4, 26], [20, 24.6], [36, 19.8], [49, 16.4]),
  arch = curve([-66, 3], [-36, 4.3], [0, 5.2], [36, 4.4], [49, 2.4]),
  TIP = -65,
  EAVE = 48,
  THICK = 0.8;
export function roof(s: number, o: number): number {
  for (const [a, e] of SHELLS)
    if (s >= a && s <= e) {
      const u = ((s - a) / (e - a)) * 2 - 1;
      return valley(o) + arch(o) * (1 - u * u);
    }
  return valley(o);
}
/** A shell seen from above has round ends. */
const tip = (u: number) => TIP + 13 * u * u,
  eave = (u: number) => EAVE - 8 * u * u;

function shell(b: MeshBuf, [a, e]: number[], i: number) {
  const s = (u: number) => mix(a, e, (u + 1) / 2),
    P = (u: number, o: number, up = 0) => {
      const p = place(s(u), o);
      return [p[0], valley(o) + arch(o) * (1 - u * u) + up, p[1]];
    },
    w = (e - a) / 2,
    /** part of the shell between two lines, from below or above */
    part = (
      n: number,
      m: number,
      o0: (u: number) => number,
      o1: (u: number) => number,
      up: number,
      below: boolean,
      ao = 1,
    ) =>
      sheet(
        b,
        n,
        m,
        (p, q) => {
          const u = below ? 1 - 2 * p : 2 * p - 1;
          return P(u, mix(o0(u), o1(u), q), up);
        },
        (p, q) => {
          const u = below ? 1 - 2 * p : 2 * p - 1;
          return [(u + 1.2) * w, mix(o0(u), o1(u), q) + 80];
        },
        ao,
      );
  b.use(MAT.METAL, 0, 40 + i);
  part(10, 16, tip, eave, 0, false);
  // boards of warm wood under both eaves, lit by the lamps along the walls
  b.use(MAT.SLAB, 5, 40 + i, 34);
  part(8, 5, tip, () => -HALF + 0.4, -THICK, true, 0.75);
  part(8, 2, () => HALF, eave, -THICK, true, 0.8);
  // the edge all around
  const n = 10,
    U = Array.from({ length: n + 1 }, (_, k) => (2 * k) / n - 1),
    side = Array.from({ length: 13 }, (_, k) => k / 12),
    rim = (Q: number[][]) =>
      band(
        b,
        Q.map((q) => [q[0], q[2]]),
        (k) => Q[k][1] - THICK,
        (k) => Q[k][1] + 0.05,
        { mat: MAT.STEEL, col: 0, seed: 7 },
      );
  rim(U.map((u) => P(u, eave(u))));
  rim(side.map((t) => P(1, mix(eave(1), tip(1), t))));
  rim([...U].reverse().map((u) => P(u, tip(u))));
  rim(side.map((t) => P(-1, mix(tip(1), eave(1), t))));
  // gutters along both sides, a grating to walk on beside the ridge with a rail, rods against lightning
  b.more(() => {
    b.use(MAT.STEEL, 31, 41);
    for (const k of [-1, 1])
      sheet(
        b,
        1,
        12,
        (p, q) => P(k * 0.945 + mix(-0.022, 0.022, p), mix(TIP + 14, EAVE - 9, q), 0.07),
        (p, q) => [p * 0.7, q * 80],
        0.75,
      );
    b.use(MAT.METAL, 29, 42);
    sheet(
      b,
      1,
      10,
      (p, q) => P(mix(0.125, 0.19, p), mix(-31, 33, q), 0.22),
      (p, q) => [q * 64, p],
      0.9,
    );
  });
  b.more(() => {
    b.use(MAT.STEEL, 31, 43);
    const Q = Array.from({ length: 11 }, (_, k) => [0.2, mix(-31, 33, k / 10)]);
    for (let k = 0; k <= 10; k++) rod(b, P(Q[k][0], Q[k][1]), P(Q[k][0], Q[k][1], 1.3), 0.03, 0.03, 3);
    for (const h of [0.75, 1.3])
      for (let k = 0; k < 10; k++) rod(b, P(Q[k][0], Q[k][1], h), P(Q[k + 1][0], Q[k + 1][1], h), 0.025, 0.025, 3);
    for (const o of [-36, 0, 37]) rod(b, P(-0.08, o), P(-0.08, o, 2.6), 0.05, 0.02, 4);
  });
  // a slit of glass along the back of every other shell, with raised edges
  if (i % 2) {
    const g = 0.055,
      top = 0.34,
      Q = (u: number, t: number) => P(u, mix(-20, 24, t), top);
    b.use(MAT.GLASS, 23, 40 + i, 46);
    sheet(
      b,
      2,
      9,
      (p, q) => Q(mix(-g, g, p), q),
      (p, q) => [p * 4, q * 44],
      1,
    );
    for (const k of [-1, 1])
      band(
        b,
        side.map((t) => {
          const p = Q(k * g, k > 0 ? 1 - t : t);
          return [p[0], p[2]];
        }),
        (j) => Q(k * g, k > 0 ? 1 - side[j] : side[j])[1] - top - 0.2,
        (j) => Q(k * g, k > 0 ? 1 - side[j] : side[j])[1] + 0.06,
        { mat: MAT.STEEL, col: 31, seed: 3 },
      );
  } else {
    // or round eyes that let light into the hall, and a row of cowls that let the warm air out
    for (const u of [-0.5, 0.5])
      for (let k = 0; k < 6; k++) {
        const p = P(u, -20 + k * 9.4);
        b.more(() => {
          const { ox, oz } = b;
          b.frame(ox + p[0], p[1], oz + p[2], 0);
          b.use(MAT.STEEL, 0, 44);
          b.cyl(0, 0, 1.15, 1.05, -0.8, 0.5, 10, false);
          b.use(MAT.GLASS, 23, 45, 46);
          b.cap(oval(2.1, 2.1, 10), 0.5, true);
          b.frame(ox, 0, oz, 0);
        });
      }
    for (let k = 0; k < 4; k++) {
      const p = P(0, -14 + k * 11, 0),
        h = outward(s(0));
      b.more(() => {
        const { ox, oz, heading } = b;
        b.frame(ox + p[0], p[1], oz + p[2], h);
        b.use(MAT.METAL, 31, 5);
        b.hip(0, 0, 2.2, 5.6, 1.1, 0.35, 0.3);
        b.use(MAT.STEEL, 3, 5);
        b.walls(0, 0, 2.1, 5.4, -0.5, 1.1);
        b.frame(ox, 0, oz, heading);
      });
    }
  }
}
/** Ridge of glass over the gap between two shells. */
function skylight(b: MeshBuf, s0: number, s1: number, i: number) {
  const m = (s0 + s1) / 2,
    P = (s: number, o: number, y: number) => {
      const p = place(s, o);
      return [p[0], y, p[1]];
    };
  for (const k of [-1, 1]) {
    const foot = k < 0 ? s0 - 0.5 : s1 + 0.5;
    b.use(MAT.FACADE, 0, 90 + i, RX.LANTERN);
    sheet(
      b,
      1,
      9,
      (u, v) => {
        const o = mix(-HALF - 1, HALF + 1, v),
          t = k < 0 ? u : 1 - u;
        return P(mix(foot, m, t), o, valley(o) + mix(0.05, 1.7, t));
      },
      // bays run along the ridge
      (u, v) => [v * 72, (k < 0 ? u : 1 - u) * 2.6 + 0.6],
    );
  }
  b.use(MAT.STEEL, 0, 4);
  b.more(() => {
    for (let j = 0; j < 8; j++) {
      const o = [mix(-HALF - 1, HALF + 1, j / 8), mix(-HALF - 1, HALF + 1, (j + 1) / 8)];
      rod(b, P(m, o[0], valley(o[0]) + 1.72), P(m, o[1], valley(o[1]) + 1.72), 0.14, 0.14, 4);
    }
  });
}

// ---------------------------------------------------------------- walls and what stands along them
/** Points along the hall between two places, close enough together for the bend. */
const run = (s0: number, s1: number, o: number, step = 6): P2[] => {
  const n = Math.max(1, Math.round(Math.abs(s1 - s0) / step));
  return Array.from({ length: n + 1 }, (_, i) => place(mix(s0, s1, i / n), o));
};
function section(c: Ctx, from: number, to: number) {
  const { b } = c,
    s0 = from ? (SHELLS[from][0] + SHELLS[from - 1][1]) / 2 : 3,
    s1 = to < SHELLS.length ? (SHELLS[to][0] + SHELLS[to - 1][1]) / 2 : LONG - 3,
    /** where the edges of the shells are, and points in between, so that the walls end right under the roof */
    marks: number[] = [];
  for (let i = from; i < to; i++) {
    const [a, e] = SHELLS[i];
    for (let k = 0; k <= 8; k++) marks.push(Math.min(LONG - 3, Math.max(3, mix(a, e, k / 8))));
  }
  const inner = [s0, ...marks, s1].filter((v, i, all) => !i || Math.abs(v - all[i - 1]) > 0.05),
    back = [...inner].reverse(),
    world = () => b.frame(-c.ox, 0, -c.oz, 0),
    at = (s: number, o: number, y = 0, turn = 0) => {
      const p = place(s, o);
      b.frame(p[0] - c.ox, y, p[1] - c.oz, outward(s) + turn);
    };
  world();
  for (let i = from; i < to; i++) {
    shell(b, SHELLS[i], i);
    if (i + 1 < SHELLS.length) skylight(b, SHELLS[i][1], SHELLS[i + 1][0], i);
  }
  // departures: glass towards the court and the apron, leaning out over the latter
  band(
    b,
    back.map((s) => place(s, -HALF)),
    FLOOR,
    (i) => roof(back[i], -HALF) - 0.3,
    { rx: RX.ATRIUM, col: 0, seed: 120 },
  );
  band(
    b,
    inner.map((s) => place(s, HALF)),
    DECK,
    (i) => roof(inner[i], HALF + 1.6) - 0.3,
    { rx: RX.ATRIUM, col: 0, seed: 121 },
    1.6,
  );
  // arrivals below the pavement, and what handles the baggage behind it
  band(b, run(s1, s0, -HALF), 0, DECK - 0.8, { rx: RX.LOBBY, col: 60, seed: 122, ao: 0.6 });
  band(b, run(s0, s1, HALF), 0, DECK - 0.5, { mat: MAT.METAL, col: 1, seed: 123 });
  // a white ledge between the two
  const lip = [run(s0, s1, HALF + 3.4), run(s0, s1, HALF - 0.4)] as const;
  b.use(MAT.CONCRETE, 0, 124);
  shelf(b, lip[0], lip[1], DECK);
  b.use(MAT.CONCRETE, 1, 124);
  shelf(b, lip[0], lip[1], DECK - 0.6, false, 0.6);
  band(b, lip[0], DECK - 0.6, DECK, { mat: MAT.CONCRETE, col: 0, seed: 124 });
  // the pavement of the departures, carried by round columns
  const kerb = run(s0 - (from ? 0 : 3), s1 + (to < SHELLS.length ? 0 : 3), -49),
    wall = run(s0 - (from ? 0 : 3), s1 + (to < SHELLS.length ? 0 : 3), -HALF);
  b.use(MAT.SLAB, 49, 125);
  shelf(b, wall, kerb, FLOOR);
  b.use(MAT.SLAB, 60, 125, 14);
  shelf(b, wall, kerb, DECK - 0.85, false, 0.6);
  band(b, [...kerb].reverse(), DECK - 0.85, FLOOR, { mat: MAT.CONCRETE, col: 0, seed: 125 });
  // and that of the arrivals, on the ground
  const step = run(s0, s1, -65.6),
    door = run(s0, s1, -HALF);
  b.use(MAT.SLAB, 44, 126);
  shelf(b, door, step, 0.16, true, 0.7);
  band(b, [...step].reverse(), 0, 0.16, { mat: MAT.CONCRETE, col: 43, seed: 126 });
  for (let i = from; i < to; i++) {
    const [a, e] = SHELLS[i],
      m = (a + e) / 2,
      r = R / (R - HALF);
    // ---- way in: a porch of glass under a white slab with its number
    at(m, -HALF - 1.6);
    b.use(MAT.FACADE, 0, 60 + i, RX.LANTERN);
    b.walls(0, 0, 9, 3.2, FLOOR, FLOOR + 3.1);
    b.use(MAT.CONCRETE, 0, 60 + i);
    b.box(0, 0.4, 11.4, 5.4, FLOOR + 3.1, FLOOR + 3.5, true, true);
    b.more(() => {
      b.use(MAT.STEEL, 25, 60 + i);
      b.box(0, 3.3, 3.4, 0.28, FLOOR + 3.55, FLOOR + 4.95);
      board(b, (x, y) => [x, FLOOR + 4.25 + y, 3.49], 3.4, 1.4, 25, 60);
      b.use(MAT.METAL, 0, 60 + i, 160);
      letters(b, 'DOOR ' + (i + 1), 0.62, (x, y) => [x, FLOOR + 4.25 + y, 3.54]);
    });
    // ---- glass lifts and stairs between the levels, benches and bins along the kerb
    for (const k of [-1, 1]) {
      at(m + k * 13, -44.5);
      b.more(() => {
        b.use(MAT.SLAB, 44, 60 + i);
        b.box(0, 0, 5.2, 0.7, FLOOR, FLOOR + 0.46);
        b.use(MAT.STEEL, 7, 60 + i);
        b.box(4.2, 0, 0.6, 0.6, FLOOR, FLOOR + 1);
        // a planter with shrubs
        b.use(MAT.CONCRETE, 0, 60 + i);
        b.box(-5.4, 0, 3.2, 1.3, FLOOR, FLOOR + 0.6, false);
        b.use(MAT.HEDGE, 33, 60 + i);
        b.box(-5.4, 0, 2.9, 1, FLOOR + 0.5, FLOOR + 1.3);
      });
    }
    // ---- trees of white steel between the shells carry the roof
    if (i + 1 < to || to < SHELLS.length) {
      const g = (e + (SHELLS[i + 1]?.[0] ?? e)) / 2,
        P = (s: number, o: number, y: number) => {
          const p = place(s, o);
          return [p[0], y, p[1]];
        };
      world();
      b.use(MAT.STEEL, 0, 5);
      rod(b, P(g, -46.4, FLOOR), P(g, -46.4, 13), 0.46, 0.36, 10);
      for (const [d, o] of [
        [-8 * r, -55],
        [8 * r, -55],
        [-8 * r, -40],
        [8 * r, -40],
      ])
        rod(b, P(g, -46.4, 12.8), P(g + d, o, roof(g + d, o) - THICK - 0.35), 0.3, 0.16, 8);
      rod(b, P(g, HALF + 2.4, 0), P(g, HALF + 2.4, DECK - 0.6), 0.45, 0.45, 8);
      for (const d of [-6.5, 6.5])
        rod(b, P(g, HALF + 2.4, DECK), P(g + d, HALF + 7, roof(g + d, HALF + 7) - THICK - 0.35), 0.32, 0.18, 8);
      // under the pavement, and hanging signs above it
      for (const o of [-47, -37.5]) for (const s of [g, m]) rod(b, P(s, o, 0), P(s, o, DECK - 0.8), 0.5, 0.5, 10);
      at(g, -52.4);
      b.use(MAT.STEEL, 31, 5);
      for (const x of [-2.6, 2.6]) b.more(() => b.beam([x, 13.2, 0], [x, roof(g, -52.4) + 0.6, 0], 0.09));
      b.use(MAT.STEEL, 25, 6);
      b.box(0, 0, 7.4, 0.3, 11.6, 13.2, true, true);
      board(b, (x, y) => [x, 12.4 + y, 0.2], 7.4, 1.6, 25, 50);
      board(b, (x, y) => [-x, 12.4 + y, -0.2], 7.4, 1.6, 25, 50);
      b.more(() => {
        b.use(MAT.METAL, 0, 6, 160);
        const t = GATES[Math.floor((i / SHELLS.length) * GATES.length)];
        letters(b, t, 0.85, (x, y) => [x, 12.4 + y, 0.25]);
        letters(b, t, 0.85, (x, y) => [-x, 12.4 + y, -0.25]);
      });
    }
    // ---- lamps under the eaves, bent like them
    for (const o of [-39, HALF + 4])
      b.more(() => {
        b.frame(-c.ox, 0, -c.oz, 0);
        b.use(MAT.LAMP, 60, 6, 9);
        const n = 7,
          Q = Array.from({ length: n + 1 }, (_, i) => {
            const s = m + (e - a) * 0.72 * (i / n - 0.5),
              p = place(s, o);
            return [p[0], roof(s, o) - THICK - 0.2, p[1]] as const;
          });
        for (let i = 0; i < n; i++) rod(b, [...Q[i]], [...Q[i + 1]], 0.12, 0.12, 3);
      });
    const p = place(m, HALF + 30);
    c.M.push(p[0], p[1], 14, 0.35);
    // ---- something to fly into
    const q = place(m, 0),
      k = (e - a) / 2;
    c.S.push({
      x: q[0],
      z: q[1],
      hw: k * (m > ARM && m < ARM + BEND ? 1.18 : 1),
      hd: HALF + 1,
      hdg: outward(m),
      y0: c.y,
      y1: c.y + 27,
    });
    const t = place(m, -51);
    c.S.push({ x: t[0], z: t[1], hw: k * 0.8, hd: 13, hdg: outward(m), y0: c.y + 17, y1: c.y + 21 });
  }
  // ---- doors where the baggage goes in and out, and flat roofs for the air conditioning beside the piers
  for (let s = Math.ceil(s0 / 9) * 9 + 4.5; s < s1 - 4; s += 9) {
    if (PIERS.some((p) => Math.abs(p - s) < 26)) continue;
    at(s, HALF + 0.05);
    b.use(MAT.CONTAINER, [29, 61, 25, 29, 3][Math.floor(s / 9) % 5], 8);
    b.quad([2.7, 0, 0], [-2.7, 0, 0], [-2.7, 5, 0], [2.7, 5, 0]);
    b.more(() => {
      b.use(MAT.STEEL, 28, 8);
      for (const x of [-3.1, 3.1]) b.cyl(x, -1.2, 0.14, 0.14, 0, 1.1, 6);
      b.use(MAT.LAMP, 60, 8, 40);
      b.box(0, -0.2, 0.7, 0.3, 5.5, 5.75, true, true);
    });
  }
  for (const g of ANNEX)
    if (g >= s0 && g < s1) {
      // across the service road from the wall, and low: the wings of the aircraft at the first gates pass by
      const w = 32,
        d = 5.6,
        h = 7.2,
        o = HALF + 15 - d / 2;
      at(g, o);
      b.use(MAT.METAL, 31, 130);
      b.walls(0, 0, w, d, 0, h + 1);
      b.use(MAT.FLAT, 1, 130, 2);
      b.flat(-w / 2, -d / 2, w / 2, d / 2, h);
      b.use(MAT.CONCRETE, 0, 130);
      b.box(0, -d / 2 - 1.4, w, 3, 4.9, 5.2, true, true);
      for (let i = -2; i <= 2; i++) {
        b.use(MAT.CONTAINER, i % 2 ? 29 : 25, 130);
        b.quad(
          [i * 6.4 + 2.2, 0, -d / 2 - 0.05],
          [i * 6.4 - 2.2, 0, -d / 2 - 0.05],
          [i * 6.4 - 2.2, 4.4, -d / 2 - 0.05],
          [i * 6.4 + 2.2, 4.4, -d / 2 - 0.05],
        );
      }
      machines(site(c, 130 + Math.round(g)), 0, 0, w - 6, d - 1.4, h, 7);
      const p = place(g, o);
      c.S.push({ x: p[0], z: p[1], hw: w / 2, hd: d / 2, hdg: outward(g), y0: c.y, y1: c.y + h + 3 });
    }
}
const GATES = ['GATES F G', 'GATES E F', 'GATES D J', 'GATES C D', 'GATES A B H'],
  /** beside the hall, half-way between two piers and along the arms */
  ANNEX = [ARM - 235, ...[0, 1, 2, 3].map((i) => ARM + (BEND * (i + 0.5)) / 4), ARM + BEND + 235];

export function hall(cluster: Cluster) {
  const n = 5;
  for (let i = 0; i < SHELLS.length; i += n) {
    const p = place((SHELLS[i][0] + SHELLS[i + n - 1][1]) / 2, 0);
    cluster(Math.round(p[0]), Math.round(p[1]), (c) => {
      section(c, i, i + n);
      if (!i || i + n === SHELLS.length) end(c, i ? 1 : -1);
    });
  }
}
/** Glass across the end of an arm; `k` 1 for the northern one. */
function end(c: Ctx, k: 1 | -1) {
  const { b } = c,
    s = k > 0 ? LONG - 3 : 3,
    n = 16,
    o = (i: number) => mix(-HALF, HALF, i / n) * -k,
    P = Array.from({ length: n + 1 }, (_, i) => place(s, o(i)));
  b.frame(-c.ox, 0, -c.oz, 0);
  band(b, P, 0, DECK, { rx: RX.LOBBY, col: 60, seed: 127 });
  band(b, P, DECK, (i) => roof(s, o(i)) - 0.3, { rx: RX.ATRIUM, col: 0, seed: 128 });
  const q = place(s, -42);
  c.L.add(q[0], c.y + 13, q[1], LC.white, 400);
}
