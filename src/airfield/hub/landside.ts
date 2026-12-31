/**
 * Between the terminal and the city: the hall of the rental cars, a hotel, offices, buses, car parks under solar cells, fuel, the kitchen of the
 * airlines, ponds and avenues. Its streets and car parks are listed in LAND (src/world/hub.ts), its trees in HUB_TREES.
 */
import { DEG } from '../../core/math';
import { LC } from '../../render/lights';
import { MAT } from '../../city/mesh';
import { hedge, loungers, machines, parasol, pergola, pool } from '../../city/towers/kit';
import { RX } from '../../city/towers/recipes';
import * as roofs from '../../city/towers/roofs';
import { bounds, bow, crescent, curb, fill, inset, ledge, move, oval, rect, turn } from '../../city/towers/shell';
import type { P2 } from '../../city/towers/shell';
import { hash01 } from '../../world/noise';
import { HUB, LAND } from '../../world/hub';
import type { FieldBuild } from '../build';
import type { Cluster, Ctx } from '../kit';
import { canopy, lampPost, ramp } from './court';
import { bus, car, catering } from './gear';
import { BAYS, INK, Paint, SOLID } from './paint';
import { band, board, letters, mix, rod, sheet, shelf } from './shapes';
import { site } from './site';
import { shed } from './support';

const world = (c: Ctx) => c.b.frame(-c.ox, 0, -c.oz, 0),
  at = (c: Ctx, x: number, z: number, hdg: number) => c.b.frame(x - c.ox, 0, z - c.oz, hdg);
/** Street lamp with its light. */
function lamp(c: Ctx, x: number, z: number, h: number, cd = 240) {
  lampPost(c.b, x, z, h);
  c.L.add(x, c.y + h + 0.1, z, LC.white, cd);
  c.M.push(x, z, h, 0.07);
}

/** Bay width, and how many of them lie under one roof of solar cells. */
const BAY = 2.7,
  UNDER = 13;
/** Car park: double rows of bays along its longer side, some of them under solar cells, a booth with barriers at the way in. */
function park(c: Ctx, g: Paint, p: readonly number[], seed: number) {
  const { b } = c,
    [x0, z0, x1, z1, cover, full] = p,
    n = Math.floor((z1 - z0 + 1) / 17),
    top = z0 + (z1 - z0 - (n * 17 - 7)) / 2 + 5,
    a = x0 + 7,
    bays = Math.floor((x1 - 7 - a) / BAY),
    parts = Math.floor(bays / (UNDER + 2)),
    r = (i: number, j: number) => hash01(i, j, 4400 + seed);
  world(c);
  for (let i = 0; i < n; i++) {
    const z = top + i * 17,
      roofed = (seed % 2 ? i : n - 1 - i) < Math.round(n * cover);
    g.line([a, z], [a + bays * BAY, z], 10, INK.white, BAYS);
    g.line([a, z], [a + bays * BAY, z], 0.12, INK.white);
    if (roofed)
      for (let j = 0; j < parts; j++) {
        const s = a + (j * (UNDER + 2) + 1) * BAY;
        canopy(b, s, s + UNDER * BAY, z, 0, 5.7);
      }
    else for (let x = a + 30; x < x1 - 8; x += 48) lamp(c, x, z, 9);
    for (let j = 0; j < bays; j++)
      for (const s of [-1, 1]) {
        // under the cells only the cars at the edge of the field and between two roofs can be seen
        if (roofed && j % (UNDER + 2) > 0 && !((i === 0 && s < 0) || (i === n - 1 && s > 0))) continue;
        const q = r(j * 2 + (s > 0 ? 1 : 0), i);
        if (q > full) continue;
        at(c, a + (j + 0.5) * BAY, z + s * 2.6, s > 0 ? 0 : Math.PI);
        car(b, q);
      }
    world(c);
  }
}
/** Booth and barriers across a way in, `hdg` where one drives when one enters. */
function gate(c: Ctx, x: number, z: number, hdg: number, w: number) {
  const { b } = c;
  at(c, x, z, hdg);
  b.use(MAT.CONCRETE, 42, 7);
  b.box(0, 0, 1.6, 9, 0, 0.2);
  b.use(MAT.GLASS, 23, 7, 30);
  b.walls(0, 0.4, 1.5, 2.6, 0.9, 2.5);
  b.use(MAT.STEEL, 0, 7);
  b.box(0, 0.4, 1.56, 2.66, 0.2, 0.95);
  b.box(0, 0, w + 1, 7, 4.4, 4.8, true, true);
  for (const s of [-1, 1]) {
    b.box(s * (w / 2 + 0.2), 0, 0.4, 0.4, 0, 4.4, false);
    b.use(MAT.GLOSS, 24, 7);
    b.beam([s * 1, 1, -2.4], [s * (w / 2 - 0.3), 1, -2.4], 0.1);
    b.use(MAT.STEEL, 0, 7);
  }
  b.box(0, 3.4, w * 0.7 + 0.2, 0.2, 4.1, 5.1, true, true);
  board(b, (r, u) => [r, 4.6 + u, 3.54], w * 0.7, 0.9, 25, 40);
  b.use(MAT.METAL, 0, 7, 170);
  letters(b, 'PARKING', 0.6, (r, u) => [r, 4.6 + u, 3.58], 0.15);
  c.L.add(x, c.y + 4.3, z, LC.white, 120);
}

