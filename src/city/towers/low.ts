/** What stands between the towers: apartment houses around a garden court, and shops under a planted roof. */
import { clamp } from '../../core/math';
import { MAT } from '../mesh';
import { base, hall } from './bases';
import { WHITE, homeRoof, storeys } from './details';
import type { Room } from './families';
import { bed, hedge, tree } from './kit';
import type { Site } from './kit';
import { RX } from './recipes';
import { basin, energy, garden } from './roofs';
import { bounds, bow, crescent, inset, inside, move, rect, soften, turn, wave } from './shell';
import type { P2 } from './shell';

/** Two tall storeys of glass with a garden on top. */
export const arcade = (s: Site, o: Room) => void base(s, { foot: rect(2, 2), home: true, build() {} }, o, 2, 0, 0);

/** Apartments of `H` metres in two or three wings of different height, with a pool and trees between them. */
export function boutique(s: Site, o: Room, H: number) {
  const { b, id } = s,
    r = s.dice(570),
    w = o.w - 6,
    d = o.d - 6,
    t = r.range(15, 18),
    f = r.chance(0.5) ? 1 : -1,
    rx = r.pick([RX.CONDO, RX.VERANDA, RX.LOGGIA, RX.BAYS, RX.RIBBON]),
    col = r.pick([...WHITE, 50, 49]),
    metal = r.pick([51, 48, 54]),
    round = rx === RX.CONDO || rx === RX.VERANDA || rx === RX.RIBBON,
    soft = (p: P2[]) => (round ? soften(p, 3.2, s.lod > 1 ? 2 : 5) : p),
    form = r.int(4),
    n = s.seg(22),
    low = r.range(0.55, 0.75),
    // each wing with its share of the height, and the garden: middle, size
    [wings, g]: [[P2[], number][], number[]] =
      form === 0
        ? // around a court that opens to one side
          [
            [
              [soft(rect(w, t, 0, d / 2 - t / 2)), 1],
              [soft(rect(t, d - t - 1.2, f * (w / 2 - t / 2), -t / 2 - 0.6)), low],
              [soft(rect(t, (d - t) * 0.62, -f * (w / 2 - t / 2), d / 2 - t - 1.2 - (d - t) * 0.31)), low * 0.8],
            ],
            [0, -t / 2, w - 2 * t - 8, d - t - 8],
          ]
        : form === 1
          ? // two bars side by side, one pushed forward
            [
              [
                [soft(rect(t, d * 0.84, -f * (w / 2 - t / 2 - 2), d * 0.06)), 1],
                [soft(rect(t, d * 0.84, f * (w / 2 - t / 2 - 2), -d * 0.06)), low + 0.12],
              ],
              [0, 0, w - 2 * t - 12, d * 0.8],
            ]
          : form === 2
            ? // a crescent around its garden
              [
                [
                  [turn(move(crescent(w * 1.12, t, w * 0.62, n), 0, -w * 0.3), Math.PI), 1],
                  [soft(rect(w * 0.42, t * 0.9, -f * w * 0.24, -d / 2 + t * 0.45)), low * 0.7],
                ],
                [f * w * 0.12, -d * 0.12, w * 0.44, d * 0.34],
              ]
            : // a wave along the street behind it
              [
                [
                  [move(wave(w, t, 3.4, 1.15, r.range(0, 6), n), 0, d / 2 - t / 2 - 3.6), 1],
                  [
                    move(bow(w * 0.36, t * 0.8, 3, 3, Math.max(4, n >> 1)), f * w * 0.28, -d / 2 + t * 0.4 + 3),
                    low * 0.72,
                  ],
                ],
                [-f * w * 0.16, -d * 0.18, w * 0.5, d * 0.36],
              ];
  wings.forEach(([p, k], i) => {
    const y0 = 5.4,
      Y = storeys(y0, clamp(H * k, 16, 42), rx);
    hall(s, p, y0, 1.7, col === 49 || col === 50 ? 0 : col, metal);
    const slab = form > 1 && !i;
    if (slab) s.bent(p, 0, Y);
    else s.block(p, 0, y0);
    s.tube(p, y0, Y, rx, col, {}, !slab);
    (i === 0 ? homeRoof : r.chance(0.5) ? garden : energy)(s, p, Y, 3 + i);
  });
  // ---- the garden
  const [x, z, gw, gd] = g,
    wide = gw > gd,
    q = s.dice(571);
  s.upto(2, () => {
    b.use(MAT.LAWN, 32, id);
    b.flat(x - gw / 2, z - gd / 2, x + gw / 2, z + gd / 2, 0.14);
  });
  basin(
    s,
    x + (wide ? -f * gw * 0.2 : 0),
    z + (wide ? 0 : -gd * 0.2),
    wide ? gw * 0.42 : gw * 0.55,
    wide ? gd * 0.5 : gd * 0.42,
    0.1,
    q.int(4),
    0.4,
    q.pick([45, 56]),
  );
  bed(
    s,
    soften(rect(gw * 0.34, gd * 0.34, x + (wide ? f * gw * 0.28 : 0), z + (wide ? 0 : gd * 0.26)), 2.4, 3),
    0.1,
    0.5,
    MAT.HEDGE,
  );
  for (let i = 0; i < 4; i++) {
    const X = x + (i & 1 ? 1 : -1) * gw * 0.46,
      Z = z + (i > 1 ? 1 : -1) * gd * 0.44,
      h = q.range(5.5, 9);
    if (wings.some(([p]) => inside(inset(p, -3), X, Z))) continue;
    if (i % 3) tree(s, X, 0.1, Z, h, i);
    else s.palm(X, 0.1, Z, h * 1.3, i);
  }
  const e = bounds(rect(o.w, o.d));
  for (const k of [-1, 1]) hedge(s, k * o.w * 0.3, e.z0 + 1.4, o.w * 0.24, 1.3, 0, 1.1);
  for (let i = 0; i < 6; i++) s.palm((i / 5 - 0.5) * (o.w - 8), 0, e.z0 + 1.2, q.range(8, 11), 10 + i);
}
