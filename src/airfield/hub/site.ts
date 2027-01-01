/** Lets the roofs of the airport use what the towers of the city are furnished with (src/city/towers/kit.ts). */
import { hash01 } from '../../world/noise';
import { LC, LM } from '../../render/lights';
import { Site } from '../../city/towers/kit';
import type { Ctx } from '../kit';

/** Everything is placed in the frame that the buffer of `c` has when it is built. */
export function site(c: Ctx, seed: number, lod = 0): Site {
  const at = (x: number, z: number) => {
    const { ox, oz, heading: h } = c.b;
    return [c.ox + ox + x * Math.cos(h) - z * Math.sin(h), c.oz + oz + x * Math.sin(h) + z * Math.cos(h)];
  };
  return new Site(
    {
      b: c.b,
      lod,
      lights: c.L,
      solid(x, z, hw, hd, y0, y1) {
        const p = at(x, z);
        c.S.push({ x: p[0], z: p[1], hw, hd, hdg: c.b.heading, y0: c.y + c.b.oy + y0, y1: c.y + c.b.oy + y1 });
      },
      light(x, y, z, kind, cd = 700) {
        const p = at(x, z),
          red = kind === 'beacon';
        c.L.add(
          p[0],
          c.y + c.b.oy + y,
          p[1],
          red ? LC.red : LC.white,
          cd,
          red ? { mode: LM.RED_BLINK, phase: hash01(Math.round(p[0]), Math.round(p[1]), 3) } : {},
        );
      },
    },
    seed,
  );
}