/** Hall of the rental cars: three decks, a ramp, and to the street a glass front under one long white wave. */
function rental(c: Ctx) {
  const { b } = c,
    X = -2840,
    Z = -6424,
    w = 268,
    d = 84,
    top = 9.3,
    seed = 71;
  at(c, X, Z, 0);
  b.use(MAT.PARKING, 0, seed);
  b.walls(0, -8, w, d, 0, top);
  b.use(MAT.STEEL, 0, seed);
  for (let i = 1; i <= 3; i++) {
    b.box(0, -8 - d / 2 - 0.5, w + 2, 1, i * 3.1 - 0.5, i * 3.1 + 0.1, true, true);
    for (const s of [-1, 1]) b.box(s * (w / 2 + 0.5), -8, 1, d, i * 3.1 - 0.5, i * 3.1 + 0.1, true, true);
  }
  b.use(MAT.CONCRETE, 42, seed);
  for (let i = 0; i < 6; i++)
    b.flat(mix(-w / 2, w / 2, i / 6), -8 - d / 2, mix(-w / 2, w / 2, (i + 1) / 6), -8 + d / 2, top);
  b.use(MAT.CONCRETE, 0, seed);
  b.box(0, -8 - d / 2 - 0.8, w + 2, 0.3, top, top + 1.1);
  for (const s of [-1, 1]) b.box(s * (w / 2 + 0.8), -8, 0.3, d, top, top + 1.1);
  // roof: cars ready to go between fields of solar cells
  for (let r = 0; r < 4; r++) {
    const z = -8 - d / 2 + 12 + r * 19;
    if (r % 3 === 0) {
      for (let i = 0; i < 7; i++) canopy(b, -w / 2 + 8 + i * 37, -w / 2 + 41 + i * 37, z, top, 5.8);
      continue;
    }
    for (let i = 0; i < 92; i++)
      for (const s of [-1, 1]) {
        const q = hash01(i * 2 + (s > 0 ? 1 : 0), r, 4471);
        if (q > 0.55) continue;
        at(c, X - w / 2 + 10 + i * BAY, Z + z + s * 2.6, s > 0 ? 0 : Math.PI);
        b.oy = top;
        car(b, q);
      }
    at(c, X, Z, 0);
  }
  ramp(c, X - w / 2 - 15, Z - 14, 13.4, 45, seed, 3);
  // the hall in front of it
  at(c, X, Z, 0);
  const f = -8 + d / 2,
    front = Array.from({ length: 25 }, (_, i) => {
      const t = i / 24;
      return [mix(-w / 2 + 4, w / 2 - 4, t), f + 13 + 5 * Math.sin(t * Math.PI)];
    });
  band(b, front.map((v) => [...v]).reverse(), 0, 11, { rx: RX.LOBBY, col: 60, seed });
  for (const s of [-1, 1])
    band(b, s < 0 ? [[-w / 2 + 4, f + 13], [-w / 2 + 4, f - 0.1]] : [[w / 2 - 4, f - 0.1], [w / 2 - 4, f + 13]], 0, 11, { rx: RX.LOBBY, col: 60, seed }); // prettier-ignore
  const y = (x: number, z: number) => 12.6 + 2.2 * Math.sin((x / w) * 5 * Math.PI + 0.6) + (z - f) * 0.12;
  b.use(MAT.METAL, 0, seed);
  sheet(b, 40, 4, (u, v) => { const x = mix(-w / 2 - 6, w / 2 + 6, u), z = mix(f + 27, f - 6, v); return [x, y(x, z), z]; }, (u, v) => [u * (w + 12), v * 33 + 1]); // prettier-ignore
  b.use(MAT.SLAB, 5, seed, 26);
  sheet(b, 40, 3, (u, v) => { const x = mix(w / 2 + 6, -w / 2 - 6, u), z = mix(f + 27, f - 6, v); return [x, y(x, z) - 0.8, z]; }, (u, v) => [u * (w + 12), v * 33 + 1], 0.85); // prettier-ignore
  for (const [z, s] of [
    [f + 27, 1],
    [f - 6, -1],
  ]) {
    const Q = Array.from({ length: 41 }, (_, i) => [mix(w / 2 + 6, -w / 2 - 6, i / 40) * s, z]);
    band(b, Q, (i) => y(Q[i][0], z) - 0.8, (i) => y(Q[i][0], z), { mat: MAT.STEEL, col: 0, seed }); // prettier-ignore
  }
  b.use(MAT.STEEL, 0, seed);
  for (let i = 0; i < 10; i++) {
    const x = mix(-w / 2 + 14, w / 2 - 14, i / 9);
    for (const s of [-1, 1]) rod(b, [x, 0, f + 22], [x + s * 6, y(x + s * 6, f + 22) - 0.8, f + 22], 0.4, 0.25, 7);
  }
  b.use(MAT.METAL, 25, seed, 150);
  letters(b, 'RENTAL CAR CENTER', 2.6, (r, u) => [r, 17.4 + u, f + 25], 0.17);
  b.use(MAT.STEEL, 31, seed);
  b.box(0, f + 25.1, 36, 0.3, 14.4, 16, true, true);
  c.S.push({ x: X, z: Z, hw: w / 2, hd: d / 2 + 8, hdg: 0, y0: c.y, y1: c.y + 14 });
  for (let i = 0; i < 8; i++) c.M.push(X + mix(-w / 2, w / 2, (i + 0.5) / 8), Z + f + 22, 11, 0.12);
}

