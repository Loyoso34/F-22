import { table } from '../core/math';
import type { Snapshot } from '../sim/snapshot';
import type { Follower, Session } from './session';

/** Share of rooms with a light on, and of the usual traffic on the road, over the hours of a day. */
const lit = table(
  [0, 1.5, 4, 5.5, 7, 9, 16, 18, 20, 22, 24],
  [0.24, 0.13, 0.08, 0.16, 0.26, 0.2, 0.24, 0.4, 0.42, 0.34, 0.24],
);
const cars = table(
  [0, 2, 4.5, 6, 7.5, 9.5, 12, 15, 17, 18.5, 20.5, 22.5, 24],
  [0.3, 0.14, 0.12, 0.45, 1, 0.78, 0.76, 0.86, 1, 0.92, 0.66, 0.46, 0.3],
);
/** Lets the world follow the clock and the wind, and hands the chosen quality to everything that streams. */
export class Rhythm implements Follower {
  update(_: Snapshot, s: Session) {
    const h = s.env.hours,
      q = s.quality,
      n = s.env.now,
      to = ((n.from + 180) * Math.PI) / 180,
      w = Math.min(1.6, n.wind / 7);
    s.kit.litShare.value = lit(h);
    if (s.w.terrain.urban) s.w.terrain.urban.litShare.value = Math.min(1, lit(h) * 1.7);
    if (s.traffic) {
      s.traffic.flow.value = cars(h);
      s.traffic.detail = q.city;
    }
    if (s.city) s.city.detail = q.city;
    if (s.roads) s.roads.detail = q.city;
    if (s.boats) s.boats.detail = q.city;
    if (s.forest) {
      s.forest.detail = q.trees;
      if (s.w.terrain.urban) s.w.terrain.urban.treeFar.value = 2600 * q.trees;
      s.forest.wind.value.set(Math.sin(to) * w, -Math.cos(to) * w);
    }
  }
}
