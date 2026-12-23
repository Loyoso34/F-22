/** Solana International: terminals, piers, stands, hotel and garages. */
import { DEG, hyp } from '../core/math';
import { hash01 } from '../world/noise';
import { MAT, MeshBuf } from '../city/mesh';
import { NAME, board, ellipse, parapet, rectPts } from '../city/parts';
import { floodMast, vehicle } from './kit';
import { hangar, tower, plane } from './hangars';
import { decalLine } from './markings';
import type { Vehicle } from '../city/parts';
import type { Airfield } from '../world/design';
import type { Ctx } from './kit';
import type { FieldBuild } from './build';

// ---------------------------------------------------------------- Solana International
export function airport(
  a: Airfield,
  cl: (x: number, z: number, f: (c: Ctx) => void) => void,
  decals: FieldBuild['decals'],
) {
  const h = a.runways[0].hdg * DEG,
    C = [(a.runways[0].x + a.runways[1].x) * 500, (a.runways[0].z + a.runways[1].z) * 500],
    S = (al: number, r: number) => [
      C[0] + Math.sin(h) * al + Math.cos(h) * r,
      C[1] - Math.cos(h) * al + Math.sin(h) * r,
    ];
  const db = new MeshBuf(8),
    dl = (p: number[], q: number[], w: number, col: number, dash = 0) =>
      decalLine(
        db,
        [p[0] - Math.round(C[0]), p[1] - Math.round(C[1])],
        [q[0] - Math.round(C[0]), q[1] - Math.round(C[1])],
        w,
        col,
        dash,
      );
  const hall = (c: Ctx, al: number, r: number, along: number, across: number, y1: number, wave: boolean) => {
    // glazed hall, long axis `along`
    const p = S(al, r),
      { b } = c;
    b.frame(p[0] - c.ox, 0, p[1] - c.oz, h);
    const w = across / 2,
      l = along / 2;
    b.use(MAT.CURTAIN, 19, 30, 225);
    b.walls(0, 0, across, along, 0, y1);
    const n = Math.max(4, Math.round(along / 14)),
      m = 6,
      X = (j: number) => -w - 3 + (j / m) * (across + 6),
      Z = (i: number) => -l - 3 + (i / n) * (along + 6),
      ry = (i: number, j: number) =>
        y1 + 1.5 + (wave ? 1.9 * (1 + Math.sin(((i / n) * along) / 26)) : 0) + 5.2 * (1 - ((2 * j) / m - 1) ** 2),
      R = (i: number, j: number) => [X(j), ry(i, j), Z(i)],
      F = (i: number, j: number) => [X(j), y1 + 0.2, Z(i)];
    b.use(MAT.METAL, 0, 8);
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) b.quad(R(i + 1, j), R(i + 1, j + 1), R(i, j + 1), R(i, j));
    b.use(MAT.METAL, 0, 9);
    for (let i = 0; i < n; i++) {
      b.quad(F(i, 0), F(i + 1, 0), R(i + 1, 0), R(i, 0));
      b.quad(F(i + 1, m), F(i, m), R(i, m), R(i + 1, m));
    }
    for (let j = 0; j < m; j++) {
      b.quad(F(0, j + 1), F(0, j), R(0, j), R(0, j + 1));
      b.quad(F(n, j), F(n, j + 1), R(n, j + 1), R(n, j));
    } // deep roof edge that follows the wave
    b.quad(F(0, 0), F(0, m), F(n, m), F(n, 0));
    c.S.push({ x: p[0], z: p[1], hw: w, hd: l, hdg: h, y0: c.y, y1: c.y + y1 + 6 });
  };
  const LIV = [25, 24, 27, 26, 43, 11, 8, 41];
  for (let s = 0; s < 3; s++) {
    const al = -640 + s * 430,
      p = S(al, 0);
    cl(Math.round(p[0]), Math.round(p[1]), (c) => {
      hall(c, al, 0, 432, 62, 17, true);
      if (s === 1) for (const k of [-1, 1]) board(c.b, k * 31, 0, k, 0, 23.4, 58, 7.4, NAME.AIRPORT, 25, 0);
    });
  }
  [-700, -260, 180].forEach((al, n) => {
    for (const sd of [-1, 1]) {
      const p = S(al, sd * 165);
      cl(Math.round(p[0]), Math.round(p[1]), (c) => {
        hall(c, al, sd * 165, 34, 268, 11, false);
        for (let g = 0; g < 5; g++)
          for (const e of [-1, 1]) {
            const r = sd * (62 + g * 50),
              i = n * 20 + g * 2 + (e > 0 ? 1 : 0) + (sd > 0 ? 10 : 0);
            if ((i * 7) % 5 === 0) continue;
            pier(c, al, r, e, i);
          }
      });
    }
  });
  function pier(c: Ctx, al: number, r: number, e: number, i: number) {
    const { b } = c,
      k = 1,
      L = 37.6,
      ctr = S(al + e * (17 + 9 + L * 0.45), r),
      hd = h + (e > 0 ? Math.PI : 0);
    plane(c, ctr[0] - c.ox, ctr[1] - c.oz, hd, k, LIV[(i * 5) % LIV.length], 0);
    c.S.push({ x: ctr[0], z: ctr[1], hw: 5, hd: L / 2, hdg: hd, y0: c.y, y1: c.y + 6 });
    b.frame(ctr[0] - c.ox, 0, ctr[1] - c.oz, hd);
    b.use(MAT.METAL, 1, i);
    const zz = -L * 0.45 + 6;
    b.box(-10.5, zz - 6, 2.9, 17, 3.0, 5.8, true, true);
    b.box(-6.2, zz + 1, 6.6, 3.0, 3.0, 5.8, true, true);
    b.use(MAT.STEEL, 31, 1);
    b.beam([-10.5, 0, zz], [-10.5, 3, zz], 0.6);
    const q = S(al + e * 44, r + 11);
    vehicle(b, i % 3 ? 'tug' : 'truck', q[0] - c.ox, 0.02, q[1] - c.oz, h + i, 28, i);
    if (i % 2) {
      const g = S(al + e * 52, r - 17);
      vehicle(b, 'fuel', g[0] - c.ox, 0.02, g[1] - c.oz, h, 0, i);
    }
  }
  // --- painted guidance: lead-in lines with stop bars, limits between the stands, taxi lanes with rounded turns, service roads behind the tails
  const Y = 28,
    bend = (p: number[], c: number[], q: number[]) => {
      let a = p;
      for (let i = 1; i <= 8; i++) {
        const t = i / 8,
          m = (k: number) => (1 - t) ** 2 * p[k] + 2 * t * (1 - t) * c[k] + t * t * q[k],
          e = [m(0), m(1)];
        dl(a, e, 0.22, Y);
        a = e;
      }
    };
  /** A stand whose nose points against `e`; the taxi lane runs `lane` metres behind the nose, `turn` is the side the line leaves to. */
  const stand = (nose: number, r: number, e: number, lane: number, turn: number) => {
    dl(S(nose + e * 4, r), S(nose + e * (lane - 34), r), 0.2, Y);
    bend(S(nose + e * (lane - 34), r), S(nose + e * lane, r), S(nose + e * lane, r + turn * 34));
    dl(S(nose + e * 5.1, r - 1.2), S(nose + e * 5.1, r + 1.2), 0.3, Y);
    for (const s of [-1, 1]) dl(S(nose - e * 5, r + s * 24.5), S(nose + e * 44, r + s * 24.5), 0.18, 24);
  };
  const road = (a: number[], b: number[]) => {
    const l = hyp(b[0] - a[0], b[1] - a[1]),
      nx = (-(b[1] - a[1]) / l) * 4,
      nz = ((b[0] - a[0]) / l) * 4;
    for (const s of [-1, 1]) dl([a[0] + nx * s, a[1] + nz * s], [b[0] + nx * s, b[1] + nz * s], 0.15, 0);
    dl(a, b, 0.12, 0, 60);
  };
  const RIM = 372,
    LANE = 69;
  for (const sd of [-1, 1]) {
    dl(S(-1070, sd * RIM), S(1120, sd * RIM), 0.25, Y);
    for (const al of [-900, 0, 1000]) {
      dl(S(al, sd * 400), S(al, sd * (RIM + 30)), 0.25, Y);
      for (const t of [-1, 1]) bend(S(al, sd * (RIM + 30)), S(al, sd * RIM), S(al + t * 30, sd * RIM));
    }
    [-700, -260, 180].forEach((al) => {
      road(S(al - 81, sd * 312), S(al + 81, sd * 312));
      for (const e of [-1, 1]) {
        for (let g = 0; g < 5; g++) stand(al + e * 26, sd * (62 + g * 50), e, LANE, sd);
        const x = al + e * (26 + LANE);
        dl(S(x, sd * 62), S(x, sd * (RIM - 30)), 0.25, Y);
        for (const t of [-1, 1]) bend(S(x, sd * (RIM - 30)), S(x, sd * RIM), S(x + t * 30, sd * RIM));
        road(S(al + e * 77, sd * 40), S(al + e * 77, sd * 312));
      }
    });
    // stands away from the terminal: two rows nose to nose along a service road, a part of them taken
    for (const mid of [-480, -40, 400]) {
      road(S(mid, sd * 76), S(mid, sd * 326));
      if (mid === 400) {
        const x = mid + 125;
        dl(S(x, sd * 100), S(x, sd * (RIM - 30)), 0.25, Y);
        for (const t of [-1, 1]) bend(S(x, sd * (RIM - 30)), S(x, sd * RIM), S(x + t * 30, sd * RIM));
      }
      const o = S(mid, sd * 200);
      cl(Math.round(o[0]), Math.round(o[1]), (c) => {
        for (const e of [-1, 1])
          for (let g = 1; g < 6; g++) {
            const r = sd * (50 + g * 50),
              nose = mid + e * 14,
              i = Math.round(mid + g * 7 + e * 3 + sd * 31) & 255;
            stand(nose, r, e, 111, sd);
            if (hash01(i, g, 77) > 0.42) continue;
            const p = S(nose + e * 17, r),
              hd = h + (e > 0 ? Math.PI : 0),
              at = (kind: Vehicle, da: number, dr: number, a: number, col: number) => {
                const q = S(nose + e * da, r + dr);
                vehicle(c.b, kind, q[0] - c.ox, 0.02, q[1] - c.oz, a, col, i + da);
              };
            plane(c, p[0] - c.ox, p[1] - c.oz, hd, 1, LIV[i % LIV.length], hash01(i, g, 78) < 0.4 ? 0 : 1);
            c.S.push({ x: p[0], z: p[1], hw: 5, hd: 18.8, hdg: hd, y0: c.y, y1: c.y + 6 });
            at('truck', 9, 7.5, h + Math.PI / 2, 0);
            if (i & 1) at('fuel', 19, -13, h, 0);
            if (i & 2) at('tug', -3, 0.5, hd + Math.PI, Y);
            if (i & 4) at('bus', 4, -14, h + 0.1, 25);
          }
      });
    }
  }

  const T = [a.tower[0] * 1000, a.tower[1] * 1000];
  cl(Math.round(T[0]), Math.round(T[1]), (c) => tower(c, T[0], T[1], 74, true));
  for (const [al, r] of [
    [900, -150],
    [900, 150],
    [1010, -150],
    [1010, 150],
  ]) {
    const p = S(al, r);
    cl(Math.round(p[0]), Math.round(p[1]), (c) => {
      const { b } = c;
      b.frame(p[0] - c.ox, 0, p[1] - c.oz, h);
      b.use(MAT.PARKING, 1, 9);
      b.walls(0, 0, 150, 78, 0, 18.6);
      b.use(MAT.SLAB, 42, 9);
      b.flat(-75, -39, 75, 39, 18.2);
      b.use(MAT.CONCRETE, 1, 9);
      parapet(b, rectPts(0, 0, 150.4, 78.4), 18.2, 19.4);
      for (let i = 0; i < 40; i++) {
        const q = S(al - 28 + ((i * 37) % 7) * 9, r - 62 + (i % 20) * 6.4);
        vehicle(b, i % 3 ? 'car' : 'suv', q[0] - c.ox, 18.2, q[1] - c.oz, h, [0, 7, 31, 24, 25, 29][i % 6], i);
      }
      c.S.push({ x: p[0], z: p[1], hw: 75, hd: 39, hdg: h, y0: c.y, y1: c.y + 19 });
    });
  }
  {
    const p = S(790, 0);
    cl(Math.round(p[0]), Math.round(p[1]), (c) => {
      const { b } = c;
      b.frame(p[0] - c.ox, 0, p[1] - c.oz, h);
      b.use(MAT.CURTAIN, 23, 77);
      b.prism(ellipse(0, 0, 46, 15, 28), 0, 39, 0, true);
      b.use(MAT.FLAT, 0, 7);
      b.cap(ellipse(0, 0, 46, 15, 28), 39);
      b.use(MAT.CONCRETE, 0, 7);
      parapet(b, ellipse(0, 0, 46.3, 15.3, 28), 38.4, 40.4, 0.4, 39);
      c.S.push({ x: p[0], z: p[1], hw: 44, hd: 14, hdg: h, y0: c.y, y1: c.y + 40 });
    });
  }
  for (let i = 0; i < 4; i++) {
    const p = S(1430 + i * 170, 585);
    cl(Math.round(p[0]), Math.round(p[1]), (c) => {
      hangar(c, p[0], p[1], h + Math.PI / 2 + Math.PI, 118, 74, 27, i === 1 ? 0.9 : 0, i % 2 ? 0 : 1);
      const q = S(1430 + i * 170, 400);
      if (i !== 3) plane(c, q[0] - c.ox, q[1] - c.oz, h - Math.PI / 2, i === 0 ? 1.55 : 1, [27, 25, 0][i], 0);
    });
  }
  for (let i = 0; i < 12; i++) {
    const p = S(-1000 + i * 190, i % 2 ? 415 : -405);
    cl(Math.round(p[0]), Math.round(p[1]), (c) => floodMast(c, p[0], p[1], 30, h + (i % 2 ? 0 : Math.PI)));
  }
  decals.push({ x: Math.round(C[0]), z: Math.round(C[1]), m: db.done() });
}
