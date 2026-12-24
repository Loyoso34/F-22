/**
 * Support area of the air base, south of the flight line: quarters on both sides of a street, headquarters and mess at its end, a
 * running track, the fuel farm and the car parks behind the hangars. The paved ground belongs to the field's aprons (SUPPORT in
 * world/design.ts); everything here is in metres.
 */
import { MAT } from '../city/mesh';
import { vehicle } from '../city/parts';
import type { Vehicle } from '../city/parts';
import { LC } from '../render/lights';
import { QUARTERS, SUPPORT } from '../world/design';
import { hash01 } from '../world/noise';
import { block, floodMast } from './kit';
import type { Ctx } from './kit';

type Line = (p: number[], q: number[], w: number, col: number, dash?: number) => void;
const { street, link, back, hangar } = SUPPORT;
const { houses: HOUSES, end: END, row: ROW, track: TRACK } = QUARTERS,
  FARM = { x: 12745, z: -13520 };

/** Rows of parking bays: x range, z of the open and of the closed end, places that stay free. */
const BAY = 2.7;
const ROWS: { x0: number; x1: number; open: number; end: number; free?: number[] }[] = [
  ...[-1, 1].map((s) => ({
    x0: street.x0 + 7,
    x1: street.x1 - 12,
    open: street.z + s * 4.3,
    end: street.z + s * 9.3,
    free: [...HOUSES, END],
  })),
  ...[0, 1, 2, 3, 4, 5].map((i) => ({
    x0: hangar(i) + 35,
    x1: hangar(i) + 89,
    open: -13724.6,
    end: -13729.8,
    free: [hangar(i) + 62],
  })),
  { x0: 13993, x1: 14053, open: -13639, end: -13644, free: [14020] },
  { x0: 13993, x1: 14053, open: -13632, end: -13627 },
  { x0: 13993, x1: 14053, open: -13622, end: -13627 },
  { x0: 13993, x1: 14053, open: -13615, end: -13610 },
];
const bays = (r: (typeof ROWS)[number]) => {
  const o: number[] = [];
  for (let x = r.x0 + BAY / 2; x < r.x1; x += BAY) if (!r.free?.some((f) => Math.abs(x - f) < 3.4)) o.push(x);
  return o;
};
/** Points of an oval around the track's centre. */
const oval = (r: number, n = 12) =>
  [1, -1].flatMap((s) =>
    Array.from({ length: n + 1 }, (_, i) => {
      const a = -Math.PI / 2 + (i / n) * Math.PI;
      return [TRACK.x + s * (TRACK.straight + Math.cos(a) * r), TRACK.z + s * Math.sin(a) * r];
    }),
  );

/** Painted lines: bays, road centre lines, the playing field. */
export function supportLines(line: Line) {
  for (const r of ROWS)
    for (const x of bays(r))
      for (const s of [-1, 1])
        if (s < 0 || !bays(r).some((q) => Math.abs(q - x - BAY) < 0.1))
          line([x + (s * BAY) / 2, r.open], [x + (s * BAY) / 2, r.end], 0.1, 0);
  line([street.x1 + 2, street.z], [link - 6, street.z], 0.12, 28, 9);
  line([link, street.z - 6], [link, back + 6], 0.12, 28, 9);
  line([link, back - 6], [link, -13868], 0.12, 28, 9);
  line([link + 6, back], [14776, back], 0.12, 28, 9);
  for (const r of [TRACK.r0, TRACK.r1]) {
    const p = oval(r);
    p.forEach((q, i) => line(q, p[(i + 1) % p.length], 0.12, 0));
  }
  const { x, z } = TRACK,
    L = 45,
    W = 24,
    box = (x0: number, x1: number, w: number) => {
      line([x0, z - w], [x1, z - w], 0.12, 0);
      line([x0, z + w], [x1, z + w], 0.12, 0);
      line([x1, z - w], [x1, z + w], 0.12, 0);
    };
  box(x - L, x + L, W);
  line([x - L, z - W], [x - L, z + W], 0.12, 0);
  line([x, z - W], [x, z + W], 0.12, 0);
  for (const s of [-1, 1]) {
    box(x + s * L, x + s * (L - 14), 17);
    box(x + s * L, x + s * (L - 5), 8);
  }
  for (let i = 0; i < 24; i++) {
    const P = (k: number) => {
      const a = (k / 24) * 2 * Math.PI;
      return [x + Math.cos(a) * 8, z + Math.sin(a) * 8];
    };
    line(P(i), P(i + 1), 0.12, 0);
  }
}

const PAINTS = [0, 0, 31, 31, 1, 29, 7, 30, 30, 25, 5, 24],
  KINDS: Vehicle[] = ['car', 'car', 'suv', 'pickup', 'car', 'suv', 'pickup', 'van'];
