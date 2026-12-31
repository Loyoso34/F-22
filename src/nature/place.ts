/** Decides where trees stand: woodland by biome, avenues, gardens, parks, car parks and beaches. Runs in workers. */
import { smooth, hyp } from '../core/math';
import { Rng } from '../core/rng';
import { corridor, roadside } from '../city/corridor';
import { footprints } from '../city/chunk';
import { courses, golfWood, openGround } from '../city/golf';
import { TURN, hoods } from '../city/hoods';
import type { VLot } from '../city/hoods';
import { LANDMARKS, onPlaza } from '../city/landmarks';
import { BAY, MARGIN, ROWS } from '../city/parking';
import { GRIDS, K, gridAt, inStreet, toGrid, toWorld } from '../city/lattice';
import type { BlockMap } from '../city/lattice';
import { LOTS, blockAt, grove, house, isHouses, lotHash, place, street } from '../city/lots';
import type { Block, House } from '../city/lots';
import { portTrees } from '../city/port';
import { vacant } from '../city/vacant';
import { DISTRICTS, PALMS, SUPPORT_TREES, obstacleLimit } from '../world/design';
import { HUB_TREES } from '../world/hub';
import { fbm2, hash01, noise2 } from '../world/noise';
import { Poly } from '../world/shape';
import type { WorldShape } from '../world/shape';
import { woodland } from '../world/tilegen';
import { CROWD, CROWN, SIZE, SP } from './species';

const PLANTED = [...portTrees(), ...SUPPORT_TREES],
  KINDS = [SP.OAK, SP.TALL, SP.COCONUT, SP.ROYAL];

export const TREE_CELL = 512;
/** pos: x, y, z relative to the cell centre (height absolute) and size factor; aux: species (3 bits) and crowding (5 bits), heading, hue, rank. Random order, so any prefix is an even thinning. */
export interface TreeCell {
  pos: Float32Array;
  aux: Uint8Array;
  /** see `WorldShape.inlandOnly` */
  dry?: boolean;
}
const W = [0, 0],
  H0: House = { h: 0, w: 0, d: 0, setback: 0, side: 0, roof: 0, pool: false, px: 0 },
  PORT = DISTRICTS.filter((d) => d.kind === 'port').map((d) => new Poly(d.pts)),
  GAP = TREE_CELL / 60;

