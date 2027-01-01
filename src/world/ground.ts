import { SURF } from '../sim/gear';
import type { GroundHit, SimWorld } from '../sim/gear';
import type { WorldShape } from './shape';
import { hyp3 } from '../core/math';

/** The world as the flight model feels it: height, slope and kind of the surface below a point, bridge decks included, and whether a point lies inside a structure. */
export function simWorld(S: WorldShape, solids: readonly ((x: number, y: number, z: number) => boolean)[]): SimWorld {
  return {
    ground(x: number, z: number, o: GroundHit, y?: number) {
      const h = S.at(x, z),
        wet = S.inland ? S.water : 0,
        top = y === undefined ? -1e9 : S.roads.deck(x, z, y + 1.5);
      if (top > Math.max(h, wet) - 0.6) {
        o.h = top;
        o.nx = o.nz = 0;
        o.ny = 1;
        o.surf = SURF.ASPHALT;
        return o;
      }
      const inWater = h < wet,
        hard = inWater ? -1 : S.paved(x, z),
        pv = hard < 0 && !inWater && S.shoulder(x, z) ? SURF.ASPHALT : hard;
      if (inWater) {
        o.h = wet;
        o.nx = 0;
        o.ny = 1;
        o.nz = 0;
        o.surf = SURF.WATER;
      } else if (pv >= 0) {
        o.h = h;
        o.nx = 0;
        o.ny = 1;
        o.nz = 0;
        o.surf = pv;
      } else {
        const e = 3,
          sx = (S.at(x + e, z) - S.at(x - e, z)) / (2 * e),
          sz = (S.at(x, z + e) - S.at(x, z - e)) / (2 * e),
          l = 1 / hyp3(sx, 1, sz);
        o.h = h;
        o.nx = -sx * l;
        o.ny = l;
        o.nz = -sz * l;
        o.surf =
          h < 1.4
            ? SURF.SAND
            : l < 0.8
              ? SURF.ROCK
              : h > 2900
                ? SURF.SNOW
                : S.clay(x, z) > 0
                  ? SURF.CLAY
                  : S.biome.sample(x, z)[0] < 0.25
                    ? SURF.DIRT
                    : SURF.GRASS;
      }
      return o;
    },
    solid(x, y, z) {
      for (const f of solids) if (f(x, y, z)) return true;
      return false;
    },
  };
}
