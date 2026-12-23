/**
 * Parked cars. The ground shader paints every bay and kerb, workers place the same cars as vehicles for the view from
 * close by. Both take a car's looks from `carHash`, which uses integers only and so agrees on every device.
 */
import { hyp } from '../core/math';
import type { WorldShape } from '../world/shape';
import { corridor } from './corridor';
import { CAR_ART, CAR_LOC, FLAG, K, isArt, toWorld } from './lattice';
import { lotHash, place } from './lots';
import type { Block } from './lots';
import { carHash } from './slots';

/** Width of a bay, pitch of the double rows, margin along the lot, length of a kerb space. */
export const BAY = 2.65,
  ROWS = 17,
  MARGIN = 2.2,
  SPACE = 6.6;
/** Highest value of the lowest ten bits of an occupied bay and an occupied kerb space, and of a lot that is planted instead of paved. */
export const BAY_MAX = 634,
  KERB_MAX = 430,
  YARD_MAX = 430;
/** Beyond this distance parked cars are only painted. */
export const PARK_FAR = 420;
/** x, y, z, heading as a unit vector, number of the car + 8192 x number of the lot. */
export const PARKED_N = 6;

const W = [0, 0],
  V = [0, 0];
export function parkedCars(
  S: WorldShape,
  k: Block,
  cx: number,
  cz: number,
  blocked: (x: number, z: number) => boolean,
  out: number[],
) {
  const { g } = k,
    stand = (id: number, lot: number) => {
      const x = W[0],
        z = W[1],
        l = hyp(V[0] - x, V[1] - z) || 1,
        hx = (V[0] - x) / l,
        hz = (V[1] - z) / l;
      if (corridor(x, z) < 3) return;
      for (let t = -2; t <= 2; t += 2) if (blocked(x + hx * t, z + hz * t)) return;
      const y = S.at(x, z);
      if (y < 0.9 || S.inland) return;
      out.push(x - cx, y + 0.03, z - cz, hx, hz, id + lot * 8192);
    };
  if (k.k === K.MIXED || k.k === K.STRIP || k.k === K.INDUSTRIAL || k.k === K.LOT) {
    const L = k.P - k.p0 - k.p1,
      Q = k.Q - k.q0 - k.q1,
      LW = L / 4,
      D = Q / 2;
    for (let row = 0; row * ROWS < Q; row++)
      for (let side = 0; side < 2; side++) {
        const oy = MARGIN + row * ROWS + (side ? 14.4 : 2.6);
        if (oy > Q - 4.2) break;
        for (let i = 1; (i + 0.5) * BAY < L - 4.2; i++) {
          const ox = (i + 0.5) * BAY;
          if (ox < 4.2 || i % 16 === 15) continue;
          if (k.k === K.MIXED) {
            const lot = Math.floor(ox / LW),
              back = oy >= Q / 2 ? 1 : 0,
              tx = ox - lot * LW,
              ty = back ? Q - oy : oy;
            if (
              Math.min(tx, LW - tx) < 3.4 ||
              Math.min(ty, D - ty) < 4.6 ||
              (carHash(lotHash(k.seed, lot, back), k.seed + 1024) & 1023) <= YARD_MAX
            )
              continue;
          }
          const id = i + side * 128 + row * 256,
            h = carHash(id, k.seed);
          if ((h & 1023) > BAY_MAX) continue;
          place(k, k.p0 + ox, k.q0 + oy, W);
          place(k, k.p0 + ox, k.q0 + oy + ((h >>> 24) & 1 ? 1 : -1), V);
          stand(id, k.seed);
        }
      }
  }
  /** One side of a street: across the street at `at`, facing the way traffic runs there. */
  const kerb = (
    alongU: boolean,
    line: number,
    on: number,
    cw: number,
    hi: number,
    mid: number,
    ahead: number,
    half: boolean,
  ) => {
    const len = alongU ? g.cu : g.cv,
      at = line + on * (cw - 1.2);
    for (let c = 0; (c + 1) * SPACE <= len; c++) {
      const t = (c + 0.5) * SPACE,
        cross = Math.min(t, len - t, half && alongU ? Math.abs(t - len / 2) : 1e9);
      if (cross < cw + 11.2) continue;
      const id = c + hi * 32 + mid * 64,
        lot = k.seed + (alongU ? 512 : 256);
      if ((carHash(id, lot) & 1023) > KERB_MAX) continue;
      if (alongU) {
        toWorld(g, k.i * g.cu + t, at, W);
        toWorld(g, k.i * g.cu + t + ahead, at, V);
      } else {
        toWorld(g, at, k.j * g.cv + t, W);
        toWorld(g, at, k.j * g.cv + t + ahead, V);
      }
      stand(id, lot);
    }
  };
  const half = k.k === K.MIDTOWN || k.k === K.CORE || k.k === K.FINANCE,
    w = (n: number, p: number) => (isArt(n, p) ? CAR_ART : CAR_LOC),
    f = k.flags;
  if (f & FLAG.W) kerb(false, k.i * g.cu, 1, w(k.i, g.au), 0, 0, -1, half);
  if (f & FLAG.E) kerb(false, (k.i + 1) * g.cu, -1, w(k.i + 1, g.au), 1, 0, 1, half);
  if (half) {
    kerb(false, (k.i + 0.5) * g.cu, -1, CAR_LOC, 0, 1, 1, half);
    kerb(false, (k.i + 0.5) * g.cu, 1, CAR_LOC, 1, 1, -1, half);
  }
  if (f & FLAG.N) kerb(true, k.j * g.cv, 1, w(k.j, g.av), 0, 0, 1, half);
  if (f & FLAG.S) kerb(true, (k.j + 1) * g.cv, -1, w(k.j + 1, g.av), 1, 0, -1, half);
}
