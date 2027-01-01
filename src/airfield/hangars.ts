/** Hangars, control towers, hardened shelters and parked transport aircraft. */
import { MAT } from '../city/mesh';
import { airliner } from '../city/parts';
import { LC, LM } from '../render/lights';
import type { Ctx } from './kit';

/** Aircraft hangar with an arched roof, sliding doors (0 closed .. 1 open), steel frames and lit interior. Doors face local +z. */
export function hangar(
  c: Ctx,
  x: number,
  z: number,
  hdg: number,
  w: number,
  d: number,
  h: number,
  open: number,
  col = 1,
) {
  const { b } = c;
  b.frame(x - c.ox, 0, z - c.oz, hdg);
  const hw = w / 2,
    hd = d / 2,
    rise = h * 0.32,
    eave = h - rise,
    N = 10,
    arc = (i: number) => {
      const t = (i / N) * 2 - 1;
      return [t * hw, eave + rise * (1 - t * t)];
    };
  b.use(MAT.CONCRETE, 2, 7);
  for (const s of [-1, 1]) b.box(s * (hw - 0.15), 0, 0.5, d, 0, 1.2, true);
  const lit = open > 0.2 ? 200 : 0,
    dark = (e: number, c2 = col, m: number = MAT.METAL) => {
      b.ao = 0.2;
      b.use(m, c2, 21, e);
    };
  b.use(MAT.METAL, col, 21); // side walls, inside and out
  for (const s of [-1, 1]) {
    const o = [s * hw, 0],
      i = s * (hw - 0.3);
    if (s > 0) {
      b.quad([o[0], 1.2, hd], [o[0], 1.2, -hd], [o[0], eave, -hd], [o[0], eave, hd]);
      dark(lit);
      b.quad([i, 1.2, -hd], [i, 1.2, hd], [i, eave, hd], [i, eave, -hd]);
    } else {
      b.quad([o[0], 1.2, -hd], [o[0], 1.2, hd], [o[0], eave, hd], [o[0], eave, -hd]);
      dark(lit);
      b.quad([i, 1.2, hd], [i, 1.2, -hd], [i, eave, -hd], [i, eave, hd]);
    }
    b.ao = 1;
    b.use(MAT.METAL, col, 21);
  }
  for (let i = 0; i < N; i++) {
    const p = arc(i),
      q = arc(i + 1);
    b.use(MAT.METAL, 2, 5);
    b.quad([p[0], p[1], hd + 0.6], [q[0], q[1], hd + 0.6], [q[0], q[1], -hd - 0.4], [p[0], p[1], -hd - 0.4]);
    dark(lit * 0.7, 0);
    b.quad([q[0], q[1] - 0.35, hd], [p[0], p[1] - 0.35, hd], [p[0], p[1] - 0.35, -hd], [q[0], q[1] - 0.35, -hd]);
    b.ao = 1; // gable ends
    b.use(MAT.METAL, col, 21);
    b.quad([q[0], 0, -hd], [p[0], 0, -hd], [p[0], p[1], -hd], [q[0], q[1], -hd]);
    dark(lit);
    b.quad([p[0], 0, -hd + 0.3], [q[0], 0, -hd + 0.3], [q[0], q[1], -hd + 0.3], [p[0], p[1], -hd + 0.3]);
    b.ao = 1;
    b.use(MAT.METAL, col, 21);
    const lintel = eave * 0.94;
    b.quad([p[0], lintel, hd], [q[0], lintel, hd], [q[0], q[1], hd], [p[0], p[1], hd]);
  }
  // sliding door leaves parked at both sides
  const leaves = 6,
    lw = w / leaves;
  for (let i = 0; i < leaves; i++) {
    const side = i < leaves / 2 ? -1 : 1,
      k = i < leaves / 2 ? i : leaves - 1 - i,
      home = side * (hw - lw * (k + 0.5)),
      parked = side * (hw - lw * 0.5 - k * lw * 0.06),
      px = home + (parked - home) * open;
    b.use(MAT.METAL, 0, 40 + i);
    b.box(px, hd + 0.35 + (k % 3) * 0.32, lw * 0.99, 0.26, 0.1, eave * 0.95, true);
    b.use(MAT.GLASS, 23, 3, 40);
    b.quad(
      [px - lw * 0.36, eave * 0.7, hd + 0.53 + (k % 3) * 0.32],
      [px + lw * 0.36, eave * 0.7, hd + 0.53 + (k % 3) * 0.32],
      [px + lw * 0.36, eave * 0.86, hd + 0.53 + (k % 3) * 0.32],
      [px - lw * 0.36, eave * 0.86, hd + 0.53 + (k % 3) * 0.32],
    );
  }
  dark(lit, 42, MAT.SLAB);
  b.flat(-hw + 0.3, -hd + 0.3, hw - 0.3, hd - 0.4, 0.05);
  b.ao = 1;
  b.use(MAT.SLAB, 42, 3, lit * 0.35);
  b.flat(-hw + 0.3, hd - 0.4, hw - 0.3, hd + 1.8, 0.05);
  // bowstring trusses and lamps
  const fr = Math.max(3, Math.round(d / 8));
  for (let k = 0; k <= fr; k++) {
    const zz = -hd + 0.8 + (k / fr) * (d - 1.6);
    b.ao = 0.3;
    b.use(MAT.METAL, 0, 3, lit * 0.6);
    for (let i = 0; i < N; i++) {
      const p = arc(i),
        q = arc(i + 1);
      b.beam([p[0] * 0.985, p[1] - 0.6, zz], [q[0] * 0.985, q[1] - 0.6, zz], 0.22);
      b.beam([p[0] * 0.985, eave - 0.5, zz], [(i % 2 ? q[0] : p[0]) * 0.985, (i % 2 ? q[1] : p[1]) - 0.6, zz], 0.12);
    }
    b.beam([-hw * 0.98, eave - 0.5, zz], [hw * 0.98, eave - 0.5, zz], 0.2);
    for (const s of [-1, 1]) b.beam([s * (hw - 0.5), 0, zz], [s * (hw - 0.5), eave, zz], 0.34);
    b.ao = 1;
    b.use(MAT.LAMP, 0, 1, open > 0.2 ? 90 : 0);
    for (let q = -2; q <= 2; q++)
      if (k < fr) b.box(q * w * 0.18, zz + d / fr / 2, 1.3, 0.4, eave - 0.75, eave - 0.6, true, true);
  }
  if (open > 0.3) c.M.push(x - Math.sin(hdg) * (hd + 6), z + Math.cos(hdg) * (hd + 6), 9, 0.1 * open);
  const cs = Math.cos(hdg),
    sn = Math.sin(hdg),
    solid = (lx: number, lz: number, w2: number, d2: number, y1: number, y0 = 0) =>
      c.S.push({ x: x + lx * cs - lz * sn, z: z + lx * sn + lz * cs, hw: w2, hd: d2, hdg, y0: c.y + y0, y1: c.y + y1 });
  solid(-hw + 0.4, 0, 0.6, hd, h);
  solid(hw - 0.4, 0, 0.6, hd, h);
  solid(0, -hd + 0.3, hw, 0.5, h);
  solid(0, 0, hw, hd, h, eave);
  if (open < 0.5) solid(0, hd, hw, 0.8, h);
}

