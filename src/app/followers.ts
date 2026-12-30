import { ParkedFleet } from '../aircraft/parked';
import { Boats } from '../city/boats';
import { City } from '../city/city';
import { Highways } from '../city/highways';
import { Traffic } from '../city/traffic';
import { UrbanGround } from '../city/ground';
import { Town } from '../city/town';
import { BlockMap } from '../city/lattice';
import { Clouds } from '../weather/clouds';
import { Forest } from '../nature/forest';
import { Effects } from '../fx/effects';
import { Vision } from '../camera/vision';
import { GroundBounce } from './bounce';
import { Rhythm } from './rhythm';
import type { Session } from './session';

/** Attach every system that fills the world or follows the aircraft. Called once, before materials are finalised. */
export async function attachFollowers(s: Session) {
  const { w, e, kit, sprites } = s,
    sky = Clouds.load(w.pool);
  if (w.shape.blocks) {
    const around = Town.load(w.pool);
    const g = new UrbanGround(new BlockMap(w.shape.blocks), e.frame, e.noise);
    w.terrain.urban = g;
    const t = (s.traffic = new Traffic(w, kit, sprites));
    s.city = new City(w, kit, sprites, g, t);
    s.roads = new Highways(w, kit, sprites, t);
    t.start();
    s.boats = new Boats(w, kit, sprites);
    s.forest = await Forest.create(w);
    kit.town.fill(await around);
    kit.town.origin(e.origin);
    e.onOrigin.push((o) => kit.town.origin(o));
  }
  const c = (s.clouds = new Clouds(e, await sky));
  s.cloudAt = (p) => c.at(p);
  s.cloudShade = (p) => c.sunAt(p);
  sprites.through = (d, at) => c.through(d, at);
  new ParkedFleet(w, s.ac);
  s.followers.push(new Rhythm(), new GroundBounce(), (s.fx = new Effects(s)), (s.vision = new Vision()));
}