/** Cars in the bays of some rows, a little askew. */
function cars(c: Ctx, rows: typeof ROWS, share: number) {
  for (const r of rows)
    for (const x of bays(r)) {
      const k = Math.round(x * 10),
        j = Math.round(r.end),
        h = (n: number) => hash01(k + n * 7919, j);
      if (h(1) > share) continue;
      const out = r.end > r.open ? Math.PI : 0,
        z = (r.open + r.end) / 2 + (h(2) - 0.5) * 0.5;
      vehicle(
        c.b,
        KINDS[Math.floor(h(3) * KINDS.length)],
        x - c.ox + (h(4) - 0.5) * 0.3,
        0.02,
        z - c.oz,
        out + (h(5) < 0.25 ? Math.PI : 0) + (h(6) - 0.5) * 0.06,
        PAINTS[Math.floor(h(7) * PAINTS.length)],
        k & 255,
      );
    }
}
/** Street lamp with an arm towards (dx, dz). */
function lamp(c: Ctx, x: number, z: number, dx: number, dz: number, h = 8) {
  const { b } = c;
  b.frame(x - c.ox, 0, z - c.oz, 0);
  b.use(MAT.STEEL, 29, 1);
  b.cyl(0, 0, 0.1, 0.06, 0, h, 6);
  b.beam([0, h, 0], [dx * 1.8, h + 0.2, dz * 1.8], 0.08);
  b.use(MAT.LAMP, 0, 1, 60);
  b.box(dx * 1.8, dz * 1.8, 0.5, 0.5, h + 0.06, h + 0.16, true, true);
  c.L.add(x + dx * 1.8, c.y + h, z + dz * 1.8, LC.white, 1500);
  c.M.push(x + dx * 1.8, z + dz * 1.8, h, 0.12);
}
/** A house at the street with its entrance, path, hedges. `s` is the side of the street it stands on. */
function house(
  c: Ctx,
  x: number,
  s: number,
  w: number,
  d: number,
  floors: number,
  mat: number,
  col: number,
  seed: number,
) {
  const { b } = c,
    z = street.z + s * (ROW + d / 2 - 8),
    face = d / 2,
    kerb = Math.abs(z - street.z) - street.hw;
  block(c, x, z, s < 0 ? 0 : Math.PI, w, d, floors, mat, col, seed);
  b.use(MAT.GLASS, 30, seed);
  b.quad([-1.3, 0.1, face + 0.05], [1.3, 0.1, face + 0.05], [1.3, 2.6, face + 0.05], [-1.3, 2.6, face + 0.05]);
  b.use(MAT.CONCRETE, 1, seed);
  b.box(0, face + 1.6, 5.2, 3.2, 2.95, 3.2, true, true);
  b.use(MAT.STEEL, 0, 1);
  for (const e of [-1, 1]) b.beam([e * 2.3, 0, face + 2.9], [e * 2.3, 2.95, face + 2.9], 0.14);
  b.use(MAT.SLAB, 43, 3);
  b.flat(-1.4, face, 1.4, kerb, 0.07);
  b.use(MAT.HEDGE, 33, seed);
  const l = w / 2 - 3.6;
  for (const e of [-1, 1]) b.box(e * (3 + l / 2), face + 1.2, l, 0.9, 0, 0.95);
}

