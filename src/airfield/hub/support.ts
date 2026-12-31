/**
 * What an airport needs away from its passengers: hangars where wide aircraft are overhauled, freight sheds with their yards, stores, two fire
 * stations, business aviation, fuel tanks, power and cooling, radar and the aerials of the landing system.
 */
import { DEG } from '../../core/math';
import { LC, LM } from '../../render/lights';
import { MAT } from '../../city/mesh';
import type { MeshBuf } from '../../city/mesh';
import { airliner, fuselage, lattice, panel, vehicle, windscreen } from '../../city/parts';
import { machines, solar } from '../../city/towers/kit';
import { RX } from '../../city/towers/recipes';
import { hash01 } from '../../world/noise';
import { HUB_FIELD } from '../../world/hub';
import type { FieldBuild } from '../build';
import { floodMast } from '../kit';
import type { Cluster, Ctx } from '../kit';
import { car, dispenser, dolly, loader, power, pushback, tug } from './gear';
import { INK, Paint } from './paint';
import { band, letters, mix, rail, rod, sheet, tyre } from './shapes';
import { site } from './site';

type V = readonly number[];
/** Sets the frame of `c` to a place and gives what belongs there back: points in world metres for x to the right and z behind it. */
const frame = (c: Ctx, x: number, z: number, hdg: number) => {
  c.b.frame(x - c.ox, 0, z - c.oz, hdg);
  return (r: number, a: number) => [
    x + r * Math.cos(hdg) - a * Math.sin(hdg),
    z + r * Math.sin(hdg) + a * Math.cos(hdg),
  ];
};
/** Flat roof with an upstand around it. */
const deck = (b: MeshBuf, w: number, d: number, y: number, col = 1, ext = 4, edge = 0) => {
  b.use(MAT.FLAT, col, 3, ext);
  const n = Math.ceil(w / 150);
  for (let i = 0; i < n; i++) b.flat(mix(-w / 2, w / 2, i / n), -d / 2, mix(-w / 2, w / 2, (i + 1) / n), d / 2, y);
  b.use(MAT.STEEL, edge, 3);
  for (const s of [-1, 1]) {
    b.box(0, s * (d / 2 + 0.05), w + 0.7, 0.6, y - 0.9, y + 0.9, true, true);
    b.box(s * (w / 2 + 0.05), 0, 0.6, d - 0.5, y - 0.9, y + 0.9, true, true);
  }
};
/** Letters on a wall that faces local -z (`f` -1) or +z. */
const title = (
  b: MeshBuf,
  s: string,
  x: number,
  y: number,
  z: number,
  f: 1 | -1,
  h: number,
  col: number,
  glow = 120,
) => {
  b.use(MAT.METAL, col, 3, glow);
  letters(b, s, h, (r, u) => [x + f * r, y + u, z + f * 0.12], 0.16);
};

/** Shed for freight or stores: doors to the front (-z), loading docks behind, light from the roof. */
export function shed(
  c: Ctx,
  x: number,
  z: number,
  hdg: number,
  w: number,
  d: number,
  h: number,
  o: { name?: string; col: number; tone: number; doors: number; docks: number; cells: boolean; seed: number },
) {
  const { b } = c;
  frame(c, x, z, hdg);
  const s = site(c, o.seed),
    r = (k: number) => hash01(o.seed, k, 61);
  b.use(MAT.METAL, o.col, o.seed);
  b.walls(0, 0, w, d, 1.1, h);
  b.use(MAT.CONCRETE, 42, o.seed);
  b.walls(0, 0, w + 0.1, d + 0.1, 0, 1.1);
  b.use(MAT.GLOSS, o.tone, o.seed);
  b.walls(0, 0, w + 0.12, d + 0.12, h - 2.6, h - 1.1);
  deck(b, w, d, h, 0, 0);
  // strips of glass and fans in rows, solar cells on a part of the roof
  const cells = o.cells ? w * 0.34 : 0;
  if (cells) solar(s, -w / 2 + cells / 2 + 4, 0, cells, d - 9, h);
  const n = Math.floor((w - cells - 14) / 15);
  for (let i = 0; i < n; i++) {
    const X = -w / 2 + cells + 14 + i * 15;
    for (const k of [-1, 1]) {
      b.use(MAT.CONCRETE, 0, o.seed);
      b.box(X, k * d * 0.24, 2.6, d * 0.3, h, h + 0.45, false);
      b.use(MAT.GLASS, 23, o.seed, 26);
      b.flat(X - 1.2, k * d * 0.24 - d * 0.15, X + 1.2, k * d * 0.24 + d * 0.15, h + 0.46);
    }
    if (i % 2)
      b.more(() => {
        b.use(MAT.METAL, 31, o.seed);
        b.cyl(X + 7.5, d * 0.05, 0.8, 0.7, h, h + 1.1, 8);
      });
  }
  if (r(1) < 0.7) machines(s, w * 0.36, 0, 18, 9, h, 1);
  // doors in front
  const m = Math.floor((w - 12) / o.doors);
  for (let i = 0; i < m; i++) {
    const X = mix(-w / 2, w / 2, (i + 0.5) / m);
    b.use(MAT.CONTAINER, i % 3 === 1 ? o.tone : 61, o.seed);
    b.quad(
      [X + 3.4, 0, -d / 2 - 0.08],
      [X - 3.4, 0, -d / 2 - 0.08],
      [X - 3.4, 5.6, -d / 2 - 0.08],
      [X + 3.4, 5.6, -d / 2 - 0.08],
    );
  }
  b.use(MAT.STEEL, 0, o.seed);
  b.box(0, -d / 2 - 2, w - 8, 4, 6.6, 6.95, true, true);
  // docks behind, with trailers in front of some
  if (o.docks) {
    const q = Math.floor((w - 20) / o.docks);
    for (let i = 0; i < q; i++) {
      const X = mix(-w / 2 + 8, w / 2 - 8, (i + 0.5) / q);
      b.use(MAT.STEEL, 7, o.seed);
      b.quad(
        [X - 1.7, 1.1, d / 2 + 0.08],
        [X + 1.7, 1.1, d / 2 + 0.08],
        [X + 1.7, 4.4, d / 2 + 0.08],
        [X - 1.7, 4.4, d / 2 + 0.08],
      );
      if (r(10 + i) < 0.55) trailer(b, X, d / 2 + 7.4, r(60 + i), r(110 + i) < 0.35);
    }
  }
  // offices at one end
  b.use(MAT.FACADE, 0, o.seed, RX.TALLGRID);
  b.walls(w / 2 - 14, -d / 2 - 1.2, 26, 2.4, 0, 10.8);
  b.use(MAT.STEEL, 0, o.seed);
  b.box(w / 2 - 14, -d / 2 - 1.4, 27, 3.4, 10.8, 11.4, true, true);
  if (o.name) {
    title(b, o.name, -w * 0.12, h - 4.4, -d / 2, -1, 2.4, o.tone);
    title(b, o.name, 0, h - 4.4, d / 2, 1, 2.4, o.tone);
  }
  c.S.push({ x, z, hw: w / 2, hd: d / 2, hdg, y0: c.y, y1: c.y + h + 1 });
}
/** Trailer backed up to a dock, with or without the truck in front of it. */
function trailer(b: MeshBuf, x: number, z: number, q: number, truck: boolean) {
  b.whole(() => {
    b.use(MAT.CONTAINER, [0, 0, 31, 25, 24, 60, 29, 27][Math.floor(q * 8)], 5);
    b.box(x, z, 2.55, 14, 1.15, 4.05, true, true);
    b.use(MAT.CONCRETE, 30, 5);
    b.box(x, z - 4.6, 2.4, 2.6, 0.02, 1, false);
  });
  if (!truck) return;
  b.whole(() => {
    b.use(MAT.GLOSS, [24, 0, 25, 60, 7][Math.floor(q * 53) % 5], 5);
    b.box(x, z + 9.4, 2.45, 2.3, 0.75, 3.7);
    b.use(MAT.GLASS, 30, 5);
    b.quad([x - 1.1, 2.1, z + 10.6], [x + 1.1, 2.1, z + 10.6], [x + 1.1, 3.2, z + 10.6], [x - 1.1, 3.2, z + 10.6]);
    b.use(MAT.CONCRETE, 30, 5);
    b.box(x, z + 7.4, 2.3, 5.6, 0.02, 0.95);
  });
}

