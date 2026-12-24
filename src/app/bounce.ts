import { damp } from '../core/math';
import type { V3 } from '../core/math';
import { SURF } from '../sim/gear';
import type { GroundHit } from '../sim/gear';
import { CH } from '../sim/snapshot';
import type { Snapshot } from '../sim/snapshot';
import { plain, water } from '../world/country';
import type { Follower, Session } from './session';

/** Share of light that pavements, buildings and beaches throw back. Open country has the colour of its landscape, water that of its depth. */
const ALBEDO: Record<number, V3> = {
  [SURF.CONCRETE]: [0.32, 0.31, 0.29],
  [SURF.ASPHALT]: [0.11, 0.11, 0.11],
  [SURF.SAND]: [0.4, 0.35, 0.26],
  [SURF.STRUCTURE]: [0.2, 0.2, 0.2],
};
/** how far around the ground is looked at, in metres */
const REACH = 2500;
/** places looked at in turn, in units of the sampling radius */
const RING = Array.from({ length: 9 }, (_, i) =>
  i ? [Math.cos(i * 2.4) * Math.sqrt(i / 9), Math.sin(i * 2.4) * Math.sqrt(i / 9)] : [0, 0],
);

/** Share of the light from below that comes from the places looked at: from high up they are a small part of the view, and haze lies in between. */
export const nearShare = (agl: number) => Math.min(1, (REACH / (0.9 * agl)) ** 2) * Math.exp(-agl / 16000);
/** Colours the light under the aircraft by what it stands on or flies over: concrete, turquoise shallows, desert. */
export class GroundBounce implements Follower {
  private readonly avg: V3 = [0.07, 0.09, 0.1];
  private readonly hit: GroundHit = { h: 0, nx: 0, ny: 1, nz: 0, surf: 0 };
  private readonly land = new Float64Array(4);
  private i = 0;
  private fresh = true;
  reset() {
    this.fresh = true;
  }
  update(v: Snapshot, s: Session, dt: number) {
    const n = this.fresh ? RING.length : 1,
      sum: V3 = [0, 0, 0],
      agl = Math.max(1.8, v[CH.agl]),
      r = Math.min(REACH, 5 + agl * 0.9);
    for (let k = 0; k < n; k++) {
      const q = RING[(this.i = (this.i + 1) % RING.length)],
        x = v[CH.x] + q[0] * r,
        z = v[CH.z] + q[1] * r,
        g = s.w.sim.ground(x, z, this.hit),
        depth = g.surf === SURF.WATER ? Math.max(0, g.h - s.w.shape.at(x, z)) : -1,
        paved = ALBEDO[g.surf];
      if (depth < 0 && !paved) plain(s.w.shape, x, z, this.land);
      for (let c = 0; c < 3; c++) sum[c] += (depth >= 0 ? water(depth, c) : paved ? paved[c] : this.land[c + 1]) / n;
    }
    for (let c = 0; c < 3; c++) this.avg[c] = this.fresh ? sum[c] : damp(this.avg[c], sum[c], 1.1, Math.max(dt, 0.004));
    this.fresh = false;
    const G = s.e.groundAlbedo,
      k = nearShare(agl);
    s.ac.under.value.set(
      (this.avg[0] / G[0] - 1) * k,
      (this.avg[1] / G[1] - 1) * k,
      (this.avg[2] / G[2] - 1) * k,
      Math.max(0, 1 - (agl - 1.8) / 14),
    );
  }
}
