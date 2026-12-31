/**
 * The concourses of Meridian International. All have the same storeys, so that aircraft find the same doors everywhere: baggage rooms and
 * offices behind columns on the ground, a glass gate lounge above them. What makes each its own are the roof and the ends: rolling waves,
 * wings of solar cells, a long nave that leads to a rotunda, a garden, tents, vaults and folded plates.
 */
import { DEG } from '../../core/math';
import { LC } from '../../render/lights';
import { MAT } from '../../city/mesh';
import type { MeshBuf } from '../../city/mesh';
import { antennas, bed, hedge, machines, pergola, plantRoom, solar, spire } from '../../city/towers/kit';
import type { Site } from '../../city/towers/kit';
import { RX } from '../../city/towers/recipes';
import { fill, oval, rect } from '../../city/towers/shell';
import type { P2 as P } from '../../city/towers/shell';
import type { Cluster, Ctx } from '../kit';
import { CONCOURSES } from './plan';
import type { Concourse } from './plan';
import { band, letters, mix, sheet, shelf } from './shapes';
import type { P2 } from './shapes';
import { site } from './site';

/** End of a building: joined to something else, round like a drum (`great`: as wide as the whole rotunda), pointed, or a half circle. */
type Tip = 'none' | 'round' | 'great' | 'prow' | 'apse';
/** Part of a concourse in its own frame: it begins at 0, 0 and runs `len` metres towards -z. */
interface Body {
  half: number;
  len: number;
  /** its near end and its far one */
  foot: Tip;
  tip: Tip;
}
export const /** floor of the lounges, their ceiling, and the roof above it */
  LOUNGE = 5,
  CEILING = 12.2,
  ROOF = 12.9,
  EDGE = 13.3;
const /** depth and radius of the drums at the ends */ DRUM = { round: [16, 24], great: [12, 30] } as const;

/** Lines around one end, `o` metres outside its walls, and how far before or behind the end the straight sides stop. */
function end(kind: Tip, half: number, o: number): [lines: number[][][], stop: number] {
  const h = half + o,
    arc = (n: number, f: (t: number) => number[]) => Array.from({ length: n + 1 }, (_, i) => f(i / n));
  switch (kind) {
    case 'none':
      return [[], 0];
    case 'apse':
      return [[arc(16, (t) => [-h * Math.cos(t * Math.PI), (half * 0.9 + o) * Math.sin(t * Math.PI)])], 0];
    case 'prow': {
      const side = (k: number) =>
        arc(8, (t) => {
          const e = 1 - t;
          return [k * (e * e * h + 2 * t * e * h), 2 * t * e * (14 + o * 0.5) + t * t * (24 + o * 1.6)];
        });
      return [[side(-1), side(1).reverse()], 0];
    }
    default: {
      const [deep, r0] = DRUM[kind],
        r = r0 + o,
        a = Math.PI - Math.asin(h / r);
      return [
        [arc(28, (t) => [r * Math.sin(mix(-a, a, t)), r * Math.cos(mix(-a, a, t)) - deep])],
        r * Math.cos(a) - deep,
      ];
    }
  }
}
/** Open lines around the whole body `o` metres outside its walls, clockwise: left side, far end, right side, near end. */
function edge(q: Body, o: number): P2[][] {
  const h = q.half + o,
    [far, a] = end(q.tip, q.half, o),
    [near, e] = end(q.foot, q.half, o),
    n = Math.max(1, Math.round(q.len / 90)),
    line = (x: number, z0: number, z1: number) => Array.from({ length: n + 1 }, (_, i) => [x, mix(z0, z1, i / n)]);
  return [
    line(-h, e, -q.len - a),
    ...far.map((l) => l.map(([x, v]) => [x, -q.len - v])),
    line(h, -q.len - a, e),
    ...near.map((l) => l.map(([x, v]) => [-x, v])),
  ];
}
const outline = (q: Body, o: number): P[] => edge(q, o).flat() as P[];
/** Ring between two lines around it. */
const ring = (b: MeshBuf, q: Body, out: number, inn: number, y: number, up = true, ao = 1) => {
  const I = edge(q, inn);
  edge(q, out).forEach((l, i) => shelf(b, l, I[i], y, up, ao));
};