/** The airport's hotel: a crescent round a garden with a pool, two upper floors set back under a sky bar. */
function hotel(c: Ctx) {
  const { b } = c,
    X = -2760,
    Z = -6124,
    seed = 905;
  at(c, X, Z, 0);
  const s = site(c, seed),
    R = 176,
    foot = crescent(196, 40, R, 26),
    body = move(crescent(172, 17, R + 4, 24), 0, -4),
    crown = move(crescent(118, 13, R + 4, 18), 0, -4);
  // lobby and restaurants, roof garden above them
  s.shaft(
    [
      { y: 0, p: foot },
      { y: 9, p: foot },
    ],
    { rx: RX.LOBBY, col: 49 },
  );
  s.bent(foot, 0, 9, 4);
  b.use(MAT.CONCRETE, 0, seed & 255);
  curb(b, inset(foot, -1.6), 8.4, 10.1, 1.9);
  b.use(MAT.SLAB, 53, seed & 255, 8);
  ledge(b, inset(foot, -1.6), inset(foot, 0.1), 8.4, false);
  b.use(MAT.FLAT, 50, seed & 255, 1);
  fill(b, foot, 9);
  s.shaft(
    [
      { y: 9, p: body },
      { y: 37.4, p: body },
    ],
    { rx: RX.LOGGIA, col: 60 },
  );
  s.bent(body, 9, 38, 4);
  b.use(MAT.FLAT, 53, seed & 255, 1);
  fill(b, body, 37.4);
  s.shaft(
    [
      { y: 37.4, p: crown },
      { y: 43.6, p: crown },
    ],
    { rx: RX.LANTERN, col: 48 },
  );
  b.use(MAT.CONCRETE, 0, seed & 255);
  const lid = move(crescent(128, 19, R + 4, 18), 0, -4);
  curb(b, lid, 43.6, 44.5, 2.4);
  b.use(MAT.SLAB, 5, seed & 255, 20);
  fill(b, lid, 43.6, false);
  b.use(MAT.FLAT, 0, seed & 255, 1);
  fill(b, inset(lid, 0.4), 44.2);
  // everything on the bent roofs follows the bend
  const bend = (t: number, r: number, make: () => void) => s.within(Math.sin(t) * r, R - Math.cos(t) * r, t, make);
  for (const t of [-0.2, 0, 0.2]) bend(t, R + 4, () => machines(s, 0, 0, 20, 8, 44.2, Math.round(t * 10) + 5));
  for (const t of [-0.41, -0.37, 0.37, 0.41]) bend(t, R + 8, () => pergola(s, 0, 0, 6, 5, 37.4));
  for (let i = -3; i <= 3; i++)
    bend(i * 0.062, R - 11.5, () => {
      if (i % 2) loungers(s, 0, 9, 0, 0);
      else parasol(s, 0, 9, 0, 60);
    });
  bend(0, R - 13, () => hedge(s, 0, -4.2, 60, 1.4, 9));
  b.use(MAT.METAL, 0, seed & 255, 170);
  letters(b, 'MERIDIAN GRAND', 3, (r, u) => {
    const t = -r / (R + 13.4);
    return [Math.sin(t) * (R + 13.6), 40.6 + u, R - 4 - Math.cos(t) * (R + 13.6) + 4];
  }, 0.16); // prettier-ignore
  // roof over the drive
  b.use(MAT.STEEL, 0, 9);
  sheet(b, 14, 4, (u, v) => { const x = mix(-24, 24, u), z = mix(-20, -47, v); return [x, 6.6 + 1.5 * Math.cos((x / 24) * Math.PI * 0.5) + v * 1.2, z]; }, (u, v) => [u * 48, v * 27]); // prettier-ignore
  b.use(MAT.SLAB, 5, 9, 30);
  sheet(b, 14, 3, (u, v) => { const x = mix(24, -24, u), z = mix(-20, -47, v); return [x, 6.1 + 1.5 * Math.cos((x / 24) * Math.PI * 0.5) + v * 1.2, z]; }, (u, v) => [u * 48, v * 27]); // prettier-ignore
  b.use(MAT.STEEL, 0, 9);
  for (const k of [-1, 1]) for (const e of [-1, 1]) rod(b, [k * 15, 0, -42], [k * 15 + e * 5, 7.3, -42], 0.36, 0.22, 7);
  for (let i = 0; i < 5; i++) {
    at(c, X - 20 + i * 9, Z - 56 + (i % 2) * 3.4, 90 * DEG);
    car(b, hash01(i, 2, 905));
  }
  c.M.push(X, Z - 38, 8, 0.3, X - 60, Z + 24, 9, 0.1, X + 60, Z + 24, 9, 0.1);
  // garden behind it with a long curved pool
  at(c, X, Z, 0);
  pool(s, oval(64, 17, 30, 2.6).map(([x, z]) => [x, z + 41 - x * x * 0.004]) as P2[], 0.02, 0.4, 45);
  b.use(MAT.SLAB, 50, 9);
  ledge(b, oval(84, 34, 30, 3).map(([x, z]) => [x, z + 40 - x * x * 0.003]) as P2[], oval(63, 16, 30, 2.6).map(([x, z]) => [x, z + 41 - x * x * 0.004]) as P2[], 0.14); // prettier-ignore
  for (let i = -4; i <= 4; i++) {
    parasol(s, i * 8.6, 0.14, 53.4 - Math.abs(i) * 0.8, 60);
    if (i % 2) loungers(s, i * 8.6 + 3, 0.14, 52.6 - Math.abs(i) * 0.8, 0);
  }
}

