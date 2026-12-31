/**
 * What grows and flows between the terminal and the city: a garden in the wedge between the two arms of the road, with a row of basins that
 * leads to the control tower between royal palms, and beds in free shapes on both sides of it; and the two ponds beside the freeway. The trees
 * are listed in HUB_TREES (src/world/hub.ts).
 */
import { LC } from '../../render/lights';
import { MAT } from '../../city/mesh';
import type { MeshBuf } from '../../city/mesh';
import { curb, fill, inset, ledge, oval, rect, soften } from '../../city/towers/shell';
import type { P2 } from '../../city/towers/shell';
import { hash01 } from '../../world/noise';
import { BASINS, HUB, LAND, verge } from '../../world/hub';
import type { Cluster, Ctx } from '../kit';
import { SOLID } from './paint';
import type { Paint } from './paint';
import { sheet } from './shapes';

/** Jet of foaming water: a ragged plume that opens towards its top, and the foam where it comes down again. */
function jet(b: MeshBuf, x: number, y: number, z: number, h: number) {
  const k = hash01(Math.round(x * 4), Math.round(z * 4), 5) * 6.28,
    R = 0.05 + h * 0.055,
    wide = (t: number) => (t < 0.7 ? 0.32 + 0.98 * t * t : Math.sqrt(Math.max(1.01 - t, 0) / 0.3) * 0.81);
  b.use(MAT.CONCRETE, 60, 1);
  sheet(
    b,
    8,
    7,
    (u, v) => {
      const a = -u * 2 * Math.PI,
        r =
          R *
          wide(v) *
          (1 + (0.3 * Math.sin(3 * a + k + 8 * v) + 0.2 * Math.sin(5 * a - 2 * k + 13 * v)) * Math.min(1, v * 3));
      return [x + Math.sin(a) * r, y + h * v, z - Math.cos(a) * r];
    },
    (u, v) => [u * R * 6, v * h],
  );
  b.whole(() =>
    fill(
      b,
      oval(R * 5, R * 5, 12).map(([p, q], i) => {
        const f = i % 2 ? 0.6 : 0.8 + 0.4 * hash01(i, Math.round(x + z), 5);
        return [x + p * f, z + q * f];
      }),
      y + 0.03,
    ),
  );
}
function pond(c: Ctx, [X, Z, rx, rz]: readonly number[], seed: number) {
  const { b } = c,
    n = 44,
    p: P2[] = Array.from({ length: n }, (_, i) => {
      const a = (i / n) * 2 * Math.PI,
        q = 0.84 + 0.12 * Math.cos(2 * a + seed) + 0.07 * Math.sin(3 * a + seed * 2) + 0.03 * Math.cos(5 * a);
      return [Math.cos(a) * rx * q, Math.sin(a) * rz * q];
    });
  b.frame(X - c.ox, 0, Z - c.oz, 0);
  b.use(MAT.POOL, 47, 1);
  fill(b, p, 0.3);
  b.use(MAT.CONCRETE, 44, seed);
  curb(b, inset(p, -1.1), 0, 0.48, 1.3);
  b.more(() => {
    jet(b, -rx * 0.3, 0.3, 0, 15);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * 2 * Math.PI;
      jet(b, Math.cos(a) * 8 - rx * 0.3, 0.3, Math.sin(a) * 8, 6);
    }
  });
  c.L.add(X - rx * 0.3, c.y + 1.2, Z, LC.white, 160);
}

