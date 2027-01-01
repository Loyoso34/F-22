/** The towers themselves: some thirty kinds, each with a body, a crown and a structure of its own. */
import { clamp, hyp } from '../../core/math';
import { MAT } from '../mesh';
import { blades, hedge, plantRoom, screen, spire, tree } from './kit';
import type { Site } from './kit';
import {
  ENDS,
  GLASS,
  WHITE,
  beacons,
  cornice,
  crownHome,
  gable,
  homeRoof,
  plainRoof,
  screenCorner,
  storeys,
  strip,
  title,
} from './details';
import { RECIPES, RX } from './recipes';
import * as roofs from './roofs';
import { basin, ledgeGarden, surface } from './roofs';
import {
  along,
  bounds,
  bow,
  crescent,
  facets,
  fill,
  inset,
  ledge,
  move,
  oval,
  rect,
  size,
  soften,
  trefoil,
  turn,
} from './shell';
import type { P2, Ring, SideLook } from './shell';

export interface Tower {
  /** outline where it meets the podium or the ground */
  foot: P2[];
  /** builds it from y0 up; its main roof comes to lie at about y1 */
  build(y0: number, y1: number): void;
  /** homes and hotels have terraces at their foot, offices have not */
  home: boolean;
}
export interface Room {
  w: number;
  d: number;
}
type Family = (s: Site, H: number, o: Room) => Tower;

