/** The port of Solana and the marinas: quays, container yards, cranes, moored ships, tanks and piers. */
import { SHAPES } from '../world/design';
import type { Build } from './buildings';
import { NAME, board } from './parts';
import { midrise, warehouse } from './buildings';
import { Dice } from './houses';
import { MAT } from './mesh';
import { EAST, EAST_LINE, QUAYS, YARD, beltAt, on, rowAt } from './port';
import { boat, carCarrier, containerShip, crane, cruiseShip, sailboat, stack } from './ships';

type Kind =
  | 'yard'
  | 'empties'
  | 'crane'
  | 'boxship'
  | 'cruise'
  | 'carrier'
  | 'terminal'
  | 'tanks'
  | 'shed'
  | 'trailers'
  | 'office'
  | 'mast'
  | 'pier';
export interface Site {
  kind: Kind;
  x: number;
  z: number;
  /** ground height, or null for the water surface */
  h: number;
  a: number;
  seed: number;
  n?: number;
  w?: number;
  d?: number;
}
const H = 2.9,
  sites: Site[] = [];
{
  let n = 1;
  const add = (kind: Kind, p: { x: number; z: number }, a: number, o: Partial<Site> = {}) =>
      sites.push({ kind, x: p.x, z: p.z, h: H, a, seed: n++ * 37, ...o }),
    [A, B] = QUAYS;
  // along the quays: cruise berths in the west, container ships and their cranes in the east
  for (const [s, k] of [
    [190, 1],
    [560, 0],
  ] as const) {
    add('terminal', on(A, s, 62), A.a);
    if (k) add('cruise', on(A, s, -24), A.a - Math.PI / 2, { h: 0 });
  }
  for (const [q, s] of [
    [A, 960],
    [B, 180],
    [B, 790],
  ] as const)
    add('boxship', on(q, s, -26), q.a + (s > 500 ? Math.PI / 2 : -Math.PI / 2), { h: 0 });
  for (const [q, l] of [
    [A, [860, 960, 1060, 1330]],
    [B, [60, 150, 240, 420, 690, 780, 880, 1010]],
  ] as const)
    l.forEach((s, i) =>
      add('crane', on(q, s, 6), q.a + Math.PI / 2, {
        n: (q === A && i === 3) || (q === B && (i === 3 || i === 7)) ? 1 : 0,
      }),
    );
  QUAYS.forEach((q, i) => {
    for (let s = YARD.s0[i]; s < YARD.s1[i]; s += YARD.pitch)
      for (let r = 0; r < 6; r++) add('yard', on(q, s + 40, rowAt(r)), q.a + Math.PI / 2, { n: 6, w: 9 });
  });
  add('carrier', { x: EAST.berth[0], z: EAST.berth[1] }, EAST.berth[2], { h: 0 });
  // two rows of sheds around a truck court, trailers, tanks
  for (let i = 0; i < 5; i++) add('shed', on(A, 100 + i * 118, 335), A.a, { w: 98, d: 58 });
  for (let i = 0; i < 6; i++) add('shed', on(A, 752 + i * 112, 335), A.a, { w: 92, d: 54 });
  for (let i = 0; i < 8; i++) add('shed', on(A, 482 + i * 118, 476), A.a + Math.PI, { w: 100, d: 60 });
  for (let c = 0; c < 8; c++)
    for (let r = 0; r < 3; r++)
      for (const o of [0, 13.4]) add('trailers', on(A, 488 + c * 119, 542.5 + r * 45 + o), A.a, { n: 28 });
  for (let i = 0; i < 3; i++) add('tanks', on(A, 82 + i * 130, 583), A.a);
  // north of the main road: offices, empty containers, a logistics yard
  add('office', on(A, 96, 776), A.a, { w: 62, d: 20, n: 8 });
  add('office', on(A, 160, 778), A.a, { w: 44, d: 18, n: 4 });
  for (let i = 0; i < 11; i++)
    for (const o of [737, 782, 827]) {
      const p = on(A, 370 + i * 92, o),
        e = Math.min(
          ...[-40, 40].flatMap((s) =>
            [-18, 18].map((q) => {
              const c = on(A, 370 + i * 92 + s, o + q);
              return beltAt(c.x, c.z);
            }),
          ),
        );
      if (e > 34) add('empties', p, A.a + Math.PI / 2, { n: 6, w: 12 });
    }
  for (let i = 0; i < 4; i++) add('shed', on(B, 112 + i * 168, 765), B.a + Math.PI, { w: 138, d: 64 });
  for (const [q, s, o] of [
    [B, 143, 498],
    [B, 379, 498],
    [B, 684, 498],
    [B, 948, 498],
    [B, 261, 302],
    [B, 540, 306],
    [B, 816, 306],
    [B, 280, 682],
    [B, 544, 682],
    [B, 808, 682],
    [B, 1078, 306],
    [B, 1080, 470],
    [B, 1212, 470],
    [B, 1078, 682],
    [B, 1066, 160],
    [A, 60, 280],
    [A, 360, 280],
    [A, 640, 280],
    [A, 480, 430],
    [A, 900, 414],
    [A, 1240, 414],
    [A, 700, 604],
    [A, 1180, 604],
  ] as const)
    add('mast', on(q, s, o), q.a);
  // logistics halls and their trailers between the yard and the lot of new cars
  for (let i = 0; i < 4; i++) {
    add('shed', on(B, 84 + i * 118, 335), B.a, { w: 98, d: 56 });
    add('shed', on(B, 84 + i * 118, 476), B.a + Math.PI, { w: 98, d: 58 });
    for (let r = 0; r < 3; r++)
      for (const o of [0, 13.4]) add('trailers', on(B, 84 + i * 118, 542.5 + r * 45 + o), B.a, { n: 28 });
  }
  // trailers for the ships in the east, in rows that end 62 m before their quay
  for (let r = 0; r < 4; r++)
    for (const o of [106, 119.4]) {
      const y = o + r * 45,
        n = Math.floor(((62 - EAST_LINE.c - y * EAST_LINE.m) / EAST_LINE.k - 1074) / 3.5);
      add('trailers', on(B, 1074 + n * 1.75, y), B.a, { n });
    }
  // marinas: finger piers with moored boats
  for (const m of SHAPES.filter((s) => s.kind === 'cut' && s.name === 'marina')) {
    const xs = m.pts.map((p) => p[0] * 1000),
      zs = m.pts.map((p) => p[1] * 1000),
      x0 = Math.min(...xs),
      x1 = Math.max(...xs),
      z0 = Math.min(...zs),
      z1 = Math.max(...zs),
      c = Math.max(1, Math.round((z1 - z0 - 30) / 62));
    for (let i = 0; i < c; i++)
      add('pier', { x: x0, z: z0 + ((i + 0.5) * (z1 - z0)) / c }, Math.PI / 2, { h: 0, n: Math.floor(x1 - x0 - 34) });
  }
  for (const [x, z, a, l] of [
    [3520, -5710, 0.4, 90],
    [2210, -3180, 1.6, 110],
    [6680, 2600, 1.55, 150],
    [6470, -1400, 1.45, 130],
    [5890, 5870, 3.1, 90],
  ])
    add('pier', { x, z }, a, { h: 0, n: l });
}
export const SITES: readonly Site[] = sites;

