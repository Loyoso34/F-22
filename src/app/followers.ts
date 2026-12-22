import { Boats } from '../city/boats';
import { City } from '../city/city';
import { Highways } from '../city/highways';
import { Traffic } from '../city/traffic';
import { UrbanGround } from '../city/ground';
import { BlockMap } from '../city/lattice';
import { Clouds } from '../weather/clouds';
import { Forest } from '../nature/forest';
import { Rhythm } from './rhythm';
import type { Session } from './session';

/** Attach every system that fills the world or follows the aircraft. Called once, before materials are finalised. */
export async function attachFollowers(s: Session) {
  const { w, e, kit, sprites } = s, sky = Clouds.load(w.pool);
  if (w.shape.blocks) { const g = new UrbanGround(new BlockMap(w.shape.blocks), e.frame, e.noise); w.terrain.urban = g; const t = (s.traffic = new Traffic(w, kit, sprites)); s.city = new City(w, kit, sprites, g, t); s.roads = new Highways(w, kit, sprites, t); t.start(); s.boats = new Boats(w, kit, sprites); s.forest = await Forest.create(w); }
  const c = (s.clouds = new Clouds(e, await sky)); s.cloudAt = (p) => c.at(p); s.cloudShade = (p) => c.sunAt(p);
  s.followers.push(new Rhythm());
}