/** Hangar for wide aircraft: a roof hung from four white masts, doors that slide aside, and someone's tail in the light of the lamps. */
function hangar(
  c: Ctx,
  x: number,
  z: number,
  w: number,
  d: number,
  open: number,
  tone: number,
  seed: number,
  name?: string,
) {
  const { b } = c,
    h = 20.5,
    // fronts look to the north: local +z is behind
    f = -d / 2;
  frame(c, x, z, 0);
  b.use(MAT.METAL, 0, seed);
  b.box(0, d / 2 - 0.4, w, 0.8, 0, h);
  for (const s of [-1, 1]) b.box(s * (w / 2 - 0.4), 0, 0.8, d, 0, h);
  b.use(MAT.GLOSS, tone, seed);
  for (const s of [-1, 1])
    b.quad(
      [s * (w / 2 + 0.05), 3, s * -d * 0.44],
      [s * (w / 2 + 0.05), 3, s * d * 0.44],
      [s * (w / 2 + 0.05), 5.4, s * d * 0.44],
      [s * (w / 2 + 0.05), 5.4, s * -d * 0.44].map((v) => v),
    );
  // header over the doors, and the leaves on their rails
  b.use(MAT.METAL, 0, seed);
  b.box(0, f - 0.3, w, 2.6, h - 4.4, h, true, true);
  if (name) title(b, name, 0, h - 2.2, f - 1.62, -1, 2.6, tone);
  const n = 10,
    lw = w / n;
  for (let i = 0; i < n; i++) {
    const s = i < n / 2 ? -1 : 1,
      k = s < 0 ? i : n - 1 - i,
      home = -w / 2 + (i + 0.5) * lw,
      side = s * (w / 2 - lw * (0.5 + k * 0.12)),
      X = mix(home, side, open),
      Z = f + 0.5 + (k % 5) * 0.42;
    b.use(MAT.METAL, 1, seed);
    b.quad([X + lw / 2, 0, Z], [X - lw / 2, 0, Z], [X - lw / 2, h - 4.4, Z], [X + lw / 2, h - 4.4, Z]);
    b.use(MAT.GLASS, 23, seed, 50);
    for (const y of [4, 9.4])
      b.quad(
        [X + lw * 0.42, y, Z - 0.06],
        [X - lw * 0.42, y, Z - 0.06],
        [X - lw * 0.42, y + 3.4, Z - 0.06],
        [X + lw * 0.42, y + 3.4, Z - 0.06],
      );
  }
  if (open > 0.1) {
    b.use(MAT.SLAB, 60, seed, 22);
    b.flat(-w / 2 + 1, f + 2.4, w / 2 - 1, d / 2 - 1, 0.04);
    b.use(MAT.METAL, 1, seed, 14);
    b.quad([-w / 2 + 0.8, 0, d / 2 - 0.9], [w / 2 - 0.8, 0, d / 2 - 0.9], [w / 2 - 0.8, h - 1, d / 2 - 0.9], [-w / 2 + 0.8, h - 1, d / 2 - 0.9].map((v) => v)); // prettier-ignore
    for (const s of [-1, 1]) {
      const X = s * (w / 2 - 0.85),
        [a, e] = s > 0 ? [f + 1, d / 2] : [d / 2, f + 1];
      b.quad([X, 0, e], [X, 0, a], [X, h - 1, a], [X, h - 1, e]);
    }
    b.use(MAT.SLAB, 31, seed, 8);
    b.quad([-w / 2, h - 1.2, f], [w / 2, h - 1.2, f], [w / 2, h - 1.2, d / 2], [-w / 2, h - 1.2, d / 2]);
    b.use(MAT.LAMP, 60, seed, 90);
    for (let i = 0; i < 6; i++)
      for (const k of [-0.2, 0.2])
        b.box(mix(-w * 0.42, w * 0.42, i / 5), k * d, 2.4, 0.5, h - 1.5, h - 1.3, false, true);
    const P = frame(c, x, z, 0)(0, f - 14);
    c.M.push(P[0], P[1], 13, 0.25 * open);
    frame(c, x, z, 0);
  }
  // roof: ribbed metal between two girders, light strips, vents, and the masts with their cables
  b.use(MAT.METAL, 0, seed);
  for (let i = 0; i < 4; i++) {
    const a = mix(-w / 2, w / 2, i / 4),
      e = mix(-w / 2, w / 2, (i + 1) / 4);
    for (const s of [-1, 1]) {
      const z0 = s < 0 ? f - 1.4 : 0,
        z1 = s < 0 ? 0 : d / 2,
        y0 = s < 0 ? h : h + 1.5,
        y1 = s < 0 ? h + 1.5 : h;
      b.quad([a, y0, z1 * 0 + (s < 0 ? z0 : z0)], [a, y1, z1], [e, y1, z1], [e, y0, z0], a + w / 2, 1);
    }
    b.use(MAT.GLASS, 23, seed, 40);
    for (const s of [-1, 1]) {
      const m = (a + e) / 2,
        t = (q: number) => h + 1.62 - (1.5 * Math.abs(q)) / (d / 2);
      const [z0, z1] = [s * d * 0.1, s * d * 0.4],
        [g, k] = z0 > z1 ? [z0, z1] : [z1, z0];
      b.quad([m - 2, t(g), g], [m + 2, t(g), g], [m + 2, t(k), k], [m - 2, t(k), k]);
    }
    b.use(MAT.METAL, 0, seed);
  }
  b.use(MAT.STEEL, 0, seed);
  for (let i = 0; i < 3; i++) {
    const X = mix(-w / 2, w / 2, (i + 1) / 4);
    b.beam([X, h + 1.9, f - 1], [X, h + 1.9, d / 2], 0.7, 1.1);
  }
  for (const s of [-1, 1]) {
    const X = s * (w / 2 + 2.4);
    for (const Z of [f + 8, d / 2 - 8]) {
      b.beam([X, 0, Z], [X, h + 7, Z], 1);
      rod(b, [X, h + 6.8, Z], [s * w * 0.25, h + 2, Z * 0.86], 0.16, 0.16, 5);
      rod(b, [X, h + 6.8, Z], [s * w * 0.02, h + 2, Z * 0.86], 0.16, 0.16, 5);
      c.L.add(x + X, c.y + h + 7.3, z + Z, LC.red, 120);
    }
  }
  b.more(() => {
    for (let i = 0; i < 8; i++) {
      b.use(MAT.METAL, 31, seed);
      b.box(mix(-w * 0.44, w * 0.44, i / 7), 1.5, 2.2, 2.2, h + 1.2, h + 2.8);
    }
  });
  c.S.push({ x, z: z + 2, hw: w / 2, hd: d / 2 - 2, hdg: 0, y0: c.y, y1: c.y + h + 2 });
}
/** Business jet with its engines at the tail, `L` metres long, nose towards local -z. */
function jet(b: MeshBuf, L: number, tone: number) {
  const k = L / 18,
    r = 1.12 * k,
    H = 1.85 * k,
    z0 = -L * 0.45,
    rows = [
      [0, 0.04, 0.04, H - 0.3 * k],
      [0.9 * k, 0.55 * k, 0.5 * k, H - 0.2 * k],
      [2.6 * k, 0.98 * k, 0.96 * k, H - 0.02 * k],
      [4.4 * k, r, r, H],
      [L * 0.62, r, r, H],
      [L * 0.82, r * 0.66, r * 0.7, H + 0.3 * k],
      [L * 0.97, 0.12, 0.2, H + 0.7 * k],
    ];
  b.use(MAT.GLOSS, 0, 4);
  fuselage(b, rows, z0, 12);
  windscreen(b, rows, z0, H + 0.28 * k, H + 0.66 * k, 1);
  b.whole(() => {
    b.use(MAT.GLASS, 30, 4);
    for (const s of [-1, 1])
      for (let i = 0; i < 6; i++) {
        const z = z0 + (5 + i * 1.05) * k,
          x = s * (r + 0.012),
          p = [
            [x, H + 0.1 * k, z],
            [x, H + 0.1 * k, z + 0.5 * k],
            [s * (r * 0.93 + 0.012), H + 0.44 * k, z + 0.5 * k],
            [s * (r * 0.93 + 0.012), H + 0.44 * k, z],
          ];
        if (s > 0) b.quad(p[1], p[0], p[3], p[2]);
        else b.quad(p[0], p[1], p[2], p[3]);
      }
  });
  for (const s of [-1, 1]) {
    b.use(MAT.GLOSS, 0, 4);
    panel(
      b,
      [s * r * 0.5, H - 0.75 * k, z0 + L * 0.46, 3.4 * k, 0.4 * k],
      [s * 8.4 * k, H - 0.2 * k, z0 + L * 0.62, 1.1 * k, 0.12],
    );
    panel(
      b,
      [s * 8.4 * k, H - 0.2 * k, z0 + L * 0.62, 1.1 * k, 0.1],
      [s * 8.7 * k, H + 1.1 * k, z0 + L * 0.68, 0.5 * k, 0.07],
    );
    panel(
      b,
      [s * 0.1, H + 3.6 * k, z0 + L * 0.93, 1.7 * k, 0.16],
      [s * 3 * k, H + 3.7 * k, z0 + L * 0.98, 0.8 * k, 0.08],
    );
    b.use(MAT.GLOSS, tone, 4);
    const ex = s * (r + 0.72 * k),
      ez = z0 + L * 0.68,
      ey = H + 0.42 * k;
    rod(b, [ex, ey, ez], [ex, ey, ez + 3 * k], 0.58 * k, 0.42 * k, 10);
    b.use(MAT.GLOSS, 30, 4);
    for (const [z, q, f] of [
      [ez + 0.05, 0.5, -1],
      [ez + 2.95 * k, 0.36, 1],
    ])
      b.whole(() => {
        const o = b.nv;
        for (let i = 0; i <= 8; i++) {
          const t = (i / 8) * 2 * Math.PI;
          b.v(ex + Math.cos(t) * q * k, ey + Math.sin(t) * q * k, z, 0, 0, f, 0, 0);
        }
        for (let i = 1; i < 8; i++) {
          if (f > 0) b.tri(o, o + i, o + i + 1);
          else b.tri(o, o + i + 1, o + i);
        }
      });
    b.use(MAT.GLOSS, tone, 4);
    // both sides of the fin
    const F = [
      [s * 0.12, H + 0.6 * k, z0 + L * 0.8],
      [s * 0.1, H + 0.8 * k, z0 + L * 0.97],
      [s * 0.05, H + 3.7 * k, z0 + L * 1.02],
      [s * 0.05, H + 3.7 * k, z0 + L * 0.93],
    ];
    if (s > 0) b.quad(F[1], F[0], F[3], F[2]);
    else b.quad(F[0], F[1], F[2], F[3]);
  }
  for (const [x, z] of [
    [0.001, z0 + 2.8 * k],
    [-1.5 * k, z0 + L * 0.56],
    [1.5 * k, z0 + L * 0.56],
  ]) {
    b.use(MAT.STEEL, 31, 4);
    rail(b, [x, 0.4, z], [x, H - 0.7 * k, z], 0.16);
    b.use(MAT.CONCRETE, 30, 4);
    tyre(b, x, 0.36, z, 0.36, 0.24);
  }
}

