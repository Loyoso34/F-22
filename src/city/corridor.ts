/** Distance to the main roads that cut through the street grids. The network is handed over once per worker. */
import type { RoadNet } from '../world/roads';
let net: RoadNet | null = null;
export const useRoads = (n: RoadNet) => {
  net = n;
};
/** Metres from the edge of the nearest main road or ramp, negative on it; large when none is within `m` (at most 70). */
export function corridor(x: number, z: number, m = 70): number {
  return net && net.near(x, z) && net.d < m ? net.d : 1e9;
}
/** Has this spot, `h` metres high, to stay clear of trees because a main road runs beside it? Not above tunnels and not below tall viaducts. */
export function roadside(x: number, z: number, h: number, m: number): boolean {
  if (corridor(x, z) >= m) return false;
  const p = net!.path!,
    i = net!.i;
  return !(p.deep[i] > 2 && p.deep[i + 1] > 2) && net!.y - h < 22;
}