/** Buildings and everything that stands around them. */
export function support(cl: (x: number, z: number, f: (c: Ctx) => void) => void) {
  cl(12430, -13315, (c) => {
    const { b } = c;
    HOUSES.forEach((x, i) => {
      house(c, x, -1, 58, 16, 3, MAT.STUCCO, 6, 70 + i);
      house(c, x, 1, 58, 16, 3, MAT.STUCCO, 6, 74 + i);
    });
    house(c, END, -1, 52, 26, 1, MAT.STUCCO, 4, 82);
    house(c, END, 1, 46, 18, 2, MAT.OFFICE, 4, 81);
    b.frame(-c.ox, 0, street.z - c.oz, 0);
    b.use(MAT.SLAB, 43, 4);
    for (const s of [-1, 1])
      b.flat(street.x0 + 2, Math.min(s * 10.6, s * 12.4), street.x1 - 4, Math.max(s * 10.6, s * 12.4), 0.1);
    for (let i = 0; i < 10; i++) {
      const s = i % 2 ? 1 : -1;
      lamp(c, street.x0 + 20 + i * 42, street.z + s * 10, 0, -s);
    }
    cars(c, ROWS.slice(0, 2), 0.36);
    // running track around the playing field, with its goals
    b.frame(-c.ox, 0, -c.oz, 0);
    b.use(MAT.SLAB, 14, 6);
    const I = oval(TRACK.r0),
      O = oval(TRACK.r1),
      y = 0.06;
    I.forEach((p, i) => {
      const j = (i + 1) % I.length,
        k = i === 12 || i === 25 ? 4 : 1;
      for (let e = 0; e < k; e++) {
        const f = (A: number[], B: number[], t: number) => [A[0] + (B[0] - A[0]) * t, y, A[1] + (B[1] - A[1]) * t];
        b.quad(f(p, I[j], e / k), f(p, I[j], (e + 1) / k), f(O[i], O[j], (e + 1) / k), f(O[i], O[j], e / k));
      }
    });
    b.use(MAT.STEEL, 0, 1);
    for (const s of [-1, 1]) {
      const x = TRACK.x + s * 45,
        z = TRACK.z;
      for (const e of [-3.66, 3.66]) b.beam([x, 0, z + e], [x, 2.44, z + e], 0.12);
      b.beam([x, 2.44, z - 3.72], [x, 2.44, z + 3.72], 0.12);
    }
  });
  cl(12800, -13500, (c) => {
    // fuel farm: tanks in a walled basin, pipes to the pump house, a covered loading place
    const { b } = c,
      { x, z } = FARM,
      at = (X: number, Z: number) => b.frame(X - c.ox, 0, Z - c.oz, 0);
    at(x, z);
    b.use(MAT.SLAB, 42, 5);
    b.flat(-61, -17, 61, 17, 0.06);
    b.use(MAT.CONCRETE, 1, 5);
    for (const s of [-1, 1]) {
      b.box(0, s * 17, 122.6, 0.3, 0, 1.3);
      b.box(s * 61.15, 0, 0.3, 33.7, 0, 1.3);
    }
    for (let i = 0; i < 4; i++) {
      at(x - 45 + i * 30, z);
      b.use(MAT.STEEL, 0, i);
      b.cyl(0, 0, 11, 11, 0, 9.5, 28);
      b.cyl(0, 0, 0.6, 0.6, 9.5, 10.3, 8);
      b.use(MAT.STEEL, 29, i);
      for (let k = 0; k < 9; k++) {
        const A = (q: number) => {
          const a = 0.4 + q * 0.13;
          return [Math.cos(a) * 11.5, 0.6 + q, Math.sin(a) * 11.5];
        };
        b.beam(A(k), A(k + 1), 0.5, 0.12);
      }
      b.beam([0, 0.5, 11], [0, 0.5, 14.4], 0.3);
      c.S.push({ x: x - 45 + i * 30, z, hw: 9.5, hd: 9.5, hdg: 0, y0: c.y, y1: c.y + 10 });
    }
    at(x, z);
    b.use(MAT.STEEL, 0, 4);
    b.beam([-45, 0.5, 14.4], [72, 0.5, 14.4], 0.34);
    at(12822, -13528);
    b.use(MAT.STUCCO, 6, 8);
    b.walls(0, 0, 9, 7, 0, 3.6);
    b.use(MAT.FLAT, 1, 8);
    b.box(0, 0, 9.8, 7.8, 3.6, 3.9, true, true);
    at(12857, -13520);
    b.use(MAT.METAL, 0, 9);
    b.box(0, 0, 22, 12, 5.4, 6.1, true, true);
    b.use(MAT.STEEL, 1, 9);
    for (const X of [-8, 8]) for (const Z of [-4.5, 4.5]) b.beam([X, 0, Z], [X, 5.4, Z], 0.35);
    b.use(MAT.CONCRETE, 28, 9);
    for (const X of [-3, 3]) b.box(X, 0, 2.4, 0.9, 0.05, 1.9);
    b.use(MAT.LAMP, 0, 1, 60);
    for (const X of [-6, 6]) b.box(X, 0, 1.6, 0.4, 5.28, 5.38, false, true);
    c.S.push({ x: 12857, z: -13520, hw: 11, hd: 6, hdg: 0, y0: c.y + 5.3, y1: c.y + 6.2 });
    vehicle(b, 'fuel', 12856 - c.ox, 0.02, -13517 - c.oz, Math.PI / 2, 47, 11, true);
    vehicle(b, 'fuel', 12884 - c.ox, 0.02, -13509 - c.oz, Math.PI / 2, 47, 12, true);
    floodMast(c, 12814, -13499, 14, Math.PI);
    for (let i = 0; i < 6; i++) lamp(c, link + 5.2, street.z - 40 - i * 62, -1, 0);
    for (let i = 0; i < 3; i++) lamp(c, street.x1 + 45 + i * 75, street.z - 5.2, 0, 1);
  });
  for (let i = 0; i < 6; i++)
    cl(hangar(i) + 60, -13735, (c) => {
      c.b.frame(hangar(i) + 62 - c.ox, 0, -c.oz, 0);
      c.b.use(MAT.SLAB, 43, 3);
      c.b.flat(-1.4, -13770, 1.4, -13730, 0.07);
      cars(c, [ROWS[2 + i]], 0.45);
      for (const x of [10, 95, 180, 265]) if (hangar(i) + x < 14770) lamp(c, hangar(i) + x, back + 5.2, 0, -1);
    });
  cl(14020, -13630, (c) => {
    cars(c, ROWS.slice(8), 0.36);
    for (const x of [14005, 14041]) for (const s of [-1, 1]) lamp(c, x, -13627, 0, s, 9);
  });
}
