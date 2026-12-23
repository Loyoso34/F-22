import * as THREE from 'three/webgpu';
import {
  Fn,
  attribute,
  cameraProjectionMatrix,
  cameraViewMatrix,
  cross,
  dot,
  float,
  fract,
  length,
  max,
  mix,
  normalize,
  saturate,
  screenUV,
  select,
  smoothstep,
  uniform,
  varyingProperty,
  vec3,
  vec4,
} from '../render/tsl';
import type { V3 } from '../core/math';
import { rawMaterial } from '../render/gpu';
import type { RenderEngine } from '../render/engine';
import { LAYER } from '../render/shadows';
import { hyp3 } from '../core/math';

const MAX = 1500,
  BOX: V3 = [34, 24, 34],
  FALL = 8.6;
/** Falling rain around the camera. Drops keep their place in the world: the box wraps, the drops do not follow. */
export class Rain {
  private readonly mesh: THREE.Mesh;
  private readonly geo: THREE.InstancedBufferGeometry;
  private readonly flow = uniform(new THREE.Vector3());
  private readonly rel = uniform(new THREE.Vector3());
  private readonly near = uniform(0.5);
  private readonly off: V3 = [0, 0, 0];
  private readonly last: V3 = [0, 0, 0];
  private readonly vel: V3 = [0, 0, 0];
  constructor(private readonly e: RenderEngine) {
    const g = (this.geo = new THREE.InstancedBufferGeometry()),
      D = new Float32Array(MAX * 4);
    let s = 9;
    const r = () => (s = (s * 48271) % 2147483647) / 2147483647;
    for (let i = 0; i < D.length; i++) D[i] = r();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('seed', new THREE.InstancedBufferAttribute(D, 4));
    g.instanceCount = 0;
    this.mesh = new THREE.Mesh(g, this.material());
    this.mesh.name = 'rain';
    this.mesh.frustumCulled = false;
    this.mesh.layers.set(LAYER.MAIN);
    this.mesh.renderOrder = 58;
    this.mesh.visible = false;
    e.scene.add(this.mesh);
  }
  /** amount 0..1, camera position in world metres; `inside` keeps drops out of the cockpit. */
  update(amount: number, wind: V3, inside: boolean, dt: number) {
    const c = this.e.camAbs,
      jump = hyp3(c[0] - this.last[0], c[1] - this.last[1], c[2] - this.last[2]) > 60;
    this.mesh.visible = amount > 0.02;
    this.geo.instanceCount = Math.round(MAX * Math.min(1, amount));
    if (dt > 0)
      for (let i = 0; i < 3; i++) {
        const v = jump ? this.vel[i] : (c[i] - this.last[i]) / dt;
        this.vel[i] += (v - this.vel[i]) * Math.min(1, dt * 14);
        const fall = i === 1 ? -FALL : wind[i];
        this.off[i] = (((this.off[i] + fall * dt - (jump ? 0 : c[i] - this.last[i])) % BOX[i]) + BOX[i]) % BOX[i];
      }
    this.last[0] = c[0];
    this.last[1] = c[1];
    this.last[2] = c[2];
    (this.flow.value as THREE.Vector3).set(this.off[0], this.off[1], this.off[2]);
    (this.rel.value as THREE.Vector3).set(wind[0] - this.vel[0], -FALL - this.vel[1], wind[2] - this.vel[2]);
    this.near.value = inside ? 3.4 : 0.6;
  }
  private material() {
    const { light, atm, frame: F } = this.e,
      vQ = varyingProperty('vec4', 'rnQ'),
      vP = varyingProperty('vec3', 'rnP'),
      B = vec3(...BOX);
    const vertex = Fn(() => {
      const c = attribute('position', 'vec3').xy,
        s = attribute('seed', 'vec4'),
        p = fract(s.xyz.add(this.flow.div(B)))
          .sub(0.5)
          .mul(B)
          .toVar(),
        v = this.rel,
        sp = length(v),
        len = max(sp.mul(0.017), 0.1).min(2.6),
        ax = v.div(max(sp, 0.1)),
        q = p.sub(ax.mul(len.mul(c.x))).toVar(),
        dist = length(q).toVar(),
        w = max(float(0.0011), F.pixel.mul(dist).mul(0.55)).toVar(),
        side = normalize(cross(ax, q).add(vec3(1e-6)));
      // decided once per streak: one end behind the camera would drag the other across the screen
      const close = length(p.sub(ax.mul(dot(p, ax).clamp(0, len)))),
        edge = smoothstep(0.5, 0.36, max(p.x.div(BOX[0]).abs(), max(p.y.div(BOX[1]).abs(), p.z.div(BOX[2]).abs()))),
        keep = edge.mul(smoothstep(this.near, this.near.mul(1.6), close)).toVar();
      // thin drops are widened to a pixel and made fainter by the same factor
      const thin = float(0.0011).div(w),
        al = keep.mul(mix(float(0.75), float(0.34), saturate(len.div(2)))).mul(thin.mul(0.75).add(0.25));
      vQ.assign(vec4(c, al, 0));
      const P = q
        .add(side.mul(c.y.mul(w)))
        .add(F.camPos)
        .toVar();
      vP.assign(P);
      const o = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(P, 1))).toVar();
      return vec4(o.xyz, select(keep.lessThan(0.005), float(-1), o.w));
    })();
    const fragment = Fn(() => {
      const d = vP.sub(F.camPos),
        dist = length(d).toVar(),
        V = d.div(dist),
        a = vQ.z
          .mul(smoothstep(0, 0.25, vQ.x))
          .mul(smoothstep(1, 0.55, vQ.x))
          .mul(smoothstep(1, 0.3, vQ.y.abs()))
          .toVar(),
        f = saturate(dot(V, light.dir));
      const c = light
        .skyDiffuse(vec3(0, 1, 0))
        .mul(1.15)
        .add(light.lightAt(vP.y).mul(f.pow(12).mul(0.22).add(0.03)))
        .add(light.local(vP, V.negate()).mul(1.6));
      return vec4(atm.aerial(c, dist, screenUV).mul(a), a);
    })();
    const m = rawMaterial('rain', vertex, fragment, {
      transparent: true,
      blending: THREE.CustomBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    m.blendSrc = THREE.OneFactor;
    m.blendDst = THREE.OneMinusSrcAlphaFactor;
    m.blendEquation = THREE.AddEquation;
    return m;
  }
}
