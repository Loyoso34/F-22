import type { LightList } from '../render/lights';
import { LC, LM } from '../render/lights';
import { Dice, disc } from './houses';
import { MAT, MeshBuf } from './mesh';
import { NAME, board, ellipse, lattice, palm, parapet, rectPts, rot, sunshade } from './parts';
import { hyp } from '../core/math';
import { hash01 } from '../world/noise';

type P2 = number[];
/** Collects everything a block produces: geometry, obstacles for collision, night lights. */
export interface Build {
  b: MeshBuf;
  lod: number;
  lights: LightList;
  solid(x: number, z: number, hw: number, hd: number, y0: number, y1: number): void;
  /** ground that has to stay clear of parked cars */
  keep?(x: number, z: number, hw: number, hd: number): void;
  light(x: number, y: number, z: number, kind: 'beacon' | 'flood' | 'lamp' | 'sweep', cd?: number): void;
}

const area = (p: P2[]) => {
  let x0 = 1e9,
    x1 = -1e9,
    z0 = 1e9,
    z1 = -1e9;
  for (const q of p) {
    x0 = Math.min(x0, q[0]);
    x1 = Math.max(x1, q[0]);
    z0 = Math.min(z0, q[1]);
    z1 = Math.max(z1, q[1]);
  }
  return { cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, w: x1 - x0, d: z1 - z0 };
};
export const scaleP = (p: P2[], k: number, kz = k): P2[] => {
  const a = area(p);
  return p.map(([x, z]) => [a.cx + (x - a.cx) * k, a.cz + (z - a.cz) * kz]);
};
/** Grow a convex outline by a distance, roughly. */
export const grow = (p: P2[], m: number): P2[] => {
  const a = area(p);
  return p.map(([x, z]) => {
    const l = hyp(x - a.cx, z - a.cz) || 1;
    return [x + ((x - a.cx) / l) * m * 1.25, z + ((z - a.cz) / l) * m * 1.25];
  });
};
const chamfer = (w: number, d: number, c: number): P2[] => [
  [-w / 2 + c, -d / 2],
  [w / 2 - c, -d / 2],
  [w / 2, -d / 2 + c],
  [w / 2, d / 2 - c],
  [w / 2 - c, d / 2],
  [-w / 2 + c, d / 2],
  [-w / 2, d / 2 - c],
  [-w / 2, -d / 2 + c],
];
const notch = (w: number, d: number, c: number): P2[] => [
  [-w / 2 + c, -d / 2],
  [w / 2 - c, -d / 2],
  [w / 2 - c, -d / 2 + c],
  [w / 2, -d / 2 + c],
  [w / 2, d / 2 - c],
  [w / 2 - c, d / 2 - c],
  [w / 2 - c, d / 2],
  [-w / 2 + c, d / 2],
  [-w / 2 + c, d / 2 - c],
  [-w / 2, d / 2 - c],
  [-w / 2, -d / 2 + c],
  [-w / 2 + c, -d / 2 + c],
];
/** Slab with one or two bowed long sides. */
const bow = (w: number, d: number, s: number, s2: number, n = 9): P2[] => {
  const o: P2[] = [];
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    o.push([-w / 2 + w * t, -d / 2 - s * 4 * t * (1 - t)]);
  }
  for (let i = 0; i < n; i++) {
    const t = 1 - i / (n - 1);
    o.push([-w / 2 + w * t, d / 2 + s2 * 4 * t * (1 - t)]);
  }
  return o;
};

