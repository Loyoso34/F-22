/** Cables and ropes: camera-facing ribbons that never get thinner than a pixel and fade instead. */
import * as THREE from 'three/webgpu';
import {
  Fn,
  attribute,
  cross,
  float,
  length,
  max,
  modelWorldMatrix,
  normalize,
  saturate,
  screenUV,
  select,
  sqrt,
  dot,
  varyingProperty,
  vec2,
  vec3,
  vec4,
} from './tsl';
import { rawMaterial } from './gpu';
import { giveAway } from './thrift';
import { LAYER } from './shadows';
import { makeCurve, toClip } from './space';
import type { SurfaceDeps } from '../world/terrain';
import { hyp3 } from '../core/math';

export function wireMaterial(d: SurfaceDeps): THREE.NodeMaterial {
  const { light, atm } = d,
    F = light.frame,
    curve = makeCurve(F),
    vP = varyingProperty('vec3', 'wP'),
    vS = varyingProperty('vec4', 'wS'),
    vK = varyingProperty('vec2', 'wK');
  const vertex = Fn(() => {
    const p = modelWorldMatrix.mul(vec4(attribute('position', 'vec3'), 1)).xyz.toVar(),
      t = attribute('normal', 'vec3'),
      a = attribute('wire', 'vec3'),
      to = F.camPos.sub(p).toVar(),
      dist = length(to).toVar(),
      side = normalize(cross(t, to)).toVar(),
      w = max(a.y, dist.mul(F.pixel).mul(0.7)).toVar();
    p.addAssign(side.mul(a.x.mul(w)));
    vP.assign(p);
    vS.assign(vec4(side, a.x));
    vK.assign(
      vec2(
        saturate(a.y.div(w)).mul(select(a.z.greaterThan(5), float(0.26), float(1))),
        select(a.z.greaterThan(5), a.z.sub(10), a.z),
      ),
    );
    return toClip(curve(p));
  })();
  const fragment = Fn(() => {
    const V = F.camPos.sub(vP).toVar(),
      dist = length(V).toVar();
    V.divAssign(dist);
    const s = vS.w,
      n = normalize(vS.xyz.mul(s).add(V.mul(sqrt(max(float(1).sub(s.mul(s)), 0.02))))),
      alb = vec3(0.42, 0.42, 0.41).mul(vK.y);
    const out = alb.mul(
      light
        .lightAt(vP.y)
        .mul(light.occlusion(vP))
        .mul(saturate(dot(n, light.dir)))
        .div(Math.PI)
        .add(light.skyOn(n, vP.y)),
    );
    return vec4(atm.aerial(out, dist, screenUV), saturate(vK.x));
  })();
  return rawMaterial('wire', vertex, fragment, {
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
}
/** What a wire takes on the graphics processor for each of the eight numbers that describe it. */
export const WIRE_BYTES = (3 * 48 + 24) / 8;
/** `w`: segments of two end points, radius and brightness; 10 + brightness makes a translucent veil such as chain link. */
export function makeWires(w: Float32Array, m: THREE.NodeMaterial, radius: number): THREE.Mesh {
  const n = w.length / 8,
    P = new Float32Array(n * 12),
    T = new Float32Array(n * 12),
    A = new Float32Array(n * 12),
    I = new Uint32Array(n * 6);
  for (let i = 0; i < n; i++) {
    const o = i * 8,
      dx = w[o + 3] - w[o],
      dy = w[o + 4] - w[o + 1],
      dz = w[o + 5] - w[o + 2],
      l = hyp3(dx, dy, dz) || 1;
    for (let k = 0; k < 4; k++) {
      const e = k >> 1,
        q = i * 12 + k * 3;
      for (let j = 0; j < 3; j++) P[q + j] = w[o + e * 3 + j];
      T[q] = dx / l;
      T[q + 1] = dy / l;
      T[q + 2] = dz / l;
      A[q] = k & 1 ? 1 : -1;
      A[q + 1] = w[o + 6];
      A[q + 2] = w[o + 7];
    }
    I.set(
      [0, 1, 2, 1, 3, 2].map((v) => v + i * 4),
      i * 6,
    );
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(T, 3));
  g.setAttribute('wire', new THREE.BufferAttribute(A, 3));
  g.setIndex(new THREE.BufferAttribute(I, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), radius);
  giveAway(g);
  const o = new THREE.Mesh(g, m);
  o.layers.set(LAYER.MAIN);
  o.renderOrder = 14;
  o.name = 'wires';
  return o;
}
