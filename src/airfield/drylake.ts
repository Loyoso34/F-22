/** Mirage Flats: a few buildings beside a dry lake. */
import { DEG } from '../core/math';
import { MAT } from '../city/mesh';
import { block, vehicle } from './kit';
import { hangar, tower } from './hangars';
import type { Airfield } from '../world/design';
import type { Ctx } from './kit';

export function lake(a: Airfield, cl: (x: number, z: number, f: (c: Ctx) => void) => void) {
  const T = [a.tower[0] * 1000, a.tower[1] * 1000],
    h = a.runways[0].hdg * DEG;
  cl(Math.round(T[0]), Math.round(T[1]), (c) => {
    const u = [Math.sin(h), -Math.cos(h)];
    for (let i = 0; i < 3; i++)
      hangar(
        c,
        T[0] - u[0] * (i * 90 + 160),
        T[1] - u[1] * (i * 90 + 160),
        h + Math.PI / 2 + Math.PI,
        60,
        48,
        17,
        i === 1 ? 1 : 0,
        5,
      );
    block(c, T[0] + 20, T[1] + 30, h, 34, 14, 2, MAT.STUCCO, 5, 3);
    tower(c, T[0], T[1], 24, false);
    for (let i = 0; i < 3; i++)
      vehicle(
        c.b,
        i ? 'pickup' : 'fuel',
        T[0] - u[0] * (60 + i * 14) - c.ox,
        0.02,
        T[1] - u[1] * (60 + i * 14) - c.oz,
        h,
        i ? 5 : 47,
        i,
      );
  });
}