/** Seat of the airport: two bent bars of offices with a glass hall between them, planted in front and with solar cells behind. */
function authority(c: Ctx) {
  const { b } = c,
    X = -3120,
    Z = -5792,
    s = site(c, 9101);
  // its front looks to the street in the south
  at(c, X, Z, Math.PI);
  const front = move(bow(132, 17, 9, -9, 16), 0, -24),
    rear = move(bow(150, 18, 9, -9, 16), 8, 18);
  s.tube(front, 0, 24, RX.LEDGE, 60);
  roofs.garden(s, front, 24, 1);
  s.tube(rear, 0, 36, RX.LEDGE, 60);
  roofs.energy(s, rear, 36, 2);
  // the hall: a roof of glass between them, gangways across it
  const y = (x: number) => -9 * (1 - ((x - 4) / 62) ** 2),
    [x0, x1] = [-52, 58];
  b.use(MAT.FACADE, 0, 77, RX.LANTERN);
  sheet(
    b,
    16,
    4,
    (u, v) => {
      const x = mix(x0, x1, u);
      return [x, 29 - 5.4 * v * v, y(x) + mix(10, -16.5, v)];
    },
    (u, v) => [u * 110, v * 28],
  );
  for (const [x, f] of [
    [x0, -1],
    [x1, 1],
  ])
    band(b, f < 0 ? [[x, y(x) + 10], [x, y(x) - 16]] : [[x, y(x) - 16], [x, y(x) + 10]], 0, 20, { rx: RX.ATRIUM, col: 60, seed: 77 }); // prettier-ignore
  b.use(MAT.STEEL, 0, 77);
  sheet(b, 10, 3, (u, v) => [mix(-20, 20, u), 5.6 + v * 1.1, mix(-34, -52, v)], (u, v) => [u * 40, v * 18]); // prettier-ignore
  b.use(MAT.SLAB, 5, 77, 28);
  sheet(b, 10, 3, (u, v) => [mix(20, -20, u), 5.2 + v * 1.1, mix(-34, -52, v)], (u, v) => [u * 40, v * 18]); // prettier-ignore
  b.use(MAT.STEEL, 0, 77);
  for (const x of [-16, 0, 16]) rod(b, [x, 0, -49], [x, 6, -49], 0.3, 0.2, 7);
  b.use(MAT.METAL, 25, 77, 150);
  letters(b, 'AIRPORT AUTHORITY', 2.2, (r, u) => [r * -1, 21 + u, -41.4], 0.16);
}
/** Business park: three glass boxes stacked askew, with terraces on what the upper ones leave free. */
function business(c: Ctx) {
  const { b } = c,
    X = -2752,
    Z = -5790,
    s = site(c, 9139);
  at(c, X, Z, Math.PI);
  const low = rect(150, 46, -4, 2),
    mid = turn(rect(112, 30), 0.12).map(([x, z]): P2 => [x + 26, z - 6]),
    top = turn(rect(72, 26), -0.1).map(([x, z]): P2 => [x - 20, z + 2]),
    wing = rect(44, 30, -92, 24);
  s.tube(low, 0, 13, RX.SILVER, 51);
  s.tube(mid, 13, 25, RX.BRONZE, 52);
  s.tube(top, 25, 41, RX.CLEAR, 51);
  s.tube(wing, 0, 21, RX.TALLGRID, 60);
  b.use(MAT.SLAB, 5, 78, 10);
  fill(b, mid, 13, false);
  fill(b, top, 25, false);
  roofs.ledgeGarden(s, low, 13, [bounds(mid)], 1);
  roofs.ledgeGarden(s, mid, 25, [bounds(top)], 2);
  roofs.plant(s, top, 41, 3);
  roofs.garden(s, wing, 21, 4);
  b.use(MAT.METAL, 0, 78, 150);
  letters(b, 'MERIDIAN BUSINESS PARK', 1.7, (r, u) => [-4 - r, 11.4 + u, -21.2], 0.16);
}