/** Roof upstand: modelled close by, only its outer face further off. */
const rim = (b: MeshBuf, lod: number, p: P2[], y0: number, y1: number) => {
  if (lod) b.more(() => b.prism(p, y0, y1, 0));
  else parapet(b, p, y0, y1, 0.35);
};
/** Flat roof with parapet, plant and access boxes. */
export function roofTop(
  q: Build,
  pts: P2[],
  y: number,
  r: Dice,
  o: { plant?: number; helipad?: boolean; col?: number } = {},
) {
  const { b, lod } = q,
    a = area(pts),
    s = Math.floor(r.next() * 255);
  b.use(MAT.FLAT, o.col ?? r.pick([1, 2, 0, 40]), s);
  b.cap(pts, y);
  if (lod < 2) {
    b.use(MAT.CONCRETE, 1, s);
    rim(b, lod, pts, y, y + 1.1);
  }
  const pw = a.w * r.range(0.3, 0.5),
    pd = a.d * r.range(0.35, 0.55),
    ph = (o.plant ?? 1) * r.range(3, 5.5);
  b.use(MAT.METAL, r.pick([1, 2, 29]), s);
  const plant = () => b.box(a.cx + a.w * r.range(-0.1, 0.1), a.cz, pw, pd, y, y + ph);
  if (lod > 1) b.more(plant);
  else plant();
  if (lod === 0)
    b.more(() => {
      const n = 2 + r.int(5);
      for (let i = 0; i < n; i++) {
        const x = a.cx + a.w * r.range(-0.38, 0.38),
          z = a.cz + a.d * (r.chance(0.5) ? 1 : -1) * r.range(0.3, 0.38);
        b.use(MAT.METAL, r.pick([1, 31, 2]), s + i);
        b.box(x, z, r.range(1.6, 3.4), r.range(1.4, 2.6), y, y + r.range(1.1, 2.2));
      }
      if (a.w > 16 && r.chance(0.5))
        for (let i = 0; i < 2; i++) {
          b.use(MAT.STEEL, 31, s);
          b.cyl(a.cx + pw * (0.25 - i * 0.5), a.cz, 1.5, 1.6, y + ph, y + ph + 2.2, 10);
          b.use(MAT.STEEL, 7, s);
          b.cap(disc(a.cx + pw * (0.25 - i * 0.5), a.cz, 1.3, 10), y + ph + 2.21);
        }
    });
  if (o.helipad && a.w > 22 && a.d > 22) {
    b.use(MAT.HELIPAD, 2, s);
    b.box(a.cx, a.cz, 24, 24, y + ph, y + ph + 0.8);
  }
  return y + ph;
}
/** Protruding balcony slabs with their shadowed undersides, one per floor. */
function slabs(q: Build, pts: P2[], y0: number, y1: number, fh: number, out: number, col = 0) {
  const { b } = q,
    o = grow(pts, out),
    n = pts.length;
  b.use(MAT.CONCRETE, col, 3);
  const slab = (y: number) => {
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n,
        A = o[i],
        B = o[j],
        C = pts[j],
        D = pts[i];
      if (hyp(A[0] - B[0], A[1] - B[1]) < 0.4) continue;
      b.ao = 1;
      b.quad([B[0], y, B[1]], [A[0], y, A[1]], [A[0], y + 0.26, A[1]], [B[0], y + 0.26, B[1]]);
      b.quad([A[0], y + 0.26, A[1]], [D[0], y + 0.26, D[1]], [C[0], y + 0.26, C[1]], [B[0], y + 0.26, B[1]]);
      b.ao = 0.5;
      b.quad([B[0], y, B[1]], [C[0], y, C[1]], [D[0], y, D[1]], [A[0], y, A[1]]);
      b.ao = 1;
    }
  };
  b.more(() => {
    for (let y = y0; y < y1 - 1; y += fh) slab(y);
  });
}

export interface TowerOpt {
  style?: number;
  col?: number;
  glass?: number;
  podium?: number;
}
/**
 * High-rise on a footprint of w x d metres around the local origin, about H metres tall.
 * Residential towers have balconies and pool decks, office towers curtain walls and crowns.
 */