/** Fire station: `f` 1 when its doors look to the south. */
function fire(c: Ctx, x: number, z: number, f: 1 | -1, seed: number) {
  const { b } = c,
    hdg = f > 0 ? Math.PI : 0,
    w = 78,
    d = 26,
    h = 8.6;
  frame(c, x, z, hdg);
  b.use(MAT.CONCRETE, 0, seed);
  b.walls(0, 0, w, d, 0, h);
  deck(b, w, d, h, 1, 4, 24);
  for (let i = 0; i < 6; i++) {
    const X = -w / 2 + 8 + i * 9;
    b.use(MAT.CONTAINER, i === 2 ? 30 : 24, seed);
    b.quad(
      [X + 3.2, 0, -d / 2 - 0.08],
      [X - 3.2, 0, -d / 2 - 0.08],
      [X - 3.2, 6.2, -d / 2 - 0.08],
      [X + 3.2, 6.2, -d / 2 - 0.08],
    );
    b.use(MAT.GLASS, 23, seed, 40);
    b.quad(
      [X + 2.6, 2.6, -d / 2 - 0.12],
      [X - 2.6, 2.6, -d / 2 - 0.12],
      [X - 2.6, 3.8, -d / 2 - 0.12],
      [X + 2.6, 3.8, -d / 2 - 0.12],
    );
  }
  // quarters on two floors with a balcony, and the tower where hoses dry
  b.use(MAT.FACADE, 0, seed, RX.TALLGRID);
  b.walls(w / 2 - 13, 0, 25, d + 1, 0, 8.2);
  b.use(MAT.CONCRETE, 24, seed);
  b.box(-w / 2 - 4, 2, 6, 6, 0, 17);
  b.use(MAT.GLASS, 23, seed, 40);
  b.walls(-w / 2 - 4, 2, 6.1, 3, 12, 15.4);
  title(b, 'FIRE RESCUE', -10, h - 1.2, -d / 2 - 0.05, -1, 1.4, 24);
  machines(site(c, 300 + seed), 12, 2, 18, 8, h, 2);
  const at = frame(c, x, z, hdg);
  for (const [i, a] of [
    [0, 9],
    [2, 13],
    [3, 9],
    [5, 10],
  ]) {
    const p = at(-w / 2 + 8 + i * 9, -d / 2 - a);
    vehicle(b, 'fire', p[0] - c.ox, 0.02, p[1] - c.oz, hdg, 24, i + seed);
  }
  c.S.push({ x, z, hw: w / 2 + 6, hd: d / 2, hdg, y0: c.y, y1: c.y + h + 1 });
  const p = at(0, -d / 2 - 14);
  c.M.push(p[0], p[1], 12, 0.2);
}
/** Tank for fuel with its stairs, rails and pipes. */
function tank(b: MeshBuf, x: number, z: number, r: number, h: number, seed: number) {
  b.use(MAT.METAL, 0, seed);
  b.cyl(x, z, r, r, 0, h, 24, false);
  b.use(MAT.CONCRETE, 1, seed);
  b.cyl(x, z, r, 0.4, h, h + r * 0.14, 24, false);
  b.use(MAT.STEEL, 28, seed);
  b.more(() => {
    const P = (i: number, q: number) => [x + Math.sin(i) * q, z - Math.cos(i) * q];
    for (let i = 0; i < 12; i++) {
      const a = i * 0.13 + seed,
        e = (i + 1) * 0.13 + seed,
        [s, t] = [P(a, r + 0.6), P(e, r + 0.6)];
      b.beam([s[0], (h * i) / 12, s[1]], [t[0], (h * (i + 1)) / 12, t[1]], 0.7, 0.1);
      rail(b, [s[0], (h * i) / 12 + 1, s[1]], [t[0], (h * (i + 1)) / 12 + 1, t[1]], 0.07);
    }
    for (let i = 0; i < 16; i++) {
      const [s, t] = [P((i / 16) * 2 * Math.PI, r - 0.2), P(((i + 1) / 16) * 2 * Math.PI, r - 0.2)];
      rail(b, [s[0], h + 1, s[1]], [t[0], h + 1, t[1]], 0.06);
    }
  });
}

