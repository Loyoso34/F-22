/** Cape Halcyon Air Force Base: ramp, flight line, shelters and the hangar by the water. */
import { DEG } from '../core/math';
import { MAT, MeshBuf } from '../city/mesh';
import { disc, lattice, powerCart, wheel } from '../city/parts';
import { LC, LM } from '../render/lights';
import { FLEET, GATE, HEAVIES, LINE, SPOTS } from '../world/design';
import { block, floodMast, vehicle } from './kit';
import { support } from './support';
import { hangar, tower, shelter, plane } from './hangars';
import { heavy } from './transport';
import type { Vehicle } from '../city/parts';
import type { Ctx } from './kit';

/** Rubber wheel chock with its ridge along local x. */
export function chock(b: MeshBuf, x: number, z: number, w = 0.5, d = 0.2, h = 0.15) {
  const l = x - w / 2,
    r = x + w / 2,
    f = z + d / 2,
    k = z - d / 2;
  b.use(MAT.CONCRETE, 28, 3);
  b.quad([l, 0.02, f], [r, 0.02, f], [r, h, z], [l, h, z]);
  b.quad([r, 0.02, k], [l, 0.02, k], [l, h, z], [r, h, z]);
  b.quad([r, 0.02, f], [r, 0.02, k], [r, h, z], [r, h, z]);
  b.quad([l, 0.02, k], [l, 0.02, f], [l, h, z], [l, h, z]);
}

/** Wheeled flight-line fire extinguisher. */
export function fireBottle(b: MeshBuf) {
  b.use(MAT.GLOSS, 24, 5);
  b.cyl(0, 0, 0.27, 0.27, 0.34, 1.12, 18);
  b.cyl(0, 0, 0.27, 0.1, 1.12, 1.27, 18);
  b.cyl(0, 0, 0.18, 0.27, 0.27, 0.34, 18, false);
  b.use(MAT.STEEL, 31, 5);
  b.cyl(0, 0, 0.05, 0.05, 1.27, 1.4, 8);
  b.box(0, 0.02, 0.22, 0.1, 1.34, 1.4, true, true);
  b.use(MAT.STEEL, 30, 5);
  for (const s of [-1, 1]) {
    b.beam([s * 0.29, 0.22, 0.1], [s * 0.29, 1.22, 0.4], 0.035);
    b.beam([s * 0.29, 0.22, 0.1], [s * 0.29, 0.06, -0.42], 0.035);
    b.use(MAT.CONCRETE, 30, 5);
    wheel(b, s * 0.36, 0.22, 0.1, 0.2, 0.09, 16);
    b.use(MAT.STEEL, 31, 5);
    disc(b, s * 0.422, 0.22, 0.1, 0.1, s, 10);
    b.use(MAT.STEEL, 30, 5);
  }
  b.beam([-0.29, 1.22, 0.4], [0.29, 1.22, 0.4], 0.035);
  b.beam([-0.29, 0.06, -0.42], [0.29, 0.06, -0.42], 0.035);
  b.use(MAT.CONCRETE, 30, 5);
  for (let i = 0; i < 12; i++) {
    const A = (k: number) => {
      const t = (k / 12) * 2 * Math.PI;
      return [Math.cos(t) * 0.17, 0.78 + Math.sin(t) * 0.17, -0.31];
    };
    b.beam(A(i), A(i + 1), 0.045);
  }
}