export function tower(
  q: Build,
  seed: number,
  w: number,
  d: number,
  H: number,
  office: boolean,
  o: TowerOpt = {},
): number {
  const { b, lod } = q,
    r = new Dice(seed, 911),
    s = seed & 255,
    st = o.style ?? r.int(office ? 7 : 7),
    glass = o.glass ?? r.pick([19, 20, 20, 23, 21, 22, 23]),
    fh = office ? 3.9 : 3.2,
    near = lod === 0;
  let top = H;
  // ---- podium: shops, parking decks, pool terrace
  const pf = o.podium ?? (r.chance(0.8) ? 2 + r.int(office ? 4 : 6) : 0),
    ph = pf * 3.1 + (pf ? 4.6 : 0);
  if (pf) {
    const pp = r.chance(0.3) ? chamfer(w, d, 5) : rectPts(0, 0, w, d);
    b.use(MAT.SHOP, r.pick([1, 2, 7, 4]), s);
    b.prism(scaleP(pp, 1 - 1.6 / w, 1 - 1.6 / d), -0.5, 4.6);
    b.use(MAT.PARKING, r.pick([0, 1, 4, 6]), s);
    b.prism(pp, 4.6, ph, 0);
    b.use(MAT.CONCRETE, 1, s);
    rim(b, lod, pp, ph, ph + 1.2);
    b.use(MAT.SLAB, r.pick([44, 39, 1]), s);
    b.cap(pp, ph + 0.05);
    if (near) {
      b.use(MAT.CONCRETE, 1, s);
      b.more(() => b.quad([-w / 2, 4.6, -d / 2], [w / 2, 4.6, -d / 2], [w / 2, 4.6, d / 2], [-w / 2, 4.6, d / 2]));
    }
    q.solid(0, 0, w / 2, d / 2, 0, ph + 1);
  }
  const tw = Math.min(w * 0.74, office ? 46 : 52),
    td = Math.min(d * 0.62, office ? 40 : 26),
    oz = pf ? d * 0.5 - td * 0.5 - 4 : 0,
    n0 = b.nv;
  let pts: P2[],
    smooth = false,
    mat: number = office ? MAT.CURTAIN : MAT.BALCONY,
    col = office ? glass : (o.col ?? r.pick([0, 0, 0, 1, 6, 4]));
  if (!office && r.chance(0.22)) {
    mat = MAT.CURTAIN;
    col = glass;
  }
  if (st === 0) pts = rectPts(0, 0, tw, td);
  else if (st === 1) pts = office ? chamfer(tw, td, 6) : bow(tw, td * 0.86, 5, 3);
  else if (st === 2) {
    pts = office ? notch(tw, td, 5) : bow(tw, td * 0.8, -3, 6);
  } else if (st === 3) {
    pts = ellipse(0, 0, tw * 0.5, td * 0.56, lod > 1 ? 14 : 28);
    smooth = true;
  } else if (st === 4) pts = rot(rectPts(0, 0, Math.min(tw, 34), Math.min(td, 30)), 0.35);
  else if (st === 5)
    pts = office
      ? rectPts(0, 0, tw, td)
      : [
          [-tw / 2, -td / 2],
          [-tw * 0.1, -td / 2],
          [tw * 0.1, -td * 0.15],
          [tw / 2, -td * 0.15],
          [tw / 2, td / 2],
          [tw * 0.05, td / 2],
          [-tw * 0.15, td * 0.2],
          [-tw / 2, td * 0.2],
        ];
  else pts = chamfer(tw, td, 9);
  const nf = Math.max(3, Math.round((H - ph) / fh)),
    y1 = ph + nf * fh,
    W = (p: P2[], a: number, z: number, m = mat, c = col, sm = smooth, ext = 0) => {
      b.use(m, c, s, ext);
      b.prism(p, a, z, a - ph, sm);
    };
  const at = area(pts);
  if (st === 5 && office) {
    // setbacks
    const k = [1, 0.82, 0.62, 0.42],
      f = [0, 0.45, 0.72, 0.9, 1];
    for (let i = 0; i < 4; i++) {
      const p = scaleP(pts, k[i]),
        a = ph + (y1 - ph) * f[i],
        z = ph + (y1 - ph) * f[i + 1];
      W(p, a, z);
      b.use(MAT.FLAT, 2, s);
      b.cap(p, z);
      if (near) {
        b.use(MAT.CONCRETE, 1, s);
        b.more(() => rim(b, lod, p, z, z + 1));
      }
    }
    b.use(MAT.STEEL, 31, s);
    b.cyl(0, 0, 0.9, 0.15, y1, y1 + H * 0.18, 8);
    top = y1 + H * 0.18;
  } else if (st === 4 && !office) {
    // a slow twist
    const seg = lod > 1 ? 5 : 12,
      tot = r.range(0.5, 1.2);
    for (let i = 0; i < seg; i++) {
      const a = rot(pts, (tot * i) / seg),
        z = rot(pts, (tot * (i + 1)) / seg),
        y = ph + ((y1 - ph) * i) / seg;
      b.use(mat, col, s);
      b.prism(a, y, y + (y1 - ph) / seg, y - ph, false, z);
    }
    pts = rot(pts, tot);
    top = roofTop(q, pts, y1, r);
  } else if (st === 6) {
    // two interlocking volumes of different height
    const h2 = ph + Math.round(nf * r.range(0.62, 0.86)) * fh,
      A = rectPts(-tw * 0.17, -td * 0.06, tw * 0.62, td * 0.86),
      B = rectPts(tw * 0.22, td * 0.08, tw * 0.52, td * 0.84);
    W(A, ph, y1);
    W(B, ph, h2, office ? MAT.OFFICE : mat, office ? r.pick([0, 1, 6]) : col);
    roofTop(q, B, h2, r);
    top = roofTop(q, A, y1, r, { plant: 1.3 });
    if (near && !office) {
      slabs(q, A, ph + fh, y1, fh, 1.3);
    }
  } else {
    W(pts, ph, y1);
    if (near && mat === MAT.BALCONY) slabs(q, pts, ph + fh, y1, fh, st === 0 ? 1.5 : 1.7, r.pick([0, 0, 1]));
    const crown = r.int(4);
    if (crown === 0 && lod < 2) {
      const c2 = scaleP(pts, 0.96);
      b.use(office ? MAT.CURTAIN : MAT.CONCRETE, office ? glass : 0, s, office ? 120 : 0);
      b.prism(pts, y1, y1 + 6, y1 - ph, smooth);
      b.prism([...c2].reverse(), y1, y1 + 6, 0);
      top = Math.max(y1 + 6, roofTop(q, c2, y1, r));
    } else if (crown === 1 && office && !smooth) {
      const p2 = pts.map(([x, z]) => [x * 0.98, z]);
      b.use(MAT.CURTAIN, glass, s);
      const hi2 = 14,
        a2 = at.d;
      b.prism(p2, y1, y1 + 0.5, y1 - ph);
      for (let i = 0; i < p2.length; i++) {
        const A = p2[i],
          B = p2[(i + 1) % p2.length],
          ha = hi2 * (0.5 + A[1] / a2),
          hb = hi2 * (0.5 + B[1] / a2);
        if (ha + hb < 0.4) continue;
        b.quad([B[0], y1, B[1]], [A[0], y1, A[1]], [A[0], y1 + ha + 0.5, A[1]], [B[0], y1 + hb + 0.5, B[1]], 0, 0);
      }
      b.use(MAT.CURTAIN, glass, s);
      const L = p2.map(([x, z]) => [x, y1 + hi2 * (0.5 + z / a2) + 0.5, z]);
      for (let i = 1; i < L.length - 1; i++) {
        const k = b.v(L[0][0], L[0][1], L[0][2], 0, 0.94, -0.34, 0, 0);
        b.v(L[i][0], L[i][1], L[i][2], 0, 0.94, -0.34, L[i][0] + 40, 20);
        b.v(L[i + 1][0], L[i + 1][1], L[i + 1][2], 0, 0.94, -0.34, L[i + 1][0] + 40, 20);
        b.tri(k, k + 2, k + 1);
      }
      top = y1 + hi2;
    } else {
      const y2 = roofTop(q, pts, y1, r, { helipad: office && r.chance(0.3), plant: 1.4 });
      top = y2;
      if (r.chance(0.35) && H > 90) {
        b.use(MAT.STEEL, 0, s);
        b.cyl(at.cx, at.cz, 0.5, 0.12, y2, y2 + H * 0.12, 6);
        top = y2 + H * 0.12;
      }
    }
    // vertical accents: fins or a stair core in a contrasting finish
    if (r.chance(0.5) && !smooth && st < 3) {
      b.use(MAT.CONCRETE, office ? 3 : r.pick([0, 5, 7, 41]), s);
      const x = at.cx + (r.chance(0.5) ? 1 : -1) * at.w * 0.5,
        k = 2.4;
      b.box(x, at.cz, k, at.d * 0.5, ph, y1 + 4);
      if (near) b.more(() => b.box(at.cx, at.cz - at.d / 2, at.w * 0.14, 1.6, ph, y1 + 3));
    }
  }
  b.nudge(n0, 0, 0, oz);
  // terrace in front of the tower: pool, lawn, palms and sunshades
  const room = (d / 2 + oz + at.cz - at.d / 2) / 2;
  if (pf && lod < 2 && !office && room > 3) {
    const pz = -d / 2 + room,
      row = Math.min(6, room - 0.9),
      bed = (mat: number, col: number, x0: number, x1: number, dz: number) => {
        if (near) {
          b.use(MAT.CONCRETE, 0, s);
          b.more(() => parapet(b, rectPts((x0 + x1) / 2, pz, x1 - x0 + 0.8, dz * 2 + 0.8), ph, ph + 0.45, 0.4));
        }
        b.use(mat, col, s);
        b.flat(x0, pz - dz, x1, pz + dz, ph + 0.32);
      };
    bed(MAT.POOL, 45, -w * 0.26, w * 0.14, Math.min(3.4, room - 2.2));
    bed(MAT.LAWN, 32, w * 0.2, w * 0.44, Math.min(5, room - 1.3));
    if (near)
      b.more(() => {
        for (const k of [-0.24, -0.17, -0.1, 0.06, 0.13])
          b.whole(() => sunshade(b, k * w, ph + 0.05, pz + row - 0.6, s));
        const X = b.ox,
          Y = b.oy,
          Z = b.oz,
          A = b.heading;
        for (let i = 0; i < 7; i++) {
          const px = -w * 0.42 + i * w * 0.14,
            z = pz + (i & 1 ? row : -row),
            c = Math.cos(A),
            n = Math.sin(A);
          b.whole(() => palm(b, X + px * c - z * n, Y + ph, Z + px * n + z * c, 6.5, seed + i));
        }
        b.frame(X, Y, Z, A);
      });
  }
  // ---- lit crown lines and obstruction lights
  if (H > 45) {
    q.light(at.cx, top + 1, at.cz + oz, 'beacon', H > 140 ? 2000 : 700);
    if (H > 120) {
      q.light(at.cx - at.w / 2, y1 + 1.5, at.cz + oz - at.d / 2, 'beacon', 400);
      q.light(at.cx + at.w / 2, y1 + 1.5, at.cz + oz + at.d / 2, 'beacon', 400);
    }
  }
  if (lod < 2 && r.chance(0.28) && H > 60) {
    b.use(MAT.NEON, r.pick([0, 45, 11, 12, 10]), s, 60);
    const g = grow(pts, 0.35).map(([x, z]) => [x, z + oz]);
    b.prism(g, y1 - 0.5, y1 + 0.3, 0);
  }
  // a name near the top of buildings with a straight front, on the two wide sides
  if (
    lod < 3 &&
    !smooth &&
    (st === 0 || (st === 1 && office)) &&
    nf > 9 &&
    hash01(seed, 5, 912) < (office ? 0.6 : 0.4)
  ) {
    const fw = st === 1 ? tw - 14 : tw - 3,
      h = Math.min(4.4, Math.max(2.2, fw / 8.6)),
      w2 = Math.min(fw, h * 7.6),
      n =
        Math.floor(hash01(seed, 6, 912) * (office ? NAME.OFFICE_N : NAME.HOTEL_N)) +
        (office ? NAME.OFFICES : NAME.HOTELS),
      style = office ? 0 : hash01(seed, 7, 912) < 0.6 ? 1 : 0,
      c = [45, 24, 27, 11, 10][Math.floor(hash01(seed, 8, 912) * 5)];
    for (const k of [-1, 1])
      board(b, 0, k * (td / 2 + (office ? 0.45 : 2.0)) + oz, 0, k, y1 - h - 0.9, w2, h, n, c, style, lod < 2);
  }
  q.solid(at.cx, at.cz + oz, at.w / 2, at.d / 2, 0, y1 + 4);
  return top;
}