// ---------------------------------------------------------------- offices
/** Eight tall triangles between a square and the same square turned by 45 degrees. */
const apex: Family = (s, _H, o) => {
  const r = s.dice(1),
    { b, id } = s,
    a = Math.min(o.w, o.d, 44) * r.range(0.9, 1),
    [rx, col] = r.pick([GLASS[0], GLASS[1], GLASS[3]]),
    foot = rect(a, a);
  return {
    foot,
    home: false,
    build(y0, y1) {
      const yb = y0 + 14,
        T: P2[] = [
          [0, -a / 2],
          [a / 2, 0],
          [0, a / 2],
          [-a / 2, 0],
        ],
        tris: number[][][] = [];
      s.tube(foot, y0, yb, RX.FINWIDE, col);
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4,
          B0 = [foot[i][0], yb, foot[i][1]],
          B1 = [foot[j][0], yb, foot[j][1]],
          T0 = [T[i][0], y1, T[i][1]],
          T1 = [T[j][0], y1, T[j][1]];
        tris.push([B1, B0, T0], [B1, T0, T1]);
      }
      facets(b, tris, { rx, col, seed: id, v0: y0 });
      s.upto(2, () => {
        b.use(MAT.STEEL, 51, id);
        b.always(() => {
          for (let i = 0; i < 4; i++)
            for (const t of [T[i], T[(i + 3) % 4]]) b.beam([foot[i][0], yb, foot[i][1]], [t[0], y1, t[1]], 0.45);
        });
      });
      s.block(foot, 0, yb + (y1 - yb) * 0.35);
      s.block(oval(a * 0.98, a * 0.98, 8, 2, Math.PI / 8), yb, yb + (y1 - yb) * 0.75);
      s.block(T, yb, y1 + 8);
      screen(s, T, y1, y1 + 8, RX.LANTERN, col);
      const top = roofs.plant(s, inset(T, 0.6), y1, 0);
      s.upto(3, () => {
        b.use(MAT.STEEL, 51, id);
        const n = s.seg(28);
        b.prism(oval(17, 17, n), y1 + 13, y1 + 14.2, 0, true);
        ledge(b, oval(17, 17, n), oval(13, 13, n), y1 + 14.2);
      });
      s.upto(1, () => {
        b.use(MAT.STEEL, 51, id);
        for (let i = 0; i < 6; i++) {
          const c = Math.cos((i * Math.PI) / 3),
            n = Math.sin((i * Math.PI) / 3);
          b.beam([c * 1, top, n * 1], [c * 7.6, y1 + 13.4, n * 7.6], 0.35);
        }
      });
      spire(s, 0, 0, Math.min(top, y1 + 12), (y1 - y0) * 0.24, 1.1);
    },
  };
};
/** Cut like a gem: tiers of triangles between polygons turned against each other, under a slanting glass roof. */
const crystal: Family = (s, _H, o) => {
  const r = s.dice(2),
    { b, id } = s,
    n = 5 + r.int(3),
    R = Math.min(o.w, o.d, 46) / 2,
    [rx, col] = r.pick([GLASS[0], GLASS[1], GLASS[2], GLASS[3]]),
    f = [0.86, 1, 0.9, 0.66],
    g = [0, r.range(0.24, 0.36), r.range(0.62, 0.74), 1],
    a0 = r.next(),
    lean = r.range(0, 6.28),
    ring = (k: number): P2[] =>
      Array.from({ length: n }, (_, i) => {
        const a = a0 + ((i + k / 2) / n) * Math.PI * 2;
        return [Math.cos(a) * R * f[k], Math.sin(a) * R * f[k]];
      });
  return {
    foot: ring(0),
    home: false,
    build(y0, y1) {
      const tris: number[][][] = [],
        P = [0, 1, 2, 3].map((k) => {
          const y = y0 + (y1 - y0) * g[k];
          return ring(k).map(([x, z]) => [
            x,
            k < 3 ? y : y1 + 9 + ((x * Math.cos(lean) + z * Math.sin(lean)) / R) * 15,
            z,
          ]);
        });
      for (let k = 0; k < 3; k++)
        for (let i = 0; i < n; i++) {
          const j = (i + 1) % n;
          tris.push([P[k][j], P[k][i], P[k + 1][i]], [P[k][j], P[k + 1][i], P[k + 1][j]]);
        }
      facets(b, tris, { rx, col, seed: id, v0: y0 });
      s.upto(1, () => {
        b.use(MAT.STEEL, col, id);
        b.always(() => {
          for (let k = 0; k < 3; k++)
            for (let i = 0; i < n; i++) {
              b.beam(P[k][i], P[k + 1][i], 0.4);
              b.beam(P[k][(i + 1) % n], P[k + 1][i], 0.4);
              if (k === 2) b.beam(P[3][i], P[3][(i + 1) % n], 0.5);
            }
        });
      });
      // the roof is a lantern of glass, with a strip for the machines at its low end
      s.upto(3, () => {
        b.use(MAT.FACADE, col, id, RX.LANTERN);
        fill(
          b,
          P[3].map((p) => [p[0], p[2]]),
          0,
          true,
          P[3].map((p) => p[1]),
        );
      });
      for (let k = 0; k < 3; k++)
        s.block(ring(k + (k < 2 ? 1 : 0)), k ? y0 + (y1 - y0) * g[k] : 0, y0 + (y1 - y0) * g[k + 1] + (k > 1 ? 10 : 0));
      s.q.light(P[3][0][0], Math.max(...P[3].map((p) => p[1])) + 1, P[3][0][2], 'beacon', 2000);
    },
  };
};
/** Two bowed curtain walls that meet in upright fins and rise above the roof like a sail. */
const lens: Family = (s, H, o) => {
  const r = s.dice(3),
    { b, id } = s,
    w = clamp(H * 0.24, 34, Math.min(o.w, 54)),
    d = clamp(w * r.range(0.4, 0.5), 15, Math.min(o.d, 25)),
    e = 3.2,
    n = s.seg(24),
    p = bow(w, e, (d - e) / 2, (d - e) / 2, n),
    [rx, col] = r.pick([GLASS[3], GLASS[2], GLASS[0], GLASS[5], GLASS[1]]),
    up = r.range(9, 16),
    one = r.chance(0.5);
  return {
    foot: p,
    home: false,
    build(y0, y1) {
      y1 = storeys(y0, y1, rx);
      const ends = (_: number, nx: number): SideLook | undefined =>
        Math.abs(nx) > 0.9 ? { rx: RX.CLAD, col: r.pick([0, 50]) } : undefined;
      s.shaft(
        [
          { y: y0, p },
          { y: y1, p },
        ],
        { rx, col, side: ends },
      );
      s.block(p, 0, y1 + 3);
      const ys = p.map(([x, z]) => y1 + 1.6 + (one && z > 0 ? 0 : up * (1 - (2 * x) / w) * (1 + (2 * x) / w)));
      screen(s, p, y1, y1 + 4, rx, col, 0.5, ys, y0);
      roofs.plant(s, inset(p, 0.7), y1, 0);
      s.upto(3, () => {
        b.use(MAT.STEEL, col === 0 ? 0 : 51, id);
        for (const k of [-1, 1]) b.box((k * w) / 2 + k * 0.9, 0, 1.8, 1.1, y0, y1 + up * 0.75);
      });
      beacons(s, p, y1 + up * 0.75, y1);
    },
  };
};
/** Boxes stacked out of line, with open planted floors in the joints. */
const cubes: Family = (s, H, o) => {
  const r = s.dice(4),
    { b, id } = s,
    a = clamp(H * 0.24, 27, Math.min(o.w, o.d, 40)),
    n = clamp(Math.round(H / 42), 2, 6),
    set = r.pick([
      [RX.GRID, 0, RX.CLEAR, 51],
      [RX.STEEL, 54, RX.CLEAR, 51],
      [RX.GRID, 60, RX.BRONZE, 48],
      [RX.STONE, 50, RX.GREY, 54],
      [RX.WEAVE, 51, RX.CLEAR, 51],
    ]),
    B = Array.from({ length: n }, (_, i) => {
      const k = a * r.range(0.86, 1.06),
        off = i ? 3.8 : 0,
        t = i * 2.4 + r.next();
      return move(rect(k, k * r.range(0.86, 1)), Math.cos(t) * off, Math.sin(t) * off);
    });
  return {
    foot: inset(B[0], 2.4),
    home: false,
    build(y0, y1) {
      let y = y0;
      const gap = 5.2,
        h = (y1 - y0 - n * gap) / n;
      for (let i = 0; i < n; i++) {
        const p = B[i],
          alt = i & 1,
          rx = set[alt * 2],
          top = storeys(y + gap, y + gap + h * (i % 3 === 1 ? 0.8 : 1.08), rx),
          under = i ? bounds(inset(B[i], 2.4)) : null,
          core = inset(p, i ? 3.4 : 2.4);
        // the recessed floor
        s.shaft(
          [
            { y, p: core },
            { y: y + gap, p: core },
          ],
          { rx: RX.LOBBY, col: 54 },
        );
        s.upto(1, () => {
          b.use(MAT.CONCRETE, 0, id);
          b.whole(() => {
            for (const [X, Z] of inset(p, 1.6)) b.beam([X, y, Z], [X, y + gap, Z], 1);
          });
        });
        if (i) ledgeGarden(s, B[i - 1], y, [under!, bounds(core)], i);
        s.upto(2, () => {
          b.use(MAT.SLAB, 53, id, 1);
          b.ao = 0.55;
          fill(b, p, y + gap, false);
          b.ao = 1;
        });
        s.tube(p, y + gap, top, rx, set[alt * 2 + 1]);
        y = top;
      }
      plainRoof(s, B[n - 1], y, 0);
      if (r.chance(0.5)) title(s, B[n - 1], y - 3.6, 2.8);
      beacons(s, B[n - 1], y, y);
    },
  };
};
/** Round glass tower in a net of steel. */
const diagrid: Family = (s, H, o) => {
  const r = s.dice(5),
    { b, id } = s,
    a = clamp(H * 0.21, 28, Math.min(o.w, o.d, 42)),
    round = r.chance(0.5),
    P = round ? oval(a, a, s.seg(40)) : soften(rect(a, a * r.range(0.8, 1)), a * 0.3, s.lod ? 3 : 6),
    [rx, col] = r.pick([GLASS[0], GLASS[1], GLASS[4], GLASS[2]]),
    steel = r.pick([0, 51, 54, 0]),
    m = 10 + 2 * r.int(2);
  return {
    foot: P,
    home: false,
    build(y0, y1) {
      const len = bounds(P).x1 * 6.6,
        rows = Math.max(3, Math.round((y1 - y0) / ((len / m) * 1.7))),
        dy = (y1 + 7 - y0) / rows,
        // fullest a third of the way up, like a cigar standing on end
        k = (y: number) => {
          const t = (y - y0) / (y1 + 7 - y0);
          return t < 0.38 ? 1 - 0.1 * (1 - t / 0.38) ** 2 : 1 - 0.34 * ((t - 0.38) / 0.62) ** 2.1;
        },
        ring = (j: number) => inset(size(P, k(y0 + j * dy)), -0.55),
        out = Array.from({ length: rows + 1 }, (_, j) => ring(j)),
        node = (i: number, j: number) => {
          const [x, z] = along(out[j], (i + (j & 1) / 2) / m);
          return [x, y0 + j * dy, z];
        },
        body: Ring[] = [];
      for (let j = 0; j < rows; j++) body.push({ y: y0 + j * dy, p: size(P, k(y0 + j * dy)) });
      while (body.length > 1 && body[body.length - 1].y > y1 - 2) body.pop();
      const T = size(P, k(y1));
      body.push({ y: y1, p: T });
      s.shaft(body, { rx, col });
      s.block(size(P, 0.9), 0, (y0 + y1) / 2);
      s.block(size(P, 0.74), y0, y1);
      s.upto(2, () => {
        b.use(MAT.STEEL, steel, id);
        b.always(() => {
          for (let j = 0; j < rows; j++)
            for (let i = 0; i < m; i++) {
              const A = node(i, j);
              for (const k of j & 1 ? [i, i + 1] : [i, i - 1]) {
                const B = node(k, j + 1);
                if (!s.lod) b.beam(A, B, 0.62, 0.8);
                else {
                  // flat bands from afar
                  const [, , nx, nz] = along(out[j], (i + (j & 1) / 2) / m),
                    t = 0.5;
                  b.quad(
                    [A[0] - nz * t, A[1], A[2] + nx * t],
                    [A[0] + nz * t, A[1], A[2] - nx * t],
                    [B[0] + nz * t, B[1], B[2] - nx * t],
                    [B[0] - nz * t, B[1], B[2] + nx * t],
                  );
                }
              }
            }
        });
      });
      s.upto(1, () => {
        b.use(MAT.STEEL, steel, id);
        b.always(() => {
          for (let j = 1; j <= rows; j++) {
            const y = y0 + j * dy;
            b.prism(out[j], y - 0.35, y + 0.35, 0, true);
            if (s.lod < 2) ledge(b, out[j], inset(out[j], j === rows ? 1 : 0.6), y + 0.35);
          }
        });
      });
      const top = plainRoof(s, inset(T, 0.4), y1, 0);
      if (r.chance(0.5)) spire(s, 0, 0, top - 0.5, (y1 - y0) * 0.16, 0.7, steel);
      beacons(s, T, y1 + 7, y1);
    },
  };
};
/** Slender shaft behind upright blades that run on above the roof. */
const fins: Family = (s, H, o) => {
  const r = s.dice(6),
    a = clamp(H * 0.21, 26, Math.min(o.w, 42)),
    d = clamp(a * r.range(0.7, 1), 22, Math.min(o.d, 40)),
    c = r.int(3),
    p = c === 0 ? soften(rect(a, d), 5, 1) : c === 1 ? soften(rect(a, d), 7, s.lod ? 3 : 6) : rect(a, d),
    [rx, col, tone] = r.pick([
      [RX.FIN, 0, 0],
      [RX.BRONZE, 48, 48],
      [RX.FINWIDE, 60, 60],
      [RX.FINWIDE, 54, 54],
      [RX.FIN, 51, 51],
    ]),
    up = r.range(9, 17);
  return {
    foot: p,
    home: false,
    build(y0, y1) {
      y1 = storeys(y0, y1, rx);
      const cut = y0 + Math.round(((y1 - y0) * r.range(0.45, 0.68)) / 4) * 4;
      // a double-height floor set back half way up
      s.tube(p, y0, cut, rx, col);
      const q = inset(p, 2);
      s.tube(q, cut, cut + 8, RX.LOBBY, tone);
      s.upto(1, () => {
        surface(s, p, cut, roofs.PAVE.STONE, 60);
        s.b.use(MAT.SLAB, 60, s.id, 1);
        s.b.ao = 0.55;
        fill(s.b, p, cut + 8, false);
        s.b.ao = 1;
      });
      blades(s, p, cut, cut + 8, 6, 0.8, tone, 0.3);
      s.tube(p, cut + 8, y1, rx, col, { v0: y0 });
      plainRoof(s, inset(p, 0.8), y1, 0);
      blades(s, p, y1, y1 + up, 3, 0.9, tone);
      s.upto(2, () => {
        s.b.use(MAT.STEEL, tone, s.id);
        s.b.prism(p, y1 + up - 0.6, y1 + up, 0, c === 1);
        ledge(s.b, p, inset(p, 0.7), y1 + up);
        s.b.prism(inset(p, 0.7).reverse(), y1 + up - 0.6, y1 + up);
      });
      beacons(s, p, y1 + up, y1);
    },
  };
};
/** Volumes of different stone and glass driven into each other, with gardens where they end. */
const interlock: Family = (s, H, o) => {
  const r = s.dice(7),
    W = clamp(H * 0.26, 34, Math.min(o.w, 50)),
    D = clamp(W * 0.8, 28, Math.min(o.d, 40)),
    f = r.chance(0.5) ? 1 : -1,
    A = move(rect(W * 0.52, D * 0.72), -f * W * 0.1, -D * 0.06),
    B = move(rect(W * 0.5, D * 0.66), f * W * 0.24, D * 0.14),
    C = move(rect(W * 0.66, D * 0.5), -f * W * 0.16, D * 0.24),
    set = r.pick([
      [RX.CLEAR, 51, RX.STONE, 49, RX.BRONZE, 48],
      [RX.SILVER, 31, RX.GRID, 0, RX.GREY, 54],
      [RX.FIN, 0, RX.TALLGRID, 50, RX.CLEAR, 51],
      [RX.OCEAN, 61, RX.GRID, 60, RX.FINWIDE, 60],
    ]),
    kb = r.range(0.66, 0.84),
    kc = r.range(0.34, 0.52);
  return {
    foot: rect(W * 0.98, D),
    home: false,
    build(y0, y1) {
      const ya = storeys(y0, y1, set[0]),
        yb = storeys(y0, y0 + (y1 - y0) * kb, set[2]),
        // the third roof lies lower than the second also where the building is not tall
        yc = storeys(y0, Math.min(y0 + (y1 - y0) * kc, yb - 1.5 * RECIPES[set[4]].fh), set[4]);
      s.tube(A, y0, ya, set[0], set[1]);
      s.tube(B, y0, yb, set[2], set[3]);
      s.tube(C, y0, yc, set[4], set[5]);
      ledgeGarden(s, B, yb, [bounds(A)], 1);
      ledgeGarden(s, C, yc, [bounds(A), bounds(B)], 2, false);
      const top = plainRoof(s, A, ya, 0);
      screenCorner(s, A, ya, 5.5, set[0], set[1], f);
      if (r.chance(0.5)) title(s, A, ya + 1.2, 3);
      if (r.chance(0.4)) spire(s, -f * W * 0.22, -D * 0.2, top - 0.5, H * 0.14, 0.6);
      beacons(s, A, ya + 5, ya);
    },
  };
};
/** Thin slabs side by side, pushed out of line and of different height, their ends clad in stone. */
const slides: Family = (s, H, o) => {
  const r = s.dice(8),
    W = clamp(H * 0.24, 32, Math.min(o.w, 50)),
    D = clamp(W * 0.74, 24, Math.min(o.d, 34)),
    n = 3,
    d = D / n,
    f = r.chance(0.5) ? 1 : -1,
    g = r.pick([GLASS[4], GLASS[1], GLASS[0], GLASS[3]]),
    c = r.pick([
      [RX.CLAD, 49],
      [RX.ENDS, 0],
      [RX.CLAD, 50],
      [RX.ENDS, 60],
      [RX.CLAD, 48],
    ]),
    k = [r.range(0.78, 0.86), 1, r.range(0.88, 0.95)],
    P = [0, 1, 2].map((i) => move(rect(W * [0.84, 0.8, 0.9][i], d), f * W * [-0.08, 0.09, -0.02][i], (i - 1) * d));
  return {
    foot: rect(W * 0.98, D),
    home: false,
    build(y0, y1) {
      const Y = k.map((q) => storeys(y0, y0 + (y1 - y0) * q, g[0]));
      P.forEach((p, i) => {
        s.tube(p, y0, Y[i], g[0], g[1], {
          side: (_, nx) => (Math.abs(nx) > 0.9 ? { rx: c[0], col: c[1] } : undefined),
        });
        const { x0, x1, z0, z1 } = bounds(p);
        for (const k of [-1, 1]) {
          const x = k > 0 ? x1 + 0.1 : x0 - 0.1;
          gable(s, rect(0.8, z1 - z0 + 1.2, x, (z0 + z1) / 2), k, 0, y0, Y[i], Y[i] + (i === 1 ? 7 : 3), c[1], c[0]);
        }
        if (i === 1) roofs.plant(s, inset(p, 0.8), Y[1], 0);
        else roofs.garden(s, inset(p, 0.7), Y[i], i);
      });
      beacons(s, P[1], Y[1] + 7, Y[1]);
    },
  };
};
/** One edge upright, the other a long curve to the top, like a sail before the wind. */
const sail: Family = (s, H, o) => {
  const r = s.dice(9),
    { b, id } = s,
    w = clamp(H * 0.24, 34, Math.min(o.w, 52)),
    d = clamp(w * 0.36, 14, Math.min(o.d, 20)),
    f = r.chance(0.5) ? 1 : -1,
    [rx, col] = r.pick([GLASS[2], GLASS[0], GLASS[3], GLASS[5]]),
    end = r.pick(ENDS),
    out = (t: number): P2[] => {
      const x = w * (0.3 + 0.7 * Math.sqrt(Math.max(0, 1 - t ** 2.3)));
      return f > 0 ? rect(x, d, -w / 2 + x / 2) : rect(x, d, w / 2 - x / 2);
    };
  return {
    foot: out(0),
    home: false,
    build(y0, y1) {
      const n = [14, 14, 9, 5][s.lod],
        rings: Ring[] = Array.from({ length: n + 1 }, (_, i) => {
          const t = Math.sin(((i / n) * Math.PI) / 2);
          return { y: y0 + (y1 - y0) * t, p: out(t) };
        });
      s.shaft(rings, { rx, col });
      for (let i = 0; i < 4; i++)
        s.block(out((i + 0.6) / 4), i ? y0 + ((y1 - y0) * i) / 4 : 0, y0 + ((y1 - y0) * (i + 1)) / 4);
      gable(s, rect(1.4, d + 3, (-f * w) / 2 - f * 0.7), -f, 0, y0, y1, y1 + 13, 0, end);
      for (const k of [-1, 1])
        strip(
          s,
          [(-f * w) / 2 - f * 1.45, y0, k * (d / 2 + 1.5)],
          [(-f * w) / 2 - f * 1.45, y1 + 13, k * (d / 2 + 1.5)],
        );
      s.upto(2, () => {
        // white ribs follow the curve on both faces
        b.use(MAT.CONCRETE, 0, id);
        b.always(() => {
          for (let i = 0; i < n; i++)
            for (const k of [-1, 1]) {
              const e = (R: Ring) => [f > 0 ? bounds(R.p).x1 : bounds(R.p).x0, R.y, (k * d) / 2];
              b.beam(e(rings[i]), e(rings[i + 1]), 0.9, 0.9);
            }
        });
      });
      const T = out(1);
      roofs.plant(s, T, y1, 0);
      beacons(s, T, y1 + 13, y1);
    },
  };
};
/** Oval shaft cut off at a slant. */
const cut: Family = (s, H, o) => {
  const r = s.dice(10),
    { b, id } = s,
    w = clamp(H * 0.23, 30, Math.min(o.w, 46)),
    d = clamp(w * r.range(0.64, 0.86), 22, Math.min(o.d, 36)),
    p = oval(w, d, s.seg(40)),
    [rx, col] = r.pick([GLASS[5], GLASS[3], GLASS[1], GLASS[6], [RX.LEDGE, 0] as [number, number]]),
    a = r.pick([0, Math.PI, Math.PI / 2, -Math.PI / 2, 0.8]),
    rise = r.range(0.66, 0.95) * w;
  return {
    foot: p,
    home: false,
    build(y0, y1) {
      y1 = storeys(y0, y1, rx);
      const at = ([x, z]: P2) => y1 + rise * (0.5 + (x * Math.cos(a) + z * Math.sin(a)) / w),
        ys = p.map(at),
        q = inset(p, 1.1);
      s.tube(p, y0, y1, rx, col);
      s.shaft(
        [
          { y: y1, p },
          { y: y1 + rise, p, ys },
        ],
        { rx, col, v0: y0 },
      );
      s.block(oval(w * 0.8, d * 0.8, 12), y1, y1 + rise * 0.7);
      s.upto(3, () => {
        // slanting roof: a rim of metal around glass and solar panels
        b.use(MAT.FACADE, col, id, RX.LANTERN);
        fill(
          b,
          q,
          0,
          true,
          q.map((e) => at(e) - 0.6),
        );
      });
      s.upto(2, () => {
        b.use(MAT.STEEL, col, id);
        b.whole(() => {
          for (let i = 0; i < p.length; i++) {
            const j = (i + 1) % p.length;
            b.quad(
              [p[i][0], ys[i], p[i][1]],
              [q[i][0], at(q[i]), q[i][1]],
              [q[j][0], at(q[j]), q[j][1]],
              [p[j][0], ys[j], p[j][1]],
            );
          }
        });
      });
      s.q.light(Math.cos(a) * w * 0.45, y1 + rise + 1.5, Math.sin(a) * d * 0.45, 'beacon', 2000);
    },
  };
};
/** Rounded triangle with deep white ledges, a ring floating over its roof. */
const halo: Family = (s, H, o) => {
  const r = s.dice(11),
    { b, id } = s,
    R = clamp(H * 0.12, 16, Math.min(o.w, o.d, 46) / 2),
    p = r.chance(0.65) ? trefoil(R, 0.1, s.seg(42), r.next() * 6) : oval(2 * R, 2 * R, s.seg(40)),
    [rx, col] = r.pick([
      [RX.LEDGE, 0],
      [RX.LEDGE, 60],
      [RX.FINWIDE, 0],
      [RX.AQUA, 0],
    ]);
  return {
    foot: p,
    home: false,
    build(y0, y1) {
      y1 = storeys(y0, y1, rx);
      s.tube(p, y0, y1, rx, col);
      plainRoof(s, p, y1, 0);
      const y = y1 + 10,
        a = inset(p, -1.4),
        c = inset(p, 3.2);
      s.upto(3, () => {
        b.use(MAT.CONCRETE, col, id);
        b.prism(a, y, y + 1.2, 0, true);
        b.prism([...c].reverse(), y, y + 1.2, 0, true);
        ledge(b, a, c, y + 1.2);
        b.use(MAT.SLAB, col, id, 1);
        b.ao = 0.7;
        ledge(b, a, c, y, false);
        b.ao = 1;
      });
      s.upto(1, () => {
        b.use(MAT.STEEL, 0, id);
        b.whole(() => {
          for (let i = 0; i < 12; i++) {
            const [x, z] = along(inset(p, 0.9), i / 12);
            b.beam([x, y1, z], [x, y, z], 0.45);
          }
        });
      });
      s.block(p, y1, y + 1);
      beacons(s, p, y + 1.5, y1);
    },
  };
};
/** Stone piers in steps up to a lantern, as in the thirties, with the glass of today. */
const steps: Family = (s, H, o) => {
  const r = s.dice(12),
    { b, id } = s,
    a = clamp(H * 0.24, 30, Math.min(o.w, o.d, 46)),
    d = a * r.range(0.78, 1),
    [rx, col] = r.pick([
      [RX.PINSTRIPE, 60],
      [RX.TALLGRID, 50],
      [RX.PINSTRIPE, 49],
      [RX.STONE, 50],
      [RX.PINSTRIPE, 51],
    ]),
    k = [1, 0.84, 0.66, 0.46],
    h = [0, r.range(0.36, 0.5), r.range(0.66, 0.76), r.range(0.86, 0.91), 1],
    P = k.map((q) => soften(rect(a * q, d * q), 2.4, 1));
  return {
    foot: P[0],
    home: false,
    build(y0, y1) {
      let y = y0;
      const T = h.slice(1).map((q) => storeys(y0, y0 + (y1 - y0) * q, rx));
      // each step a storey or more
      for (let i = 2; i >= 0; i--) T[i] = Math.min(T[i], T[i + 1] - RECIPES[rx].fh);
      for (let i = 0; i < 4; i++) {
        const top = T[i];
        if (top - y < 1) continue;
        s.tube(P[i], y, top, rx, col, { v0: y0 });
        s.upto(3, () => {
          // piers of the corners end in a cap
          b.use(MAT.FACADE, col, id, RX.CLAD);
          b.always(() => {
            for (const [X, Z] of rect(a * k[i] - 3.4, d * k[i] - 3.4)) b.box(X, Z, 3.8, 3.8, y, top + 3.5);
          });
        });
        if (i < 3) ledgeGarden(s, P[i], top, [bounds(P[i + 1])], i, false);
        y = top;
      }
      const q = rect(a * 0.3, d * 0.3);
      surface(s, P[3], y, roofs.PAVE.STONE, 60);
      s.upto(3, () => {
        b.use(MAT.GLASS, 6, id, 90);
        b.prism(q, y, y + 9);
        b.use(MAT.METAL, col, id);
        b.prism(q, y + 9, y + 15, 0, false, size(q, 0.3));
        b.cap(size(q, 0.3), y + 15);
      });
      s.upto(1, () => blades(s, inset(q, -0.3), y, y + 9, 2, 0.6, col === 51 ? 51 : 48));
      spire(s, 0, 0, y + 15, (y1 - y0) * 0.16, 0.8, 48);
    },
  };
};
/** Two wedges that lean on each other, their roofs falling in opposite directions. */
const shards: Family = (s, H, o) => {
  const r = s.dice(13),
    { b, id } = s,
    W = clamp(H * 0.25, 34, Math.min(o.w, 50)),
    D = clamp(W * 0.66, 24, Math.min(o.d, 34)),
    f = r.chance(0.5) ? 1 : -1,
    [rx, col] = r.pick([GLASS[1], GLASS[0], GLASS[3], GLASS[4]]),
    A = move(rect(W * 0.56, D * 0.8), -f * W * 0.21, -D * 0.09),
    B = move(rect(W * 0.52, D * 0.84), f * W * 0.24, D * 0.08),
    rise = [H * r.range(0.2, 0.3), H * r.range(0.14, 0.22)];
  return {
    foot: rect(W * 0.98, D),
    home: false,
    build(y0, y1) {
      [A, B].forEach((p, i) => {
        const Y = storeys(y0, i ? y0 + (y1 - y0) * 0.76 : y1 - rise[0] * 0.4, rx),
          { x0, x1 } = bounds(p),
          g = i ? -f : f,
          at = ([x]: P2) => Y + rise[i] * (g > 0 ? (x - x0) / (x1 - x0) : (x1 - x) / (x1 - x0));
        s.shaft(
          [
            { y: y0, p },
            { y: Y, p },
            { y: Y + rise[i], p, ys: p.map(at) },
          ],
          { rx: i ? RX.CLEAR : rx, col: i ? 51 : col },
        );
        s.block(p, 0, Y + rise[i] * 0.4);
        s.upto(3, () => {
          b.use(MAT.FACADE, i ? 51 : col, id, i ? RX.LANTERN : rx);
          fill(b, p, 0, true, p.map(at));
        });
        s.upto(2, () => {
          b.use(MAT.STEEL, i ? 51 : col, id);
          b.always(() => {
            for (let k = 0; k < 4; k++) {
              const c = p[k],
                e = p[(k + 1) % 4];
              b.beam([c[0], at(c), c[1]], [e[0], at(e), e[1]], 0.7);
              b.beam([c[0], y0, c[1]], [c[0], at(c), c[1]], 0.5);
            }
          });
        });
        const hi = p.reduce((m, c) => (at(c) > at(m) ? c : m));
        s.q.light(hi[0], at(hi) + 1, hi[1], 'beacon', i ? 700 : 2000);
      });
    },
  };
};
/** Square with soft corners that turns by a quarter on its way up. */
const twist: Family = (s, H, o) => {
  const r = s.dice(14),
    a = clamp(H * 0.17, 25, Math.min(o.w, o.d, 38) * 0.8),
    p = soften(rect(a, a * r.range(0.78, 1)), 5, s.lod > 1 ? 2 : 4),
    all = r.range(1.1, 1.6) * (r.chance(0.5) ? 1 : -1),
    [rx, col] = r.pick([
      [RX.LEDGE, 0],
      [RX.LEDGE, 60],
      [RX.FINWIDE, 0],
      [RX.OCEAN, 61],
    ] as [number, number][]);
  return {
    foot: p,
    home: false,
    build(y0, y1) {
      y1 = storeys(y0, y1, rx);
      const n = Math.max(4, Math.round((y1 - y0) / [10, 15, 24, 40][s.lod])),
        rings: Ring[] = Array.from({ length: n + 1 }, (_, i) => ({
          y: y0 + ((y1 - y0) * i) / n,
          p: turn(p, (all * i) / n),
        }));
      s.shaft(rings, { rx, col });
      for (let i = 0; i < 4; i++)
        s.block(oval(a * 1.12, a * 1.12, 12), i ? y0 + ((y1 - y0) * i) / 4 : 0, y0 + ((y1 - y0) * (i + 1)) / 4);
      const T = rings[n].p;
      cornice(s, T, y1, 0.5, 0.6, 0);
      plainRoof(s, T, y1 + 0.5, 0);
      beacons(s, T, y1 + 3, y1);
    },
  };
};
/** Three soft lobes of verandas that wind around the shaft and draw in towards a crown of glass. */
const spiral: Family = (s, H, o) => {
  const r = s.dice(31),
    { b, id } = s,
    R = clamp(H * 0.115, 15, Math.min(o.w, o.d) / 2.02),
    n = [36, 24, 15, 9][s.lod],
    p = oval(2, 2, n).map(([x, z]) => {
      const a = Math.atan2(z, x),
        k = R * (0.83 + 0.17 * Math.cos(3 * a));
      return [Math.cos(a) * k, Math.sin(a) * k];
    }),
    all = r.range(1.9, 2.6) * (r.chance(0.5) ? 1 : -1),
    k = (t: number) => 1 - 0.26 * t * t;
  return {
    foot: p,
    home: true,
    build(y0, y1) {
      y1 = storeys(y0, y1, RX.VERANDA);
      const m = Math.max(5, Math.round((y1 - y0) / [10, 15, 26, 44][s.lod])),
        at = (t: number) => turn(size(p, k(t)), all * t),
        rings: Ring[] = Array.from({ length: m + 1 }, (_, i) => ({ y: y0 + ((y1 - y0) * i) / m, p: at(i / m) }));
      s.shaft(rings, { rx: RX.VERANDA, col: 0 });
      for (let i = 0; i < 4; i++)
        s.block(
          oval(R * 1.7 * k(i / 4), R * 1.7 * k(i / 4), 12),
          i ? y0 + ((y1 - y0) * i) / 4 : 0,
          y0 + ((y1 - y0) * (i + 1)) / 4,
        );
      const T = rings[m].p,
        Y = y1 + 12;
      cornice(s, T, y1, 0.5, 0.7, 0);
      // the glass of the crown keeps winding
      s.shaft(
        [
          { y: y1 + 0.5, p: inset(T, 1.6) },
          { y: Y, p: inset(turn(T, all * 0.09), 2.6) },
        ],
        { rx: RX.LANTERN, col: 0 },
      );
      const C = inset(turn(T, all * 0.09), 2.6);
      s.upto(2, () => {
        b.use(MAT.CONCRETE, 0, id);
        b.prism(inset(C, -0.4), Y - 0.5, Y + 0.3, 0, true);
      });
      s.block(oval(R * 1.1, R * 1.1, 10), y1, Y);
      roofs.club(s, C, Y + 0.3, 0);
      beacons(s, C, Y + 3, Y);
    },
  };
};
/** Two towers under one bridge: a gate with a garden in the sky. */
const portal: Family = (s, H, o) => {
  const r = s.dice(15),
    { b, id } = s,
    W = clamp(H * 0.36, 46, Math.min(o.w, 58)),
    D = clamp(W * 0.42, 18, Math.min(o.d, 26)),
    leg = W * 0.31,
    set = r.pick([
      [RX.GRID, 0, RX.CLEAR, 51],
      [RX.STEEL, 54, RX.CLEAR, 51],
      [RX.TALLGRID, 49, RX.GREY, 54],
      [RX.FINWIDE, 60, RX.SILVER, 31],
    ]);
  return {
    foot: rect(W, D),
    home: false,
    build(y0, y1) {
      const yb = storeys(y0, y0 + (y1 - y0) * r.range(0.68, 0.76), set[0]),
        Y = storeys(yb + 6, y1, set[2]),
        q = rect(W, D + 1.6);
      for (const k of [-1, 1]) {
        s.tube(rect(leg, D, (k * (W - leg)) / 2), y0, yb, set[0], set[1]);
        s.upto(3, () => {
          b.use(MAT.FACADE, 54, id, RX.LOBBY);
          b.walls((k * (W - leg)) / 2, 0, leg - 3, D - 3, yb, yb + 6);
        });
      }
      ledgeGarden(
        s,
        rect(W, D),
        yb,
        [-1, 1].map((k) => bounds(rect(leg - 3, D - 3, (k * (W - leg)) / 2))),
        3,
      );
      s.upto(3, () => {
        // the deck between the legs
        b.use(MAT.CONCRETE, 0, id);
        b.box(0, 0, W - 2 * leg, D, yb - 2.4, yb, false);
        b.use(MAT.SLAB, 53, id, 1);
        b.ao = 0.6;
        fill(b, rect(W - 2 * leg, D), yb - 2.4, false);
        fill(b, q, yb + 6, false);
        b.ao = 1;
      });
      s.tube(q, yb + 6, Y, set[2], set[3]);
      plainRoof(s, q, Y, 0);
      if (r.chance(0.6)) title(s, q, Y - 4.4, 3.2);
      for (const k of [-1, 1])
        strip(s, [-W / 2 + leg, yb - 2.5, k * (D / 2 - 0.2)], [W / 2 - leg, yb - 2.5, k * (D / 2 - 0.2)]);
      s.upto(1, () => {
        b.use(MAT.STEEL, 0, id);
        for (const k of [-1, 1]) {
          b.beam([(k * (W - leg * 2)) / 2, yb - 14, 0], [0, yb - 2.4, 0], 1);
          b.beam([(k * W) / 2 - k, yb, -D / 2 + 1], [(k * W) / 2 - k, yb + 6, -D / 2 + 1], 0.8);
          b.beam([(k * W) / 2 - k, yb, D / 2 - 1], [(k * W) / 2 - k, yb + 6, D / 2 - 1], 0.8);
        }
      });
      beacons(s, q, Y, Y);
    },
  };
};
/** Tower of pale stone that ends in a colonnade around a hall of glass. */
const colonnade: Family = (s, H, o) => {
  const r = s.dice(16),
    { b, id } = s,
    a = clamp(H * 0.24, 28, Math.min(o.w, 42)),
    d = clamp(a * r.range(0.72, 0.95), 24, Math.min(o.d, 38)),
    p = soften(rect(a, d), r.range(1.5, 4), 1),
    stone = r.pick([49, 50, 50, 60]),
    rx = r.pick([RX.STONE, RX.HOTEL, RX.TALLGRID]);
  return {
    foot: p,
    home: false,
    build(y0, y1) {
      y1 = storeys(y0, y1, rx);
      const h = 11;
      s.tube(p, y0, y1, rx, stone);
      cornice(s, p, y1, 0.7, 0.5, stone);
      surface(s, p, y1 + 0.7, roofs.PAVE.STONE, 60);
      const q = inset(p, 4.4);
      s.shaft(
        [
          { y: y1 + 0.7, p: q },
          { y: y1 + h, p: q },
        ],
        { rx: RX.LOBBY, col: 48 },
      );
      s.upto(3, () => {
        b.use(MAT.FACADE, stone, id, RX.CLAD);
        b.always(() => {
          const n = s.lod > 2 ? 12 : 24;
          for (let i = 0; i < n; i++) {
            const [x, z] = along(inset(p, 1.1), (i + 0.5) / n);
            b.box(x, z, 1.3, 1.3, y1 + 0.7, y1 + h, false);
          }
        });
      });
      s.block(p, y1, y1 + h);
      cornice(s, p, y1 + h, 1.4, 0.9, stone, false);
      roofs.garden(s, inset(p, -0.9), y1 + h + 1.4, 0);
      beacons(s, p, y1 + h + 2, y1);
    },
  };
};
/** Slab with a window onto the sky: three quarters of the way up a garden with palms lies in an opening six storeys tall. */
const sky: Family = (s, H, o) => {
  const r = s.dice(32),
    { b, id } = s,
    w = clamp(H * 0.32, 40, Math.min(o.w, 58)),
    d = clamp(w * 0.36, 15, Math.min(o.d, 21)),
    e = r.chance(0.5) ? 1 : -1,
    // width of the piers beside the opening, the slim one on the side of `e`
    slim = w * 0.15,
    wide = w * 0.31,
    p = soften(rect(w, d), 3.4, s.lod > 1 ? 1 : 3);
  return {
    foot: p,
    home: true,
    build(y0, y1) {
      const rx = RX.VERANDA,
        ya = storeys(y0, y0 + (y1 - y0) * r.range(0.5, 0.62), rx),
        yb = ya + 6 * 3.3,
        Y = storeys(yb, y1, rx),
        T = rect(w + 5, d + 3, e * 2.5, -1.5);
      s.tube(p, y0, ya, rx, 0);
      s.tube(rect(slim, d - 1.6, (e * (w - slim)) / 2, 0), ya, yb, RX.WALL, 0);
      s.tube(rect(wide, d - 1.6, (-e * (w - wide)) / 2, 0), ya, yb, RX.FLUSH, 0);
      s.tube(soften(T, 3.4, s.lod > 1 ? 1 : 3), yb, Y, rx, 0);
      s.upto(3, () => {
        // what one sees from below: the ceiling over the garden and the part that juts out
        b.use(MAT.SLAB, 53, id, 2);
        b.ao = 0.62;
        fill(b, soften(T, 3.4, s.lod > 1 ? 1 : 3), yb, false);
        b.ao = 1;
      });
      const x = (e * (wide - slim)) / 2,
        g = w - slim - wide;
      ledgeGarden(
        s,
        p,
        ya,
        [
          bounds(rect(slim, d, (e * (w - slim)) / 2, 0)),
          bounds(rect(wide, d, (-e * (w - wide)) / 2, 0)),
          bounds(rect(g * 0.7, 4.6, x, -d / 2 + 3)),
        ],
        2,
      );
      basin(s, x, -d / 2 + 3, g * 0.7, 4.4, ya, 1, 0.9, 56);
      for (let i = 0; i < 3; i++) s.palm(x + g * (i / 2 - 0.5) * 0.8, ya, d * 0.22, r.range(6, 8.5), 60 + i);
      strip(s, [x - g / 2, yb - 0.3, -d / 2 - 1], [x + g / 2, yb - 0.3, -d / 2 - 1]);
      crownHome(s, inset(soften(T, 3.4, s.lod > 1 ? 1 : 3), 0.2), Y, 0, 0, 3);
      beacons(s, T, Y + 9, Y);
    },
  };
};
/** Pleated glass: folds from top to bottom that end at different heights. */
const pleats: Family = (s, H, o) => {
  const r = s.dice(17),
    n = 5 + r.int(2),
    w = clamp(H * 0.23, 30, Math.min(o.w, 46)),
    d = clamp(w * r.range(0.6, 0.82), 22, Math.min(o.d, 34)),
    deep = 2.6,
    [rx, col] = r.pick([GLASS[0], GLASS[1], GLASS[2], GLASS[6]]),
    p: P2[] = [];
  for (let i = 0; i < n; i++) p.push([-w / 2 + (w * i) / n, -d / 2 + deep], [-w / 2 + (w * (i + 0.5)) / n, -d / 2]);
  p.push([w / 2, -d / 2 + deep]);
  for (let i = 0; i < n; i++) p.push([w / 2 - (w * i) / n, d / 2 - deep], [w / 2 - (w * (i + 0.5)) / n, d / 2]);
  p.push([-w / 2, d / 2 - deep]);
  const seen: P2[] = p.filter((q, i) => !i || hyp(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) > 0.01);
  return {
    foot: rect(w, d),
    home: false,
    build(y0, y1) {
      y1 = storeys(y0, y1, rx);
      s.shaft(
        [
          { y: y0, p: seen },
          { y: y1, p: seen },
        ],
        { rx, col, sharp: 0.97, side: (i) => (i % 2 ? undefined : { rx: rx === RX.BRONZE ? RX.BRONZE : RX.CLEAR }) },
      );
      s.block(rect(w, d - 2), 0, y1);
      const ys = seen.map(
        ([x, z]) => y1 + 3 + 11 * Math.max(0, Math.sin((x / w + 0.5) * Math.PI * 1.35 + (z > 0 ? 0.6 : 0))),
      );
      screen(s, seen, y1, y1 + 5, rx, col, 0.4, ys, y0);
      roofs.plant(s, rect(w - 1.6, d - 2 * deep - 1), y1 + (s.lod > 2 ? 0.16 : 0.06), 0);
      surface(s, seen, y1, 0, 43);
      beacons(s, rect(w, d), y1 + 12, y1);
    },
  };
};
/** Slab whose shoulders bend inwards to a barrel-shaped top. */
const shoulder: Family = (s, H, o) => {
  const r = s.dice(18),
    { b, id } = s,
    w = clamp(H * 0.27, 32, Math.min(o.w, 52)),
    d = clamp(w * 0.5, 18, Math.min(o.d, 26)),
    [rx, col] = r.pick([
      [RX.FINWIDE, 0],
      [RX.LEDGE, 0],
      [RX.OCEAN, 61],
      [RX.AQUA, 0],
    ]),
    R = w * 0.42;
  return {
    foot: rect(w, d),
    home: false,
    build(y0, y1) {
      const n = [9, 9, 6, 3][s.lod],
        Y = storeys(y0, y1 - R, rx),
        rings: Ring[] = [{ y: y0, p: rect(w, d) }];
      for (let i = 0; i <= n; i++) {
        const a = ((i / n) * Math.PI) / 2,
          k = w - 2 * R + 2 * R * Math.cos(a) * 0.98;
        rings.push({ y: Y + R * Math.sin(a), p: rect(Math.max(k, w * 0.16), d) });
      }
      s.shaft(rings, { rx, col, side: (_, nx) => (Math.abs(nx) > 0.5 ? { rx: RX.SILVER, col: 61 } : undefined) });
      s.block(rect(w, d), 0, Y + R * 0.35);
      s.block(rect(w * 0.62, d), Y, Y + R * 0.92);
      s.upto(3, () => {
        // ribs along both faces
        b.use(MAT.CONCRETE, 0, id);
        b.always(() => {
          for (let i = 1; i < rings.length - 1; i++)
            for (const e of [-1, 1])
              for (const k of [-1, 1]) {
                const x = (e * (rings[i].p[1][0] - rings[i].p[0][0])) / 2,
                  X = (e * (rings[i + 1].p[1][0] - rings[i + 1].p[0][0])) / 2;
                b.beam([x, rings[i].y, (k * d) / 2], [X, rings[i + 1].y, (k * d) / 2], 1);
              }
          for (const e of [-1, 1])
            for (const k of [-1, 1]) b.beam([(e * w) / 2, y0, (k * d) / 2], [(e * w) / 2, Y, (k * d) / 2], 1);
        });
      });
      const T = rings[rings.length - 1].p;
      surface(s, T, Y + R, 0, 43);
      plantRoom(s, 0, 0, w * 0.1, d * 0.5, Y + R, 3, 61);
      beacons(s, T, Y + R + 3, y1);
    },
  };
};