export function plantCell(S: WorldShape, map: BlockMap, cx: number, cz: number): TreeCell {
  const x0 = cx - TREE_CELL / 2,
    z0 = cz - TREE_CELL / 2,
    T: number[][] = [],
    r = new Rng((Math.imul(Math.round(cx / 512), 73856093) ^ Math.imul(Math.round(cz / 512), 19349663)) >>> 0);
  const airfields = S.fields.filter((f) => f.ground.overlaps(x0, z0, x0 + 512, z0 + 512, 80)),
    inside = (x: number, z: number) => x >= x0 && x < x0 + 512 && z >= z0 && z < z0 + 512;
  const add = (x: number, z: number, sp: number, s: number, h?: number) => {
    if (!inside(x, z) || T.length > 5200 || onPlaza(x, z, 1)) return;
    const y = h ?? S.at(x, z);
    if (
      y < (h === undefined ? 0.75 : 0.15) ||
      (h === undefined && S.inland) ||
      y + SIZE[sp][0] * s > obstacleLimit(x, z)
    )
      return;
    T.push([r.next(), x - cx, y - 0.1, z - cz, s, sp, r.int(256), r.int(256)]);
  };
  const lots: VLot[] = [],
    lanes: number[][] = [];
  for (const h of hoods(S)) {
    for (const l of h.lots) if (Math.abs(l.x - cx) < 460 && Math.abs(l.z - cz) < 460) lots.push(l);
    for (const l of h.lanes)
      for (let i = 1; i < l.p.length; i++)
        if (
          Math.min(l.p[i][0], l.p[i - 1][0]) < cx + 300 &&
          Math.max(l.p[i][0], l.p[i - 1][0]) > cx - 300 &&
          Math.min(l.p[i][1], l.p[i - 1][1]) < cz + 300 &&
          Math.max(l.p[i][1], l.p[i - 1][1]) > cz - 300
        )
          lanes.push([l.p[i - 1][0], l.p[i - 1][1], l.p[i][0], l.p[i][1], 8]);
    // round turning places at dead ends
    for (const l of h.lanes)
      l.ends.forEach((k, i) => {
        const [x, z] = l.p[i ? l.p.length - 1 : 0];
        if (k === 'turn' && Math.abs(x - cx) < 300 && Math.abs(z - cz) < 300) lanes.push([x, z, x + 0.1, z, TURN + 3]);
      });
  }
  const taken = (x: number, z: number) => {
    for (const l of lots) {
      const c = Math.cos(l.hdg),
        s = Math.sin(l.hdg),
        a = (x - l.x) * c + (z - l.z) * s,
        b = -(x - l.x) * s + (z - l.z) * c;
      if (Math.abs(a) < l.w / 2 + 1 && b > -8 && b < l.d + 2) return true;
    }
    for (const l of lanes) {
      const ex = l[2] - l[0],
        ez = l[3] - l[1],
        t = Math.min(1, Math.max(0, ((x - l[0]) * ex + (z - l[1]) * ez) / (ex * ex + ez * ez)));
      if (hyp(x - l[0] - ex * t, z - l[1] - ez * t) < l[4]) return true;
    }
    return false;
  };
  // ---- open country, parks and golf courses: jittered grid thinned by cover
  const n = 60,
    urban = gridAt(cx, cz) || gridAt(x0, z0) || gridAt(x0 + 512, z0 + 512),
    golf = urban ? courses(S, map).filter((c) => c.p.overlaps(x0, z0, x0 + 512, z0 + 512, 0)) : [];
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const u = r.next(),
        x = x0 + (i + 0.15 + 0.7 * r.next()) * GAP,
        z = z0 + (j + 0.15 + 0.7 * r.next()) * GAP;
      let park = 0;
      if (urban) {
        const g = gridAt(x, z);
        if (g) {
          toGrid(g, x, z, W);
          const a = Math.floor(W[0] / g.cu),
            b = Math.floor(W[1] / g.cv),
            q = map.index(g, a, b),
            k = q < 0 ? 0 : map.d[q];
          if (q >= 0 && (k === K.PARK || k === K.GOLF || k === K.VERGE || k === K.NONE)) {
            const fu = W[0] - a * g.cu,
              fv = W[1] - b * g.cv;
            if (inStreet(g, a, b, fu, fv, map.d[q + 1], 2.5)) continue;
            park = k;
          } else if (k) continue;
        }
      }
      if (airfields.some((f) => f.ground.sd(x, z) > -45)) continue;
      if (PORT.some((p) => p.near(x, z, 20) && p.sd(x, z) > -10)) continue;
      const lake = S.clay(x, z);
      if (lake > -25) continue; // nothing grows on the salty clay of the dry lake, but a belt of brush along its shore
      const bi = S.biome.sample(x, z),
        moist = bi[0],
        tree = bi[1],
        red = bi[2],
        wet = bi[3],
        big = fbm2(x / 1900, z / 1900, 3, 51),
        mid = fbm2(x / 260, z / 260, 4, 54),
        fine = noise2(x / 13, z / 13, 58);
      let p: number;
      if (park === K.PARK) p = 0.1 + 0.75 * smooth(-0.02, 0.12, grove(x, z));
      else if (park === K.GOLF) {
        // rows of trees between the fairways, woods where nobody plays
        const free = openGround(golf, x, z);
        if (free < 9) continue;
        p = smooth(9, 20, free) * (0.06 + 0.64 * golfWood(grove(x, z), free));
      } else if (park) p = 0.42;
      else if (lots.length || lanes.length) p = taken(x, z) ? 0 : 0.4;
      else
        p = Math.max(
          woodland(tree, 0, 0, 0, big, mid, fine) * 0.92,
          0.012 +
            0.07 * moist * smooth(-0.1, 0.3, mid) +
            (moist < 0.35 ? 0.1 * smooth(0.0, 0.42, -mid + fine * 0.35 + big * 0.2) + 0.02 : 0) +
            0.08 * smooth(-450, -60, lake),
        );
      if (u > p) continue;
      const h = S.at(x, z),
        bank = S.bank;
      if (h < (wet > 0.3 ? 0.18 : 0.9) || (S.inland && h < S.water + 0.7)) continue;
      const sl = hyp(S.at(x + 5, z) - h, S.at(x, z + 5) - h) / 5;
      if (sl > 0.95 || h > 2300 + 200 * mid) continue;
      if (urban ? corridor(x, z) < 7 : roadside(x, z, h, 8)) continue;
      if (
        !park &&
        !lots.length &&
        u >
          Math.max(
            woodland(tree, smooth(170, 15, bank) * (1 - 0.6 * wet), h, sl, big, mid, fine) * 0.92,
            p * 0.5 * smooth(1950, 1500, h),
          )
      )
        continue;
      const v = r.next(),
        alp = smooth(260, 900, h + 160 * mid) * smooth(0.25, 0.42, moist),
        s = 0.72 + 0.5 * r.next();
      if (moist < 0.32)
        add(x, z, v < 0.07 + 0.05 * red ? SP.SAGUARO : v < 0.42 ? SP.MESQUITE : SP.SHRUB, v < 0.42 ? s : s * 0.62, h);
      else if (v < alp) add(x, z, SP.CONIFER, s * (1 - 0.45 * smooth(1500, 2300, h)), h);
      else if (wet > 0.45 && r.next() < 0.75) add(x, z, SP.SHRUB, s * 2.1, h);
      else {
        const w = r.next(),
          low = smooth(60, 8, h);
        add(
          x,
          z,
          w < 0.22 * low ? SP.COCONUT : w < 0.3 * low ? SP.ROYAL : w < 0.62 ? SP.TALL : w < 0.86 ? SP.OAK : SP.SHRUB,
          w > 0.86 ? s * 1.4 : s,
          h,
        );
      }
    }
  // ---- streets and lots
  if (urban)
    for (const g of GRIDS) {
      const R = Math.max(g.ni * g.cu, g.nj * g.cv);
      if (
        Math.abs(g.ox + (g.i0 + g.ni / 2) * g.cu - cx) > R + 512 ||
        Math.abs(g.oz + (g.j0 + g.nj / 2) * g.cv - cz) > R + 512
      )
        continue;
      let i0 = 1e9,
        i1 = -1e9,
        j0 = 1e9,
        j1 = -1e9;
      for (let k = 0; k < 9; k++) {
        toGrid(g, x0 + (k % 3) * 256, z0 + Math.floor(k / 3) * 256, W);
        i0 = Math.min(i0, W[0]);
        i1 = Math.max(i1, W[0]);
        j0 = Math.min(j0, W[1]);
        j1 = Math.max(j1, W[1]);
      }
      for (let j = Math.floor(j0 / g.cv) - 1; j <= j1 / g.cv + 1; j++)
        for (let i = Math.floor(i0 / g.cu) - 1; i <= i1 / g.cu + 1; i++) {
          const b = blockAt(g, map, i, j);
          if (!b) continue;
          toWorld(g, (i + 0.5) * g.cu, (j + 0.5) * g.cv, W);
          if (Math.abs(W[0] - cx) < 380 && Math.abs(W[1] - cz) < 380 && gridAt(W[0], W[1]) === g)
            garden(S, b, r, add, cx, cz);
        }
    }
  for (const l of lots) {
    // villa gardens
    const c = Math.cos(l.hdg),
      s = Math.sin(l.hdg),
      q = new Rng(l.seed + 5),
      at = (a: number, b: number, sp: number, k: number) => add(l.x + a * c - b * s, l.z + a * s + b * c, sp, k),
      P = () => (q.next() < 0.6 ? SP.COCONUT : SP.ROYAL),
      w = l.w / 2;
    for (const [a, b] of [
      [-w + 2.2, 0.1],
      [w - 2.2, 0.12],
      [-w + 2.6, 0.3],
      [w - 2.4, 0.62],
      [-w + 2.4, 0.66],
      [w - 2.4, 0.86],
      [-w + 2.4, 0.9],
    ])
      if (q.next() < 0.72) at(a, b * l.d, q.next() < 0.7 ? P() : SP.OAK, 0.55 + 0.4 * q.next());
    if (l.big)
      for (let i = 0; i < 12; i++)
        at(
          (q.next() * 2 - 1) * (w - 3),
          l.d * (q.next() < 0.5 ? 0.05 + 0.22 * q.next() : 0.72 + 0.22 * q.next()),
          q.next() < 0.6 ? P() : SP.OAK,
          0.6 + 0.5 * q.next(),
        );
    for (let i = 0; i < 5; i++)
      at((q.next() * 2 - 1) * (w - 2), l.d * (0.2 + 0.05 * q.next()), SP.SHRUB, 0.4 + 0.3 * q.next());
  }
  for (const [x, z, s, k] of PLANTED) add(x, z, KINDS[k], s);
  for (const [x, z, h, k] of HUB_TREES) add(x, z, KINDS[k], h / SIZE[KINDS[k]][0]);
  for (const [x, z, s, royal] of PALMS) add(x, z, royal ? SP.ROYAL : SP.COCONUT, s);
  T.sort((a, b) => a[0] - b[0]);
  const near = crowding(T),
    N = T.length,
    pos = new Float32Array(N * 4),
    aux = new Uint8Array(N * 4);
  T.forEach((t, k) => {
    pos[k * 4] = t[1];
    pos[k * 4 + 1] = t[2];
    pos[k * 4 + 2] = t[3];
    pos[k * 4 + 3] = t[4];
    aux[k * 4] = t[5] + 8 * near(t);
    aux[k * 4 + 1] = t[6];
    aux[k * 4 + 2] = t[7];
    aux[k * 4 + 3] = Math.floor((k / N) * 256);
  });
  return { pos, aux, dry: S.inlandOnly(x0, z0, x0 + TREE_CELL, z0 + TREE_CELL, 20) };
}