/** Bus station: platforms under a row of white vaults with glass between them. */
function buses(c: Ctx) {
  const { b } = c,
    X = -3120,
    Z = -6170,
    n = 6,
    pitch = 31,
    half = 60,
    top = (v: number) => 6.2 + 3 * Math.sin(v * Math.PI) ** 0.7;
  at(c, X, Z, 0);
  for (let i = 0; i < n; i++) {
    const x = (i - (n - 1) / 2) * pitch;
    b.use(MAT.SLAB, 49, 80);
    b.box(x, 0, 7, 2 * half + 6, 0, 0.18);
    for (const up of [true, false]) {
      b.use(up ? MAT.METAL : MAT.SLAB, up ? 0 : 5, 81, up ? 0 : 26);
      sheet(
        b,
        10,
        6,
        (u, v) => {
          const e = up ? u : 1 - u,
            z = mix(half + 5 - 4 * (2 * e - 1) ** 2, -half - 5 + 4 * (2 * e - 1) ** 2, v);
          return [x + mix(-13, 13, e), top(e) - (up ? 0 : 0.45) + 0.5 * Math.cos(v * 6 * Math.PI), z];
        },
        (u, v) => [v * 2 * half, u * 28 + 1],
      );
    }
    for (const f of [1, -1]) {
      const Q = Array.from({ length: 11 }, (_, k) => {
        const e = f > 0 ? 1 - k / 10 : k / 10;
        return [x + mix(-13, 13, e), f * (half + 5 - 4 * (2 * e - 1) ** 2), e];
      });
      band(b, Q, (k) => top(Q[k][2]) + 0.05, (k) => top(Q[k][2]) + 0.5, { mat: MAT.STEEL, col: 0, seed: 80 }); // prettier-ignore
    }
    b.use(MAT.STEEL, 0, 80);
    for (let k = 0; k < 6; k++) {
      const z = mix(-half + 6, half - 6, k / 5);
      for (const s of [-1, 1]) rod(b, [x, 0, z], [x + s * 6, top(0.5 + (s * 6) / 26) - 0.4, z], 0.3, 0.2, 6);
    }
    b.more(() => {
      b.use(MAT.WOOD, 53, 80);
      for (let k = 0; k < 9; k++) b.box(x, mix(-half, half, (k + 0.5) / 9), 0.6, 5, 0.18, 0.66);
    });
    if (i < n - 1) {
      b.use(MAT.GLASS, 23, 82, 30);
      b.whole(() => b.quad([x + 12.8, 6, half - 6], [x + pitch - 12.8, 6, half - 6], [x + pitch - 12.8, 6, -half + 6], [x + 12.8, 6, -half + 6])); // prettier-ignore
    }
    for (let k = 0; k < 6; k++) {
      const q = hash01(i, k, 8123);
      if (q > 0.6) continue;
      at(c, X + x + (k % 2 ? 5.4 : -5.4), Z - half + 12 + Math.floor(k / 2) * 42 + q * 8, k % 2 ? 0 : Math.PI);
      bus(b, [45, 25, 27, 0][Math.floor(q * 40) % 4]);
      at(c, X, Z, 0);
    }
    c.L.add(X + x, c.y + 6, Z - 30, LC.white, 160);
    c.L.add(X + x, c.y + 6, Z + 30, LC.white, 160);
    c.M.push(X + x, Z - 30, 9, 0.22, X + x, Z + 30, 9, 0.22);
    c.S.push({ x: X + x, z: Z, hw: 13, hd: half + 4, hdg: 0, y0: c.y + 5.6, y1: c.y + 10 });
  }
  board(b, (r, u) => [-r, 5.2 + u, -half - 6.4], 40, 1.9, 25, 40);
  b.use(MAT.METAL, 0, 80, 170);
  letters(b, 'GROUND TRANSPORT', 1.2, (r, u) => [-r, 5.2 + u, -half - 6.46], 0.15);
}