export function support(cluster: Cluster, decals: FieldBuild['decals']) {
  const g = new Paint(3500);
  // ---------------------------------------------------------------- maintenance
  const HANGARS: [x: number, w: number, open: number, tone: number, name: string][] = [
    [-5500, 168, 0, 25, 'MERIDIAN AERO SERVICES'],
    [-5298, 176, 0.86, 45, 'HANGAR 2'],
    [-5096, 168, 0.4, 25, 'HANGAR 3'],
    [-4906, 122, 0, 27, 'PAINT SHOP'],
  ];
  for (const [i, [x, w, open, tone, name]] of HANGARS.entries())
    cluster(x, -4650, (c) => {
      const { b } = c;
      hangar(c, x, -4650, w, 88, open, tone, 160 + i, name);
      if (open > 0.5) {
        // nose first inside, its tail in the sun
        const nose = -4650 + 26;
        airliner(b, x - c.ox, 0.02, nose - 0.45 * 58.3 - c.oz, Math.PI, 1.55, 41, 0);
      }
      if (i === 0 || i === 2) {
        const X = x + (i ? 26 : -30);
        airliner(b, X - c.ox, 0.02, -4742 - 0.45 * 58.3 + 4 - c.oz, Math.PI, 1.55, [27, 0, 19][i], 0);
        c.S.push({ x: X, z: -4764, hw: 5, hd: 29, hdg: 0, y0: c.y, y1: c.y + 10 });
        frame(c, X, -4732, 0);
        pushback(b, 60, 5);
      }
      // workshops between the hangars
      const X = x + w / 2 + (i < 2 ? 15 : 14);
      if (i < 3) {
        frame(c, X, -4640, 0);
        b.use(MAT.FACADE, 0, 170 + i, RX.TALLGRID);
        b.walls(0, 0, 18, 58, 0, 11);
        deck(b, 18, 58, 11);
        machines(site(c, 170 + i), 0, 4, 12, 40, 11, 5);
        c.S.push({ x: X, z: -4640, hw: 9, hd: 29, hdg: 0, y0: c.y, y1: c.y + 13 });
      }
      for (let k = 0; k < 7; k++) {
        const q = hash01(i, k, 412);
        frame(c, x - w * 0.42 + q * w * 0.84, -4706 - q * 18, q * 6);
        if (k % 3 === 0) power(b, 28);
        else if (k % 3 === 1) dolly(b, 25, 0);
        else tug(b, 28);
      }
    });
  for (const x of [-5400, -5190, -4980, -4790]) {
    cluster(x, -4700, (c) => floodMast(c, x, -4702, 26, 0));
  }
  // ---------------------------------------------------------------- fire stations
  cluster(-4500, -4744, (c) => fire(c, -4500, -4742, -1, 21));
  cluster(-3995, -7318, (c) => fire(c, -3995, -7318, 1, 23));
  // ---------------------------------------------------------------- business aviation
  cluster(-3845, -4700, (c) => {
    const { b } = c;
    // lounge under a wing-like roof
    const w = 86,
      d = 30;
    frame(c, -3845, -4692, 0);
    band(b, [[-w / 2, -d / 2], [w / 2, -d / 2]], 0, 6.4, { rx: RX.LOBBY, col: 60, seed: 181 }); // prettier-ignore
    b.use(MAT.CONCRETE, 49, 181);
    b.box(0, 1, w, d - 2, 0, 6.4);
    for (const up of [true, false]) {
      if (up) b.use(MAT.METAL, 0, 182);
      else b.use(MAT.SLAB, 5, 182, 26);
      sheet(
        b,
        16,
        4,
        (u, v) => {
          const x = mix(-w / 2 - 6, w / 2 + 6, up ? u : 1 - u),
            z = mix(d / 2 + 2, -d / 2 - 9, v);
          return [x, 7 + 1.6 * Math.cos((x / w) * 2.4 * Math.PI) + v * 1.6 + (up ? 0.5 : 0), z];
        },
        (u, v) => [u * 98 + 1, v * 44 + 1],
      );
    }
    title(b, 'MERIDIAN PRIVATE AVIATION', 0, 5.2, -d / 2 - 0.1, -1, 1, 0, 170);
    c.S.push({ x: -3845, z: -4692, hw: w / 2, hd: d / 2, hdg: 0, y0: c.y, y1: c.y + 10 });
    for (const [i, X] of [-4240, -4170, -4100, -4030, -3660, -3590, -3520, -3450].entries()) {
      frame(c, X, -4694, 0);
      const h = 11;
      b.use(MAT.METAL, i % 3 ? 0 : 1, 184);
      b.walls(0, 0, 58, 44, 0, h);
      b.use(MAT.METAL, [31, 0, 61][i % 3], 185);
      for (const s of [-1, 1])
        b.quad(
          s < 0 ? [-30, h + 0.1, -23] : [0, h + 3, -23],
          s < 0 ? [-30, h + 0.1, 23] : [0, h + 3, 23],
          s < 0 ? [0, h + 3, 23] : [30, h + 0.1, 23],
          s < 0 ? [0, h + 3, -23] : [30, h + 0.1, -23],
          1,
          1,
        );
      b.use(MAT.METAL, 0, 185);
      for (const f of [-1, 1])
        b.quad([f * -29, h, f * 22], [f * 29, h, f * 22], [0, h + 2.9, f * 22], [0, h + 2.9, f * 22]);
      b.use(MAT.CONTAINER, [25, 61, 29][i % 3], 185);
      b.quad([24, 0, -22.1], [-24, 0, -22.1], [-24, 8.4, -22.1], [24, 8.4, -22.1]);
      b.use(MAT.GLASS, 23, 185, 40);
      b.quad([23, 5.6, -22.16], [-23, 5.6, -22.16], [-23, 7.4, -22.16], [23, 7.4, -22.16]);
      c.S.push({ x: X, z: -4694, hw: 29, hd: 22, hdg: 0, y0: c.y, y1: c.y + h + 3 });
    }
    // jets side by side, at an angle
    const TONE = [25, 7, 24, 48, 0, 52, 45, 7, 25, 31];
    for (let i = 0; i < 26; i++) {
      const q = hash01(i, 3, 88);
      if (q > 0.66) continue;
      const x = -4262 + i * 33,
        L = 15 + q * 14;
      frame(c, x, -4772 + (i % 2) * 2, (35 + 180) * DEG);
      jet(b, L, TONE[(i * 7) % 10]);
      c.S.push({ x, z: -4772, hw: 2.5, hd: L * 0.45, hdg: 35 * DEG, y0: c.y, y1: c.y + 4 });
    }
    for (const [x, k] of [
      [-4010, 0],
      [-3700, 1],
      [-3560, 2],
    ]) {
      frame(c, x, -4742, 90 * DEG);
      if (k === 1) dispenser(b, 24);
      else tug(b, 28);
    }
    floodMast(c, -4060, -4712, 20, 0);
    floodMast(c, -3630, -4712, 20, 0);
  });
  // ---------------------------------------------------------------- freight
  const FREIGHT: [z: number, len: number, col: number, tone: number, name: string][] = [
    [-6440, 292, 0, 45, 'MERIDIAN CARGO'],
    [-6112, 292, 1, 27, 'TROPIC FREIGHT'],
    [-5784, 292, 0, 25, 'ATLANTIC EXPRESS'],
    [-5456, 292, 46, 24, 'SUNPORT LOGISTICS'],
  ];
  for (const [i, [z, len, col, tone, name]] of FREIGHT.entries())
    cluster(-5640, z, (c) => {
      const { b } = c;
      shed(c, -5660, z, 90 * DEG, len, 92, 15, {
        name,
        col,
        tone,
        doors: 15,
        docks: 7,
        cells: i % 2 === 0,
        seed: 190 + i,
      });
      for (const s of [-1, 1]) {
        // freighters have no windows
        const Z = z + s * 78,
          q = hash01(i, s + 5, 77);
        // nose to the west, 24 m from the sheds
        g.line([-5588 + 5, Z], [-5362, Z], 0.24, INK.yellow);
        g.line([-5588 + 5, Z - 1.6], [-5588 + 5, Z + 1.6], 0.3, INK.yellow);
        for (const k of [-1, 1]) g.path([[-5520, Z + k * 33], [-5578, Z + k * 33], [-5590, Z + k * 26]], 0.18, INK.red); // prettier-ignore
        if (q > 0.72) continue;
        const k = q < 0.3 ? 1.75 : 1.55;
        airliner(
          b,
          -5586 + 0.45 * 37.6 * k - c.ox,
          0.02,
          Z - c.oz,
          270 * DEG,
          k,
          [27, 0, 25, 24, 7, 45][Math.floor(q * 8) % 6],
          1,
        );
        c.S.push({ x: -5558, z: Z, hw: 5, hd: 30, hdg: 90 * DEG, y0: c.y, y1: c.y + 10 });
        frame(c, -5571, Z - 10, 180 * DEG);
        loader(b, 0, 4.9);
        for (let j = 0; j < 5; j++) {
          frame(c, -5566 + j * 4.4, Z - 24 - (j % 2) * 3, 90 * DEG);
          dolly(b, tone, 1 + ((i + j) % 4));
        }
      }
      // containers and pallets in rows in front of the doors
      for (let j = 0; j < 46; j++) {
        const q = hash01(j, i, 93);
        if (q > 0.6) continue;
        const Z = z - len / 2 + 8 + (j % 23) * 12.2;
        if (Math.abs(Math.abs(Z - z) - 78) < 16) continue;
        frame(c, -5605 + Math.floor(j / 23) * 5, Z, 90 * DEG);
        dolly(b, tone, 1 + Math.floor(q * 6.6));
      }
      floodMast(c, -5618, z + len / 2 + 13, 28, 90 * DEG);
    });
  // ---------------------------------------------------------------- stores on both sides of a street
  const STORES: [x: number, z: number, w: number, d: number, h: number, tone: number, face: number, name?: string][] = [
    [-5894, -6340, 200, 150, 13, 25, 270, 'DISTRIBUTION ONE'],
    [-5894, -6112, 200, 150, 13, 26, 270, 'COLD CHAIN'],
    [-5894, -5820, 200, 150, 13, 27, 270, 'BONDED STORE'],
    [-5894, -5572, 200, 150, 12, 24, 270, 'MAIL CENTRE'],
    [-6230, -6200, 340, 180, 14, 45, 180, 'MERIDIAN LOGISTICS PARK'],
    [-6240, -5760, 300, 170, 14, 25, 0, 'GATEWAY FULFILMENT'],
  ];
  for (const [i, [x, z, w, d, h, tone, face, name]] of STORES.entries())
    cluster(x, z, (c) => {
      shed(c, x, z, face * DEG, w, d, h, {
        name,
        col: [0, 1, 6, 0, 60, 0][i],
        tone,
        doors: 24,
        docks: 9,
        cells: i !== 1,
        seed: 210 + i,
      });
    });
  // ---------------------------------------------------------------- fuel, power and cooling
  cluster(-6330, -5400, (c) => {
    const { b } = c;
    frame(c, 0, 0, 0);
    b.frame(-c.ox, 0, -c.oz, 0);
    for (let i = 0; i < 8; i++) {
      const x = -6500 + (i % 4) * 44,
        z = i < 4 ? -5424 : -5376;
      tank(b, x, z, 15.5, 11, i);
      c.S.push({ x, z, hw: 13.5, hd: 13.5, hdg: 0, y0: c.y, y1: c.y + 13 });
      c.L.add(x, c.y + 13.6, z, LC.red, 60);
    }
    // the wall that would hold the fuel back, pipes, pumps and loading bays
    b.use(MAT.CONCRETE, 42, 230);
    b.flat(-6524, -5448, -6344, -5352, 0.05);
    for (const [x, z, w, d] of [
      [-6434, -5448, 181, 0.5],
      [-6434, -5352, 181, 0.5],
      [-6524, -5400, 0.5, 96],
      [-6344, -5400, 0.5, 96],
    ])
      b.box(x, z, w, d, 0, 1.6);
    b.use(MAT.STEEL, 31, 230);
    for (let i = 0; i < 4; i++)
      b.beam([-6516, 0.7 + (i % 2) * 0.5, -5402 + i * 1.3], [-6318, 0.7 + (i % 2) * 0.5, -5402 + i * 1.3], 0.42);
    b.use(MAT.CONCRETE, 43, 230);
    b.box(-6306, -5400, 24, 34, 0, 5);
    machines(site(c, 231), -6306, -5400, 18, 26, 5, 3);
    for (let i = 0; i < 4; i++) {
      const x = -6270 + i * 13;
      b.use(MAT.STEEL, 0, 232);
      b.box(x, -5400, 9.5, 22, 5.4, 5.9, true, true);
      for (const s of [-1, 1]) b.beam([x, 0, -5400 + s * 8], [x, 5.4, -5400 + s * 8], 0.5);
      if (i % 2 === 0) vehicle(b, 'fuel', x - 0.2 - c.ox + c.ox - c.ox, 0.02, -5401 - c.oz, 0, 0, i);
      b.frame(-c.ox, 0, -c.oz, 0);
    }
    c.M.push(-6250, -5400, 8, 0.14, -6434, -5400, 16, 0.2);
  });
  cluster(-6030, -5360, (c) => {
    const { b } = c;
    frame(c, -6030, -5362, 0);
    b.use(MAT.FACADE, 61, 240, RX.LOUVRE);
    b.walls(0, 0, 84, 40, 0, 12);
    deck(b, 84, 40, 12, 1, 2);
    for (let i = 0; i < 6; i++) {
      b.use(MAT.METAL, 61, 241);
      b.box(-32 + i * 12.4, -8, 10, 11, 12, 16.2);
      b.use(MAT.STEEL, 7, 241);
      b.cyl(-32 + i * 12.4, -8, 4.1, 3.7, 16.2, 17.4, 16, false);
      b.cyl(-32 + i * 12.4, -8, 3.6, 3.6, 16.25, 16.4, 16);
    }
    machines(site(c, 242), 0, 11, 70, 12, 12, 8);
    for (const x of [48, 54]) {
      b.use(MAT.STEEL, 31, 243);
      b.cyl(x, 6, 1.5, 1.3, 0, 21, 12);
      b.use(MAT.STEEL, 24, 243);
      b.cyl(x, 6, 1.42, 1.38, 17, 18.6, 12, false);
    }
    // yard with transformers
    for (let i = 0; i < 3; i++) {
      b.use(MAT.METAL, 29, 244);
      b.box(-60 + i * 8, 34, 4.6, 3.4, 0.4, 4.2);
      b.use(MAT.CONCRETE, 1, 244);
      b.box(-56 + i * 8, 34, 0.4, 7, 0, 5.6);
      b.use(MAT.CONCRETE, 53, 244);
      for (const k of [-1, 0, 1]) b.cyl(-60 + i * 8 + k * 1.3, 34, 0.2, 0.12, 4.2, 5.8, 6);
    }
    c.S.push({ x: -6030, z: -5362, hw: 42, hd: 20, hdg: 0, y0: c.y, y1: c.y + 18 });
  });
  // ---------------------------------------------------------------- radar, landing system, lines
  cluster(-6090, -4668, (c) => {
    const { b } = c;
    b.frame(-c.ox, 0, -c.oz, 0);
    b.use(MAT.STEEL, 27, 250);
    lattice(b, [-6040, 0, -4660], [-6040, 13, -4660], 5, 4, 4, 0.2);
    b.use(MAT.STEEL, 0, 250);
    b.box(-6040, -4660, 6, 6, 13, 13.4, true, true);
    b.use(MAT.CONCRETE, 1, 250);
    b.box(-6052, -4658, 9, 7, 0, 3.4);
    // the dish of the surveillance radar
    b.use(MAT.STEEL, 31, 251);
    b.cyl(-6040, -4660, 0.7, 0.5, 13.4, 15.2, 10);
    for (const f of [1, -1])
      sheet(
        b,
        10,
        4,
        (u, v) => {
          const x = (f > 0 ? u : 1 - u) * 2 - 1,
            y = v * 2 - 1;
          return [-6040 + x * 5.2, 16.8 + y * 1.9, -4660 + 1.6 * (x * x + 0.3 * y * y) + f * 0.04];
        },
        (u, v) => [u * 10, v * 4],
      );
    c.L.add(-6040, c.y + 19.2, -4660, LC.red, 300, { mode: LM.RED_BLINK });
    c.S.push({ x: -6040, z: -4660, hw: 5, hd: 3, hdg: 0, y0: c.y, y1: c.y + 19 });
    // weather radar under its white ball
    b.use(MAT.CONCRETE, 0, 252);
    b.cyl(-6150, -4664, 3.4, 2.8, 0, 8.5, 14);
    sheet(
      b,
      18,
      11,
      (u, v) => {
        const a = -u * 2 * Math.PI,
          e = mix(-1.1, 1.56, v);
        return [-6150 + Math.sin(a) * 5 * Math.cos(e), 12.8 + 5 * Math.sin(e), -4664 - Math.cos(a) * 5 * Math.cos(e)];
      },
      (u, v) => [u * 30, v * 13],
    );
    c.S.push({ x: -6150, z: -4664, hw: 5, hd: 5, hdg: 0, y0: c.y, y1: c.y + 18 });
  });
  // aerials: a row across the far end of each runway, and a mast beside each touchdown zone
  for (const r of HUB_FIELD.runways) {
    const x = r.x * 1000,
      z = r.z * 1000;
    for (const k of [-1, 1]) {
      const X = x + k * (r.len / 2 + 255);
      cluster(X, z, (c) => {
        const { b } = c;
        b.frame(-c.ox, 0, -c.oz, 0);
        for (let i = -7; i <= 7; i++) {
          b.use(MAT.STEEL, i % 2 ? 0 : 27, 260);
          rail(b, [X, 0, z + i * 2.6], [X, 2.4, z + i * 2.6], 0.12);
          b.beam([X - 1.5, 2.4, z + i * 2.6], [X + 1.5, 2.4, z + i * 2.6], 0.12);
          for (const o of [-1.2, -0.4, 0.4, 1.2])
            rail(b, [X + o, 2.4, z + i * 2.6 - 0.75], [X + o, 2.4, z + i * 2.6 + 0.75], 0.06);
        }
        b.use(MAT.CONCRETE, 27, 260);
        b.box(X, z + 34, 3.4, 5, 0, 2.6);
        c.L.add(X, c.y + 2.9, z + 34, LC.red, 40);
      });
      const t = x - k * (r.len / 2 - 310),
        // beside the middle runway there is a taxiway on either side: its masts stand between them and the runway
        s = z + (r.id === 'c' ? 95 : r.id === 'n' ? -122 : 122);
      cluster(t, s, (c) => {
        const { b } = c;
        b.frame(-c.ox, 0, -c.oz, 0);
        b.use(MAT.STEEL, 27, 261);
        lattice(b, [t, 0, s], [t, 14, s], 1.1, 0.8, 7, 0.09);
        b.use(MAT.STEEL, 0, 261);
        for (const y of [4.6, 9.2, 13.6]) b.box(t - k * 0.8, s, 0.5, 3.4, y - 0.35, y + 0.35, true, true);
        b.use(MAT.CONCRETE, 0, 261);
        b.box(t + k * 5, s, 3.6, 3, 0, 2.7);
        c.L.add(t, c.y + 14.6, s, LC.red, 120);
        c.S.push({ x: t, z: s, hw: 1, hd: 1, hdg: 0, y0: c.y, y1: c.y + 14.5 });
      });
    }
  }
  // edges and middle lines on the roads between the stores and in the yards
  const road = (a: V, e: V, w: number) => {
    const l = Math.hypot(e[0] - a[0], e[1] - a[1]),
      nx = ((a[1] - e[1]) / l) * (w / 2),
      nz = ((e[0] - a[0]) / l) * (w / 2);
    for (const s of [-1, 1]) g.line([a[0] + nx * s, a[1] + nz * s], [e[0] + nx * s, e[1] + nz * s], 0.14, INK.white);
    g.line(a, e, 0.14, INK.yellow, 90);
  };
  road([-5800, -5960], [-6586, -5960], 14);
  road([-6010, -6458], [-6010, -5442], 14);
  road([-5784, -6588], [-5784, -5312], 12);
  decals.push(...g.done());
  // cars of those who work here
  cluster(-6010, -5950, (c) => {
    for (let i = 0; i < 150; i++) {
      const q = hash01(i, 1, 641);
      if (q > 0.7) continue;
      const s = i % 2 ? 1 : -1;
      frame(c, -6540 + Math.floor(i / 2) * 7.4, -5960 + s * 9.6, s > 0 ? 0 : Math.PI);
      if (Math.abs(c.b.ox + c.ox + 6010) < 30) continue;
      car(c.b, q);
    }
  });
}