// ---------------------------------------------------------------- Cape Halcyon Air Force Base
type Cluster = (x: number, z: number, f: (c: Ctx) => void) => void;
export function base(cl: Cluster) {
  // bay-side ramp with two sheltered hangars: the menu scene
  cl(11300, -11900, (c) => {
    hangar(c, 11020, -12330, 0, 46, 38, 14.5, 1, 6);
    hangar(c, 11094, -12330, 0, 46, 38, 14.5, 0.35, 6);
    hangar(c, 10946, -12330, 0, 46, 38, 14.5, 0, 6);
    block(c, 11235, -12322, 0, 40, 15, 2, MAT.OFFICE, 6, 12);
    vehicle(c.b, 'fuel', 11110 - c.ox, 0.02, -12262 - c.oz, 1.2, 47, 3);
    vehicle(c.b, 'pickup', 11128 - c.ox, 0.02, -12276 - c.oz, -0.4, 0, 4);
    vehicle(c.b, 'tug', 11052 - c.ox, 0.02, -12268 - c.oz, 2.4, 28, 5);
    for (const x of [10780, 10960, 11200, 11420]) floodMast(c, x, -12308, 20, 0);
  });
  // flight line: open stands, then a row of sunshades; carts, extinguishers and chocks at every place
  cl(LINE.x + 110, LINE.z, (c) => {
    const { b } = c,
      X = (i: number) => LINE.x + i * LINE.pitch - c.ox,
      Z = LINE.z - c.oz,
      x0 = X(LINE.shade) - LINE.pitch / 2,
      x1 = X(LINE.n - 1) + LINE.pitch / 2,
      zn = Z - 17,
      zs = Z + 10,
      H = (z: number) => 6.9 + ((z - zn) / (zs - zn)) * 1.5;
    b.frame(0, 0, 0, 0);
    // roof of profiled sheet with a deep front edge, light on top and shaded below
    b.use(MAT.METAL, 2, 11);
    b.quad([x0, H(zs), zs], [x1, H(zs), zs], [x1, H(zn), zn], [x0, H(zn), zn]);
    b.ao = 0.42;
    b.use(MAT.METAL, 1, 11);
    b.quad([x0, H(zn) - 0.16, zn], [x1, H(zn) - 0.16, zn], [x1, H(zs) - 0.16, zs], [x0, H(zs) - 0.16, zs]);
    b.ao = 1;
    b.use(MAT.FLAT, 2, 4);
    for (const [z, h] of [
      [zs, 0.75],
      [zn, 0.5],
    ])
      b.box((x0 + x1) / 2, z, x1 - x0 + 0.3, 0.22, H(z) - h, H(z) + 0.1, true, true);
    for (const x of [x0, x1]) {
      const s = x === x0 ? -1 : 1,
        p = [x + s * 0.12, H(zs) + 0.1, zs],
        q = [x + s * 0.12, H(zn) + 0.1, zn],
        r = [q[0], q[1] - 0.6, q[2]],
        t = [p[0], p[1] - 0.85, p[2]];
      if (s > 0) b.quad(t, r, q, p);
      else b.quad(r, t, p, q);
    }
    for (let i = LINE.shade; i <= LINE.n; i++) {
      const x = X(i) - LINE.pitch / 2;
      b.use(MAT.STEEL, 0, i);
      for (const z of [zn + 0.8, (zn + zs) / 2, zs - 0.8]) {
        b.beam([x, 0, z], [x, H(z) - 0.2, z], 0.32);
        b.use(MAT.CONCRETE, 1, i);
        b.box(x, z, 0.8, 0.8, 0, 0.35, true);
        b.use(MAT.STEEL, 0, i);
      }
      b.beam([x, H(zn) - 0.75, zn + 0.4], [x, H(zs) - 0.95, zs - 0.4], 0.18);
      for (let k = 0; k < 9; k++) {
        const a = zn + 0.4 + ((zs - zn - 0.8) * k) / 9,
          e = a + (zs - zn - 0.8) / 9;
        b.beam([x, H(a) - (k % 2 ? 0.8 : 0.22), a], [x, H(e) - (k % 2 ? 0.22 : 0.8), e], 0.09);
      }
      c.S.push({ x: x + c.ox, z: c.oz + (zn + zs) / 2, hw: 0.3, hd: (zs - zn) / 2, hdg: 0, y0: c.y, y1: c.y + 7 });
    }
    b.ao = 0.4;
    b.use(MAT.STEEL, 1, 5);
    for (let k = 0; k <= 6; k++) {
      const z = zn + ((zs - zn) * k) / 6;
      b.beam([x0, H(z) - 0.26, z], [x1, H(z) - 0.26, z], 0.14, 0.2);
    }
    b.ao = 1;
    b.use(MAT.LAMP, 0, 1, 70);
    for (let i = LINE.shade; i < LINE.n; i++)
      for (const z of [Z - 9, Z + 4]) b.box(X(i), z, 1.5, 0.35, H(z) - 0.5, H(z) - 0.36, true, true);
    c.S.push({
      x: (x0 + x1) / 2 + c.ox,
      z: (zn + zs) / 2 + c.oz,
      hw: (x1 - x0) / 2,
      hd: (zs - zn) / 2,
      hdg: 0,
      y0: c.y + 6.4,
      y1: c.y + 8.6,
    });
    for (let i = 0; i < LINE.n; i++) {
      const x = X(i),
        z = Z - (i >= LINE.shade ? 4 : 0),
        h = 9 + ((i * 5) % 3);
      b.frame(x + 9.4, 0, z - 3.5 + (i % 2), 0.2 * (i % 3));
      fireBottle(b);
      b.frame(0, 0, 0, 0);
      if (i !== 2)
        vehicle(
          b,
          i % 3 === 0 ? 'tug' : 'pickup',
          x - h,
          0.02,
          z - 12.5,
          i % 2 ? 1.5 : 1.8,
          i % 3 === 0 ? 28 : 0,
          i + 3,
        );
      for (const s of [-1.615, 1.615])
        for (const e of [-0.37, 0.37])
          if (i !== 2) {
            b.frame(x, 0, z, 0);
            chock(b, s, -1.27 + e);
          }
      // power cart beside the nose, its cable plugged into the belly ahead of the nose wheel; stand 2, where the player starts, is cleared for taxiing
      if (i === 2) powerCart(b, x - 10.4, 0, z + 0.5, 0.06, 47, i);
      else powerCart(b, x - 5.4, 0, z + 5.2, 1.9 + (i % 3) * 0.12, i % 2 ? 28 : 47, i, [x - 0.35, 1.31, z + 6.6]);
    }
    for (const x of [11564, 11660, 11756]) floodMast(c, x, LINE.z - 34, 18, 0);
    block(c, LINE.x + LINE.n * LINE.pitch + 26, LINE.z - 8, 0, 34, 16, 2, MAT.STUCCO, 6, 61);
  });
  // two tankers on the open ramp, with a fuel lorry and a crew car
  cl(11740, -11850, (c) => {
    for (const [x, z, h] of [
      [11690, -11868, -60],
      [11806, -11846, -60],
    ]) {
      const t = h * DEG;
      plane(c, x - c.ox, z - c.oz, t, 1.3, 29, 0, true);
      c.S.push(
        { x, z, hw: 3, hd: 24, hdg: t, y0: c.y, y1: c.y + 8 },
        { x, z, hw: 21, hd: 6, hdg: t, y0: c.y + 2.5, y1: c.y + 6 },
      );
    }
    vehicle(c.b, 'fuel', 11664 - c.ox, 0.02, -11838 - c.oz, 1.1, 47, 3);
    vehicle(c.b, 'pickup', 11742 - c.ox, 0.02, -11884 - c.oz, 2.2, 0, 8);
    vehicle(c.b, 'van', 11752 - c.ox, 0.02, -11880 - c.oz, 2.0, 0, 9);
  });
  // aircraft standing on the base are solid: fuselage, wings, tail
  cl(11600, -12100, (c) => {
    for (const p of FLEET) {
      const h = p.hdg * DEG,
        at = (aft: number, hw: number, hd: number, y0: number, y1: number) =>
          c.S.push({
            x: p.x - Math.sin(h) * aft,
            z: p.z + Math.cos(h) * aft,
            hw,
            hd,
            hdg: h,
            y0: c.y + y0,
            y1: c.y + y1,
          });
      at(-1, 1.7, 9.4, 0, 3.3);
      at(1.2, 6.6, 2.6, 1.4, 2.6);
      at(6, 3.6, 2.2, 1.4, 5);
    }
  });
  // the hangar by the water: background of the menu
  cl(10440, -11200, (c) => {
    const H = SPOTS.hangar,
      h = (H.hdg - 180) * DEG,
      x = H.x * 1000 - Math.sin(H.hdg * DEG) * 19.5,
      z = H.z * 1000 + Math.cos(H.hdg * DEG) * 19.5,
      at = (r: number, f: number): [number, number] => [
        H.x * 1000 + Math.cos(h) * r - Math.sin(h) * f - c.ox,
        H.z * 1000 + Math.sin(h) * r + Math.cos(h) * f - c.oz,
      ];
    hangar(c, x, z, h, 46, 38, 14.5, 1, 6);
    const v = (k: Vehicle, r: number, f: number, a: number, col: number, s: number) => {
      const p = at(r, f);
      vehicle(c.b, k, p[0], 0.05, p[1], h + a, col, s);
    };
    v('tug', -12, -9, 0.3, 28, 3);
    v('pickup', 15.5, -13, 2.9, 0, 4);
    v('fuel', 31, -4, 0.1, 47, 6);
    // benches, tool chests and work stands along the walls
    c.b.frame(x - c.ox, 0, z - c.oz, h);
    for (let i = 0; i < 7; i++)
      for (const s of [-1, 1]) {
        c.b.use(MAT.GLOSS, [24, 29, 24, 25, 29, 24, 31][(i + (s > 0 ? 2 : 0)) % 7], i);
        c.b.box(s * 20.8, -15 + i * 4.3, 1.0, 1.5 + (i % 3) * 0.5, 0.12, 0.95 + ((i * 5) % 3) * 0.22, true);
      }
    c.b.use(MAT.STEEL, 28, 2);
    for (const [q, w] of [
      [-9, 5],
      [7, 9],
    ]) {
      for (const e of [-1.2, 1.2])
        for (const f of [-0.9, 0.9]) c.b.beam([q + e, 0, w + f - 14], [q + e, 2.6, w + f - 14], 0.07);
      c.b.box(q, w - 14, 2.6, 2.0, 2.55, 2.65, true, true);
      for (let i = 0; i < 8; i++)
        c.b.beam(
          [q - 1.2 - (7 - i) * 0.22, 0.3 + i * 0.31, w - 14.8],
          [q - 1.2 - (7 - i) * 0.22, 0.3 + i * 0.31, w - 13.2],
          0.05,
          0.2,
        );
    }
    floodMast(c, 10600, -11075, 20, Math.PI * 0.75);
    floodMast(c, 10498, -11296, 20, -0.5);
  });
  // equipment around the parking place of the menu, in the axes of an aircraft standing there
  cl(10528, -11195, (c) => {
    const s = SPOTS.stage,
      f = (r = 0, aft = 0, t = 0) => {
        const h = s.hdg * DEG;
        c.b.frame(
          s.x * 1000 - c.ox + Math.cos(h) * r - Math.sin(h) * aft,
          0,
          s.z * 1000 - c.oz + Math.sin(h) * r + Math.cos(h) * aft,
          h + t,
        );
      };
    f();
    for (const x of [-1.615, 1.615]) {
      for (const e of [-0.37, 0.37]) chock(c.b, x, 1.27 + e);
      c.b.use(MAT.STEEL, 27, 3);
      c.b.beam([x + 0.29, 0.05, 0.9], [x + 0.29, 0.05, 1.64], 0.018);
    }
    f(19, 71, 0.9);
    fireBottle(c.b);
    f(21, 71.4, 1.4);
    fireBottle(c.b);
  });
  // flight line
  for (let i = 0; i < 6; i++)
    cl(13050 + i * 340, -13750, (c) => {
      const x = 13060 + i * 330;
      if (Math.abs(x - 13900) > 90) {
        hangar(c, x, -13790, Math.PI, 70, 58, 19, i % 3 === 0 ? 0.8 : i % 3 === 1 ? 0 : 0.45, i % 2 ? 6 : 4);
        block(c, x + 62, -13792, 0, 26, 44, 3, MAT.OFFICE, 4, 30 + i);
      }
      floodMast(c, x - 60, -13852, 26, Math.PI);
      floodMast(c, x + 100, -13852, 26, Math.PI);
      vehicle(c.b, i % 2 ? 'van' : 'fuel', x + 40 - c.ox, 0.02, -13850 - c.oz, 1.57, i % 2 ? 0 : 47, i);
    });
  apron(cl);
  gate(cl);
  cl(13900, -13620, (c) => {
    tower(c, 13900, -13620, 42, false);
    block(c, 13960, -13600, 0, 48, 18, 3, MAT.OFFICE, 4, 55);
    block(c, 13830, -13590, 0, 36, 26, 1, MAT.STUCCO, 6, 56);
    vehicle(c.b, 'fire', 13815 - c.ox, 0.02, -13560 - c.oz, Math.PI, 24, 1);
    vehicle(c.b, 'fire', 13830 - c.ox, 0.02, -13560 - c.oz, Math.PI, 24, 2);
  });
  // dispersed hardened shelters beside the parallel taxiway
  for (let k = 0; k < 2; k++)
    cl(15150 + k * 420, -13950, (c) => {
      for (let i = 0; i < 4; i++)
        shelter(c, 14990 + k * 420 + i * 92, -13990 + (i % 2) * 24, Math.PI + (i % 2 ? 0.25 : -0.18));
    });
  support(cl);
  cl(16000, -13700, (c) => {
    const { b } = c;
    b.frame(16050 - c.ox, 0, -13650 - c.oz);
    lattice(b, [0, 0, 0], [0, 18, 0], 8, 6, 5, 0.3);
    b.use(MAT.GLOSS, 0, 1);
    const N = 8,
      M = 16,
      P = (i: number, j: number) => {
        const p = (i / N) * Math.PI,
          t = (j / M) * 2 * Math.PI,
          r = 7;
        return [Math.sin(p) * Math.cos(t) * r, 24.6 + Math.cos(p) * r, Math.sin(p) * Math.sin(t) * r];
      };
    for (let i = 0; i < N; i++) for (let j = 0; j < M; j++) b.quad(P(i + 1, j + 1), P(i + 1, j), P(i, j), P(i, j + 1));
    c.L.add(16050, c.y + 32, -13650, LC.red, 40, { mode: LM.RED_BLINK });
  });
}