/** Pumps for the cars on their way back to the rental companies. */
function fuel(c: Ctx) {
  const { b } = c,
    X = -2376,
    Z = -5636;
  at(c, X, Z, 0);
  b.use(MAT.STEEL, 0, 90);
  b.box(-10, 0, 34, 17, 5.2, 6.1, true, false);
  b.use(MAT.SLAB, 60, 90, 60);
  b.quad([-27, 5.2, -8.5], [7, 5.2, -8.5], [7, 5.2, 8.5], [-27, 5.2, 8.5]);
  b.use(MAT.GLOSS, 45, 90);
  b.box(-10, 0, 34.1, 17.1, 5.5, 5.85, false);
  for (let i = 0; i < 4; i++) {
    const x = -23 + i * 8.6;
    b.use(MAT.CONCRETE, 43, 90);
    b.box(x, 0, 1.2, 11, 0, 0.2);
    b.use(MAT.STEEL, 0, 90);
    b.box(x, 0, 0.5, 0.5, 0.2, 5.2, false);
    for (const s of [-1, 1]) {
      b.use(MAT.GLOSS, 45, 90);
      b.box(x, s * 3.2, 0.7, 1.1, 0.2, 1.9);
    }
    if (hash01(i, 1, 90) < 0.7) {
      at(c, X + x + 2.4, Z + 3, 0);
      car(b, hash01(i, 5, 90));
      at(c, X, Z, 0);
    }
  }
  b.use(MAT.FACADE, 0, 91, RX.LANTERN);
  b.walls(25, 0, 20, 13, 0, 4);
  b.use(MAT.STEEL, 0, 91);
  b.box(25, 0, 22, 15, 4, 4.8, true, true);
  machines(site(c, 92), 25, 0, 12, 7, 4.8, 1);
  c.S.push({ x: X + 25, z: Z, hw: 11, hd: 7.5, hdg: 0, y0: c.y, y1: c.y + 5 });
  c.L.add(X - 10, c.y + 5, Z, LC.white, 500);
  c.M.push(X - 10, Z, 12, 0.5);
}