/** Everything below the roof. */
function body(c: Ctx, q: Body, seed: number, accent: number) {
  const { b } = c,
    { half, len } = q;
  for (const l of edge(q, -3)) band(b, l, 0, 4.4, { mat: MAT.METAL, col: 1, seed, ao: 0.7 });
  b.use(MAT.CONCRETE, 1, seed);
  ring(b, q, 0.35, -3.1, 4.4, false, 0.55);
  b.use(MAT.CONCRETE, 0, seed);
  for (const l of edge(q, 0.35)) band(b, l, 4.4, LOUNGE, { mat: MAT.STEEL, col: 0, seed });
  ring(b, q, 0.35, -0.1, LOUNGE);
  for (const l of edge(q, 0)) band(b, l, LOUNGE, CEILING, { rx: RX.GATE, col: 0, seed });
  // eaves: boards below, a white edge, and the upstand around the roof
  b.use(MAT.SLAB, 5, seed, 24);
  ring(b, q, 2.2, -0.1, CEILING, false, 0.8);
  for (const l of edge(q, 2.2)) band(b, l, CEILING, EDGE, { mat: MAT.STEEL, col: 0, seed });
  b.use(MAT.CONCRETE, 0, seed);
  ring(b, q, 2.2, 1.4, EDGE);
  for (const l of edge(q, 1.4)) band(b, [...l].reverse(), ROOF, EDGE, { mat: MAT.CONCRETE, col: 1, seed });
  b.use(MAT.FLAT, 1, seed, 4);
  fill(b, outline(q, 1.4), ROOF);
  // columns, roller doors and lamps between them
  const n = Math.floor(len / 9);
  for (const k of [-1, 1]) {
    const x = k * (half - 0.7),
      w = k * (half - 2.94);
    for (let i = 0; i < n; i++) {
      const z = -(i + 0.5) * 9;
      b.use(MAT.CONCRETE, 43, seed);
      b.walls(x, z, 0.7, 0.7, 0, 4.4);
      const kind = (i * 7 + seed) % 5;
      if (kind < 3) {
        b.use(MAT.CONTAINER, [29, 61, accent][kind], seed);
        b.quad(
          [w, 0, z - k * 1.9 - 4.5],
          [w, 0, z + k * 1.9 - 4.5],
          [w, 3.6, z + k * 1.9 - 4.5],
          [w, 3.6, z - k * 1.9 - 4.5].map((v) => v),
        );
      } else {
        b.use(MAT.GLASS, 23, seed, 30);
        b.quad(
          [w, 1.1, z - k * 3 - 4.5],
          [w, 1.1, z + k * 3 - 4.5],
          [w, 2.7, z + k * 3 - 4.5],
          [w, 2.7, z - k * 3 - 4.5],
        );
      }
      b.use(MAT.LAMP, 60, seed, 30);
      if (i % 2) b.more(() => b.box(k * (half - 1.6), z - 4.5, 0.5, 1.6, 4.25, 4.4, false, true));
    }
  }
}
/** Its name in tall letters over the far end, to be read from the taxiways. */
function name(c: Ctx, id: string, col: number, y: number, z: number, h = 5.6) {
  const { b } = c;
  b.use(MAT.METAL, col, 5, 90);
  for (const d of [0, 0.35]) letters(b, id, h, (x, u) => [-x, y + h / 2 + 0.6 + u, z - d], 0.17);
  letters(b, id, h, (x, u) => [x, y + h / 2 + 0.6 + u, z + 0.02], 0.17);
  b.use(MAT.STEEL, 3, 5);
  for (const x of [-0.9, 0.9]) b.beam([x, y - 0.2, z + 0.1], [x, y + 1.2, z + 0.1], 0.12);
}

// ---------------------------------------------------------------- roofs
type Roof = (c: Ctx, s: Site, q: Body) => void;
const Y = ROOF,
  /** walkway of steel grating along a roof, with a handrail on one side */
  walk = (b: MeshBuf, x: number, z0: number, z1: number, y = Y) => {
    b.use(MAT.METAL, 51, 9);
    b.box(x, (z0 + z1) / 2, 1.1, Math.abs(z1 - z0), y + 0.25, y + 0.33);
    b.more(() => {
      b.use(MAT.STEEL, 28, 9);
      for (const h of [0.85, 1.35]) b.beam([x + 0.55, y + h, z0], [x + 0.55, y + h, z1], 0.06);
    });
  },
  /** machines behind louvres that reach as high as they do */
  yard = (s: Site, x: number, z: number, w: number, d: number, salt: number, h = 3.4) => {
    const { b } = s,
      p = rect(w, d, x, z),
      i = rect(w - 0.5, d - 0.5, x, z);
    b.use(MAT.FACADE, 61, s.id, RX.LOUVRE);
    b.prism(p, Y, Y + h);
    b.use(MAT.METAL, 31, s.id);
    b.prism([...i].reverse(), Y, Y + h);
    b.use(MAT.STEEL, 31, s.id);
    b.whole(() => {
      for (let k = 0; k < 4; k++) {
        const j = (k + 1) % 4;
        b.quad(
          [p[k][0], Y + h, p[k][1]],
          [i[k][0], Y + h, i[k][1]],
          [i[j][0], Y + h, i[j][1]],
          [p[j][0], Y + h, p[j][1]],
        );
      }
    });
    machines(s, x, z, w - 2, d - 2, Y, salt);
  };

