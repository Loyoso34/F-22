import { townLuxAt } from '../render/atmosphere/towns';
import { lerp, sat, smooth } from '../core/math';
import { weights } from './raster';
import type { WorldShape } from './shape';
import { ALB } from './tilegen';

/** Side of the squares whose means are blended, in metres. */
const CELL = 8000;
const U = new Float64Array(4),
  V = new Float64Array(4);
const SHALLOW = [0.14, 0.29, 0.27],
  DEEP = [0.03, 0.055, 0.075],
  /** roofs, streets and what stands between them */
  TOWN = [0.17, 0.165, 0.15];

/** Share of light that water throws back, by its depth in metres: from shallow over sand to deep. */
export const water = (depth: number, c: number) => lerp(DEEP[c], SHALLOW[c], Math.exp(-depth / 3.2));

/**
 * Height of the ground, the sea counting as zero, and the share of red, green and blue light it throws back. These are the layers of
 * the terrain without their patterns, as they look from far above.
 */
export function plain(S: WorldShape, x: number, z: number, o: Float64Array) {
  const h = S.base(x, z);
  o[0] = Math.max(0, h);
  if (h < 0) {
    for (let c = 0; c < 3; c++) o[c + 1] = water(-h, c);
    return o;
  }
  const [moist, tree, red] = S.biome.sample(x, z),
    arid = smooth(0.36, 0.14, moist),
    layer = (a: readonly number[], k: number) => {
      for (let c = 0; c < 3; c++) o[c + 1] += (a[c] - o[c + 1]) * k;
    };
  layer(ALB.lush, 1);
  layer(ALB.dryGrass, smooth(0.62, 0.3, moist) * (1 - arid) * 0.75);
  layer(ALB.desert, arid);
  layer(ALB.redSoil, arid * smooth(0.1, 0.7, red));
  layer(ALB.alpine, smooth(1950, 2350, h) * (1 - arid) * 0.85);
  layer(ALB.forest, smooth(0.46, 0.62, tree * 0.86 * smooth(2350, 1950, h)) * 0.88);
  if (S.clay(x, z) > 0) layer(ALB.clay, 1);
  layer(ALB.snow, smooth(2780, 3200, h));
  layer(TOWN, sat(townLuxAt(x / 1000, z / 1000) / 4) * 0.8);
  return o;
}

/** The country at large: height and colour of the ground averaged over some ten kilometres. They have no kinks along any path. */
export class Country {
  private readonly means = new Map<number, Float64Array>();
  private readonly out = new Float64Array(4);
  constructor(private readonly shape: WorldShape) {}
  private mean(i: number, j: number) {
    const k = i * 65536 + j,
      known = this.means.get(k);
    if (known) return known;
    const m = new Float64Array(4),
      o = new Float64Array(4);
    for (let b = 0.5; b < 4; b++)
      for (let a = 0.5; a < 4; a++) {
        plain(this.shape, (i + a / 4) * CELL, (j + b / 4) * CELL, o);
        for (let c = 0; c < 4; c++) m[c] += o[c] / 16;
      }
    this.means.set(k, m);
    return m;
  }
  /** Height in metres, then the share of red, green and blue light. The next call writes into the same array. */
  at(x: number, z: number) {
    const u = x / CELL - 0.5,
      v = z / CELL - 0.5,
      i = Math.floor(u),
      j = Math.floor(v),
      o = this.out.fill(0);
    weights(u - i, U, 0);
    weights(v - j, V, 0);
    for (let b = 0; b < 4; b++)
      for (let a = 0; a < 4; a++) {
        const m = this.mean(i + a - 1, j + b - 1),
          w = U[a] * V[b];
        for (let c = 0; c < 4; c++) o[c] += w * m[c];
      }
    return o;
  }
}
