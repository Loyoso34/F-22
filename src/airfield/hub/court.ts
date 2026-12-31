/**
 * What lies inside the bend of the terminal: two garages with solar roofs, a round garden with the station of the metro in the middle, and the
 * glass bridges that lead from both over the roads to the departures.
 */
import { DEG } from '../../core/math';
import { LC } from '../../render/lights';
import { MAT } from '../../city/mesh';
import type { MeshBuf } from '../../city/mesh';
import { plantRoom } from '../../city/towers/kit';
import { RX } from '../../city/towers/recipes';
import { hash01 } from '../../world/noise';
import { HUB } from '../../world/hub';
import type { Cluster, Ctx } from '../kit';
import { car } from './gear';
import { band, board, letters, mix, rail, rod, sheet, shelf } from './shapes';
import type { P2 } from './shapes';
import { site } from './site';

/** floor and ceiling of the bridges */
const WALK = 13.6,
  HIGH = 3.5,
  LEVEL = 3.1,
  TOP = 6 * LEVEL;

/** Glazed footbridge between two points, `w` metres wide, with white arches around it and columns at the distances `feet` from its beginning. */
function footbridge(c: Ctx, p: P2, q: P2, w: number, feet: number[], seed: number) {
  const { b } = c,
    dx = q[0] - p[0],
    dz = q[1] - p[1],
    L = Math.sqrt(dx * dx + dz * dz),
    h = w / 2;
  b.frame(p[0] - c.ox, 0, p[1] - c.oz, Math.atan2(dx, -dz));
  const n = Math.max(1, Math.round(L / 30));
  for (let i = 0; i < n; i++) {
    const a = -(L * i) / n,
      e = -(L * (i + 1)) / n;
    band(b, [[h, e], [h, a]], WALK, WALK + HIGH - 0.3, { rx: RX.LANTERN, col: 0, seed }); // prettier-ignore
    band(b, [[-h, a], [-h, e]], WALK, WALK + HIGH - 0.3, { rx: RX.LANTERN, col: 0, seed }); // prettier-ignore
    b.use(MAT.STEEL, 0, seed);
    b.box(0, (a + e) / 2, w + 0.5, a - e, WALK - 0.75, WALK, true, true);
    b.use(MAT.METAL, 0, seed);
    sheet(
      b,
      4,
      1,
      (u, v) => [mix(-h - 0.4, h + 0.4, u), WALK + HIGH - 0.3 + 0.7 * (1 - (2 * u - 1) ** 2), mix(a, e, v)],
      (u, v) => [mix(0, a - e, v), u * w + 1],
    );
  }
  b.more(() => {
    b.use(MAT.STEEL, 0, seed);
    for (let i = 0; i <= L / 9; i++) {
      const z = -Math.min(L, i * 9);
      for (const s of [-1, 1]) b.beam([s * (h + 0.2), WALK - 0.4, z], [s * (h + 0.2), WALK + HIGH - 0.2, z], 0.22);
    }
  });
  b.use(MAT.CONCRETE, 0, seed);
  for (const t of feet) {
    b.cyl(0, -t, 0.8, 0.62, 0, WALK - 3, 12, false);
    for (const s of [-1, 1]) rod(b, [0, WALK - 3.2, -t], [s * (h - 0.3), WALK - 0.7, -t], 0.5, 0.3, 8);
  }
  c.S.push({
    x: (p[0] + q[0]) / 2,
    z: (p[1] + q[1]) / 2,
    hw: h,
    hd: L / 2,
    hdg: Math.atan2(dx, -dz),
    y0: c.y + WALK - 0.8,
    y1: c.y + WALK + HIGH,
  });
}

