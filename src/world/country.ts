import { weights } from './raster';

/** Side of the squares whose mean heights are blended, in metres. */
const CELL = 8000;
const U = new Float64Array(4),
  V = new Float64Array(4);

/** Height of the country at large: the ground averaged over some ten kilometres, the sea counting as zero. It has no kinks along any path. */
export class Country {
  private readonly means = new Map<number, number>();
  constructor(private readonly ground: (x: number, z: number) => number) {}
  private mean(i: number, j: number): number {
    const k = i * 65536 + j;
    let h = this.means.get(k);
    if (h === undefined) {
      h = 0;
      for (let b = 0.5; b < 4; b++)
        for (let a = 0.5; a < 4; a++) h += Math.max(0, this.ground((i + a / 4) * CELL, (j + b / 4) * CELL)) / 16;
      this.means.set(k, h);
    }
    return h;
  }
  at(x: number, z: number): number {
    const u = x / CELL - 0.5,
      v = z / CELL - 0.5,
      i = Math.floor(u),
      j = Math.floor(v);
    weights(u - i, U, 0);
    weights(v - j, V, 0);
    let h = 0;
    for (let b = 0; b < 4; b++) for (let a = 0; a < 4; a++) h += U[a] * V[b] * this.mean(i + a - 1, j + b - 1);
    return h;
  }
}
