/** Light on leaves, shared by modelled trees and impostors so that one can dissolve into the other. */
import { dot, float, max, mix, normalize, pow, saturate, vec3 } from '../render/tsl';
import type { N } from '../render/tsl';
import type { SurfaceDeps } from '../world/terrain';

/** `leaf` is 1 on leaves and 0 on wood; `sh` is the visibility of the sun. */
export function foliage(d: SurfaceDeps, o: { alb: N; n: N; V: N; ao: N; leaf: N; sh: N; light: N }): N {
  const { light } = d, L = light.dir, nl = dot(o.n, L), wrap = mix(saturate(nl), saturate(nl.mul(0.62).add(0.38)).mul(saturate(nl.mul(0.62).add(0.38))).mul(1.05), o.leaf);
  // sunlight passing through leaves is yellower and strongest when looking towards the sun
  const thru = pow(saturate(dot(o.V, L).negate()), 4).mul(0.85).add(0.10).mul(o.leaf), H = normalize(o.V.add(L)), gloss = pow(saturate(dot(o.n, H)), 24).mul(0.0045).mul(o.leaf).mul(saturate(nl.mul(4)));
  const E = o.light.mul(o.sh).mul(o.ao.mul(0.80).add(0.20)), amb = light.skyDiffuse(normalize(o.n.add(vec3(0, 0.25, 0)))).mul(o.ao).add(light.ground.mul(max(o.n.y.mul(-0.5).add(0.5), 0)).mul(0.5).mul(o.ao));
  return o.alb.mul(E.mul(wrap).div(Math.PI)).add(o.alb.mul(vec3(1.55, 1.35, 0.55)).mul(E.mul(thru).mul(0.55 / Math.PI))).add(E.mul(gloss)).add(o.alb.mul(amb.mul(float(1).add(o.leaf.mul(0.35))))).add(o.alb.mul(light.local(vec3(0), o.n).mul(0)));
}
