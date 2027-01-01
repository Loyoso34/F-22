/**
 * The back doors of the airport: gates in its fence, the yards of the western stores with trailers that wait for a truck, lamps and hedges along
 * the street there, and the lines that lead to hangars and to the places of the business jets. The paved ground is listed in LAND
 * (src/world/hub.ts).
 */
import { DEG } from '../../core/math';
import { MAT } from '../../city/mesh';
import { hash01 } from '../../world/noise';
import type { FieldBuild } from '../build';
import { floodMast } from '../kit';
import type { Cluster } from '../kit';
import { car, catering } from './gear';
import { gate, lamp } from './landside';
import { INK, Paint, SOLID } from './paint';
import { PLACES, trailer } from './support';

/** Its street, and where the drives of the two halls cross it. */
const Z = -5960,
  DRIVE = -6183;

export function yards(cluster: Cluster, decals: FieldBuild['decals']) {
  const g = new Paint(3500);
  // ---- edges and middle lines
  const road = (a: readonly number[], e: readonly number[], w: number) => {
    const l = Math.hypot(e[0] - a[0], e[1] - a[1]),
      nx = ((a[1] - e[1]) / l) * (w / 2),
      nz = ((e[0] - a[0]) / l) * (w / 2);
    for (const s of [-1, 1]) g.line([a[0] + nx * s, a[1] + nz * s], [e[0] + nx * s, e[1] + nz * s], 0.14, INK.white);
    g.line(a, e, 0.14, INK.yellow, 90);
  };
  road([-5800, Z], [-6586, Z], 14);
  road([-6010, -6458], [-6010, -5402], 14);
  road([-5784, -6588], [-5784, -5312], 12);
  road([-6034, -5431], [-6214, -5431], 11);
  for (const z of [-6087, -5868]) road([DRIVE, z], [DRIVE, Z + Math.sign(z - Z) * 12.5], 11);
  road([-3845, -4630], [-3845, -4575], 11);
  road([-4500, -4702], [-4500, -4604], 11);
  road([-3995, -7354], [-3995, -7556], 11);
  // the way to the private aviation crosses the pavement of the city's street
  g.line([-3845, -4576], [-3845, -4565.8], 14, 40, SOLID);
  g.line([-3851, -4576.5], [-3845.6, -4576.5], 0.5, INK.white);

  // ---- gates, each with a wall to both sides up to the fence
  for (const [x, z, hdg, name] of [
    [-6558, Z, 90, 'CARGO CITY'],
    [-3845, -4590, 0, 'PRIVATE'],
  ] as const)
    cluster(x, z, (c) => gate(c, x, z, hdg * DEG, 12.6, name));

  // ---- the street of the stores: cars of those who work here, lamps, hedges
  for (const west of [true, false])
    cluster(west ? -6360 : -5970, Z, (c) => {
      const { b } = c,
        near = (X: number) => X < -6145 === west;
      for (let i = 0; i < 150; i++) {
        const q = hash01(i, 1, 641),
          s = i % 2 ? 1 : -1,
          X = -6533 + Math.floor(i / 2) * 7.4;
        if (q > 0.7 || !near(X) || Math.abs(X + 6010) < 30 || Math.abs(X - DRIVE) < 13) continue;
        b.frame(X - c.ox, 0, Z + s * 9.6 - c.oz, s > 0 ? 0 : Math.PI);
        car(b, q);
      }
      b.frame(-c.ox, 0, -c.oz, 0);
      for (let X = -6512; X < -5830; X += 48) if (near(X)) lamp(c, X, Z + (((X + 6512) / 48) % 2 ? 13.6 : -13.6), 9);
    });
  for (const s of [-1, 1])
    cluster(-6250, Z + s * 70, (c) => {
      const { b } = c;
      b.frame(-c.ox, 0, -c.oz, 0);
      // round the car park and in front of the lawns
      b.use(MAT.HEDGE, 32, 97);
      const z = s < 0 ? -6006.6 : -5937.4;
      b.box(-6285, z, 186, 1.4, 0, 1);
      b.box(-6383.6, z + s * 21.4, 1.4, 41, 0, 1);
      b.box(-6116, Z + s * 23, 84, 1.4, 0, 1);
    });

  // ---- yards of the two halls: trailers without a truck in a row along the far edge, and masts beside them
  for (const [z, s] of [
    [-6332, 1],
    [-5634, -1],
  ])
    cluster(-6225, z, (c) => {
      c.b.frame(-c.ox, 0, -c.oz, 0);
      for (let i = 0; i < 40; i++) {
        const q = hash01(i, z, 7711);
        if (q > 0.52) continue;
        trailer(c.b, -6378 + i * 4.1 + (i > 19 ? 130 : 0), z, (q * 1.923) % 1, false);
      }
      for (const x of [-6262, -6060]) floodMast(c, x, z - s * 11.4, 20, s > 0 ? 0 : Math.PI);
    });
  // vans in front of the stores
  cluster(-5979, -5960, (c) => {
    for (const z of [-6340, -6112, -5820, -5572])
      for (let i = 0; i < 12; i++) {
        const q = hash01(i, z, 912);
        if (q > 0.42) continue;
        c.b.frame(-5979.4 - c.ox, 0, z - 88 + i * 16 - c.oz, 270 * DEG);
        catering(c.b, [0, 45, 26, 0, 28][Math.floor(q * 70) % 5], 1.2);
      }
  });
  for (const z of [-6226, -5700]) cluster(-6040, z, (c) => floodMast(c, -6040, z, 18, 90 * DEG));

  // ---- lines to the doors of the hangars, along the row of the business jets and into each of their places
  for (const [x, z] of [
    [-5530, -4740],
    [-5298, -4696],
    [-5096 + 26, -4740],
    [-4906, -4696],
  ]) {
    g.line([x, -4849], [x, z], 0.2, INK.yellow);
    if (z < -4700) for (const d of [0, 2.4]) g.line([x - 1.6, z - d], [x + 1.6, z - d], 0.3, INK.yellow);
  }
  const row = -4808;
  g.path([[-4262, -4849], [-4262, row - 14]], 0.2, INK.yellow); // prettier-ignore
  g.bend([-4262, row - 14], [-4262, row], [-4248, row], 0.2, INK.yellow);
  g.line([-4248, row], [-3442, row], 0.2, INK.yellow);
  g.bend([-3442, row], [-3428, row], [-3428, row - 14], 0.2, INK.yellow);
  g.line([-3428, row - 14], [-3428, -4849], 0.2, INK.yellow);
  // they roll in from the right behind them, 35 degrees off the row
  for (const [x, z] of PLACES) g.line([x, z], [x + (z - row) * Math.tan(35 * DEG), row], 0.16, INK.yellow);
  decals.push(...g.done());
}
