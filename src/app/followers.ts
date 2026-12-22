import { City } from '../city/city';
import { UrbanGround } from '../city/ground';
import { BlockMap } from '../city/lattice';
import { Forest } from '../nature/forest';
import type { Session } from './session';

/** Attach every system that fills the world or follows the aircraft. Called once, before materials are finalised. */
export async function attachFollowers(s: Session) {
  const { w, e, kit, sprites } = s;
  if (w.shape.blocks) { const g = new UrbanGround(new BlockMap(w.shape.blocks), e.frame, e.noise); w.terrain.urban = g; s.city = new City(w, kit, sprites, g); s.forest = await Forest.create(w); }
}