/** Roof of solar cells over a double row of cars, tilted to the south: from x0 to x1 around the line z, `half` metres to each side. */
export function canopy(b: MeshBuf, x0: number, x1: number, z: number, y: number, half: number) {
  const t = 0.55,
    // a little higher in the north
    P = (x: number, s: 1 | -1, h: number) => [x, y + h - s * t, z + s * half];
  b.whole(() => {
    b.use(MAT.GLOSS, 55, 31, 1);
    b.quad(P(x0, 1, 3.4), P(x1, 1, 3.4), P(x1, -1, 3.4), P(x0, -1, 3.4));
    b.use(MAT.STEEL, 0, 31);
    b.quad(P(x0, -1, 3.25), P(x1, -1, 3.25), P(x1, 1, 3.25), P(x0, 1, 3.25));
    b.quad(P(x0, 1, 3.25), P(x1, 1, 3.25), P(x1, 1, 3.4), P(x0, 1, 3.4));
    b.quad(P(x1, -1, 3.25), P(x0, -1, 3.25), P(x0, -1, 3.4), P(x1, -1, 3.4));
  });
  for (const x of [x0 + 5, x1 - 5]) b.beam([x, y, z], [x, y + 3.3, z], 0.34);
}
/** Garage of six decks: `k` 1 for the southern one. */
function garage(c: Ctx, k: 1 | -1) {
  const { b } = c,
    X0 = -3990,
    X1 = -3640,
    mx = (X0 + X1) / 2,
    w = X1 - X0,
    d = 60,
    z = HUB.z + k * 50,
    seed = k > 0 ? 31 : 37,
    tone = k > 0 ? 45 : 13;
  b.frame(mx - c.ox, 0, z - c.oz, 0);
  b.use(MAT.PARKING, 0, seed);
  b.walls(0, 0, w, d, 0, TOP);
  // edges of the decks stand out and carry planters, every other bay on every other deck
  for (let i = 1; i <= 6; i++) {
    const y = i * LEVEL;
    b.use(MAT.STEEL, 0, seed);
    for (const s of [-1, 1]) b.box(0, s * (d / 2 + 0.55), w, 1.1, y - 0.5, y + 0.1, true, true);
    if (i > 5) continue;
    b.use(MAT.HEDGE, 32, seed);
    for (const s of [-1, 1])
      for (let j = 0; j < 14; j++)
        if (hash01(i, j * 2 + (s > 0 ? 1 : 0), 91 + seed) < 0.5)
          b.box(mix(-w / 2, w / 2, (j + 0.5) / 14), s * (d / 2 + 0.6), 18, 0.8, y + 0.1, y + 0.85);
  }
  // a veil of upright blades whose lower edge runs in a wave
  b.use(MAT.STEEL, tone, seed);
  b.always(() => {
    for (const s of [-1, 1])
      for (let i = 0; i < 88; i++) {
        const t = (i + 0.5) / 88,
          y = 3.4 + 5.2 * (1 + Math.sin(t * 3.3 * Math.PI + s)) * 0.72;
        if (y > 10.4) continue;
        const x = mix(-w / 2, w / 2, t);
        b.box(x, s * (d / 2 + 1.35), 0.14, 0.62, y, TOP + 0.9, false);
      }
  });
  b.use(MAT.CONCRETE, 42, seed);
  for (let i = 0; i < 7; i++) b.flat(mix(-w / 2, w / 2, i / 7), -d / 2, mix(-w / 2, w / 2, (i + 1) / 7), d / 2, TOP);
  b.use(MAT.CONCRETE, 0, seed);
  for (const s of [-1, 1]) {
    b.box(0, s * (d / 2 + 0.9), w + 2, 0.3, TOP, TOP + 1.1);
    b.box(s * (w / 2 - 0.15), 0, 0.3, d, TOP, TOP + 1.1);
  }
  // stalls: white lines, cars, and roofs of solar cells over two of the three double rows
  const bays = 118,
    p = (w - 34) / bays;
  for (let r = 0; r < 3; r++) {
    const cz = -d / 2 + 11 + r * 19,
      roofed = r !== 1;
    for (let i = 0; i < bays; i++) {
      const x = -w / 2 + 17 + (i + 0.5) * p;
      if (i % 2 === 0) {
        b.use(MAT.STEEL, 0, seed);
        b.more(() => b.flat(x - 0.06, cz - 5, x + 0.06, cz + 5, TOP + 0.03));
      }
      // under the cells only those along the edge can be seen
      for (const s of [-1, 1]) {
        if (roofed && (i % 13 > 1 || s * k < 0)) continue;
        const q = hash01(i * 2 + (s > 0 ? 1 : 0), r, seed + 5);
        if (q > 0.62) continue;
        b.frame(mx + x + p / 2 - c.ox, TOP, z + cz + s * 2.6 - c.oz, s > 0 ? 0 : Math.PI);
        car(b, q);
        b.frame(mx - c.ox, 0, z - c.oz, 0);
      }
    }
    if (!roofed) continue;
    for (let i = 0; i < 9; i++) {
      const x0 = -w / 2 + 17 + (i * 13 + 1.5) * p,
        x1 = x0 + 11.4 * p;
      canopy(b, x0, x1, cz, TOP, 5.8);
    }
  }
  // stairs and lifts: white towers with a glass front and the letter of the garage
  const s = site(c, 700 + seed);
  for (const [x, f] of [
    [-3958, k],
    [-3819, k],
    [-3905, -k],
    [-3725, -k],
  ]) {
    const X = x - mx,
      Z = f * (d / 2 + 3.6),
      h = TOP + 5.4;
    b.use(MAT.CONCRETE, 0, seed);
    b.box(X, Z, 9, 7, 0, h);
    b.use(MAT.FACADE, 0, seed, RX.LANTERN);
    band(b, [[X + f * 3, Z + f * 3.55], [X - f * 3, Z + f * 3.55]], 0.4, h - 3.4, { rx: RX.LANTERN, col: 0, seed }); // prettier-ignore
    const face = (r: number, u: number) => [X + f * r, h - 1.7 + u, Z + f * 3.56];
    board(b, face, 9, 3.2, tone, 60);
    b.use(MAT.METAL, 0, seed, 170);
    letters(b, k > 0 ? 'P2' : 'P1', 2.3, (r, u) => [X + f * r, h - 1.7 + u, Z + f * 3.6], 0.16);
    c.S.push({ x, z: z + Z, hw: 4.5, hd: 3.5, hdg: 0, y0: c.y, y1: c.y + h });
  }
  plantRoom(s, w / 2 - 8.5, 0, 9, 14, TOP, 3.2);
  ramp(c, X0 - 14.5, z, 13.4, tone, seed);
  // sign over the way in at the eastern end
  b.frame(mx - c.ox, 0, z - c.oz, 0);
  board(b, (r, u) => [w / 2 + 0.2, 6.6 + u, -r], 22, 2.2, tone, 60);
  b.use(MAT.METAL, 0, seed, 170);
  letters(b, k > 0 ? 'GARAGE P2' : 'GARAGE P1', 1.5, (r, u) => [w / 2 + 0.24, 6.6 + u, -r], 0.15);
  c.S.push({ x: mx, z, hw: w / 2 + 1, hd: d / 2 + 1.5, hdg: 0, y0: c.y, y1: c.y + TOP + 4 });
}
/** Round tower with a road that winds up to the decks. */
export function ramp(c: Ctx, x: number, z: number, r: number, tone: number, seed: number, turns = 6) {
  const { b } = c,
    top = turns * LEVEL,
    n = 16;
  b.frame(x - c.ox, 0, z - c.oz, 0);
  const P = (a: number, d: number, y: number) => [Math.sin(a) * d, y, -Math.cos(a) * d];
  for (let t = 0; t < turns; t++) {
    const y = (u: number) => (t + u) * LEVEL + 0.1;
    b.use(MAT.CONCRETE, 43, seed);
    sheet(
      b,
      n,
      1,
      (u, v) => P(-u * 2 * Math.PI, mix(r, 5.6, v), y(1 - u)),
      (u, v) => [u * 60, v * 8],
    );
    b.use(MAT.CONCRETE, 0, seed);
    // its outer wall, seen from both sides, and the inner one
    for (const [d, f] of [
      [r + 0.15, 1],
      [r - 0.12, -1],
      [5.5, -1],
    ])
      sheet(
        b,
        n,
        1,
        (u, v) => {
          const a = (f > 0 ? -u : u) * 2 * Math.PI,
            e = f > 0 ? 1 - u : u;
          return P(a, d, y(e) + mix(-0.5, 0.95, v));
        },
        (u, v) => [u * 2 * Math.PI * d, v * 1.4],
      );
  }
  b.use(MAT.CONCRETE, 1, seed);
  for (let i = 0; i < 8; i++) {
    const p = P((i / 8) * 2 * Math.PI, r - 0.6, 0);
    b.box(p[0], p[2], 0.7, 0.7, 0, top, false);
  }
  // blades around the upper half in the colour of the garage
  b.use(MAT.STEEL, tone, seed);
  b.always(() => {
    for (let i = 0; i < 40; i++) {
      const p = P((i / 40) * 2 * Math.PI, r + 0.7, 0),
        y = Math.min(4, top * 0.3) + 0.18 * top * (1 + Math.sin((i / 40) * 4 * Math.PI));
      b.box(p[0], p[2], 0.24, 0.24, y, top + 1.2, false);
    }
  });
  c.S.push({ x, z, hw: r * 0.9, hd: r * 0.9, hdg: 0, y0: c.y, y1: c.y + top });
}