/** Shells that roll outwards like the surf, each with a glass face under its crest. */
const surf: Roof = (c, s, q) => {
  const { b } = c,
    W = q.half + 2.7,
    t0 = 10,
    t1 = q.len - 44,
    n = 12,
    p = (t1 - t0) / n,
    top = (u: number, v: number) => Y + 0.9 + 4.5 * Math.sin((v * Math.PI) / 2) * (1 - 0.32 * u * u);
  for (let i = 0; i < n; i++) {
    const a = t0 + i * p;
    if (i % 4 === 3) {
      // every fourth bay is left to the machines
      yard(s, 0, -a - p / 2 - 1, q.half * 2 - 6, p - 5, i);
      continue;
    }
    const e = p - (i % 4 === 2 ? 1.5 : 0),
      at = (u: number, v: number, d = 0) => [u * W, top(u, v) - d, -(a + v * (e + 1.6))];
    b.use(MAT.METAL, 0, 20 + i);
    sheet(
      b,
      10,
      6,
      (u, v) => at(u * 2 - 1, v),
      (u, v) => [(u + 0.1) * 2 * W, v * e + 1],
    );
    b.use(MAT.SLAB, 5, 20 + i, 24);
    sheet(
      b,
      6,
      1,
      (u, v) => at(1 - u * 2, 0.86 + v * 0.14, 0.45),
      (u, v) => [u * 2 * W, v * 4],
      0.8,
    );
    const U = Array.from({ length: 11 }, (_, k) => k / 5 - 1),
      z = -(a + e);
    band(
      b,
      U.map((u) => [u * W, -(a + e + 1.6)]),
      (k) => top(U[k], 1) - 0.45,
      (k) => top(U[k], 1) + 0.03,
      {
        mat: MAT.STEEL,
        col: 0,
        seed: 20,
      },
    );
    band(
      b,
      U.map((u) => [u * (W - 1.2), z]),
      Y + 0.35,
      (k) => top(U[k], 0.94) - 0.4,
      { rx: RX.LANTERN, col: 0, seed: 20 + i },
    );
    for (const k of [-1, 1]) {
      const V = [0, 0.2, 0.4, 0.6, 0.8, 1].map((v) => (k > 0 ? 1 - v : v)),
        line = (o: number) => V.map((v) => [k * (W - o), -(a + v * (e + 1.6))]);
      band(
        b,
        line(0),
        (j) => top(k, V[j]) - 0.55,
        (j) => top(k, V[j]) + 0.03,
        { mat: MAT.STEEL, col: 0, seed: 21 },
      );
      band(b, line(0.8), Y + 0.35, (j) => top(k, V[j]) - 0.35, { rx: RX.LANTERN, col: 0, seed: 21 });
    }
  }
  b.use(MAT.FLAT, 1, 7, 2);
};
/** Two wings of solar cells over the machines, and a ridge of glass between them. */
const wings: Roof = (c, s, q) => {
  const { b } = c,
    t0 = 13,
    t1 = q.len - 4,
    n = 11,
    p = (t1 - t0) / n,
    X0 = 6.2,
    X1 = q.half + 3.4,
    y0 = Y + 3.1,
    y1 = Y + 5.4;
  for (const k of [-1, 1]) {
    b.use(MAT.FACADE, 0, 30, RX.LANTERN);
    b.quad(
      [k * 4.2, Y + 0.7, k > 0 ? -t0 : -t1],
      [k * 4.2, Y + 0.7, k > 0 ? -t1 : -t0],
      [0, Y + 3, k > 0 ? -t1 : -t0],
      [0, Y + 3, k > 0 ? -t0 : -t1],
    );
    b.use(MAT.CONCRETE, 0, 30);
    b.walls(k * 4.3, -(t0 + t1) / 2, 0.3, t1 - t0, Y, Y + 0.75);
    b.flat(k * 4.3 - 0.15, -t1, k * 4.3 + 0.15, -t0, Y + 0.75);
  }
  b.use(MAT.STEEL, 0, 30);
  b.beam([0, Y + 3.05, -t0], [0, Y + 3.05, -t1], 0.24);
  for (const z of [-t0, -t1]) {
    const f = z === -t0 ? 1 : -1;
    b.use(MAT.GLASS, 23, 30, 40);
    b.quad([-f * 4.2, Y + 0.7, z], [f * 4.2, Y + 0.7, z], [0, Y + 3, z], [0, Y + 3, z]);
  }
  for (let i = 0; i < n; i++) {
    const a = -(t0 + i * p + 0.8),
      e = -(t0 + (i + 1) * p - 0.8),
      m = (a + e) / 2;
    for (const k of [-1, 1]) {
      const P = (x: number, y: number, z: number) => [k * x, y, z],
        face = (d: number, up: boolean) => {
          const l = [P(X0, y0 + d, a), P(X1, y1 + d, a), P(X1, y1 + d, e), P(X0, y0 + d, e)];
          if (k > 0 === up) b.quad(l[0], l[1], l[2], l[3]);
          else b.quad(l[1], l[0], l[3], l[2]);
        };
      b.whole(() => {
        b.use(MAT.GLOSS, 55, 31, 1);
        face(0, true);
        b.use(MAT.CONCRETE, 0, 31);
        face(-0.35, false);
        const l = [P(X0, y0, a), P(X1, y1, a), P(X1, y1, e), P(X0, y0, e)];
        for (let j = 0; j < 4; j++) {
          const f = k > 0 ? l[j] : l[(j + 1) % 4],
            g = k > 0 ? l[(j + 1) % 4] : l[j];
          b.quad([f[0], f[1] - 0.35, f[2]], [g[0], g[1] - 0.35, g[2]], g, f);
        }
      });
      b.use(MAT.STEEL, 0, 31);
      for (const z of [a - 4, e + 4]) {
        b.beam(P(12.4, Y, z), P(8.6, mix(y0, y1, (8.6 - X0) / (X1 - X0)) - 0.3, z), 0.3);
        b.beam(P(12.4, Y, z), P(17.6, mix(y0, y1, (17.6 - X0) / (X1 - X0)) - 0.3, z), 0.3);
      }
      if ((i + (k > 0 ? 1 : 0)) % 2) machines(s, k * 12.6, m, 9, p - 8.6, Y, i * 2 + (k > 0 ? 1 : 0));
    }
  }
  for (const k of [-1, 1]) walk(b, k * 5.4, -t0 - 2, -t1 + 2);
};
/** A high nave with windows all along, and a rotunda from whose glass cab the traffic on the aprons is directed. */
const nave: Roof = (c, s, q) => {
  const { b } = c,
    t0 = 15,
    t1 = q.len - 44,
    W = 10.5,
    h0 = Y + 4.6,
    n = 13,
    p = (t1 - t0) / n,
    arch = (u: number) => h0 + 0.5 + 3.4 * (1 - u * u);
  for (const k of [-1, 1]) {
    const z = [-t0, -t1];
    if (k > 0) z.reverse();
    band(
      b,
      [
        [k * W, z[0]],
        [k * W, z[1]],
      ],
      Y,
      h0,
      { rx: RX.LANTERN, col: 0, seed: 41 },
    );
  }
  for (let i = 0; i < n; i++) {
    const a = t0 + i * p,
      e = a + p - 0.9;
    b.use(MAT.METAL, 0, 40 + i);
    // open along the middle, where every bay has its skylight
    for (const k of [-1, 1])
      sheet(
        b,
        5,
        1,
        (u, v) => {
          const x = k > 0 ? mix(0.17, 1.16, u) : mix(-1.16, -0.17, u);
          return [x * W, arch(x), -mix(a, e, v)];
        },
        (u, v) => [mix(a, e, v), u * 11 + 1],
      );
    b.use(MAT.GLASS, 23, 40 + i, 46);
    sheet(
      b,
      2,
      1,
      (u, v) => [mix(-0.18, 0.18, u) * W, arch(0) + 0.32 - 0.1 * (2 * u - 1) ** 2, -mix(a + 0.8, e - 0.8, v)],
      (u, v) => [u * 4, v * p],
    );
    // the rib between two bays, thicker than the roof and longer
    const U = [-1.24, -0.9, -0.5, 0, 0.5, 0.9, 1.24],
      z = -(e + 0.45);
    b.use(MAT.CONCRETE, 0, 40);
    for (let j = 0; j < 6; j++)
      b.beam([U[j] * W, arch(U[j]) + 0.1, z], [U[j + 1] * W, arch(U[j + 1]) + 0.1, z], 0.8, 0.7);
    for (const k of [-1, 1]) b.beam([k * W * 1.2, arch(1.2), z], [k * W * 1.42, Y, z], 0.55, 0.8);
  }
  for (const f of [1, -1]) {
    const U = [-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1],
      z = f > 0 ? -t0 : -t1;
    band(
      b,
      (f > 0 ? [...U].reverse() : U).map((u) => [u * W, z]),
      Y,
      (j) => arch(U[j]) - 0.1,
      { rx: RX.LANTERN, col: 0, seed: 42 },
    );
  }
  // aisles: machines in groups, with a walkway past them
  for (const k of [-1, 1]) {
    walk(b, k * 12.3, -t0, -t1);
    for (let i = 0; i < 5; i++)
      machines(s, k * 17.1, -(t0 + 24 + i * 52), 6.4, i % 2 ? 24 : 34, Y, 20 + i + (k > 0 ? 9 : 0));
  }
  rotunda(c, s, 0, -(q.len - DRUM.great[0]), DRUM.great[1]);
};
function rotunda(c: Ctx, s: Site, x: number, z: number, r: number) {
  const { b } = c,
    n = 30,
    P = (a: number, d: number): number[] => [x + Math.sin(a) * d, z - Math.cos(a) * d],
    disc = (d: number) => Array.from({ length: n + 1 }, (_, i) => P((i / n) * 2 * Math.PI, d)),
    ringOf = (d0: number, y0: number, d1: number, y1: number, col: number, seams = true) => {
      b.use(seams ? MAT.METAL : MAT.CONCRETE, col, 46);
      sheet(
        b,
        n,
        2,
        (u, v) => {
          const [X, Z] = P(-u * 2 * Math.PI, mix(d0, d1, v));
          return [X, mix(y0, y1, v) + Math.sin(v * Math.PI) * 0.8, Z];
        },
        (u, v) => [(u * 2 * Math.PI * d0) / 1.0, v * (d0 - d1) + 1],
      );
    };
  // two rings of roof, one above the other, with windows between them
  ringOf(r + 1.2, Y + 0.7, r * 0.62, Y + 3.6, 0);
  band(b, disc(r * 0.62), Y + 3.2, Y + 6, { rx: RX.LANTERN, col: 0, seed: 46 });
  band(b, disc(r * 0.62 + 1.8), Y + 5.9, Y + 6.5, { mat: MAT.STEEL, col: 0, seed: 46 });
  b.use(MAT.SLAB, 5, 46, 24);
  shelf(b, disc(r * 0.62 + 1.8), disc(r * 0.62 - 0.2), Y + 5.9, false);
  ringOf(r * 0.62 + 1.8, Y + 6.5, 5.6, Y + 8.4, 0);
  // the cab: a white stem, a gallery and glass that leans outwards
  const y = Y + 8;
  b.use(MAT.CONCRETE, 0, 47);
  b.cyl(x, z, 4.9, 4.2, y - 0.4, y + 6.4, 20, false);
  b.cyl(x, z, 4.2, 7.4, y + 6.4, y + 8, 20, false);
  b.cyl(x, z, 7.4, 7.4, y + 8, y + 8.4, 20);
  const round = (d: number) => Array.from({ length: 21 }, (_, i) => P((i / 20) * 2 * Math.PI, d));
  band(b, round(5.7), y + 8.4, y + 11.9, { rx: RX.PANE, col: 51, seed: 47 }, 0.9);
  b.use(MAT.CONCRETE, 0, 47);
  b.cyl(x, z, 7.7, 7.3, y + 11.9, y + 12.5, 20);
  b.use(MAT.SLAB, 5, 47, 14);
  shelf(b, round(7.7), round(5.7), y + 11.9, false);
  b.use(MAT.STEEL, 31, 47);
  for (let i = 0; i < 20; i++) {
    const [X, Z] = P((i / 20) * 2 * Math.PI, 7.2),
      [U, V] = P(((i + 1) / 20) * 2 * Math.PI, 7.2);
    b.more(() => {
      b.beam([X, y + 8.4, Z], [X, y + 9.5, Z], 0.06);
      b.beam([X, y + 9.5, Z], [U, y + 9.5, V], 0.07);
    });
  }
  antennas(s, x + 1, z + 1, y + 12.5, 3);
  spire(s, x - 2, z, y + 12.5, 9, 0.3);
  s.q.solid(x, z, 6, 6, Y, y + 13);
}
/** Glass dome of n sides. */
function dome(b: MeshBuf, x: number, z: number, r: number, y: number, h: number, seed: number) {
  b.use(MAT.CONCRETE, 0, seed);
  b.cyl(x, z, r + 0.5, r + 0.3, y, y + 0.7, 18);
  b.use(MAT.FACADE, 0, seed, RX.LANTERN);
  sheet(
    b,
    18,
    4,
    (u, v) => {
      const a = u * 2 * Math.PI,
        e = v * 0.97 * (Math.PI / 2);
      return [x - Math.sin(a) * r * Math.cos(e), y + 0.7 + h * Math.sin(e), z - Math.cos(a) * r * Math.cos(e)];
    },
    (u, v) => [u * 6 * Math.round((r * 2 * Math.PI) / 6), v * r * 1.4 + 0.5],
  );
  b.use(MAT.STEEL, 0, seed);
  b.cyl(x, z, 0.7, 0.4, y + 0.6 + h, y + 1.1 + h, 8);
}
/** A garden with glass domes for the lounges below. */
const garden: Roof = (c, s, q) => {
  const { b } = c,
    H = q.half,
    domes = [34, 92, 150, 208, 266];
  domes.forEach((t, i) => dome(b, i % 2 ? 6 : -6, -t, i === 2 ? 11 : 8.5, Y, i === 2 ? 6.4 : 4.6, 60 + i));
  // beds with soft outlines on either side of a path of boards that winds past the domes
  const at = (t: number) => 9 * Math.cos(((t - 34) * Math.PI) / 58),
    path = (t: number, o: number) => [at(t) + o, -t],
    n = 40,
    T = (i: number) => mix(12, q.len - 8, i / n);
  b.use(MAT.WOOD, 53, 61);
  for (let i = 0; i < n; i++) {
    const [a, e, f, g] = [path(T(i), -1.4), path(T(i), 1.4), path(T(i + 1), 1.4), path(T(i + 1), -1.4)];
    b.quad([a[0], Y + 0.42, a[1]], [e[0], Y + 0.42, e[1]], [f[0], Y + 0.42, f[1]], [g[0], Y + 0.42, g[1]]);
  }
  for (let i = 0; i < 5; i++) {
    const a = 14 + i * 62.5,
      e = a + 60;
    for (const k of [-1, 1]) {
      const m = 9,
        inner = Array.from({ length: m + 1 }, (_, j) => path(mix(a, e, j / m), k * 1.8)),
        outer = [
          [k * (H - 0.4), -e],
          [k * (H - 0.4), -a],
        ],
        p = [...inner, ...outer] as P[];
      if (Math.abs(inner[0][0]) > H - 1) continue;
      bed(s, k > 0 ? p : [...p].reverse(), Y, 0.4, i % 3 === (k > 0 ? 1 : 2) ? MAT.HEDGE : MAT.LAWN);
    }
    const t = domes[i];
    hedge(s, i % 2 ? -13 : 13, -t, 7, 18, Y + 0.4, 1.3);
  }
  for (const t of [63, 179]) pergola(s, t === 63 ? -11 : 11, -t, 12, 14, Y + 0.4);
  yard(s, -11, -121, 13, 20, 1);
  yard(s, 11, -237, 13, 20, 2);
  yard(s, 0, -(q.len - 6), 24, 11, 3);
};
/** White tents on two rows of masts, lit from within at night. */
const tents: Roof = (c, s, q) => {
  const { b } = c,
    W = q.half + 2.8,
    t0 = 13,
    t1 = q.len - 42,
    n = 9,
    p = (t1 - t0) / n;
  for (let i = 0; i < n; i++) {
    const a = t0 + i * p,
      m = [-W * 0.5, W * 0.5],
      top = (x: number, t: number) => {
        let y = 0;
        for (const X of m) {
          const d = Math.min(1, Math.hypot((x - X) / 12.5, (t - 0.5) * 1.72));
          y += (1 - d) ** 1.7 * 9.6;
        }
        // the edges hang through between their ties
        const e = Math.min(t, 1 - t) * 2;
        return Y + 1 + y + 1.5 * (1 - (1 - e) ** 2) + 0.5 * (Math.abs(x) / W) ** 4;
      },
      at = (u: number, v: number) => {
        const x = mix(-W, W, u),
          t = mix(0.015, 0.985, v),
          pull = 1 - 0.05 * Math.sin(v * Math.PI);
        return [x * pull, top(x, t), -(a + t * p)];
      };
    b.use(MAT.SLAB, 60, 70 + i, 9);
    sheet(
      b,
      14,
      8,
      (u, v) => at(u, v),
      (u, v) => [u * 40, v * p],
    );
    sheet(
      b,
      14,
      8,
      (u, v) => at(u, v),
      (u, v) => [u * 40, v * p],
      0.7,
      true,
    );
    b.use(MAT.STEEL, 0, 70);
    for (const X of m) {
      b.cyl(X, -(a + p / 2), 0.34, 0.2, Y, top(X, 0.5) + 2.2, 8, false);
      b.cyl(X, -(a + p / 2), 0.8, 0.5, top(X, 0.5) - 0.4, top(X, 0.5) + 0.15, 10);
      b.more(() => {
        for (const [x, t] of [
          [-W, 0.02],
          [W, 0.02],
          [-W, 0.98],
          [W, 0.98],
        ])
          if (Math.sign(x) === Math.sign(X))
            b.beam([X, top(X, 0.5) + 2, -(a + p / 2)], [x, Y + 0.4, -(a + t * p)], 0.07);
      });
    }
  }
  drum(c, s, q);
};
/** Roof of a round end: a ring of glass around a terrace with its machines in the middle. */
function drum(c: Ctx, s: Site, q: Body) {
  const { b } = c,
    [deep, r] = DRUM.round,
    z = -(q.len - deep),
    n = 28,
    at = (d: number) =>
      Array.from({ length: n + 1 }, (_, i) => [
        Math.sin((i / n) * 2 * Math.PI) * d,
        z - Math.cos((i / n) * 2 * Math.PI) * d,
      ]);
  band(b, at(r * 0.66), Y, Y + 3.6, { rx: RX.LANTERN, col: 0, seed: 80 });
  b.use(MAT.CONCRETE, 0, 80);
  shelf(b, at(r * 0.66 + 1.7), at(r * 0.66 - 2.2), Y + 4.3);
  b.use(MAT.SLAB, 5, 80, 24);
  shelf(b, at(r * 0.66 + 1.7), at(r * 0.66 - 0.1), Y + 3.6, false);
  band(b, at(r * 0.66 + 1.7), Y + 3.6, Y + 4.3, { mat: MAT.STEEL, col: 0, seed: 80 });
  band(b, at(r * 0.66 - 2.2).reverse(), Y + 3, Y + 4.3, { mat: MAT.STEEL, col: 0, seed: 80 });
  b.use(MAT.FLAT, 1, 80, 2);
  fill(b, oval(r * 1.3 - 4, r * 1.3 - 4, 24).map((v) => [v[0], v[1] + z]) as P[], Y + 3.1);
  machines(s, 0, z, 15, 15, Y + 3.1, 30);
}
/** Vault over the whole width; its far end is half a dome. `ribs`: arches of white steel above it. */
const vault =
  (ribs: boolean): Roof =>
  (c, s, q) => {
    const { b } = c,
      W = q.half + 2.8,
      t0 = 1,
      t1 = q.len,
      n = 14,
      p = (t1 - t0) / n,
      rise = ribs ? 3.8 : 4.8,
      top = (x: number) => Y + 0.5 + rise * (1 - x * x),
      col = ribs ? 61 : 0;
    for (let i = 0; i < n; i++) {
      const a = t0 + i * p,
        e = a + p,
        open = ribs ? 0 : 0.13;
      b.use(MAT.METAL, col, 90 + i);
      for (const k of [-1, 1])
        sheet(
          b,
          6,
          1,
          (u, v) => {
            const x = k > 0 ? mix(open, 1, u) : mix(-1, -open, u);
            return [x * W, top(x), -mix(a, e, v)];
          },
          (u, v) => [mix(a, e, v) + 1, u * W + 1],
        );
      if (ribs) {
        // round windows in two rows, and an arch over every joint
        for (const k of [-1, 1])
          for (const f of [0.28, 0.72]) {
            const x = k * 8.4,
              y = top(x / W),
              z = -mix(a, e, f);
            b.use(MAT.CONCRETE, 0, 91);
            b.cyl(x, z, 1.9, 1.75, y - 0.6, y + 0.75, 14);
            b.use(MAT.GLASS, 23, 91, 50);
            b.cyl(x, z, 1.55, 0.5, y + 0.76, y + 1.15, 14);
          }
        const U = [-1.1, -0.8, -0.45, 0, 0.45, 0.8, 1.1];
        b.use(MAT.STEEL, 0, 92);
        for (let j = 0; j < 6; j++)
          b.beam([U[j] * W, top(U[j]) + 0.9, -a], [U[j + 1] * W, top(U[j + 1]) + 0.9, -a], 0.5, 0.9);
        for (const x of [-0.62, 0, 0.62]) b.beam([x * W, top(x) - 0.1, -a], [x * W, top(x) + 0.7, -a], 0.3);
      } else {
        b.use(MAT.FACADE, 0, 93, RX.LANTERN);
        for (const k of [-1, 1]) {
          const x = open * W,
            l = [
              [k * (x + 0.3), top(open) + 0.15, k > 0 ? -a - 0.6 : -e + 0.6],
              [k * (x + 0.3), top(open) + 0.15, k > 0 ? -e + 0.6 : -a - 0.6],
              [0, top(open) + 1.5, k > 0 ? -e + 0.6 : -a - 0.6],
              [0, top(open) + 1.5, k > 0 ? -a - 0.6 : -e + 0.6],
            ];
          b.quad(l[0], l[1], l[2], l[3]);
        }
        b.use(MAT.CONCRETE, 0, 93);
        b.box(0, -e, open * 2 * W + 1.2, 1.2, top(open) - 0.3, top(open) + 1.6);
      }
    }
    // half a dome
    b.use(MAT.METAL, col, 104);
    const L = W + q.half * -0.1;
    sheet(
      b,
      18,
      5,
      (u, v) => {
        const a = (0.5 - u) * Math.PI,
          r = 1 - v * 0.999;
        return [Math.sin(a) * r * W, top(r), -t1 - Math.cos(a) * r * L];
      },
      (u, v) => [u * 50 + 2, v * W + 1],
    );
    const A = Array.from({ length: 19 }, (_, i) => (i / 18 - 0.5) * Math.PI);
    band(
      b,
      A.map((a) => [Math.sin(a) * W, -t1 - Math.cos(a) * L]),
      Y + 0.35,
      Y + 0.55,
      { mat: MAT.STEEL, col: 0, seed: 94 },
    );
    // the machines stand on the ground floor's roof beside it, those for the vault in cowls along its foot
    for (let i = 0; i < n; i += 2)
      for (const k of [-1, 1]) {
        const z = -(t0 + (i + 0.5) * p),
          x = k * W * 0.82,
          y = top(0.82);
        b.more(() => {
          b.use(MAT.METAL, 31, 95);
          b.box(x, z, 2, 5.2, y - 0.4, y + 1.3);
          b.use(MAT.STEEL, 3, 95);
          b.box(x + k * 1.02, z, 0.06, 4.6, y + 0.2, y + 1.1);
        });
      }
    void s;
  };