/** How closely a tree is surrounded, 0..31: crown widths of its neighbours within 21 m, each with the share of the crown that stands above the middle of this one. */
function crowding(T: number[][]): (t: number[]) => number {
  const n = 24,
    a = TREE_CELL / n,
    bins: number[][][] = Array.from({ length: n * n }, () => []),
    at = (v: number) => Math.min(n - 1, Math.max(0, Math.floor((v + TREE_CELL / 2) / a))),
    span = (v: number) => Math.min(v + a, TREE_CELL / 2) - Math.max(v - a, -TREE_CELL / 2);
  for (const t of T) bins[at(t[3]) * n + at(t[1])].push(t);
  return (t) => {
    const i = at(t[1]),
      j = at(t[3]),
      y = t[2] + CROWN[t[5]][1] * SIZE[t[5]][0] * t[4];
    let s = 0;
    for (let q = Math.max(0, j - 1); q <= Math.min(n - 1, j + 1); q++)
      for (let p = Math.max(0, i - 1); p <= Math.min(n - 1, i + 1); p++)
        for (const o of bins[q * n + p])
          // those on a roof do not stand in the way of others down in the street
          if (o !== t && Math.abs(o[1] - t[1]) < a && Math.abs(o[3] - t[3]) < a && Math.abs(o[2] - t[2]) < 16) {
            const [w, mid, half] = CROWN[o[5]],
              h = SIZE[o[5]][0] * o[4];
            s += 1.6 * w * o[4] * Math.min(1, Math.max(0, (o[2] + (mid + half) * h - y) / (2 * half * h)));
          }
    return Math.min(31, Math.round((s / (span(t[1]) * span(t[3])) / CROWD) * 31));
  };
}
type Add = (x: number, z: number, sp: number, s: number, h?: number) => void;
function garden(S: WorldShape, b: Block, r: Rng, add: Add, cx: number, cz: number) {
  const built = isHouses(b.k) ? null : footprints(S, b, cx, cz);
  const at = (p: number, q: number, sp: number, s: number) => {
      place(b, p, q, W);
      if (
        corridor(W[0], W[1], 60) < 5 ||
        LANDMARKS.some((l) => hyp(l.x - W[0], l.z - W[1]) < l.r) ||
        built?.occupied(W[0] - cx, W[1] - cz, 1)
      )
        return;
      add(W[0], W[1], sp, s);
    },
    k = b.k,
    spec = LOTS[k],
    L = b.P - b.p0 - b.p1,
    Q = b.Q - b.q0 - b.q1,
    artQ = [b.q0 > 10, b.q1 > 10],
    artP = [b.p0 > 10, b.p1 > 10];
  if (!spec && k !== K.LOT) return;
  if (built) {
    const t = built.trees;
    for (let i = 0; i < t.length; i += 5)
      add(cx + t[i], cz + t[i + 2], t[i + 3], t[i + 4] / SIZE[t[i + 3]][0], t[i + 1] + 0.1);
  }
  const [n, rows] = spec ?? [1, 1],
    LW = L / n,
    D = Q / rows,
    dense = k === K.BEACH || k === K.DECO || k === K.BAYSIDE || k === K.CORE || k === K.FINANCE || k === K.MIDTOWN,
    dry = k === K.DESERT;
  // avenues: one kind of tree per street, standing at lot borders so drives stay clear
  for (const [side, len, off] of [
    [0, b.P, artQ[0] ? 10.5 : 5.7],
    [1, b.P, artQ[1] ? 10.5 : 5.7],
    [2, b.Q, artP[0] ? 10.5 : 5.7],
    [3, b.Q, artP[1] ? 10.5 : 5.7],
  ] as const) {
    if (!street(b, side)) continue;
    const id = side === 0 ? b.j : side === 1 ? b.j + 1 : side === 2 ? b.i + 500 : b.i + 501,
      h = hash01(id, b.g.id, 71),
      sp = dry
        ? SP.MESQUITE
        : dense
          ? h < 0.7
            ? SP.ROYAL
            : SP.COCONUT
          : h < 0.22
            ? SP.ROYAL
            : h < 0.4
              ? SP.COCONUT
              : h < 0.75
                ? SP.OAK
                : SP.TALL,
      gap = side < 2 ? (dense ? 11 : LW / (n < 5 ? 3 : 1)) : 13,
      pr = dense ? 0.85 : dry ? 0.3 : 0.82;
    for (let t = side < 2 ? b.p0 : 14; t < len - 12; t += gap)
      if (r.next() < pr) {
        const s = (sp === SP.OAK || sp === SP.TALL ? 0.62 : 0.8) + 0.25 * r.next();
        if (side === 0) at(t, off, sp, s);
        else if (side === 1) at(t, b.Q - off, sp, s);
        else if (side === 2) at(off, t, sp, s);
        else at(b.P - off, t, sp, s);
      }
  }
  const palm = () => (r.next() < 0.65 ? SP.COCONUT : SP.ROYAL),
    tree = () => (r.next() < 0.3 ? palm() : r.next() < 0.6 ? SP.OAK : SP.TALL);
  if (isHouses(k)) {
    for (let row = 0; row < 2; row++)
      for (let i = 0; i < n; i++) {
        const h = lotHash(b.seed, i, row);
        house(h, LW, H0);
        const P = (x: number, y: number, sp: number, s: number) =>
            row ? at(b.p0 + (i + 1) * LW - x, b.Q - b.q1 - y, sp, s) : at(b.p0 + i * LW + x, b.q0 + y, sp, s),
          T = () => (dry ? (r.next() < 0.3 ? SP.SAGUARO : SP.MESQUITE) : tree()),
          s = () => 0.5 + 0.4 * r.next();
        const m = dry ? 0.7 : 1.4;
        if (r.next() < 0.62 * m) P(3.2, D - 3.2, T(), s());
        if (r.next() < 0.5 * m) P(LW - 3.4, D - 4, T(), s());
        if (r.next() < 0.4 * m) P(LW / 2, D - 2.6, T(), s());
        if (r.next() < 0.55 * m) P(H0.side ? 3.6 : LW - 3.6, 3.4, T(), s());
        if (r.next() < 0.6) P(LW / 2 + (H0.side ? -4 : 4), H0.setback - 1.6, SP.SHRUB, 0.35 + 0.2 * r.next());
        if (k === K.RESORT) {
          P(LW * 0.2, D * 0.5, palm(), 0.8);
          P(LW * 0.9, D * 0.7, palm(), 0.8);
          P(LW * 0.5, D * 0.85, palm(), 0.7);
        }
      }
  } else if (k === K.STRIP || k === K.LOT) {
    for (let y = b.q0 + MARGIN; y < b.Q - b.q1 - 4; y += ROWS)
      for (let x = 15.5 * BAY; x < L - 4; x += 16 * BAY)
        for (const o of [2.6, 14.4])
          if (y - b.q0 + o < Q - 4.2 && r.next() < 0.6)
            at(b.p0 + x, y + o, r.next() < 0.5 ? SP.OAK : palm(), 0.5 + 0.2 * r.next());
  } else if (k === K.MIXED || k === K.CAMPUS || k === K.INDUSTRIAL) {
    const m = k === K.CAMPUS ? 26 : k === K.MIXED ? 16 : 9;
    for (let i = 0; i < m; i++) {
      const e = r.next(),
        f = r.next();
      let p = r.next() < 0.5 ? e * L : e < 0.5 ? 2.5 : L - 2.5,
        q = r.next() < 0.6 ? (f < 0.5 ? 1.3 : Q - 1.3) : f * Q;
      if (k !== K.CAMPUS && p > 3 && p < L - 3 && q > 2 && q < Q - 2) {
        p = Math.round(p / BAY) * BAY;
        q = Math.min(Q - 1.3, MARGIN + Math.round((q - MARGIN) / ROWS) * ROWS);
      } // where the corners of four bays meet
      at(b.p0 + p, b.q0 + q, tree(), 0.5 + 0.35 * r.next());
    }
  }
  // lots without a building are small parks: groups of trees between the walks that the ground shader draws from corner to corner
  if (dense)
    for (let i = 0; i < n * rows; i++) {
      const row = Math.floor(i / n);
      if (!vacant(S, b, i % n, row)) continue;
      const pc = b.p0 + ((i % n) + 0.5) * LW,
        qc = b.q0 + (row + 0.5) * D;
      if (LANDMARKS.some((l) => (place(b, pc, qc, W), hyp(l.x - W[0], l.z - W[1]) < l.r))) continue;
      for (let j = 0; j < 22; j++) {
        const p = (r.next() - 0.5) * (LW - 6),
          q = (r.next() - 0.5) * (D - 6),
          t = j < 15 ? tree() : palm(),
          s = 0.6 + 0.45 * r.next();
        if (hyp(p, q) < 11 || Math.abs(Math.abs(p / LW) - Math.abs(q / D)) * Math.min(LW, D) < 4) continue;
        at(pc + p, qc + q, t, s);
      }
    }
  if (k === K.BEACH)
    for (let t = 6; t < b.P; t += 7) if (r.next() < 0.75) at(t, -4 - 14 * r.next(), SP.COCONUT, 0.7 + 0.4 * r.next());
  if (k === K.BAYSIDE || k === K.BEACH)
    for (let i = 0; i < 9; i++)
      at(
        b.p0 + (i + r.next()) * (L / 9),
        b.q0 + (k === K.BEACH ? 4 + 6 * r.next() : Q - 4 - 8 * r.next()),
        palm(),
        0.6 + 0.3 * r.next(),
      );
}
