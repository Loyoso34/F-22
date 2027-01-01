/** The control tower: eight white ribs that rise from the ground like the stem of a royal palm and open under a round cab, 92 metres up to the tip of its mast. */
import { DEG } from '../../core/math';
import { LC, LM } from '../../render/lights';
import { MAT } from '../../city/mesh';
import { antennas, bed, machines, spire } from '../../city/towers/kit';
import { RX } from '../../city/towers/recipes';
import { oval } from '../../city/towers/shell';
import type { P2 as P } from '../../city/towers/shell';
import { HUB } from '../../world/hub';
import type { Cluster } from '../kit';
import { band, board, curve, letters, mix, rail, sheet, shelf } from './shapes';
import { site } from './site';

export function tower(cluster: Cluster) {
  const [x, z] = HUB.tower;
  cluster(x, z, (c) => {
    const { b } = c,
      s = site(c, 4711),
      circle = (d: number, n = 28) =>
        Array.from({ length: n + 1 }, (_, i) => [
          Math.sin((i / n) * 2 * Math.PI) * d,
          -Math.cos((i / n) * 2 * Math.PI) * d,
        ]),
      /** distance of the ribs from the axis, and how deep they are */
      out = curve([0, 9.4], [12, 7.2], [34, 5.4], [52, 5.7], [64, 8], [71, 11.4]),
      deep = curve([0, 2.6], [30, 1.5], [55, 1.5], [71, 2.2]);
    b.frame(0, 0, 0, 90 * DEG);
    // ---- offices around its foot under a planted roof
    band(b, circle(25), 0, 8.4, { rx: RX.TALLGRID, col: 0, seed: 11 });
    b.use(MAT.STEEL, 0, 11);
    shelf(b, circle(27), circle(24.8), 9.2);
    band(b, circle(27), 8.4, 9.2, { mat: MAT.STEEL, col: 0, seed: 11 });
    b.use(MAT.SLAB, 5, 11, 26);
    shelf(b, circle(27), circle(24.8), 8.4, false);
    band(b, [...circle(24.8)].reverse(), 8.5, 9.2, { mat: MAT.CONCRETE, col: 1, seed: 11 });
    b.use(MAT.FLAT, 1, 11, 2);
    b.cap(circle(24.8).slice(0, -1), 8.6);
    for (const [a, w] of [
      [45, 11],
      [150, 13],
      [225, 10],
    ]) {
      const p = [Math.sin(a * DEG) * 17, -Math.cos(a * DEG) * 17];
      bed(s, oval(w, w * 0.8, 16).map((q) => [q[0] + p[0], q[1] + p[1]]) as P[], 8.6, 0.5);
    }
    machines(s, 0, 17.5, 16, 7, 8.6, 3);
    b.use(MAT.CONCRETE, 0, 12);
    b.box(0, -26.5, 11, 7, 3.6, 4.1, true, true);
    board(b, (r, u) => [-r, 6.4 + u, -27.1], 15, 1.9, 25, 40);
    b.use(MAT.METAL, 0, 12, 170);
    letters(b, 'KMDI TOWER', 1.15, (r, u) => [-r, 6.4 + u, -27.16], 0.15);
    // ---- shaft: a core with narrow windows and the ribs around it
    band(b, circle(3.7, 16), 8, 72, { rx: RX.LOUVRE, col: 31, seed: 13 });
    for (let i = 0; i < 8; i++) {
      const a = (i + 0.5) * 45 * DEG,
        [dx, dz] = [Math.sin(a), -Math.cos(a)],
        [ex, ez] = [Math.cos(a), Math.sin(a)],
        /** corner of the rib at height y: `o` 0 on its outer face, 1 on its inner one; `t` its two sides */
        C = (y: number, o: number, t: number) => {
          const d = out(y) - o * deep(y),
            w = mix(1.5, 1.05, Math.min(1, y / 40)) * (1 - 0.35 * o) * t;
          return [dx * d + ex * w, y, dz * d + ez * w];
        },
        side = (f: (u: number) => [number, number]) =>
          sheet(
            b,
            1,
            14,
            (u, v) => {
              const [o, t] = f(u);
              return C(Math.max(0, Math.min(71, v * 71)), o, t);
            },
            (u, v) => [u * 2.2 + 0.1, v * 71],
          );
      b.use(MAT.CONCRETE, 0, 14 + i);
      side((u) => [0, 1 - 2 * u]);
      side((u) => [u, -1]);
      side((u) => [1 - u, 1]);
      side((u) => [1, 2 * u - 1]);
    }
    b.use(MAT.STEEL, 0, 22);
    for (const y of [22, 43, 60]) {
      const d = out(y) - deep(y) + 0.3;
      shelf(b, circle(d), circle(3.6), y);
      shelf(b, circle(d), circle(3.6), y - 0.7, false);
      band(b, circle(d), y - 0.7, y, { mat: MAT.STEEL, col: 0, seed: 22 });
    }
    // ---- technical floor, gallery, cab
    b.use(MAT.STEEL, 0, 23);
    shelf(b, circle(12.6), circle(3.6), 71, false, 0.7);
    band(b, circle(12.6), 71, 72, { mat: MAT.STEEL, col: 0, seed: 23 });
    band(b, circle(11.4), 72, 75.4, { rx: RX.LANTERN, col: 0, seed: 24 });
    b.use(MAT.STEEL, 0, 23);
    shelf(b, circle(12.6), circle(11.3), 72);
    shelf(b, circle(13), circle(11.3), 75.4, false, 0.8);
    band(b, circle(13), 75.4, 76.1, { mat: MAT.STEEL, col: 0, seed: 23 });
    b.use(MAT.FLAT, 1, 23, 1);
    shelf(b, circle(13), circle(8), 76.1);
    b.use(MAT.CONCRETE, 1, 23);
    band(b, circle(8.6, 24), 76.1, 77.2, { mat: MAT.CONCRETE, col: 0, seed: 25 });
    // panes that lean outwards so that nothing is mirrored in them
    band(b, circle(8.6, 24), 77.2, 81.8, { rx: RX.PANE, col: 51, seed: 26 }, 1.7);
    b.more(() => {
      b.use(MAT.STEEL, 31, 27);
      const r0 = circle(8.65, 24),
        r1 = circle(10.35, 24);
      for (let i = 0; i < 24; i += 2) rail(b, [r0[i][0], 77.2, r0[i][1]], [r1[i][0], 81.8, r1[i][1]], 0.12);
      const e = circle(12.7, 24);
      for (let i = 0; i < 24; i++) {
        rail(b, [e[i][0], 77.2, e[i][1]], [e[i + 1][0], 77.2, e[i + 1][1]], 0.07);
        rail(b, [e[i][0], 76.65, e[i][1]], [e[i + 1][0], 76.65, e[i + 1][1]], 0.05);
        rail(b, [e[i][0], 76.1, e[i][1]], [e[i][0], 77.2, e[i][1]], 0.07);
      }
    });
    b.use(MAT.SLAB, 5, 28, 12);
    shelf(b, circle(11.6), circle(8), 81.8, false);
    band(b, circle(11.6), 81.8, 82.9, { mat: MAT.STEEL, col: 0, seed: 28 });
    b.use(MAT.FLAT, 0, 28, 0);
    b.cap(circle(11.6).slice(0, -1), 82.9);
    // consoles, glow of the screens
    b.use(MAT.STEEL, 7, 29);
    band(b, circle(6.8, 20).reverse(), 77.2, 78.3, { mat: MAT.STEEL, col: 7, seed: 29 });
    b.use(MAT.LAMP, 45, 29, 4);
    shelf(b, circle(6.8, 20), circle(6.2, 20), 78.3);
    // ---- roof: radome of the ground radar, aerials, mast
    b.use(MAT.CONCRETE, 0, 30);
    b.cyl(-3.4, 2, 1.3, 1.3, 82.9, 84.4, 12);
    sheet(
      b,
      14,
      8,
      (u, v) => {
        const a = -u * 2 * Math.PI,
          e = mix(-0.9, 1.55, v);
        return [-3.4 + Math.sin(a) * 2.4 * Math.cos(e), 86 + 2.4 * Math.sin(e), 2 - Math.cos(a) * 2.4 * Math.cos(e)];
      },
      (u, v) => [u * 12, v * 6],
    );
    antennas(s, 4.4, 3.6, 82.9, 1);
    antennas(s, 3.4, -4.6, 82.9, 2);
    machines(s, 0.5, -0.4, 5, 3, 82.9, 4);
    spire(s, 1.2, 5.6, 82.9, 9.4, 0.3);
    for (let i = 0; i < 4; i++) {
      const a = i * 90 * DEG;
      for (const [y, d] of [
        [83.2, 11.4],
        [44, out(44) + 0.2],
      ])
        c.L.add(x + Math.sin(a) * d, c.y + y, z - Math.cos(a) * d, LC.red, 700, {
          mode: LM.RED_BLINK,
          phase: i * 0.02,
        });
    }
    // the ribs are lit from below at night
    for (let i = 0; i < 8; i++) {
      const a = (i + 0.5) * 45 * DEG;
      c.L.add(x + Math.sin(a) * 13, c.y + 9.6, z - Math.cos(a) * 13, LC.white, 60);
    }
    c.M.push(x, z + 24, 12, 0.25, x, z - 24, 12, 0.25);
    c.S.push({ x, z, hw: 24, hd: 24, hdg: 0, y0: c.y, y1: c.y + 9.5 });
    c.S.push({ x, z, hw: 7, hd: 7, hdg: 0, y0: c.y, y1: c.y + 71 });
    c.S.push({ x, z, hw: 11.5, hd: 11.5, hdg: 0, y0: c.y + 71, y1: c.y + 93 });
  });
}