/** Apartment house or small office, 2 to 9 floors, on w x d. */
export function midrise(
  q: Build,
  seed: number,
  w: number,
  d: number,
  floors: number,
  o: { deco?: boolean; office?: boolean } = {},
): number {
  const { b, lod } = q,
    r = new Dice(seed, 417),
    s = seed & 255,
    near = lod === 0,
    fh = o.office ? 3.7 : 3.15,
    H = floors * fh,
    st = r.int(o.deco ? 3 : 5),
    col = o.deco ? r.pick([0, 6, 8, 9, 10, 11, 12, 0, 6]) : r.pick([0, 6, 4, 1, 5, 8, 0, 46, 9]),
    mat = o.office ? MAT.OFFICE : floors > 5 && r.chance(0.6) ? MAT.BALCONY : MAT.STUCCO;
  /** columns of balconies: middle, plane of the wall they hang on, floors behind them */
  let hang = [-0.32, 0.02, 0.34].map((k) => [w * k, -d / 2, floors]);
  const part = (p: P2[], h: number, c = col) => {
    b.use(mat, c, s);
    b.prism(p, -0.4, h, 0);
    roofTop(q, p, h, r, { plant: 0.7 });
  };
  if (st === 0 || w < 16) part(rectPts(0, 0, w, d), H);
  else if (st === 1) {
    part(rectPts(0, -d * 0.28, w, d * 0.42), H);
    part(rectPts(-w * 0.34, d * 0.2, w * 0.32, d * 0.56), H - fh);
    part(rectPts(w * 0.34, d * 0.2, w * 0.32, d * 0.56), H - fh);
    if (lod < 2) {
      b.use(MAT.POOL, 45, s);
      b.flat(-w * 0.09, d * 0.06, w * 0.09, d * 0.36, 0.14);
    }
  } else if (st === 2) {
    const c = Math.min(w, d) * 0.22,
      p: P2[] = [];
    for (const [cx, cz, a0] of [
      [-w / 2 + c, -d / 2 + c, Math.PI],
      [w / 2 - c, -d / 2 + c, Math.PI * 1.5],
      [w / 2 - c, d / 2 - c, 0],
      [-w / 2 + c, d / 2 - c, Math.PI / 2],
    ] as const)
      for (let i = 0; i <= (lod > 1 ? 1 : 4); i++) {
        const a = a0 + ((i / (lod > 1 ? 1 : 4)) * Math.PI) / 2;
        p.push([cx + c * Math.cos(a), cz + c * Math.sin(a)]);
      }
    part(p, H);
  } else {
    const low = Math.max(1, floors - 1 - r.int(2));
    part(rectPts(-w * 0.2, 0, w * 0.6, d), H);
    part(rectPts(w * 0.3, d * 0.06, w * 0.4, d * 0.8), low * fh, r.chance(0.5) ? col : r.pick([0, 1, 5]));
    hang = [
      [-w * 0.34, -d / 2, floors],
      [-w * 0.06, -d / 2, floors],
      [w * 0.3, -d * 0.34, low],
    ];
  }
  if (st === 2 && w >= 16) hang = hang.slice(1, 2);
  if (st === 1 && w >= 16) for (const c of hang) c[1] = -d * 0.49;
  if (near)
    b.more(() => {
      b.use(MAT.CONCRETE, 0, s);
      if (o.deco) {
        for (let f = 1; f <= floors; f++)
          b.box(0, -d / 2 - 0.35, w * 0.86, 0.8, f * fh - 0.42, f * fh - 0.26, true, true);
        b.use(MAT.STUCCO, col, s);
        b.box(0, -d / 2 - 0.5, w * 0.12, 1.2, 0, H + 4.5);
        b.use(MAT.NEON, r.pick([12, 45, 8, 11]), s, 150);
        for (const k of [-1, 1]) b.box(k * (w * 0.06 + 0.12), -d / 2 - 1.05, 0.14, 0.14, 2.5, H + 4.3, false);
        b.use(MAT.GLASS, 22, s, 150);
        b.quad(
          [w * 0.4, 0.2, -d / 2 - 0.05],
          [-w * 0.4, 0.2, -d / 2 - 0.05],
          [-w * 0.4, 2.8, -d / 2 - 0.05],
          [w * 0.4, 2.8, -d / 2 - 0.05],
        );
        b.use(MAT.STEEL, r.pick([8, 9, 25, 0]), s);
        b.box(0, -d / 2 - 1.6, w * 0.7, 3, 3.0, 3.15, true, true);
        board(
          b,
          0,
          -d / 2 - 3.0,
          0,
          -1,
          3.2,
          Math.min(w * 0.5, 8),
          1.05,
          NAME.HOTELS + r.int(NAME.HOTEL_N),
          r.pick([45, 24, 27, 10, 12]),
          1,
        );
      } else {
        const f0 = 1.4,
          hw = Math.min(2.3, w * 0.09);
        if (mat === MAT.STUCCO)
          for (const [x, z, n] of hang)
            for (let f = 1; f < n; f++) {
              const y = f * fh + 0.1,
                a = z - f0;
              b.use(MAT.CONCRETE, 0, s);
              b.box(x, z - f0 / 2, 2 * hw, f0, y - 0.2, y, true, true);
              b.use(MAT.GLASS, 23, s);
              b.quad([x + hw, y, a], [x - hw, y, a], [x - hw, y + 1, a], [x + hw, y + 1, a]);
              for (const e of [-hw, hw]) b.box(x + e, z - f0 / 2, 0.06, f0, y, y + 1);
            }
      }
    });
  q.solid(0, 0, w / 2, d / 2, 0, H + 2);
  return H;
}

