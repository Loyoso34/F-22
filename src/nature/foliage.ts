/** Light on leaves, shared by modelled trees and impostors so that one can dissolve into the other. */
import { dot, float, max, mix, normalize, pow, saturate, vec3 } from '../render/tsl';
import type { N } from '../render/tsl';
import type { SurfaceDeps } from '../world/terrain';

/** `leaf` is 1 on leaves and 0 on wood; `sh` is the visibility of the sun, `alt` the height above the sea in metres. */
export function foliage(d: SurfaceDeps, o: { alb: N; n: N; V: N; ao: N; leaf: N; sh: N; alt: N }): N {
  // light that has been scattered from leaf to leaf adds about half to what single leaves send back
  const { light } = d,
    L = light.dir,
    alb = o.alb.mul(mix(float(1), float(1.5), o.leaf)).toVar(),
    nl = dot(o.n, L),
    wrap = mix(
      saturate(nl),
      saturate(nl.mul(0.62).add(0.38))
        .mul(saturate(nl.mul(0.62).add(0.38)))
        .mul(1.05),
      o.leaf,
    );
  // sunlight passing through leaves is yellower and strongest when looking towards the sun; some of it diffuses through the whole crown
  const thru = pow(saturate(dot(o.V, L).negate()), 4)
      .mul(0.85)
      .add(0.24)
      .mul(o.leaf),
    H = normalize(o.V.add(L)),
    gloss = pow(saturate(dot(o.n, H)), 24)
      .mul(0.0045)
      .mul(o.leaf)
      .mul(saturate(nl.mul(4)));
  // seen from where the sun stands, leaves hide the shadows they cast on each other (the hot spot of real crowns)
  const hot = pow(saturate(dot(o.V, L)), 7)
      .mul(0.85)
      .mul(o.leaf)
      .add(1),
    E = light.lightAt(o.alt).mul(o.sh).mul(o.ao.mul(0.62).add(0.38)),
    amb = light
      .skyOn(normalize(o.n.add(vec3(0, 0.25, 0))), o.alt)
      .mul(o.ao)
      .add(
        light.floor
          .mul(max(o.n.y.mul(-0.5).add(0.5), 0))
          .mul(0.5)
          .mul(o.ao),
      );
  return alb
    .mul(E.mul(wrap).mul(hot).div(Math.PI))
    .add(alb.mul(vec3(1.55, 1.35, 0.55)).mul(E.mul(thru).mul(0.45 / Math.PI)))
    .add(E.mul(gloss))
    .add(alb.mul(amb.mul(float(1).add(o.leaf.mul(0.1)))));
}