/** The letters that greet whoever drives in, on a wall of stone between flower beds, and the signs over the freeway. */
function welcome(c: Ctx) {
  const { b } = c,
    X = -3166,
    Z = HUB.z;
  at(c, X, Z, 90 * DEG);
  // a low bent wall; beds in front of it step down to the road
  const arc = (r: number, w: number) =>
    Array.from({ length: 13 }, (_, i) => {
      const t = mix(-w, w, i / 12) / r;
      return [Math.sin(t) * r, 90 - Math.cos(t) * r];
    });
  for (const [r, w, h, col] of [
    [97, 22, 0.9, 32],
    [94, 23, 1.6, 33],
  ]) {
    b.use(MAT.HEDGE, col, 95);
    shelf(b, arc(r, w), arc(r - 3, w), h);
    band(b, arc(r, w), 0, h, { mat: MAT.CONCRETE, col: 44, seed: 95 });
  }
  b.use(MAT.CONCRETE, 49, 95);
  shelf(b, arc(91, 24), arc(89.6, 24), 2.6);
  band(b, arc(91, 24), 0, 2.6, { mat: MAT.CONCRETE, col: 49, seed: 95 });
  band(b, arc(89.6, 24).reverse(), 0, 2.6, { mat: MAT.CONCRETE, col: 49, seed: 95 });
  const on = (r: number, y: number, d: number) => {
    const t = r / 90.3;
    return [Math.sin(t) * (90.3 + d), y, 90 - Math.cos(t) * (90.3 + d)];
  };
  // white faces, darker backs
  b.use(MAT.METAL, 0, 95, 150);
  letters(b, 'MERIDIAN', 5.4, (r, u) => on(-r, 5.4 + u, 0.3), 0.17);
  b.use(MAT.STEEL, 25, 95);
  letters(b, 'MERIDIAN', 5.4, (r, u) => on(r, 5.4 + u, -0.3), 0.17);
  b.use(MAT.METAL, 45, 95, 120);
  letters(b, 'INTERNATIONAL AIRPORT', 1.1, (r, u) => on(-r, 1.75 + u, 0.8), 0.15);
  c.M.push(X + 6, Z, 14, 0.12);
  // gantries: one side of the road each, facing the traffic
  const over = (x: number, s: 1 | -1, plates: [string, string, number][]) => {
    // westbound on the northern side
    at(c, x, Z, s > 0 ? 90 * DEG : 270 * DEG);
    const H = 7.4;
    b.use(MAT.STEEL, 29, 96);
    // the frame looks against the traffic, whose lanes lie on its right
    for (const e of [1, 21.4]) b.beam([e, 0, 0], [e, H + 1.8, 0], 0.4);
    for (const y of [H - 0.9, H + 1.6]) b.beam([1, y, 0], [21.4, y, 0], 0.24);
    b.more(() => {
      for (let i = 0; i < 10; i++) b.beam([1 + i * 2.04, H - 0.9, 0], [1 + (i + 1) * 2.04, H + 1.6, 0], 0.1);
    });
    const w = 19 / plates.length;
    plates.forEach(([one, two, col], i) => {
      const m = 11.2 + (i - (plates.length - 1) / 2) * w,
        z = -0.42;
      b.use(MAT.STEEL, 29, 96);
      b.box(m, z + 0.1, w - 0.4, 0.12, H - 1.35, H + 2.15, true, true);
      board(b, (r, u) => [m - r, H + 0.4 + u, z], w - 0.5, 3.4, col, 26);
      b.use(MAT.METAL, 0, 96, 110);
      const k = Math.min(1.05, (w - 1.4) / (Math.max(one.length, two.length) * 0.74));
      letters(b, one, k, (r, u) => [m - r, H + 1.15 + u, z - 0.04], 0.16);
      letters(b, two, k * 0.8, (r, u) => [m - r, H - 0.35 + u, z - 0.04], 0.15);
    });
  };
  over(-2800, 1, [
    ['DEPARTURES', 'UPPER LEVEL', 25],
    ['ARRIVALS', 'LOWER LEVEL', 25],
  ]);
  over(-2560, 1, [
    ['MERIDIAN INTL', 'ALL TERMINALS', 25],
    ['PARKING', 'P1  P2', 26],
  ]);
  over(-2700, -1, [['CITY CENTER', 'COAST FREEWAY', 26]]);
}

/** Pond with a stone edge and a fountain. */
function pond(c: Ctx, [X, Z, rx, rz]: readonly number[], seed: number) {
  const { b } = c,
    n = 40,
    P = (k: number): P2[] =>
      Array.from({ length: n }, (_, i) => {
        const a = (i / n) * 2 * Math.PI,
          q = 0.84 + 0.12 * Math.cos(2 * a + seed) + 0.07 * Math.sin(3 * a + seed * 2) + 0.03 * Math.cos(5 * a);
        return [Math.cos(a) * rx * q * k, Math.sin(a) * rz * q * k];
      });
  at(c, X, Z, 0);
  b.use(MAT.POOL, 47, 1);
  fill(b, P(1), 0.3);
  b.use(MAT.CONCRETE, 44, seed);
  curb(b, inset(P(1), -1.1), 0, 0.48, 1.3);
  b.use(MAT.CONCRETE, 60, seed);
  b.more(() => {
    for (let i = 0; i < 9; i++) {
      const a = (i / 8) * 2 * Math.PI,
        q = i < 8 ? 7 : 0;
      b.cyl(Math.cos(a) * q - rx * 0.3, Math.sin(a) * q, 0.3, 0.06, 0.3, i < 8 ? 5 : 11, 6, false);
    }
  });
  c.L.add(X - rx * 0.3, c.y + 1.2, Z, LC.white, 160);
}

