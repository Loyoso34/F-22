/** Towers: from a line of the plan to everything that stands on the lot. */
import type { Build } from '../buildings';
import { MeshBuf } from '../mesh';
import { base, park } from './bases';
import { HOME, WORK } from './families';
import { Site } from './kit';
import type { Spec } from './plan';
import { bounds } from './shell';

/** The tower of a plan on a lot of W x D metres: its foot, and where on the lot it stands. */
function stand(s: Site, W: number, D: number, o: Spec) {
  const r = s.dice(0),
    m = 5,
    room = { w: (o.turn ? D : W) - 2 * m, d: (o.turn ? W : D) - 2 * m },
    t = (o.home ? HOME : WORK)[o.family](s, o.H, room),
    foot = o.turn ? t.foot.map(([x, z]) => [-z, x]) : t.foot,
    f = bounds(foot),
    // homes stand at the back of their deck, so that the pool lies in the sun
    free = Math.max(0, D / 2 - m - f.z1),
    side = Math.max(0, W / 2 - m - Math.max(f.x1, -f.x0)),
    oz = o.base ? free * (t.home ? 1 : 0.4) : free * 0.35,
    ox = side * r.range(-0.5, 0.5);
  return { t, foot, f, ox, oz };
}
/** Builds on a lot of W x D metres around the origin of the current frame, front at -z. */
export function skyscraper(q: Build, seed: number, W: number, D: number, o: Spec) {
  const s = new Site(q, seed),
    { t, foot, ox, oz } = stand(s, W, D, o),
    y0 = base(s, { ...t, foot }, { w: W, d: D }, o.base, ox, oz);
  s.within(ox, oz, o.turn ? Math.PI / 2 : 0, () => t.build(y0, Math.max(o.H, y0 + 24)));
}
/** Box around the foot of the same tower, without building it: middle and half extents on the lot. */
export function extents(seed: number, W: number, D: number, o: Spec) {
  const q = { b: new MeshBuf(1), lod: 1, solid() {}, light() {} } as unknown as Build,
    { f, ox, oz } = stand(new Site(q, seed), W, D, o);
  return { x: ox + (f.x0 + f.x1) / 2, z: oz + (f.z0 + f.z1) / 2, w: (f.x1 - f.x0) / 2, d: (f.z1 - f.z0) / 2 };
}
export { park, Site };