/** Folded plates, white and sharp. */
const folds: Roof = (c, s, q) => {
  const { b } = c,
    W = q.half + 2.8,
    n = 30,
    t0 = 0,
    p = q.len / n;
  b.use(MAT.CONCRETE, 0, 96);
  for (let i = 0; i < n; i++) {
    const a = -(t0 + i * p),
      m = a - p / 2,
      e = a - p,
      V = [0, Y + 2.6, a],
      C = [0, Y + 5.2, m],
      N = [0, Y + 2.6, e];
    for (const k of [-1, 1]) {
      const A = [k * W, Y + 0.6, a],
        E = [k * W, Y + 3, m],
        B = [k * W, Y + 0.6, e],
        t = (x: number[], y: number[], z: number[]) => (k > 0 ? b.quad(x, y, z, z) : b.quad(y, x, z, z));
      t(V, A, E);
      t(V, E, C);
      t(C, E, B);
      t(C, B, N);
      // the open ends of the folds are glazed
      b.use(MAT.GLASS, 23, 97, 44);
      if (k > 0)
        b.quad(
          [k * (W - 0.7), Y + 0.5, a],
          [k * (W - 0.7), Y + 0.5, e],
          [k * (W - 0.7), Y + 2.9, m],
          [k * (W - 0.7), Y + 2.9, m],
        );
      else
        b.quad(
          [k * (W - 0.7), Y + 0.5, e],
          [k * (W - 0.7), Y + 0.5, a],
          [k * (W - 0.7), Y + 2.9, m],
          [k * (W - 0.7), Y + 2.9, m],
        );
      b.use(MAT.CONCRETE, 0, 96);
    }
  }
  // round ends: machines on one, solar cells on the other
  plantRoom(s, 0, 7, 16, 9, Y, 3.4);
  solar(s, 0, -q.len - 7, 17, 9, Y);
};
/** One long wave with eyes of glass on its crests. `from`: how far this part is from the beginning of the concourse. */
const wave =
  (from: number): Roof =>
  (c, s, q) => {
    const { b } = c,
      W = q.half + 2.8,
      n = 3,
      p = q.len / n,
      top = (x: number, t: number) =>
        Y + 0.9 + 2.9 * (1 - Math.cos(((t + from) / p) * 2 * Math.PI)) * (1 - 0.4 * x * x) + 1.2 * (1 - x * x);
    for (let i = 0; i < n; i++) {
      const a = i * p;
      b.use(MAT.METAL, 0, 100 + i);
      for (const k of [0, 1])
        sheet(
          b,
          8,
          8,
          (u, v) => {
            const x = u * 2 - 1,
              t = a + ((k + v) / 2) * p;
            return [x * W, top(x, t), -t];
          },
          (u, v) => [((k + v) / 2) * p + 1, u * 2 * W + 1],
        );
      for (const k of [-1, 1]) {
        const T = Array.from({ length: 17 }, (_, j) => a + (k > 0 ? 1 - j / 16 : j / 16) * p);
        band(
          b,
          T.map((t) => [k * (W - 0.9), -t]),
          Y + 0.35,
          (j) => top(k, T[j]) - 0.35,
          { rx: RX.LANTERN, col: 0, seed: 101 },
        );
        band(
          b,
          T.map((t) => [k * W, -t]),
          (j) => top(k, T[j]) - 0.55,
          (j) => top(k, T[j]) + 0.02,
          { mat: MAT.STEEL, col: 0, seed: 101 },
        );
      }
      // an eye on the crest, machines in the trough
      const m = a + p / 2;
      b.use(MAT.GLASS, 23, 102 + i, 46);
      sheet(
        b,
        6,
        12,
        (u, v) => {
          const t = m + (v - 0.5) * 38,
            x = (u * 2 - 1) * 0.34 * Math.sin(Math.max(0, Math.min(1, v)) * Math.PI);
          return [x * W, top(x, t) + 0.4 + 0.5 * (1 - (u * 2 - 1) ** 2), -t];
        },
        (u, v) => [u * 16, v * 38],
      );
      for (const k of [-1, 1]) {
        const v = Array.from({ length: 13 }, (_, j) => (k > 0 ? 1 - j / 12 : j / 12)),
          x = (e: number) => 0.36 * Math.sin(e * Math.PI) * k,
          t = (e: number) => m + (e - 0.5) * 39;
        band(
          b,
          v.map((e) => [x(e) * W, -t(e)]),
          (j) => top(x(v[j]), t(v[j])) - 0.1,
          (j) => top(x(v[j]), t(v[j])) + 0.5,
          { mat: MAT.STEEL, col: 0, seed: 103 },
        );
      }
      for (const k of [-1, 1]) {
        b.whole(() => {
          const x = k * 9,
            y = top(x / W, a + 7);
          b.use(MAT.METAL, 31, 104);
          b.box(x, -a - 7, 5, 7, y - 1, y + 2.4);
          b.use(MAT.STEEL, 3, 104);
          b.cyl(x, -a - 5.2, 1.2, 1.2, y + 2.4, y + 2.75, 10);
          b.cyl(x, -a - 8.8, 1.2, 1.2, y + 2.4, y + 2.75, 10);
        });
      }
    }
    void s;
  };

