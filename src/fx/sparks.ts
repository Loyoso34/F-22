import * as THREE from 'three/webgpu';
import {
  Fn,
  attribute,
  cameraProjectionMatrix,
  cameraViewMatrix,
  cross,
  exp,
  float,
  max,
  mix,
  normalize,
  saturate,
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

const MAX = 180;
/** Hot metal torn off when the airframe scrapes along the ground: short bright streaks on ballistic paths. */
export class Sparks {
  private readonly mesh: THREE.Mesh;
  private readonly buf: THREE.InstancedInterleavedBuffer;
  private i = 0;
  private t = 0;
  private until = 0;
  private readonly ref: V3 = [0, 0, 0];
  private readonly now = uniform(0);
  private readonly shift = uniform(new THREE.Vector2());
  constructor(private readonly e: RenderEngine) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.buf = new THREE.InstancedInterleavedBuffer(new Float32Array(MAX * 8), 8, 1);
    g.setAttribute('q0', new THREE.InterleavedBufferAttribute(this.buf, 4, 0));
    g.setAttribute('q1', new THREE.InterleavedBufferAttribute(this.buf, 4, 4));
    g.instanceCount = MAX;
    this.mesh = new THREE.Mesh(g, this.material());
    this.mesh.name = 'sparks';
    this.mesh.frustumCulled = false;
    this.mesh.layers.set(LAYER.MAIN);
    this.mesh.renderOrder = 45;
    this.mesh.visible = false;
    e.scene.add(this.mesh);
  }
  add(p: V3, v: V3, life: number) {
    if (this.t > this.until) {
      this.ref[0] = p[0];
      this.ref[2] = p[2];
    }
    (this.buf.array as Float32Array).set(
      [p[0] - this.ref[0], p[1], p[2] - this.ref[2], this.t, v[0], v[1], v[2], life],
      (this.i++ % MAX) * 8,
    );
    this.buf.needsUpdate = true;
    this.until = Math.max(this.until, this.t + life);
  }
  reset() {
    (this.buf.array as Float32Array).fill(0);
    this.buf.needsUpdate = true;
    this.until = 0;
    this.mesh.visible = false;
  }
  update(dt: number) {
    this.t += dt;
    this.now.value = this.t;
    const o = this.e.origin;
    (this.shift.value as THREE.Vector2).set(this.ref[0] - o[0], this.ref[2] - o[2]);
    this.mesh.visible = this.t < this.until;
  }
  private material() {
    const F = this.e.frame,
      vQ = varyingProperty('vec3', 'spQ');
    const vertex = Fn(() => {
      const c = attribute('position', 'vec3').xy,
        a = attribute('q0', 'vec4'),
        b = attribute('q1', 'vec4'),
        age = this.now.sub(a.w).toVar(),
        k = age.div(max(b.w, 0.01)).toVar(),
        D = 0.9;
      const at = (t: ReturnType<typeof float>) => {
        const go = float(1)
          .sub(exp(t.mul(-D)))
          .div(D);
        return vec3(a.x.add(this.shift.x), a.y, a.z.add(this.shift.y))
          .add(b.xyz.mul(go))
          .sub(vec3(0, t.mul(t).mul(4.9), 0));
      };
      const p0 = at(age).toVar(),
        p1 = at(max(age.sub(0.022), 0)).toVar(),
        ax = p0.sub(p1),
        side = normalize(cross(ax, p0.sub(F.camPos)).add(vec3(1e-6))),
        w = max(float(0.006), F.pixel.mul(p0.sub(F.camPos).length()).mul(0.7)),
        p = mix(p1, p0, c.x).add(side.mul(c.y.mul(w)));
      vQ.assign(vec3(c, k));
      const o = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(p, 1))).toVar();
      return vec4(o.xyz, select(k.lessThan(0).or(k.greaterThanEqual(1)).or(b.w.lessThan(0.01)), float(-1), o.w));
    })();
    const fragment = Fn(() => {
      const k = vQ.z,
        heat = saturate(k.oneMinus());
      return vec4(
        mix(vec3(1, 0.26, 0.04), vec3(1, 0.8, 0.48), heat).mul(
          vQ.x
            .mul(smoothstep(1, 0.2, vQ.y.abs()))
            .mul(heat)
            .mul(max(F.pre.mul(0.02), 1.4 / 20))
            .mul(34),
        ),
        0,
      );
    })();
    const m = rawMaterial('sparks', vertex, fragment, {
      transparent: true,
      blending: THREE.CustomBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    m.blendSrc = THREE.OneFactor;
    m.blendDst = THREE.OneFactor;
    m.blendEquation = THREE.AddEquation;
    return m;
  }
}
