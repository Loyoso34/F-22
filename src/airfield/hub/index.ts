/** Everything that stands at Meridian International. Its plan is in src/world/hub.ts, where the aircraft stand in plan.ts. */
import type { FieldBuild } from '../build';
import type { Cluster } from '../kit';
import { court } from './court';
import { hall } from './hall';
import { landside } from './landside';
import { piers } from './piers';
import { stands } from './stands';
import { support } from './support';
import { tower } from './tower';
import { yards } from './yards';

/** Its parts by name, so that they can also be looked at one by one. */
export const PARTS: Record<string, (cluster: Cluster, decals: FieldBuild['decals']) => void> = {
  hall,
  piers,
  stands,
  court,
  tower,
  support,
  landside,
  yards,
};
export function hub(cluster: Cluster, decals: FieldBuild['decals']) {
  for (const make of Object.values(PARTS)) make(cluster, decals);
}