/** Which roof, which end, and the colour of the doors and signs. */
const STYLE: Record<string, { roof: Roof; foot: Tip; tip: Tip; col: number }> = {
  A: { roof: vault(false), foot: 'none', tip: 'apse', col: 48 },
  B: { roof: (c, s, q) => (surf(c, s, q), drum(c, s, q)), foot: 'none', tip: 'round', col: 45 },
  C: { roof: wings, foot: 'none', tip: 'prow', col: 27 },
  D: { roof: nave, foot: 'none', tip: 'great', col: 25 },
  E: { roof: garden, foot: 'none', tip: 'prow', col: 26 },
  F: { roof: tents, foot: 'none', tip: 'round', col: 24 },
  G: { roof: vault(true), foot: 'none', tip: 'apse', col: 13 },
  H: { roof: folds, foot: 'apse', tip: 'apse', col: 52 },
  J: { roof: wave(0), foot: 'apse', tip: 'apse', col: 19 },
};
function part(cluster: Cluster, k: Concourse, i: number, from: number, to: number) {
  const ux = Math.sin(k.hdg),
    uz = -Math.cos(k.hdg),
    m = (from + to) / 2,
    style = STYLE[k.id],
    q: Body = {
      half: k.half,
      len: to - from,
      foot: from ? 'none' : style.foot,
      tip: to < k.len ? 'none' : style.tip,
    };
  cluster(Math.round(k.x + ux * m), Math.round(k.z + uz * m), (c) => {
    c.b.frame(k.x + ux * from - c.ox, 0, k.z + uz * from - c.oz, k.hdg);
    body(c, q, 140 + i, style.col);
    const s = site(c, 900 + i * 7);
    style.roof(c, s, q);
    if (to === k.len) {
      const z = { none: 0, round: -q.len - 7.4, great: -q.len - 18.6, prow: -q.len - 12, apse: -q.len - q.half * 0.9 }[
        q.tip
      ];
      name(c, k.id, style.col, EDGE + (q.tip === 'apse' ? 0.2 : 0), z);
    }
    if (!from && q.foot !== 'none') name2(c, k.id, style.col, q);
    c.S.push({ x: k.x + ux * m, z: k.z + uz * m, hw: k.half + 2, hd: q.len / 2, hdg: k.hdg, y0: c.y, y1: c.y + 17.5 });
    if (q.tip === 'round' || q.tip === 'great') {
      const [deep, r] = DRUM[q.tip],
        t = k.len - deep;
      for (const e of [0, 45])
        c.S.push({
          x: k.x + ux * t,
          z: k.z + uz * t,
          hw: r * 0.92,
          hd: r * 0.92,
          hdg: k.hdg + e * DEG,
          y0: c.y,
          y1: c.y + 19,
        });
    } else if (q.tip !== 'none') {
      const t = k.len + 8;
      c.S.push({ x: k.x + ux * t, z: k.z + uz * t, hw: k.half * 0.8, hd: 9, hdg: k.hdg, y0: c.y, y1: c.y + 16 });
    }
    if (q.foot === 'apse')
      c.S.push({ x: k.x - ux * 8, z: k.z - uz * 8, hw: k.half * 0.8, hd: 9, hdg: k.hdg, y0: c.y, y1: c.y + 16 });
    // flood lights under the eaves shine on the stands
    for (let t = 21; t < q.len; t += 42)
      for (const e of [-1, 1]) {
        if (!k.gates.some((g) => g[0] === e)) continue;
        const d = k.half + 26,
          x = k.x + ux * (from + t) - uz * e * d,
          z = k.z + uz * (from + t) + ux * e * d;
        c.M.push(x, z, 22, 0.75);
        c.L.add(x + uz * e * 24, c.y + EDGE + 0.5, z - ux * e * 24, LC.cool, 700, {
          hdg: k.hdg + (e * Math.PI) / 2,
          beam: 1.2,
        });
      }
  });
}
/** The same letter over the near end of a concourse that stands by itself. */
function name2(c: Ctx, id: string, col: number, q: Body) {
  const { b } = c,
    h = 4.6,
    z = q.half * 0.9;
  b.use(MAT.METAL, col, 5, 90);
  for (const d of [0, 0.35]) letters(b, id, h, (x, u) => [x, EDGE + h / 2 + 0.8 + u, z + d], 0.17);
  letters(b, id, h, (x, u) => [-x, EDGE + h / 2 + 0.8 + u, z - 0.02], 0.17);
}

export function piers(cluster: Cluster) {
  CONCOURSES.forEach((k, i) => {
    const n = Math.ceil(k.len / 420);
    for (let j = 0; j < n; j++) part(cluster, k, i, (k.len * j) / n, (k.len * (j + 1)) / n);
  });
}
