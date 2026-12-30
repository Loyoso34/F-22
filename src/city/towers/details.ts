/** Parts that many towers have in common: crowns, cornices, end walls, names, lines of light. */
import { hyp } from '../../core/math';
import { MAT } from '../mesh';
import { NAME, board } from '../parts';
import type { Site } from './kit';
import { RECIPES, RX } from './recipes';
import { HOME_ROOFS, WORK_ROOFS, ledgeGarden } from './roofs';
import { bounds, fill, inset, ledge } from './shell';
import type { P2 } from './shell';

export const storeys = (y0: number, y1: number, rx: number, k = 1) => {
    const h = RECIPES[rx].fh * k;
    return y0 + Math.max(1, Math.round((y1 - y0) / h)) * h;
  },
  /** glass of offices with the metal that goes with it */
  GLASS: readonly [number, number][] = [
    [RX.CLEAR, 51],
    [RX.SILVER, 31],
    [RX.AQUA, 0],
    [RX.OCEAN, 61],
    [RX.GREY, 54],
    [RX.FIN, 0],
    [RX.BRONZE, 48],
    [RX.FINWIDE, 60],
  ],
  WHITE = [0, 0, 0, 60, 0] as const;
export const plainRoof = (s: Site, p: P2[], y: number, salt: number) => {
  const r = s.dice(80 + salt);
  return r.pick(WORK_ROOFS)(s, p, y, salt);
};
export const homeRoof = (s: Site, p: P2[], y: number, salt: number) => {
  const r = s.dice(80 + salt);
  return r.pick(HOME_ROOFS)(s, p, y, salt);
};
export const beacons = (s: Site, p: P2[], y: number, H: number) => {
  const o = bounds(p);
  if (H < 45) return;
  if (H > 110) {
    s.q.light(o.x0 + 1, y + 1.6, o.z0 + 1, 'beacon', 400);
    s.q.light(o.x1 - 1, y + 1.6, o.z1 - 1, 'beacon', 400);
  }
  if (H > 60) s.q.light((o.x0 + o.x1) / 2, y + 8, (o.z0 + o.z1) / 2, 'beacon', H > 140 ? 2000 : 700);
};
/** Slab that juts out around an outline: cornice, canopy or floating roof. */
export const cornice = (s: Site, p: P2[], y: number, h: number, out: number, col: number, top = true) => {
  const { b, id } = s,
    o = inset(p, -out);
  s.upto(3, () => {
    b.use(MAT.CONCRETE, col, id);
    b.prism(o, y, y + h, 0, p.length > 12);
    if (top) ledge(b, o, p, y + h);
  });
  s.upto(1, () => {
    b.use(MAT.SLAB, col, id, 1);
    b.ao = 0.6;
    ledge(b, o, p, y, false);
    b.ao = 1;
  });
};

/**
 * Wall across the end of a slab, `p` seen from above. On its outer side, towards (nx, nz), it has windows up to `yw`; it ends at `y1`.
 */
export const gable = (
  s: Site,
  p: P2[],
  nx: number,
  nz: number,
  y0: number,
  yw: number,
  y1: number,
  col: number,
  rx: number,
) => {
  s.shaft(
    [
      { y: y0, p },
      { y: yw, p },
    ],
    { rx: RX.WALL, col, side: (_, x, z) => (x * nx + z * nz > 0.9 ? { rx } : undefined) },
  );
  if (y1 > yw + 0.1)
    s.shaft(
      [
        { y: yw, p },
        { y: y1, p },
      ],
      { rx: RX.WALL, col, v0: y0 },
    );
  s.upto(2, () => {
    s.b.use(MAT.CONCRETE, col, s.id);
    fill(s.b, p, y1);
  });
};
/** What the end walls of a slab are made of. */
export const ENDS = [RX.ENDS, RX.SPINE, RX.ENDS, RX.SPINE, RX.ENDS, RX.GREEN] as const;
/** Line of light along an edge, for after dark. From afar it is wider and weaker, so that it does not break up. */
export const strip = (s: Site, a: number[], c: number[], col = 60, power = 30) =>
  s.upto(2, () => {
    const t = [0.16, 0.5, 1.3][s.lod];
    s.b.use(MAT.NEON, col, s.id, Math.max(3, Math.round((power * 0.2) / t)));
    s.b.whole(() => s.b.beam(a, c, t));
  });
/** Name of a firm or hotel near the top of the longest side that looks to the street or the water. */
export const title = (s: Site, p: P2[], y: number, h: number, hotel = false) => {
  const r = s.dice(90),
    o = bounds(p),
    k = r.chance(0.5) ? 1 : -1,
    long = o.x1 - o.x0 >= o.z1 - o.z0,
    w = Math.min((long ? o.x1 - o.x0 : o.z1 - o.z0) * 0.62, h * 7),
    n = hotel ? NAME.HOTELS + r.int(NAME.HOTEL_N) : NAME.OFFICES + r.int(NAME.OFFICE_N),
    c = r.pick([0, 60, 25, 11, 45]),
    x = (o.x0 + o.x1) / 2,
    z = (o.z0 + o.z1) / 2;
  s.upto(2, () => {
    for (const e of [-1, 1])
      s.b.whole(() =>
        board(
          s.b,
          long ? x : e > 0 ? o.x1 + 0.4 : o.x0 - 0.4,
          long ? (e > 0 ? o.z1 + 0.4 : o.z0 - 0.4) : z,
          long ? 0 : e,
          long ? e : 0,
          y,
          w,
          h,
          n,
          c,
          e === k && c !== 0 ? 1 : 0,
          s.lod < 2,
        ),
      );
  });
};

/** Two set-back floors of penthouses with their terraces, and a roof on top of them. */
export function crownHome(s: Site, p: P2[], y: number, salt: number, col: number, k = 3) {
  const q = inset(p, k),
    h = 7.2;
  ledgeGarden(s, p, y, [bounds(inset(p, k * 1.4))], 10 + salt);
  s.shaft(
    [
      { y, p: q },
      { y: y + h, p: q },
    ],
    { rx: RX.TALLPANE, col: 54 },
  );
  s.block(q, y, y + h);
  cornice(s, inset(p, k * 0.45), y + h, 0.5, 0, col, false);
  const T = inset(p, k * 0.45);
  s.upto(1, () => {
    s.b.use(MAT.SLAB, 53, s.id, 1);
    s.b.ao = 0.6;
    ledge(s.b, T, q, y + h, false);
    s.b.ao = 1;
  });
  homeRoof(s, T, y + h + 0.5, salt);
  beacons(s, p, y + h + 1, y);
}
/** Glass that stands up over the roof on two sides only, higher towards one corner. */
export function screenCorner(s: Site, p: P2[], y: number, h: number, rx: number, col: number, f: number) {
  const { x0, x1, z0, z1 } = bounds(p),
    x = f > 0 ? x0 : x1,
    e = f > 0 ? x1 : x0;
  s.upto(3, () => {
    const { b, id } = s;
    b.use(MAT.FACADE, col, id, rx);
    const wall = (a: number[], c: number[]) =>
      b.whole(() => {
        const l = hyp(c[0] - a[0], c[1] - a[1]);
        for (const [m, n] of [
          [a, c],
          [c, a],
        ])
          b.quad([n[0], y, n[1]], [m[0], y, m[1]], [m[0], y + h, m[1]], [n[0], y + h, n[1]], Math.round(l / 1.5), 0);
      });
    wall([x, z0 + 0.1], [e, z0 + 0.1]);
    wall([x + 0.1 * Math.sign(e - x), z0], [x + 0.1 * Math.sign(e - x), z1]);
  });
}