/** The station: a glass drum under a flower of nine white shells, between pools and palms. */
function station(c: Ctx) {
  const { b } = c,
    r = 19,
    N = 9,
    circle = (d: number, n = 36) =>
      Array.from({ length: n + 1 }, (_, i) => [
        Math.sin((i / n) * 2 * Math.PI) * d,
        -Math.cos((i / n) * 2 * Math.PI) * d,
      ]);
  b.frame(HUB.x - c.ox, 0, HUB.z - c.oz, 0);
  band(b, circle(r), 0, WALK - 0.8, { rx: RX.LOBBY, col: 60, seed: 51 });
  b.use(MAT.STEEL, 0, 51);
  shelf(b, circle(r + 2.6), circle(r - 0.2), WALK - 0.05);
  b.use(MAT.SLAB, 5, 51, 24);
  shelf(b, circle(r + 2.6), circle(r - 0.2), WALK - 0.8, false);
  band(b, circle(r + 2.6), WALK - 0.8, WALK - 0.05, { mat: MAT.STEEL, col: 0, seed: 51 });
  band(b, circle(r), WALK - 0.05, WALK + 4.6, { rx: RX.LANTERN, col: 0, seed: 52 });
  // shells: each as wide as its part of the circle, higher in its middle, and rising towards its tip
  const step = (2 * Math.PI) / N,
    P = (i: number, u: number, v: number, d = 0) => {
      const o = mix(5.4, 33 - 5.5 * u * u, v),
        a = (i + 0.5 + u * 0.485 * (0.86 + 0.14 * v)) * step,
        y = WALK + 4.2 + 2.6 * v * v + 2.4 * (1 - v) ** 2 + (1.1 + 1.7 * v) * (1 - u * u) - d;
      return [Math.sin(a) * o, y, -Math.cos(a) * o];
    };
  for (let i = 0; i < N; i++) {
    b.use(MAT.METAL, 0, 53 + i);
    sheet(
      b,
      8,
      7,
      (u, v) => P(i, 2 * u - 1, v),
      (u, v) => [u * 22, v * 28 + 1],
    );
    b.use(MAT.SLAB, 5, 53, 30);
    sheet(
      b,
      6,
      4,
      (u, v) => P(i, 2 * u - 1, mix(1, 0.42, v), 0.55),
      (u, v) => [u * 22, v * 20],
      0.8,
    );
    const U = Array.from({ length: 9 }, (_, j) => j / 4 - 1);
    const rim = (Q: number[][]) =>
      band(b, Q.map((q) => [q[0], q[2]]), (j) => Q[j][1] - 0.55, (j) => Q[j][1] + 0.04, { mat: MAT.STEEL, col: 0, seed: 53 }); // prettier-ignore
    rim(U.map((u) => P(i, u, 1)));
    for (const s of [-1, 1]) rim([0, 0.25, 0.5, 0.75, 1].map((v) => P(i, s, s < 0 ? v : 1 - v)));
    // the stem that carries it stands in the garden
    const f = P(i, 0, 0.78, 0.6);
    b.use(MAT.STEEL, 0, 53);
    rod(b, [f[0] * 0.93, 0, f[2] * 0.93], f, 0.42, 0.24, 8);
  }
  // an eye of glass in the middle
  b.use(MAT.FACADE, 0, 54, RX.LANTERN);
  sheet(
    b,
    18,
    3,
    (u, v) => {
      const a = -u * 2 * Math.PI,
        o = 6.4 * Math.cos(v * 1.52);
      return [Math.sin(a) * o, WALK + 6.2 + 3.4 * Math.sin(v * 1.52), -Math.cos(a) * o];
    },
    (u, v) => [u * 36, v * 8 + 0.5],
  );
  c.S.push({ x: HUB.x, z: HUB.z, hw: r, hd: r, hdg: 0, y0: c.y, y1: c.y + WALK + 8 });
  // ---- garden: a promenade, pools between the bridges, clipped hedges
  const arc = (d: number, a0: number, a1: number, n = 12) =>
    Array.from({ length: n + 1 }, (_, i) => [
      Math.sin(mix(a0, a1, i / n) * DEG) * d,
      -Math.cos(mix(a0, a1, i / n) * DEG) * d,
    ]);
  b.use(MAT.SLAB, 49, 55);
  shelf(b, circle(30, 40), circle(r - 0.3, 40), 0.12, true, 0.85);
  shelf(b, arc(70, 176, 364, 36), arc(64, 176, 364, 36), 0.12);
  for (const a of [180, 225, 270, 315, 360]) {
    b.frame(HUB.x - c.ox, 0, HUB.z - c.oz, a * DEG);
    b.use(MAT.SLAB, 49, 55);
    b.flat(-3, -65, 3, -29, 0.13);
    b.flat(-3, -94, 3, -69, 0.13);
  }
  b.frame(HUB.x - c.ox, 0, HUB.z - c.oz, 0);
  for (const a of [202.5, 247.5, 292.5, 337.5]) {
    b.use(MAT.SLAB, 44, 56);
    shelf(b, arc(58, a - 14, a + 14), arc(36, a - 16, a + 16), 0.34);
    b.use(MAT.POOL, 45, 56);
    shelf(b, arc(57, a - 13, a + 13), arc(37, a - 15, a + 15), 0.38);
    band(b, arc(58, a - 14, a + 14), 0, 0.34, { mat: MAT.CONCRETE, col: 44, seed: 56 });
    b.use(MAT.HEDGE, 32, 57);
    shelf(b, arc(62.5, a - 17, a + 17), arc(60, a - 17, a + 17), 1.1);
    band(b, arc(62.5, a - 17, a + 17), 0, 1.1, { mat: MAT.HEDGE, col: 32, seed: 57 });
    band(b, arc(60, a - 17, a + 17).reverse(), 0, 1.1, { mat: MAT.HEDGE, col: 32, seed: 57 });
    b.use(MAT.HEDGE, 33, 58);
    shelf(b, arc(88, a - 17, a + 17), arc(82, a - 17, a + 17), 0.7);
    band(b, arc(88, a - 17, a + 17), 0, 0.7, { mat: MAT.HEDGE, col: 33, seed: 58 });
    band(b, arc(82, a - 17, a + 17).reverse(), 0, 0.7, { mat: MAT.HEDGE, col: 33, seed: 58 });
    // jets of water
    b.use(MAT.CONCRETE, 60, 56);
    b.more(() => {
      for (let i = -2; i <= 2; i++) {
        const [x, z] = arc(47, a + i * 5, a + i * 5, 1)[0];
        b.cyl(x, z, 0.16, 0.05, 0.4, 3.2 - Math.abs(i) * 0.5, 5, false);
      }
    });
  }
  for (let a = 184; a <= 356; a += 14) {
    const [x, z] = arc(67, a, a, 1)[0];
    lampPost(b, x, z, 4.4);
    c.L.add(HUB.x + x, c.y + 4.5, HUB.z + z, LC.amber, 90);
    c.M.push(HUB.x + x, HUB.z + z, 5, 0.03);
  }
}
/** Slender post with a disc of light. */
export function lampPost(b: MeshBuf, x: number, z: number, h: number) {
  b.more(() => {
    b.use(MAT.STEEL, 54, 6);
    rail(b, [x, 0, z], [x, h, z], 0.14);
    b.use(MAT.LAMP, 60, 6, 40);
    b.cyl(x, z, 0.42, 0.42, h, h + 0.12, 8);
  });
}

export function court(cluster: Cluster) {
  for (const k of [-1, 1] as const)
    cluster(-3815, HUB.z + k * 50, (c) => {
      garage(c, k);
      for (const x of [-3819, -3958]) footbridge(c, [x, HUB.z + k * 80], [x, HUB.z + k * 135.4], 5.4, [10, 25.9], 61);
      // along the boulevard between the garages
      const { b } = c;
      b.frame(-c.ox, 0, -c.oz, 0);
      for (let x = -3980; x <= -3650; x += 30) {
        lampPost(b, x, HUB.z + k * 7, 7);
        c.L.add(x, c.y + 7.1, HUB.z + k * 7, LC.white, 220);
        c.M.push(x, HUB.z + k * 7, 7, 0.06);
      }
    });
  cluster(HUB.x, HUB.z, (c) => {
    station(c);
    for (const a of [225, 270, 315]) {
      const P = (r: number) => [HUB.x + Math.sin(a * DEG) * r, HUB.z - Math.cos(a * DEG) * r];
      footbridge(c, P(18.6), P(135.4), 6, [30, 58, 87.3], 62);
    }
  });
}