// ---------------------------------------------------------------- homes and hotels
/** Oval of long curved balconies under a recessed penthouse. */
const ovals: Family = (s, H, o) => {
  const r = s.dice(30),
    w = clamp(H * 0.25, 32, Math.min(o.w, 50)),
    d = clamp(w * r.range(0.5, 0.66), 21, Math.min(o.d, 30)),
    p = oval(w, d, s.seg(44), r.pick([2, 2.4, 3])),
    rx = r.pick([RX.VERANDA, RX.VERANDA, RX.CONDO, RX.RIBBON]),
    col = r.pick(WHITE);
  return {
    foot: p,
    home: true,
    build(y0, y1) {
      y1 = storeys(y0, y1, rx);
      s.tube(p, y0, y1, rx, col);
      crownHome(s, p, y1, 0, col);
    },
  };
};
/** Balconies that swell and shrink in slow waves from floor to floor. */
const waves: Family = (s, H, o) => {
  const r = s.dice(31),
    w = clamp(H * 0.22, 30, Math.min(o.w, 46)) - 3,
    d = clamp(w * r.range(0.62, 0.9), 22, Math.min(o.d, 38) - 3),
    n = s.seg(44),
    m = r.pick([2, 3, 3]),
    amp = r.range(1.4, 2.2),
    rx = r.pick([RX.RIBBON, RX.VERANDA, RX.RIBBON]),
    col = r.pick(WHITE),
    out = (t: number): P2[] =>
      oval(w, d, n, 2.8).map(([x, z], i) => {
        const a = (i / n) * Math.PI * 2,
          e = amp * Math.sin(m * a + t * 2.6) * Math.sin(t * 1.7 + 0.8),
          l = hyp(x, z);
        return [x + (x / l) * e, z + (z / l) * e];
      });
  return {
    foot: out(0),
    home: true,
    build(y0, y1) {
      y1 = storeys(y0, y1, rx);
      const k = Math.max(4, Math.round((y1 - y0) / [10, 15, 22, 36][s.lod]));
      s.shaft(
        Array.from({ length: k + 1 }, (_, i) => ({ y: y0 + ((y1 - y0) * i) / k, p: out(((y1 - y0) * i) / k / 34) })),
        { rx, col },
      );
      s.block(oval(w, d, 16, 2.8), 0, y1);
      crownHome(s, out((y1 - y0) / 34), y1, 0, col);
    },
  };
};
/** Slab of flats between tall white blades. */
const bladesHome: Family = (s, H, o) => {
  const r = s.dice(32),
    { b, id } = s,
    w = clamp(H * 0.3, 32, Math.min(o.w, 54)),
    d = r.range(17, 20),
    rx = r.pick([RX.CONDO, RX.BAYS, RX.VERANDA, RX.CONDO]),
    col = r.pick(WHITE),
    p = rect(w, d),
    n = r.pick([2, 3, 4]),
    end = r.pick(ENDS),
    up = r.range(6, 13);
  return {
    foot: rect(w + 2.4, d + 2),
    home: true,
    build(y0, y1) {
      y1 = storeys(y0, y1, rx);
      const ends = (_: number, nx: number): SideLook | undefined =>
        Math.abs(nx) > 0.9 ? { rx: RX.WALL, col } : undefined;
      s.tube(p, y0, y1, rx, col, { side: ends });
      for (const e of [-1, 1]) {
        const x = (e * (w + 1.1)) / 2;
        gable(s, rect(1.2, d + 2.4, x), e, 0, y0, y1, y1 + up, col, end);
        for (const k of [-1, 1])
          strip(s, [x + e * 0.62, y0, k * (d / 2 + 1.2)], [x + e * 0.62, y1 + up, k * (d / 2 + 1.2)]);
      }
      s.upto(3, () => {
        b.use(MAT.FACADE, col, id, RX.WALL);
        b.always(() => {
          for (let i = 1; i < n - 1; i++)
            for (const k of [-1, 1]) b.box((i / (n - 1) - 0.5) * (w + 1.1), k * (d / 2 + 0.25), 1, 1.9, y0, y1 + 3);
        });
      });
      homeRoof(s, inset(p, 0.3), y1, 0);
      s.upto(2, () => {
        // a slender beam joins the blades over the terrace
        b.use(MAT.CONCRETE, col, id);
        for (const k of [-1, 1]) b.box(0, k * (d / 2 + 0.7), w + 2, 0.9, y1 + up - 1.06, y1 + up - 0.06, true, true);
      });
      beacons(s, p, y1 + up, y1);
    },
  };
};
/** Three rounded wings. */
const star: Family = (s, H, o) => {
  const r = s.dice(33),
    R = clamp(H * 0.135, 19, Math.min(o.w, o.d, 50) / 2),
    p = trefoil(R, r.range(0.2, 0.3), s.seg(60), r.pick([-1.57, 1.57, 0, 3.14])),
    rx = r.pick([RX.VERANDA, RX.RIBBON, RX.CONDO]),
    col = r.pick(WHITE);
  return {
    foot: p,
    home: true,
    build(y0, y1) {
      y1 = storeys(y0, y1, rx);
      s.tube(p, y0, y1, rx, col);
      crownHome(s, p, y1, 0, col, 2.6);
    },
  };
};
/** Slab bent towards the water: verandas in front, glass behind. */
const bent: Family = (s, H, o) => {
  const r = s.dice(34),
    w = clamp(H * 0.32, 36, Math.min(o.w, 58)),
    d = r.range(15, 18),
    R = w * r.range(0.8, 1.2),
    f = r.chance(0.5) ? 1 : -1,
    c = crescent(w, d, R, s.seg(20)),
    mid = bounds(c),
    q = move(c, 0, -(mid.z0 + mid.z1) / 2),
    p = f > 0 ? q : turn(q, Math.PI),
    end = r.pick(ENDS),
    col = r.pick(WHITE);
  return {
    foot: p,
    home: true,
    build(y0, y1) {
      y1 = storeys(y0, y1, RX.VERANDA);
      s.tube(p, y0, y1, RX.VERANDA, col, {
        side: (k) => (k === 0 ? undefined : k === 2 ? { rx: RX.FLUSH } : { rx: RX.WALL }),
      });
      const T = y1 + r.range(5, 9),
        n = p.length / 2;
      for (const [i, j] of [
        [0, p.length - 1],
        [n - 1, n],
      ]) {
        const A = p[i],
          B = p[j],
          x = (A[0] + B[0]) / 2,
          z = (A[1] + B[1]) / 2,
          a = Math.atan2(B[0] - A[0], -(B[1] - A[1])),
          e = x * Math.cos(a) + z * Math.sin(a) > 0 ? 1 : -1;
        gable(s, move(turn(rect(1.44, d + 2.2), a), x, z), e * Math.cos(a), e * Math.sin(a), y0, y1, T, col, end);
      }
      homeRoof(s, inset(p, 0.3), y1, 0);
      beacons(s, p, T, y1);
    },
  };
};
/** Slender pair, joined by bridges of glass. */
const pair: Family = (s, H, o) => {
  const r = s.dice(35),
    { b, id } = s,
    a = clamp(H * 0.13, 19, 25),
    W = Math.min(o.w, a * 2 + r.range(9, 13)),
    d = Math.min(o.d, a * r.range(0.95, 1.2)),
    round = r.chance(0.5),
    make = (x: number) => move(round ? oval(a, d, s.seg(32), 2.6) : soften(rect(a, d), 6, s.lod ? 3 : 6), x, 0),
    P = [make(-(W - a) / 2), make((W - a) / 2)],
    rx = r.pick([RX.VERANDA, RX.CONDO, RX.FLUSH, RX.RIBBON]),
    col = r.pick(WHITE),
    low = r.range(0.84, 0.94),
    f = r.chance(0.5) ? 0 : 1;
  return {
    foot: rect(W, d),
    home: true,
    build(y0, y1) {
      const Y = [0, 1].map((i) => storeys(y0, i === f ? y1 : y0 + (y1 - y0) * low, rx)),
        n = H > 150 ? 3 : 2;
      P.forEach((p, i) => {
        s.tube(p, y0, Y[i], rx, col);
        if (i === f) crownHome(s, p, Y[i], i, col, 2.4);
        else homeRoof(s, p, Y[i], i);
      });
      for (let i = 1; i <= n; i++) {
        const y = y0 + Math.round(((Y[1 - f] - y0) * i) / (n + 0.6) / 3.4) * 3.4,
          h = i === n ? 6.8 : 3.4,
          w = W - a + 1;
        s.upto(3, () => {
          b.use(MAT.FACADE, 51, id, RX.LOBBY);
          b.walls(0, 0, w, d * 0.34, y, y + h);
          b.use(MAT.CONCRETE, 0, id);
          b.box(0, 0, w, d * 0.34 + 1.2, y - 0.7, y, false, true);
          b.box(0, 0, w, d * 0.34 + 1.2, y + h, y + h + 0.5);
        });
        s.q.solid(0, 0, w / 2, d * 0.2, y - 1, y + h);
        if (i === n && s.lod < 2) {
          hedge(s, 0, -d * 0.15, (W - 2 * a) * 0.8, 1.2, y + h + 0.5, 1.1);
          tree(s, (W - 2 * a) * 0.2, y + h + 0.5, d * 0.05, 3.6, 3);
        }
      }
    },
  };
};
/** Slab whose upper floors step back into terraces with gardens and pools. */
const terraces: Family = (s, H, o) => {
  const r = s.dice(36),
    w = clamp(H * 0.34, 36, Math.min(o.w, 56)),
    d = r.range(18, 22),
    f = r.chance(0.5) ? 1 : -1,
    rx = r.pick([RX.CONDO, RX.BAYS, RX.LOGGIA]),
    col = r.pick([0, 60, 50, 0]),
    end = r.pick(ENDS),
    n = 4 + r.int(3),
    x0 = (-f * w) / 2;
  return {
    foot: rect(w, d),
    home: true,
    build(y0, y1) {
      const ends = (_: number, nx: number): SideLook | undefined =>
          Math.abs(nx) > 0.9 ? (nx * f > 0 ? { rx: RX.FLUSH, col } : { rx: RX.WALL, col }) : undefined,
        P = (k: number) => rect(w * k, d, x0 + (f * w * k) / 2);
      let y = y0;
      // each step two storeys or more
      const m = Math.min(n, Math.max(1, Math.floor(((y1 - y0) * 0.5) / (2 * RECIPES[rx].fh))));
      for (let i = 0; i <= m; i++) {
        const k = 1 - (0.58 * i) / m,
          top = storeys(y0, y0 + (y1 - y0) * (0.5 + (0.5 * i) / m), rx);
        s.tube(P(k), y, top, rx, col, { side: ends, v0: y0 });
        if (i < m) ledgeGarden(s, P(k), top, [bounds(P(1 - (0.58 * (i + 1)) / m))], i);
        else homeRoof(s, P(k), top, 0);
        y = top;
      }
      gable(s, rect(1.4, d + 2.6, x0 - f * 0.7), -f, 0, y0, y, y + 9, col, end);
      beacons(s, P(0.42), y + 9, y);
    },
  };
};
/** Rounded glass body in a flowing white skeleton. */
const bones: Family = (s, H, o) => {
  const r = s.dice(37),
    { b, id } = s,
    w = clamp(H * 0.2, 30, Math.min(o.w, 42)),
    d = clamp(w * 0.72, 22, Math.min(o.d, 30)),
    p = soften(rect(w, d), 7, s.lod > 1 ? 3 : 6),
    rx = r.pick([RX.FLUSH, RX.CONDO]),
    k = r.range(0.42, 0.6);
  return {
    foot: p,
    home: true,
    build(y0, y1) {
      y1 = storeys(y0, y1, rx);
      s.tube(p, y0, y1, rx, 0);
      const T = y1 + 8,
        n = [18, 10, 7, 4][s.lod],
        out = inset(p, -0.9),
        /** share of the way around for member m at height t: apart at the foot, together at the waist, apart again */
        path = (m: number, t: number) => {
          const c = Math.floor(m / 2) / 4 + 0.125,
            e = (m & 1 ? 1 : -1) * (0.105 * Math.abs(Math.cos((t / k) * Math.PI * 0.5)) ** 1.2 + 0.006);
          return c + e;
        };
      s.upto(3, () => {
        b.use(MAT.CONCRETE, 0, id);
        b.always(() => {
          for (let m = 0; m < 8; m++)
            for (let i = 0; i < n; i++) {
              const P = (q: number) => {
                const t = q / n,
                  [x, z] = along(out, path(m, t));
                return [x, y0 + (T - y0) * t, z];
              };
              b.beam(P(i), P(i + 1), 2.1 - i / n, 1.9 - i / n);
            }
        });
      });
      s.upto(2, () => {
        b.use(MAT.CONCRETE, 0, id);
        b.prism(out, T - 1.2, T, 0, true);
        ledge(b, out, inset(out, 1.3), T);
        b.prism(inset(out, 1.3).reverse(), T - 1.2, T, 0, true);
      });
      const top = r.chance(0.5) ? roofs.heli(s, inset(p, 0.4), y1, 0) : roofs.club(s, inset(p, 0.4), y1, 0);
      beacons(s, p, Math.max(T, top), y1);
    },
  };
};
/** Slab of homes that breaks up into loose blocks towards the sky. */
const loose: Family = (s, H, o) => {
  const r = s.dice(38),
    { b, id } = s,
    a = clamp(H * 0.18, 26, Math.min(o.w, o.d, 36)),
    rx = r.pick([RX.FLUSH, RX.LOGGIA]),
    col = r.pick([0, 60, 0]),
    n = 5 + r.int(3);
  return {
    foot: rect(a, a),
    home: true,
    build(y0, y1) {
      const y = storeys(y0, y0 + (y1 - y0) * 0.56, rx);
      s.tube(rect(a, a), y0, y, rx, col);
      let base = y,
        under = rect(a, a);
      for (let i = 0; i < n; i++) {
        const h = Math.max(2, Math.round((y1 - y) / n / 3.3)) * 3.3,
          k = a * (1 - (0.3 * i) / n),
          t = i * 2.2 + r.next(),
          p = move(rect(k * r.range(0.92, 1.14), k * r.range(0.88, 1.08)), Math.cos(t) * 2.4, Math.sin(t) * 2.4),
          top = base + h;
        ledgeGarden(s, under, base, [bounds(p)], i);
        s.upto(2, () => {
          b.use(MAT.SLAB, 0, id, 1);
          b.ao = 0.55;
          fill(b, p, base + 0.01, false);
          b.ao = 1;
        });
        s.tube(p, base, top, i & 1 ? RX.TALLPANE : rx, col, { v0: base });
        base = top;
        under = p;
      }
      homeRoof(s, under, base, 0);
      beacons(s, under, base, base);
    },
  };
};
/** Round towers of different height grown into one another. */
const drums: Family = (s, H, o) => {
  const r = s.dice(39),
    R = clamp(H * 0.085, 11, 16),
    W = Math.min(o.w, R * 4.1),
    rx = r.pick([RX.VERANDA, RX.RIBBON, RX.RIBBON, RX.CONDO]),
    col = r.pick(WHITE),
    k = r.chance(0.5) ? [1, 0.82, 0.62] : [0.8, 1, 0.64],
    P = [-1, 0, 1].map((i) =>
      oval(2 * R, 2 * R, s.seg(30)).map(([x, z]) => [
        x + (i * (W - 2 * R)) / 2,
        z + (i ? 0.16 * R : -0.24 * R) * (o.d > 30 ? 1.6 : 1),
      ]),
    ),
    order = [0, 1, 2].sort((a, c) => k[c] - k[a]);
  return {
    foot: rect(W, 2.6 * R),
    home: true,
    build(y0, y1) {
      const Y = k.map((q) => storeys(y0, y0 + (y1 - y0) * q, rx));
      for (const i of order) {
        s.tube(P[i], y0, Y[i], rx, col);
        const over = order.filter((j) => Y[j] > Y[i]).map((j) => bounds(P[j]));
        if (i === order[0]) crownHome(s, P[i], Y[i], i, col, 2.2);
        else if (over.length) ledgeGarden(s, P[i], Y[i], over, i);
      }
    },
  };
};
/** Hotel in two blocks with a lobby in the sky between them. */
const hotel: Family = (s, H, o) => {
  const r = s.dice(40),
    { b, id } = s,
    w = clamp(H * 0.34, 36, Math.min(o.w, 56)),
    d = r.range(17, 21),
    rx = r.pick([RX.LOGGIA, RX.HOTEL, RX.LOGGIA]),
    col = r.pick([60, 50, 0, 49]),
    f = r.chance(0.5) ? 1 : -1,
    end = r.pick(ENDS),
    curve = r.chance(0.45),
    p = curve ? bow(w, d - 5, 5, 0, s.seg(18)) : rect(w, d),
    q = move(p, f * r.range(2, 4), curve ? 0 : -1.4);
  return {
    foot: p,
    home: true,
    build(y0, y1) {
      const ends = (_: number, nx: number): SideLook | undefined => (Math.abs(nx) > 0.9 ? { rx: end, col } : undefined),
        cutY = storeys(y0, y0 + (y1 - y0) * r.range(0.42, 0.6), rx),
        h = 8.4;
      s.tube(p, y0, cutY, rx, col, { side: ends });
      const g = inset(p, 3.2);
      s.tube(g, cutY, cutY + h, RX.LOBBY, 48);
      ledgeGarden(s, p, cutY, [bounds(g)], 1);
      s.upto(1, () => {
        b.use(MAT.CONCRETE, 0, id);
        b.whole(() => {
          const n = Math.round(w / 8);
          for (let i = 0; i < n; i++)
            for (const k of [-1, 1])
              for (const e of [-1, 1]) {
                const x = ((i + 0.5) / n - 0.5) * (w - 3);
                b.beam([x, cutY, k * (d / 2 - 1.6)], [x + e * 2.4, cutY + h, k * (d / 2 - 1.6)], 0.6);
              }
        });
        b.use(MAT.SLAB, 53, id, 1);
        b.ao = 0.6;
        fill(b, q, cutY + h, false);
        b.ao = 1;
      });
      y1 = storeys(cutY + h, y1, rx);
      s.tube(q, cutY + h, y1, rx, col, { side: ends });
      roofs[r.pick(['dining', 'club'] as const)](s, q, y1, 0);
      const e = bounds(q);
      gable(
        s,
        rect(1.2, e.z1 - e.z0 + 1.6, f > 0 ? e.x1 + 0.6 : e.x0 - 0.6, (e.z0 + e.z1) / 2),
        f,
        0,
        cutY + h,
        y1,
        y1 + 8,
        col,
        end,
      );
      title(s, q, y1 - 0.2, 2.6, true);
      for (const k of [-1, 1])
        strip(
          s,
          [e.x0, cutY + h - 0.1, k > 0 ? e.z1 + 0.1 : e.z0 - 0.1],
          [e.x1, cutY + h - 0.1, k > 0 ? e.z1 + 0.1 : e.z0 - 0.1],
        );
      beacons(s, q, y1 + 8, y1);
    },
  };
};
/** Slabs that come down to the water like stairs, a pool on every roof. */
const cascade: Family = (s, H, o) => {
  const r = s.dice(41),
    W = Math.min(o.w, clamp(H * 0.4, 44, 60)),
    d = r.range(18, 22),
    f = r.chance(0.5) ? 1 : -1,
    rx = r.pick([RX.CONDO, RX.VERANDA, RX.LOGGIA]),
    col = r.pick(WHITE),
    end = r.pick(ENDS),
    n = 3,
    k = [1, r.range(0.68, 0.76), r.range(0.4, 0.5)];
  return {
    foot: rect(W, d + 4),
    home: true,
    build(y0, y1) {
      for (let i = 0; i < n; i++) {
        const p = move(rect(W / n + 0.2, d), f * W * ((i + 0.5) / n - 0.5), (i - 1) * 1.8),
          Y = storeys(y0, y0 + (y1 - y0) * k[i], rx),
          o = bounds(p);
        s.tube(p, y0, Y, rx, col, {
          side: (_, nx) => (Math.abs(nx) > 0.9 ? { rx: nx * f > 0 ? RX.FLUSH : end } : undefined),
        });
        (i ? roofs.club : homeRoof)(s, p, Y, i);
        gable(s, rect(1, d + 2, f > 0 ? o.x0 - 0.1 : o.x1 + 0.1, (o.z0 + o.z1) / 2), -f, 0, y0, Y, Y + 5, col, end);
        beacons(s, p, Y + 5, i ? 50 : Y);
      }
    },
  };
};
/** Two arcs of verandas slipped past one another. */
const petals: Family = (s, H, o) => {
  const r = s.dice(42),
    w = clamp(H * 0.24, 32, Math.min(o.w, 48)),
    d = clamp(w * 0.62, 22, Math.min(o.d, 32)),
    n = s.seg(20),
    f = r.chance(0.5) ? 1 : -1,
    half = bow(w * 0.84, 4, d * 0.36, 1.2, n),
    A = move(half, -f * w * 0.07, -1.5),
    B = move(turn(half, Math.PI), f * w * 0.07, 1.5),
    rx = r.pick([RX.VERANDA, RX.CONDO, RX.RIBBON]),
    col = r.pick(WHITE),
    low = r.range(0.82, 0.92);
  return {
    foot: rect(w, d),
    home: true,
    build(y0, y1) {
      const look = (i: number): SideLook | undefined => (i ? { rx: i === 2 ? RX.FLUSH : RX.WALL } : undefined);
      [A, B].forEach((p, i) => {
        const Y = storeys(y0, y0 + (y1 - y0) * (i ? low : 1), rx),
          e = bounds(p);
        s.tube(p, y0, Y, rx, col, { side: look });
        s.upto(3, () => {
          s.b.use(MAT.FACADE, col, s.id, RX.WALL);
          for (const x of [e.x0 + 0.4, e.x1 - 0.4]) s.b.box(x, i ? 2.4 : -2.4, 1.2, 7.4, y0, Y + (i ? 5 : 9));
        });
        homeRoof(s, inset(p, 0.3), Y, i);
        beacons(s, p, Y + 5, Y);
      });
    },
  };
};

export const WORK: readonly Family[] = [
    apex,
    crystal,
    lens,
    cubes,
    diagrid,
    fins,
    interlock,
    slides,
    sail,
    cut,
    halo,
    steps,
    shards,
    twist,
    portal,
    colonnade,
    pleats,
    shoulder,
  ],
  HOME: readonly Family[] = [
    ovals,
    waves,
    bladesHome,
    star,
    bent,
    pair,
    terraces,
    bones,
    loose,
    drums,
    hotel,
    cascade,
    petals,
    spiral,
    sky,
  ];