export function tower(c: Ctx, x: number, z: number, h: number, civil: boolean) {
  const { b } = c;
  b.frame(x - c.ox, 0, z - c.oz, 0.3);
  const oct = (r: number) =>
    Array.from({ length: 8 }, (_, i) => {
      const t = ((i + 0.5) / 8) * 2 * Math.PI;
      return [r * Math.cos(t), r * Math.sin(t)];
    });
  b.use(MAT.CONCRETE, civil ? 0 : 6, 31);
  b.walls(0, 9, 18, 13, 0, 7);
  b.use(MAT.FLAT, 1, 3);
  b.flat(-9, 2.5, 9, 15.5, 7);
  b.use(MAT.OFFICE, civil ? 0 : 6, 31);
  b.box(0, 9.2, 17.4, 13.4, 3.4, 6.6, false);
  b.use(MAT.CONCRETE, 1, 12);
  b.prism(oct(3.9), 0, h - 7, 0, false, oct(3.4));
  b.use(MAT.CONCRETE, 0, 12);
  b.prism(oct(3.4), h - 7, h - 4.4, 0, false, oct(6.6));
  b.prism(oct(6.7), h - 4.4, h - 3.2);
  b.cap(oct(6.7), h - 3.2);
  b.use(MAT.GLASS, 19, 9, 18);
  b.prism(oct(5.4), h - 3.2, h + 0.2, 0, false, oct(6.2));
  b.use(MAT.STEEL, 0, 2);
  const A = oct(5.42),
    B = oct(6.24);
  for (let i = 0; i < 8; i++) b.beam([A[i][0], h - 3.2, A[i][1]], [B[i][0], h + 0.2, B[i][1]], 0.16);
  b.use(MAT.CONCRETE, 0, 12);
  b.prism(oct(6.9), h + 0.2, h + 0.9);
  b.cap(oct(6.9), h + 0.9);
  b.cap(oct(6.9), h + 0.2, false);
  b.use(MAT.STEEL, 0, 2);
  for (let i = 0; i < 8; i++) {
    const p = oct(6.5),
      q = p[(i + 1) % 8];
    b.beam([p[i][0], h - 2.2, p[i][1]], [q[0], h - 2.2, q[1]], 0.06);
    b.beam([p[i][0], h - 3.2, p[i][1]], [p[i][0], h - 2.2, p[i][1]], 0.06);
  }
  b.cyl(0, 0, 0.12, 0.05, h + 0.9, h + 8, 6);
  b.cyl(2, 1, 0.9, 0.7, h + 0.9, h + 2.6, 10);
  b.use(MAT.GLOSS, 0, 2);
  b.beam([-1.8, h + 2.2, -1.2], [1.8, h + 2.2, -1.2], 0.35, 1.1);
  c.L.add(x, c.y + h + 8.1, z, LC.red, 60, { mode: LM.RED_BLINK });
  // aerodrome beacon: turning lamps, white and green; two white flashes in quick succession mark a military field
  for (const [col, phase] of [[LC.white, 0], ...(civil ? [] : [[LC.white, 0.05]]), [LC.green, 0.5]] as const)
    c.L.add(x, c.y + h + 3, z, col as typeof LC.white, 120000, {
      mode: LM.SWEEP,
      phase: phase as number,
      elev: civil ? 5 : 6,
      beam: 0.08,
    });
  c.S.push(
    { x, z, hw: 4, hd: 4, hdg: 0.3, y0: c.y, y1: c.y + h + 1 },
    { x: x - 2.7, z: z + 8.6, hw: 9, hd: 7, hdg: 0.3, y0: c.y, y1: c.y + 7 },
  );
}