export function landside(cluster: Cluster, decals: FieldBuild['decals']) {
  const g = new Paint(4000);
  for (const [i, p] of LAND.parks.entries()) {
    // long ones in two halves, so that only what is near is drawn
    const [x0, z0, x1, z1] = p;
    cluster((x0 + x1) / 2, (z0 + z1) / 2, (c) => park(c, g, p, i + 1));
  }
  cluster(-2840, -6424, rental);
  cluster(-2760, -6124, hotel);
  cluster(-3120, -6170, buses);
  cluster(-2376, -5636, fuel);
  cluster(-3166, HUB.z, welcome);
  LAND.ponds.forEach((p, i) => cluster(p[0], p[1], (c) => pond(c, p, i + 2)));
  cluster(-3120, -5792, authority);
  cluster(-2752, -5790, business);
  // kitchen of the airlines: trucks for the aircraft on one side, deliveries on the other
  cluster(-3132, -5440, (c) => {
    shed(c, -3132, -5440, 270 * DEG, 216, 148, 14, { name: 'SKYLINE CATERING', col: 0, tone: 26, doors: 9, docks: 8, cells: true, seed: 260 }); // prettier-ignore
    for (let i = 0; i < 20; i++) {
      const q = hash01(i, 1, 2600);
      if (q > 0.62) continue;
      at(c, -3216, -5540 + i * 10.4, 90 * DEG);
      catering(c.b, [26, 0, 45][i % 3], 1.2);
    }
  });
  for (const [x, z, h] of [
    [-2456, -6288, 0],
    [-2840, -6288, 0],
    [-2730, -5589, 180],
    [-3120, -5622, 0],
  ])
    cluster(x, z, (c) => gate(c, x, z, h * DEG, 11));
  // ---------------------------------------------------------------- the two streets
  for (const [k, z] of [LAND.north, LAND.south].entries()) {
    const x0 = LAND.turn + 18,
      x1 = LAND.city[k] - 22,
      e = LAND.city[k] - 6.4;
    // asphalt over the pavement of the street they start from
    g.line([x1 - 4, z], [e, z], LAND.half * 2, 40, SOLID);
    for (const s of [-1, 1]) {
      g.line([x0, z + s * 0.16], [x1 - 6, z + s * 0.16], 0.11, INK.yellow);
      g.line([x0, z + s * 3.6], [x1 - 6, z + s * 3.6], 0.11, INK.white, 90);
      g.line([x0, z + s * 6.75], [x1 - 6, z + s * 6.75], 0.12, INK.white);
    }
    g.line([x1 - 3, z + 0.6], [x1 - 3, z + 6.6], 0.5, INK.white);
    for (const x of k ? [-2760, -3070] : [-2760, -2990, -2480]) g.line([x, z - 6.6], [x, z + 6.6], 3.4, INK.white, 11);
    for (const x of [-3110, -2800, -2500, -2200])
      cluster(x, z, (c) => {
        const { b } = c;
        world(c);
        for (let i = -4; i < 4; i++) {
          const X = x + i * 39 + 18;
          if (X < x0 - 30 || X > x1 - 8) continue;
          lamp(c, X, z + (i % 2 ? 9.2 : -9.2), 9, 300);
          for (const s of [-1, 1]) {
            if (LAND.paved.some(([a, d, p, q]) => X + 10 > a - 14 && X - 8 < p + 2 && z + s * 14 > d && z + s * 8 < q && !(p - a > 700))) continue; // prettier-ignore
            b.use(MAT.HEDGE, 32, 97);
            b.box(X + 1, z + s * 14.2, 17, 1.3, 0, 0.9);
          }
        }
      });
  }
  // around the turning circles
  for (const z of [LAND.north, LAND.south])
    cluster(LAND.turn, z, (c) => {
      const { b } = c;
      at(c, LAND.turn, z, 0);
      const o = oval(13, 13, 20);
      b.use(MAT.HEDGE, 33, 98);
      fill(b, inset(o, 0.6), 0.8);
      b.use(MAT.CONCRETE, 44, 98);
      curb(b, o, 0, 0.5, 0.7);
    });
  decals.push(...g.done());
}