/** Transports and tankers in a row on the main apron, noses to the taxi lane, and the machines that serve them. */
function apron(cl: Cluster) {
  const row = [...HEAVIES.transports.map((x) => [x, 1]), ...HEAVIES.tankers.map((x) => [x, 0])].sort(
    (a, b) => a[0] - b[0],
  );
  for (let g = 0; g < row.length; g += 3) {
    const part = row.slice(g, g + 3);
    cl(Math.round((part[0][0] + part[part.length - 1][0]) / 2), HEAVIES.stop + 20, (c) => {
      const { b } = c;
      part.forEach(([x, cargo], k) => {
        const n = g + k,
          z = HEAVIES.stop + (cargo ? 18.4 : 16.9),
          X = x - c.ox,
          Z = z - c.oz;
        if (cargo) heavy(c, x, z, 0);
        else {
          plane(c, X, Z, 0, 1.3, 29, 0, true);
          c.S.push(
            { x, z, hw: 3, hd: 24, hdg: 0, y0: c.y, y1: c.y + 8 },
            { x, z: z - 1, hw: 21, hd: 6, hdg: 0, y0: c.y + 2.5, y1: c.y + 6 },
          );
        }
        b.frame(X + 5.6, 0, Z - 21, 0.3 * (n % 3));
        fireBottle(b);
        powerCart(b, X - 6.2, 0, Z - 17, 1.5 + 0.2 * (n % 3), n % 2 ? 28 : 47, n);
        if (n % 3 !== 1) vehicle(b, 'tug', X + (n % 2 ? 0.4 : -9), 0.02, Z - 31, n % 2 ? Math.PI : 0.9, 28, n);
        if (n % 3 === 0) vehicle(b, 'fuel', X + 13, 0.02, Z + 15, 0.15, 47, n + 3);
        if (n % 4 === 1) vehicle(b, 'van', X - 12, 0.02, Z - 25, 2.2, 0, n);
        if (cargo && n % 2 === 0) {
          // pallets under nets behind the ramp, a lorry that brought them
          for (let i = 0; i < 6; i++) {
            const px = X - 7 + (i % 3) * 3.3,
              pz = Z + 41 + Math.floor(i / 3) * 3.4,
              h = 1.2 + ((i * 7 + n) % 4) * 0.22;
            b.frame(px, 0, pz, 0.03 * ((i % 3) - 1));
            b.use(MAT.WOOD, 36, i);
            b.box(0, 0, 2.74, 2.24, 0, 0.14, true);
            b.use(MAT.CONTAINER, [47, 5, 27, 29][(i + n) % 4], i);
            b.box(0, 0, 2.5, 2.0, 0.14, h, true);
          }
          vehicle(b, 'truck', X + 6, 0.02, Z + 44, -0.35, 47, n);
        } else if (!cargo) stairs(b, X - 3.1, Z - 15.2, 3.9);
      });
    });
  }
  for (const x of [13310, 13460, 13820, 14290, 14465]) cl(x, -14096, (c) => floodMast(c, x, -14096, 28, Math.PI));
}

