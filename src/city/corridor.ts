/** Distance to the main roads that cut through the street grids. The network is handed over once per worker. */
import type { RoadNet } from '../world/roads';
let net: RoadNet | null = null;
export const useRoads = (n: RoadNet) => { net = n; };
/** Metres from the edge of the nearest main road or ramp, negative on it; large when none is within `m` (at most 70). */
export function corridor(x: number, z: number, m = 70): number { return net && net.near(x, z) && net.d < m ? net.d : 1e9; }