/** Hardened aircraft shelter: earth-toned concrete arch with a recessed door. Opens towards local +z. */
export function shelter(c: Ctx, x: number, z: number, hdg: number) {
  const { b } = c;
  b.frame(x - c.ox, 0, z - c.oz, hdg);
  const N = 12,
    W = 13.5,
    H = 9,
    D = 38,
    A = (i: number, k: number) => {
      const t = Math.PI * (i / N);
      return [-Math.cos(t) * W * k, Math.sin(t) ** 0.8 * H * k];
    };
  for (let i = 0; i < N; i++) {
    const p = A(i, 1),
      q = A(i + 1, 1),
      r = A(i, 0.84),
      s = A(i + 1, 0.84);
    b.use(MAT.CONCRETE, 47, 9);
    b.quad([p[0], p[1], D / 2], [q[0], q[1], D / 2], [q[0], q[1], -D / 2], [p[0], p[1], -D / 2]);
    b.use(MAT.CONCRETE, 2, 9);
    b.quad([r[0], r[1], D / 2], [s[0], s[1], D / 2], [q[0], q[1], D / 2], [p[0], p[1], D / 2]);
    b.quad([s[0], s[1], D / 2], [r[0], r[1], D / 2], [r[0], r[1], D / 2 - 5], [s[0], s[1], D / 2 - 5]);
    b.quad([q[0], 0, -D / 2], [p[0], 0, -D / 2], [p[0], p[1], -D / 2], [q[0], q[1], -D / 2]);
  }
  b.use(MAT.METAL, 3, 9);
  for (let i = 0; i < N; i++) {
    const r = A(i, 0.84),
      s = A(i + 1, 0.84);
    b.quad([r[0], 0, D / 2 - 4.5], [s[0], 0, D / 2 - 4.5], [s[0], s[1], D / 2 - 4.5], [r[0], r[1], D / 2 - 4.5]);
  }
  b.use(MAT.CONCRETE, 2, 1);
  b.box(-W - 1.2, D / 2 - 3, 2.2, 9, 0, 4);
  b.box(W + 1.2, D / 2 - 3, 2.2, 9, 0, 4);
  c.S.push({ x, z, hw: W, hd: D / 2, hdg, y0: c.y, y1: c.y + H });
}

/** Parked airliner or tanker, near and far version at once. Position relative to the cluster. */
export function plane(
  c: Ctx,
  x: number,
  z: number,
  hdg: number,
  k: number,
  livery: number,
  lod: number,
  tanker = false,
) {
  const i = c.b.ni;
  airliner(c.b, x, 0.02, z, hdg, k, livery, lod, tanker);
  c.skip.push([i, c.b.ni]);
  airliner(c.far, x, 0.02, z, hdg, k, livery, 2, tanker);
}