/** Boarding stairs on wheels, their top step at the origin, leading down towards local -x. */
function stairs(b: MeshBuf, x: number, z: number, h: number) {
  const n = Math.round(h / 0.24),
    run = 0.27;
  b.frame(x, 0, z, 0);
  b.use(MAT.STEEL, 0, 3);
  b.box(-0.7, 0, 1.4, 1.5, h - 0.12, h, true, true);
  for (let i = 0; i < n; i++)
    b.box(-1.4 - (i + 0.5) * run, 0, run + 0.03, 1.2, h - (i + 1.4) * (h / n), h - (i + 1) * (h / n), true, true);
  for (const s of [-0.66, 0.66]) {
    const e = [-1.4 - n * run, 0.2, s];
    b.beam([-1.4, h - 0.1, s], e, 0.08, 0.26);
    b.beam([-1.4, h + 0.95, s], [e[0], 1.15, s], 0.05);
    b.beam([0, h + 0.95, s], [-1.4, h + 0.95, s], 0.05);
    for (let i = 0; i <= 5; i++) {
      const t = i / 5,
        px = -1.4 + (e[0] + 1.4) * t,
        py = h - 0.1 + (0.2 - h + 0.1) * t;
      b.beam([px, py, s], [px, py + 1.02, s], 0.05);
    }
    for (const px of [-0.2, -2.2]) b.beam([px, 0.3, s], [px, h - (px < -1 ? 0.9 : 0.1), s], 0.09);
  }
  b.use(MAT.STEEL, 7, 3);
  for (const px of [-0.2, -4.4]) for (const s of [-0.8, 0.8]) b.box(px, s, 0.6, 0.2, 0, 0.6, true);
}