/** Shops: a row of units with glazed fronts and lit signs, or a single large store. Front at local -z. */
export function shops(q: Build, seed: number, w: number, d: number, big: boolean) {
  const { b, lod } = q,
    r = new Dice(seed, 333),
    s = seed & 255,
    H = big ? r.range(7, 10) : r.range(4.4, 5.6),
    col = r.pick([0, 6, 4, 5, 1, 46, 8]);
  b.use(MAT.CONCRETE, col, s);
  b.walls(0, 0, w, d, -0.4, H - 0.6);
  rim(b, lod, rectPts(0, 0, w, d), H - 0.6, H);
  b.use(MAT.FLAT, r.pick([0, 1, 0, 2]), s);
  b.flat(-w / 2, -d / 2, w / 2, d / 2, H - 0.6);
  q.solid(0, 0, w / 2, d / 2, 0, H + 1.5);
  if (lod < 2) {
    const z = -d / 2 - 0.05;
    if (big) {
      b.use(MAT.GLASS, 22, s, 150);
      b.quad([w * 0.12, 0.2, z], [-w * 0.12, 0.2, z], [-w * 0.12, H * 0.6, z], [w * 0.12, H * 0.6, z]);
      b.use(MAT.CONCRETE, r.pick([24, 25, 26, 27, 7]), s);
      b.box(0, -d / 2 - 0.6, w * 0.3, 1.4, H * 0.62, H + 2.4, true, true);
      board(
        b,
        0,
        -d / 2 - 1.34,
        0,
        -1,
        H * 0.78,
        Math.min(w * 0.28, 17),
        2.1,
        NAME.MARKET,
        r.pick([24, 25, 26, 27]),
        r.pick([0, 2]),
        false,
      );
    } else {
      b.use(MAT.SHOP, col, s, 1);
      b.quad([w / 2 - 0.6, -0.4, z], [-w / 2 + 0.6, -0.4, z], [-w / 2 + 0.6, 3.1, z], [w / 2 - 0.6, 3.1, z], 0, 0.1);
      const n = Math.max(2, Math.round(w / 11));
      for (let i = 0; i < n; i++) {
        const x = -w / 2 + ((i + 0.5) * w) / n,
          e = r.range(0, 1.4);
        b.use(MAT.CONCRETE, r.pick([col, col, 0, 5]), s + i);
        if (lod === 0) b.more(() => b.box(x, -d / 2 - 0.2, w / n - 0.2, 0.5, 3.3, H + e, true, true));
        board(
          b,
          x,
          -d / 2 - 0.5,
          0,
          -1,
          3.62,
          Math.min((w / n) * 0.7, 6.6),
          0.84,
          r.int(NAME.SHOPS),
          r.pick([24, 25, 26, 27, 45, 10, 11, 12]),
          r.pick([0, 1, 1, 2, 2]),
          false,
        );
      }
      if (lod === 0)
        b.more(() => {
          b.use(MAT.CONCRETE, 1, s);
          b.box(0, -d / 2 - 1.7, w, 3.2, 3.15, 3.35, true, true);
          for (let i = 0; i <= n; i++) b.box(-w / 2 + (i * w) / n, -d / 2 - 3.1, 0.3, 0.3, 0, 3.15, false);
        });
    }
  }
  if (lod === 0)
    b.more(() => {
      const n = Math.ceil((w * d) / 260);
      for (let i = 0; i < n; i++) {
        b.use(MAT.METAL, r.pick([1, 31, 0]), s + i);
        b.box(
          r.range(-w * 0.44, w * 0.44),
          r.range(-d * 0.3, d * 0.42),
          r.range(1.8, 3.6),
          r.range(1.6, 2.4),
          H - 0.6,
          H + r.range(0.5, 1.2),
        );
      }
    });
}
/** Warehouse or light factory. Loading doors at local -z. */
export function warehouse(q: Build, seed: number, w: number, d: number, low = false) {
  const { b, lod } = q,
    r = new Dice(seed, 555),
    s = seed & 255,
    H = low ? r.range(4.6, 7) : r.range(7.5, 12.5),
    col = r.pick(low ? [0, 4, 5, 11, 26, 46, 29, 6, 13, 25] : [0, 1, 4, 11, 1, 46, 29, 6]),
    gab = r.chance(low ? 0.65 : 0.35);
  b.use(MAT.METAL, col, s);
  b.walls(0, 0, w, d, -0.4, H);
  if (gab) {
    b.use(MAT.METAL, r.pick(low ? [0, 31, 2, 13, 26, 25, 5, 29, 15] : [0, 1, 31, 2, 5, 11, 29]), s);
    b.hip(0, 0, w, d, H, 0.16, 0.3, true);
  } else {
    b.use(MAT.FLAT, r.pick([0, 0, 1, 1, 2, 2, 5, 29, 3]), s);
    b.flat(-w / 2, -d / 2, w / 2, d / 2, H);
  }
  q.solid(0, 0, w / 2, d / 2, 0, H + 2);
  if (lod < 2) {
    b.use(MAT.CONCRETE, r.pick([25, 24, 7, 26]), s);
    b.box(w * 0.38, -d / 2 - 2.4, w * 0.2, 5, 0, low ? 3.4 : 4.6);
    const n = Math.max(low ? 1 : 3, Math.floor(w / 9));
    for (let i = 0; i < n; i++) {
      const x = -w * 0.46 + ((i + (n > 1 ? 0 : 0.5)) * w * 0.7) / Math.max(1, n - 1);
      b.use(MAT.METAL, 7, s);
      b.quad(
        [x + 1.6, low ? 0.02 : 0.9, -d / 2 - 0.05],
        [x - 1.6, low ? 0.02 : 0.9, -d / 2 - 0.05],
        [x - 1.6, low ? 3.6 : 4.4, -d / 2 - 0.05],
        [x + 1.6, low ? 3.6 : 4.4, -d / 2 - 0.05],
      );
      if (lod === 0 && !low && r.chance(0.5)) {
        b.use(MAT.CONTAINER, r.pick([24, 25, 0, 27, 26, 1]), s + i);
        b.more(() => b.box(x, -d / 2 - 7, 2.45, 12.2, 1.1, 3.9, true, true));
      }
    }
    q.keep?.(0, -d / 2 - 7, w / 2, low ? 4 : 8);
    // skylights and plant on the flat roofs, louvres along the ridge of the others
    if (!gab) {
      const rows = d > 34 ? 2 : 1;
      for (let j = 0; j < rows; j++)
        for (let i = 0; i < n; i++) {
          const x = -w * 0.44 + (i * w * 0.88) / Math.max(1, n - 1),
            z = d * (rows > 1 ? (j ? 0.26 : -0.2) : 0.05);
          b.use(MAT.GLASS, 23, s);
          if (lod) b.flat(x - 0.9, z - 1.8, x + 0.9, z + 1.8, H + 0.3);
          else {
            b.always(() => b.flat(x - 0.9, z - 1.8, x + 0.9, z + 1.8, H + 0.5));
            b.more(() => b.walls(x, z, 1.8, 3.6, H, H + 0.5));
          }
        }
      b.use(MAT.METAL, r.pick([1, 31, 2]), s);
      for (let i = 0, m = 1 + r.int(4); i < m; i++)
        b.box(
          r.range(-w * 0.42, w * 0.42),
          r.range(-d * 0.42, d * 0.42),
          r.range(2, 4.4),
          r.range(1.8, 3),
          H,
          H + r.range(1.2, 2.4),
        );
    }
  }
  q.light(0, H + 0.5, -d / 2 - 0.5, 'flood', low ? 900 : 1500);
}
/** Open storage: rows of containers behind a small office. */
export function storage(q: Build, seed: number, w: number, d: number) {
  const { b, lod } = q,
    r = new Dice(seed, 556),
    s = seed & 255,
    ox = w * (r.chance(0.5) ? 0.34 : -0.34),
    oz = -d / 2 + 9;
  b.use(MAT.STUCCO, r.pick([0, 1, 5, 4]), s);
  b.walls(ox, oz, 17, 9, -0.4, 3.7);
  b.use(MAT.FLAT, r.pick([0, 1, 2]), s);
  b.flat(ox - 8.5, oz - 4.5, ox + 8.5, oz + 4.5, 3.7);
  q.solid(ox, oz, 8.5, 4.5, 0, 5);
  const rows = 2 + r.int(2),
    z0 = -d / 2 + 18,
    gap = (d - 20) / rows;
  for (let j = 0; j < rows; j++) {
    const z = z0 + (j + 0.5) * gap;
    let x = -w / 2 + 4 + r.range(0, 8);
    while (x < w / 2 - 6) {
      const run = Math.min(3 + r.int(9), Math.floor((w / 2 - 3 - x) / 2.7));
      if (run < 1) break;
      const L = run * 2.7;
      if (lod > 1) {
        b.use(MAT.CONTAINER, r.pick([24, 25, 0, 27, 26, 1, 29]), s);
        b.box(x + L / 2, z, L, 12.2, 0, 2.6 * (1 + r.int(2)));
      } else
        for (let i = 0; i < run; i++) {
          const n = 1 + (r.chance(0.4) ? 1 : 0);
          for (let k = 0; k < n; k++) {
            b.use(MAT.CONTAINER, r.pick([24, 25, 0, 27, 26, 1, 29, 44, 45]), s + i * 3 + k);
            b.box(x + (i + 0.5) * 2.7, z, 2.45, 12.2, k * 2.6, k * 2.6 + 2.58, k === n - 1);
          }
        }
      q.solid(x + L / 2, z, L / 2, 6.1, 0, 5.4);
      x += L + 3 + r.range(0, 9);
    }
  }
  q.keep?.(0, 6, w / 2 - 2, d / 2 - 8);
  q.light(ox, 9, oz + 7, 'flood', 1500);
}
/** Upright tanks with their pipes, or a group of silos. */
export function tankFarm(q: Build, seed: number, w: number, d: number) {
  const { b, lod } = q,
    r = new Dice(seed, 557),
    s = seed & 255,
    slim = r.chance(0.4),
    R = slim ? 4.2 : Math.min(w, d) * r.range(0.1, 0.145),
    H = slim ? r.range(15, 22) : r.range(8, 13),
    nx = Math.floor((w - 14) / (R * 2.7)),
    nz = Math.max(1, Math.floor((d - 26) / (R * 2.7))),
    seg = lod > 1 ? 10 : lod ? 16 : 28,
    col = r.pick([0, 0, 1, 31, 5]);
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < (slim ? Math.min(2, nz) : nz); j++) {
      if (!slim && r.chance(0.12)) continue;
      const x = (i - (nx - 1) / 2) * R * 2.7,
        z = (j - (nz - 1) / 2) * R * 2.7 + 7;
      b.use(MAT.METAL, col, s);
      b.cyl(x, z, R, R, 0, H, seg, false);
      b.cyl(x, z, R, 0.1, H, H + R * (slim ? 0.5 : 0.18), seg, false);
      q.solid(x, z, R, R, 0, H + 1);
      if (lod === 0) {
        b.use(MAT.STEEL, 2, s);
        b.more(() => b.box(x + R + 0.4, z, 0.7, 0.9, 0, H + 0.6));
      }
    }
  b.use(MAT.STEEL, 29, s);
  if (lod < 2) for (const y of [0.5, 0.9]) b.box(0, -d / 2 + 13 + y, w - 18, 0.32, y, y + 0.3);
  b.use(MAT.CONCRETE, 1, s);
  b.box(-w * 0.32, -d / 2 + 6, 15, 7, -0.4, 3.6);
  q.solid(-w * 0.32, -d / 2 + 6, 7.5, 3.5, 0, 4.5);
  q.keep?.(0, 6, w / 2 - 2, d / 2 - 8);
}
/** Unfinished tower with its crane. */
export function construction(q: Build, seed: number, w: number, d: number, H: number) {
  const { b, lod } = q,
    r = new Dice(seed, 777),
    s = seed & 255,
    tw = Math.min(w * 0.7, 40),
    td = Math.min(d * 0.6, 28),
    fh = 3.4,
    n = Math.floor(H / fh);
  for (let f = 0; f <= n; f += lod > 1 ? 4 : 1) {
    b.use(MAT.SLAB, 42, s, hash01(seed, f, 913) < 0.28 ? 6 : 1);
    b.box(0, 0, tw, td, f * fh, f * fh + 0.3, true, lod === 0);
  }
  b.use(MAT.CONCRETE, 1, s);
  b.box(0, 0, tw * 0.28, td * 0.4, 0, n * fh + 5);
  if (lod < 2) {
    const c = lod ? 3 : 5;
    for (let i = 0; i < c; i++)
      for (const k of [-1, 1])
        b.box(-tw / 2 + 1 + (i * (tw - 2)) / (c - 1), k * (td / 2 - 1), 0.8, 0.8, 0, n * fh, false);
    b.use(MAT.CURTAIN, 20, s);
    b.walls(0, 0, tw + 0.3, td + 0.3, 0, n * fh * 0.35);
  }
  const cx = tw / 2 + 5,
    top = n * fh + 34,
    a = r.range(0, 6.28),
    col = r.pick([28, 0, 24, 28]);
  b.use(MAT.STEEL, col, s);
  if (lod < 2) {
    const nb = lod ? 6 : Math.round(top / 6);
    lattice(b, [cx, 0, 0], [cx, top, 0], 2, 2, nb, 0.22);
    const j = 58,
      c = Math.cos(a),
      n2 = Math.sin(a);
    lattice(b, [cx, top, 0], [cx + c * j, top, n2 * j], 1.6, 1.0, lod ? 6 : 18, 0.18);
    lattice(b, [cx, top, 0], [cx - c * 16, top, -n2 * 16], 1.6, 1.6, 4, 0.18);
    b.beam([cx, top, 0], [cx, top + 9, 0], 0.7);
    b.beam([cx, top + 9, 0], [cx + c * j * 0.7, top + 0.8, n2 * j * 0.7], 0.12);
    b.beam([cx, top + 9, 0], [cx - c * 14, top + 0.8, -n2 * 14], 0.12);
    b.use(MAT.CONCRETE, 2, s);
    b.box(cx - c * 14, -n2 * 14, 3, 3, top - 3, top);
    b.use(MAT.GLOSS, col, s);
    b.box(cx + 1.4, 1.2, 1.8, 1.8, top - 2.6, top - 0.2);
  } else b.box(cx, 0, 1.6, 1.6, 0, top);
  q.light(cx, top + 9.5, 0, 'beacon', 700);
  q.solid(0, 0, tw / 2, td / 2, 0, n * fh + 5);
  q.solid(cx, 0, 1.4, 1.4, 0, top);
}
export { LC, LM };