/** Builds one site at the origin of the current frame (ground or water level). */
export function harbour(q: Build, s: Site) {
  const { b, lod } = q,
    r = new Dice(s.seed, 71),
    f = Math.min(lod, 2);
  if (s.kind === 'crane') {
    crane(b, !!s.n, s.seed, f);
    q.solid(-15, 0, 17, 10, 0, 50);
    q.light(-5, 73, 0, 'beacon', 900);
    if (!s.n) q.light(30, 40, 0, 'flood', 9000);
  } else if (s.kind === 'boxship') {
    containerShip(b, s.seed, f);
    q.solid(0, 0, 20, 146, -2, 30);
    q.light(0, 59, 48, 'flood', 1500);
  } else if (s.kind === 'cruise') {
    cruiseShip(b, s.seed, f);
    q.solid(0, 0, 19, 150, -2, 48);
    for (let k = 0; k < 6; k++) q.light(0, 49, -80 + k * 30, 'flood', 1800);
  } else if (s.kind === 'yard') {
    const t = 3 + r.int(3);
    stack(b, 0, 0.1, 0, s.n!, s.w!, t, s.seed, lod);
    q.solid(0, 0, s.w! * 1.25, s.n! * 6.3, 0, t * 2.6);
    if (lod === 0) {
      b.use(MAT.STEEL, 28, 1);
      if (r.chance(0.35)) {
        const W = s.w! * 1.25 + 3.5,
          T = 20,
          z = r.range(-20, 20);
        for (const x of [-W, W]) for (const e of [-6, 6]) b.beam([x, 0.2, z + e], [x, T, z + e], 0.9);
        for (const e of [-6, 6]) b.beam([-W, T, z + e], [W, T, z + e], 1.3);
        for (const x of [-W, W]) b.beam([x, T - 4, z - 6], [x, T - 4, z + 6], 0.7);
      }
    }
    q.light(s.w! * 1.25 + 4, 28, 0, 'flood', 9000);
    if (lod < 2) {
      b.use(MAT.STEEL, 29, 1);
      b.beam([s.w! * 1.25 + 4, 0, 0], [s.w! * 1.25 + 4, 28, 0], 0.5);
    }
  } else if (s.kind === 'terminal') {
    b.use(MAT.GLASS, 23, 7, 120);
    b.box(0, 10, 230, 34, 0, 13, false);
    b.use(MAT.GLOSS, 0, 7);
    for (let i = 0; i < 8; i++) {
      const x = -101 + i * 29;
      b.quad([x - 14.5, 13, 31], [x + 14.5, 13, 31], [x + 14.5, 19, 6], [x - 14.5, 19, 6]);
      b.quad([x + 14.5, 13, -10], [x - 14.5, 13, -10], [x - 14.5, 19, 6], [x + 14.5, 19, 6]);
      b.quad([x - 14.5, 13, -10], [x - 14.5, 13, 31], [x - 14.5, 19, 6], [x - 14.5, 19, 6]);
    }
    board(b, 0, 31.6, 0, 1, 12.6, 38, 5, NAME.PORT, 25, 2, f < 2);
    board(b, 0, -10.6, 0, -1, 12.6, 38, 5, NAME.PORT, 25, 2, f < 2);
    b.use(MAT.CONCRETE, 0, 3);
    for (const x of [-70, 10, 80]) {
      b.box(x, -28, 4, 42, 7, 10.5, true, true);
      b.box(x, -46, 1.2, 1.2, 0, 7, false);
    }
    q.solid(0, 10, 115, 17, 0, 18);
  } else if (s.kind === 'tanks')
    for (let i = 0; i < 2; i++)
      for (let j = 0; j < 3; j++) {
        const x = (i - 0.5) * 58,
          z = (j - 1) * 52,
          R = 16 + ((s.seed + i + j) % 3) * 3;
        b.use(MAT.METAL, 0, s.seed);
        b.cyl(x, z, R, R, 0, 15, lod > 1 ? 10 : 28, false);
        b.cyl(x, z, R, 0.1, 15, 18, lod > 1 ? 10 : 28, false);
        q.solid(x, z, R, R, 0, 16);
      }
  else if (s.kind === 'shed') {
    warehouse(q, s.seed, s.w!, s.d!);
  } else if (s.kind === 'empties') {
    const t = 4 + r.int(3);
    stack(b, 0, 0.1, 0, s.n!, s.w!, t, s.seed, lod, 0.12);
    q.solid(0, 0, s.w! * 1.25, s.n! * 6.3, 0, t * 2.6);
  } else if (s.kind === 'trailers') {
    if (lod > 2) return;
    for (let i = 0; i < s.n!; i++) {
      if (r.chance(0.24)) continue;
      const x = (i - (s.n! - 1) / 2) * 3.5,
        long = r.chance(0.8);
      b.use(MAT.CONTAINER, r.pick([0, 0, 24, 25, 1, 44, 27, 0, 26, 45]), s.seed + i);
      b.box(x, 0, 2.5, long ? 12.4 : 6.2, 1.2, 3.9, true, lod === 0);
      if (lod === 0) {
        b.use(MAT.STEEL, 7, 1);
        b.box(x, 0, 1.1, 12.6, 0.85, 1.2, !long);
        b.box(x, 3.9, 2.4, 2.4, 0.05, 1.05, false);
      }
    }
    q.solid(0, 0, s.n! * 1.75, 6.3, 0, 3.9);
  } else if (s.kind === 'office') {
    midrise(q, s.seed, s.w!, s.d!, s.n!, { office: true });
  } else if (s.kind === 'mast') {
    if (lod < 2) {
      b.use(MAT.STEEL, 29, 1);
      b.beam([0, 0, 0], [0, 30, 0], 0.6);
      b.box(0, 0, 3.4, 3.4, 29.6, 30.6, true, true);
    }
    q.light(0, 30, 0, 'flood', 9000);
  } else if (s.kind === 'carrier') {
    carCarrier(b, s.seed, f);
    q.solid(0, 0, 16, 100, -2, 34);
    q.light(0, 40, -82, 'flood', 1500);
  } else if (s.kind === 'pier') {
    // main walkway along local -z with boats on both sides
    if (lod > 1) return;
    const L = s.n!;
    b.use(MAT.WOOD, 37, s.seed);
    b.box(0, -L / 2, 3, L, 0.7, 1.0, true, true);
    for (let z = 8; z < L - 6; z += lod ? 13 : 6.5)
      for (const e of [-1, 1]) {
        const k = Math.round(z / 6.5);
        if ((k & 1) === 0 && !lod) {
          b.use(MAT.WOOD, 37, k);
          b.box(e * 7.4, -z, 12, 0.9, 0.7, 0.95, true, true);
          b.use(MAT.CONCRETE, 0, 1);
          b.cyl(e * 13.2, -z, 0.17, 0.17, -2, 2.4, 6);
        }
        if (r.chance(0.8)) {
          const len = r.range(7.5, 12.8),
            sail = r.chance(0.4),
            hd = b.heading,
            o = [b.ox, b.oy, b.oz];
          const lx = e * (2.6 + len / 2),
            lz = -z - 3.2,
            c = Math.cos(hd),
            t = Math.sin(hd);
          b.frame(o[0] + lx * c - lz * t, 0, o[2] + lx * t + lz * c, hd + (e * Math.PI) / 2);
          if (sail) sailboat(b, len, r.int(255), Math.max(lod, 0), false);
          else boat(b, 0, 0, 0, len, r.int(255), lod);
          b.frame(o[0], o[1], o[2], hd);
        }
      }
    if (lod === 0) for (let z = 10; z < L; z += 24) q.light(0, 3.4, -z, 'lamp', 220);
  }
}