/** Main gate where the highway ends: a roof over the lanes, booths on islands, barrier arms, the visitors' office. */
function gate(cl: Cluster) {
  const x = GATE.x * 1000 + 17,
    z = GATE.z * 1000;
  cl(x, z, (c) => {
    const { b } = c,
      y = 5.3;
    // local x runs south across the lanes, local z west against the traffic coming in
    b.frame(x - c.ox, 0, z - c.oz, Math.PI / 2);
    b.use(MAT.METAL, 0, 7);
    b.box(0, 0, 32, 10, y, y + 0.2, false, true);
    b.use(MAT.GLOSS, 0, 7);
    b.walls(0, 0, 32.2, 10.2, y - 0.1, y + 1.0);
    b.use(MAT.GLOSS, 25, 7);
    b.walls(0, 0, 32.3, 10.3, y + 0.14, y + 0.42);
    b.use(MAT.FLAT, 1, 7);
    b.flat(-16, -5, 16, 5, y + 0.9);
    b.use(MAT.LAMP, 0, 1, 80);
    for (const u of [-10.5, -4.8, 4.8, 10.5]) b.box(u, 0, 0.5, 5, y - 0.12, y - 0.02, false, true);
    for (const u of [-14.6, -8, 0, 8, 14.6]) {
      b.use(MAT.STEEL, 0, 7);
      for (const v of [-3.8, 3.8]) b.box(u, v, 0.36, 0.36, 0, y, false);
      if (Math.abs(u) > 14) continue;
      b.use(MAT.CONCRETE, 1, 7);
      b.box(u, 0, 2.2, 13, 0, 0.18, true);
      b.use(MAT.GLASS, 23, 7, 110);
      b.box(u, 0, 1.5, 3, 1.15, 2.45, false);
      b.use(MAT.FLAT, 0, 7);
      b.box(u, 0, 1.6, 3.1, 0.18, 1.15, false);
      b.box(u, 0, 1.9, 3.5, 2.45, 2.65, true, true);
      // yellow bollards in front of the booth
      b.use(MAT.GLOSS, 28, 7);
      for (const v of [-5.9, 5.9]) b.cyl(u, v, 0.14, 0.14, 0.18, 1.2, 8);
    }
    b.use(MAT.GLOSS, 24, 7);
    for (const [u, w] of [
      [-13.6, 4.4],
      [-6.8, 5.6],
      [1.2, 5.6],
      [9.2, 4.4],
    ])
      b.beam([u, 1.0, -4.6], [u + w, 1.0, -4.6], 0.1);
    c.M.push(x, z, 6, 0.5);
    c.L.add(x - 6, c.y + y - 0.2, z, LC.white, 500);
    c.S.push({ x, z, hw: 16, hd: 5, hdg: Math.PI / 2, y0: c.y + y - 0.2, y1: c.y + y + 1 });
    for (const u of [-8, 0, 8]) c.S.push({ x, z: z + u, hw: 1, hd: 1.8, hdg: Math.PI / 2, y0: c.y, y1: c.y + 2.7 });
    block(c, x + 30, z + 30, 0, 24, 12, 1, MAT.STUCCO, 6, 73);
    block(c, x + 26, z - 27, 0, 10, 7, 1, MAT.OFFICE, 6, 74);
    vehicle(b, 'pickup', x + 24 - c.ox, 0.02, z - 18 - c.oz, 1.4, 0, 5);
    vehicle(b, 'suv', x + 34 - c.ox, 0.02, z + 19 - c.oz, 1.6, 7, 6);
    floodMast(c, x + 6, z + 21, 14, Math.PI * 0.75);
    floodMast(c, x + 6, z - 21, 14, Math.PI * 0.25);
  });
}