function basins(c: Ctx, g: Paint) {
  const { b } = c,
    X = HUB.garden,
    Z = HUB.z;
  b.frame(X - c.ox, 0, Z - c.oz, 0);
  BASINS.forEach(([a, e, w], i) => {
    const m = -(a + e) / 2,
      l = e - a,
      o = soften(rect(l, w * 2, m, 0), w * 0.7, 4),
      h = 0.55;
    b.use(MAT.POOL, 54, 1, 1);
    fill(b, inset(o, 0.7), h - 0.12);
    b.use(MAT.CONCRETE, 49, 60 + i);
    curb(b, o, 0, h, 0.75);
    b.more(() => {
      const n = 4 + i;
      for (let k = 0; k < n; k++) jet(b, m + ((k + 0.5) / n - 0.5) * l * 0.82, h - 0.12, 0, 3 + 0.9 * i);
    });
    for (let k = -1; k < 2; k++) c.L.add(X + m + k * l * 0.3, c.y + 0.9, Z, LC.white, 90);
    // walks along both sides, and one across at its far end
    for (const s of [-1, 1]) {
      const z = s * (w + 4.4);
      g.line([X + m - l / 2 - 8, Z + z], [X + m + l / 2 + 4, Z + z], 5, 50, SOLID);
      b.use(MAT.HEDGE, 33, 61);
      b.box(m, s * (w + 8.4), l - 6, 1.1, 0, 0.85);
      b.more(() => {
        for (let k = 0; k < 4; k++) {
          const x = m + ((k + 0.5) / 4 - 0.5) * l;
          b.whole(() => {
            b.use(MAT.WOOD, 53, 62);
            b.box(x, s * (w + 7), 3.2, 0.6, 0.42, 0.52, true, true);
            b.use(MAT.CONCRETE, 49, 62);
            for (const d of [-1.1, 1.1]) b.box(x + d, s * (w + 7), 0.3, 0.5, 0, 0.42, false);
          });
        }
      });
    }
    const x = X - e - 6,
      d = verge(e) - 1;
    g.line([x, Z - d], [x, Z + d], 5, 50, SOLID);
    c.M.push(X + m, Z - w - 5, 9, 0.12, X + m, Z + w + 5, 9, 0.12);
  });
  // forecourt of the tower
  g.line([X - 322, Z], [X - 381, Z], 34, 49, SOLID);
}
/** Lawn in front of the hotel: a round basin in a ring of flowers, and low hedges that follow the drive. */
function forecourt(c: Ctx, g: Paint) {
  const { b } = c,
    [X, Z0, a, d] = LAND.drive,
    Z = Z0 + d * 0.44,
    ring = oval(35, 35, 32),
    bowl = oval(20, 20, 32),
    seat = oval(22.5, 22.5, 32);
  b.frame(X - c.ox, 0, Z - c.oz, 0);
  // flowers with silver leaves between them
  const [rim, edge] = [oval(33.6, 33.6, 32), oval(28.4, 28.4, 32)];
  b.whole(() => {
    for (let i = 0; i < 32; i++) {
      const j = (i + 1) % 32,
        at = (p: P2) => [p[0], 0.3, p[1]];
      b.use(MAT.HEDGE, i % 4 < 3 ? 62 : 52, 70 + (i % 4));
      b.quad(at(rim[i]), at(edge[i]), at(edge[j]), at(rim[j]));
    }
  });
  b.use(MAT.HEDGE, 33, 71);
  curb(b, ring, 0, 0.55, 0.8);
  b.use(MAT.FLAT, 49, 70, 1);
  ledge(b, oval(28.4, 28.4, 32), seat, 0.06);
  b.use(MAT.CONCRETE, 49, 70);
  curb(b, seat, 0, 0.5, 1.25);
  b.use(MAT.POOL, 54, 1, 1);
  fill(b, bowl, 0.38);
  b.more(() => {
    jet(b, 0, 0.38, 0, 7);
    for (let i = 0; i < 8; i++) jet(b, Math.cos(i * 0.7854) * 6.4, 0.38, Math.sin(i * 0.7854) * 6.4, 2.6);
  });
  b.use(MAT.HEDGE, 33, 72);
  for (let i = 0; i < 12; i++) {
    const [t0, t1] = [0.3 + i * 0.215, 0.3 + i * 0.215 + 0.178],
      P = (t: number, k: number): P2 => [Math.cos(t) * (a - k), Z0 - Z + Math.sin(t) * (d - k)],
      q = [P(t0, 21), P(t0, 19.6), P(t1, 19.6), P(t1, 21)];
    b.whole(() => {
      b.prism(q, 0, 0.8);
      b.cap(q, 0.8, true);
    });
  }
  // the walk from the street to the basin and on to the entrance
  for (const [p, q] of [
    [Z0 + 9, Z - 16.8],
    [Z + 16.8, Z0 + d - 7],
  ])
    g.line([X, p], [X, q], 4, 49, SOLID);
  c.L.add(X, c.y + 0.9, Z, LC.white, 120);
  c.M.push(X, Z - 12, 7, 0.1, X, Z + 12, 7, 0.1);
}
/** Material, colour and height of what grows in the beds; the last one, flowers, only in the middle of others. */
const PLANTS = [
  [MAT.HEDGE, 33, 0.5],
  [MAT.HEDGE, 34, 0.35],
  [MAT.LAWN, 32, 0.15],
  [MAT.HEDGE, 47, 0.55],
  [MAT.FLAT, 44, 0.12],
  [MAT.HEDGE, 52, 0.45],
  [MAT.HEDGE, 62, 0.4],
];
/** Beds like puddles of different greens, laid out along the walk on one side, and a trimmed hedge that follows the road. */
function beds(c: Ctx, s: 1 | -1) {
  const { b } = c,
    r = (i: number, k: number) => hash01(i, k, 7100 + s);
  b.frame(HUB.garden - c.ox, 0, HUB.z - c.oz, 0);
  const plant = (p: P2[], k: number, y: number, seed: number) => {
    const [mat, col, h] = PLANTS[k];
    b.use(mat, col, seed, mat === MAT.FLAT ? 2 : 0);
    fill(b, p, y + h);
    return y + h;
  };
  for (let i = 0; i < 9; i++) {
    const t = 62 + i * 29.5,
      inn = 25,
      deep = verge(t) - 9 - inn,
      rows = deep > 34 ? 2 : 1,
      d = deep / rows;
    for (let q = 0; q < rows; q++) {
      const w = 25 + 3 * r(i, q),
        a0 = r(i, q + 2) * 6.28,
        x = -t + (q ? 7 : -3) + 3 * r(i, q + 4),
        z = s * (inn + d * (q + 0.5)),
        at = (k: number, off = 0): P2[] =>
          Array.from({ length: 30 }, (_, j) => {
            const a = (j / 30) * 2 * Math.PI,
              f = (0.78 + 0.16 * Math.cos(2 * a + a0) + 0.13 * Math.sin(3 * a + a0 * 1.7)) * k;
            return [x + off + (Math.cos(a) * w * f) / 2, z + (Math.sin(a) * (d - 3) * f) / 2];
          }),
        one = Math.floor(r(i, q + 6) * (PLANTS.length - 1)),
        two = (one + 1 + Math.floor(r(i, q + 8) * (PLANTS.length - 1))) % PLANTS.length,
        inner = at(0.52 + 0.1 * r(i, q + 10), w * 0.07);
      b.whole(() => {
        const y = plant(at(1), one, 0, 40 + i * 3 + q),
          y2 = plant(inner, two, y, 41 + i * 3 + q);
        b.prism(inner, y, y2);
        b.use(MAT.CONCRETE, 50, 63);
        curb(b, inset(at(1), -0.35), 0, 0.2, 0.35);
      });
    }
  }
  b.use(MAT.HEDGE, 33, 64);
  for (let i = 0; i < 20; i++) {
    const [t0, t1] = [26 + i * 15.4, 26 + i * 15.4 + 14.4],
      P = (t: number, o: number) => [-t, s * (verge(t) - o)],
      q = [P(t0, 2), P(t1, 2), P(t1, 3.4), P(t0, 3.4)];
    if (s < 0) q.reverse();
    b.whole(() => {
      b.prism(q, 0, 0.9);
      b.cap(q, 0.9, true);
    });
  }
}

export function garden(cluster: Cluster, g: Paint) {
  cluster(HUB.garden - 170, HUB.z, (c) => {
    basins(c, g);
    beds(c, 1);
    beds(c, -1);
  });
  LAND.ponds.forEach((p, i) => cluster(p[0], p[1], (c) => pond(c, p, i + 2)));
  cluster(LAND.drive[0], LAND.drive[1] + 42, (c) => forecourt(c, g));
}
