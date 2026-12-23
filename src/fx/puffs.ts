import * as THREE from 'three/webgpu';
import {
  Fn,
  attribute,
  cameraProjectionMatrix,
  cameraViewMatrix,
  cameraWorldMatrix,
  cos,
  dot,
  exp,
  float,
  length,
  max,
  min,
  mix,
  normalize,
  pow,
  saturate,
  screenUV,
  select,
  sin,
  smoothstep,
  step,
  texture,
  uniform,
  varyingProperty,
  vec2,
  vec3,
  vec4,
} from '../render/tsl';
import type { V3 } from '../core/math';
import { rawMaterial } from '../render/gpu';
import type { RenderEngine } from '../render/engine';
import { LAYER } from '../render/shadows';
import { makeCurve } from '../render/space';

const MAX = 420,
  STRIDE = 16;
export type PuffKind = 'smoke' | 'dust' | 'spray' | 'fire' | 'soot';
const LOOK: Record<PuffKind, number> = { smoke: 0, fire: 1, dust: 2, spray: 3, soot: 4 };
export interface Puff {
  p: V3;
  v: V3;
  life: number;
  r0: number;
  r1: number;
  a: number;
  kind: PuffKind;
  /** height of the surface below, fades the puff into it */
  floor: number;
  /** drag 1/s */
  drag?: number;
  rise?: number;
}
/** Soft lit billows: tyre smoke, dust, spray, fire. Motion is a closed formula of age, so the CPU only writes births. */
export class Puffs {
  readonly mesh: THREE.Mesh;
  private readonly buf: THREE.InstancedInterleavedBuffer;
  private readonly geo: THREE.InstancedBufferGeometry;
  private i = 0;
  private t = 0;
  private until = 0;
  private seed = 1;
  private readonly ref: V3 = [0, 0, 0];
  private readonly now = uniform(0);
  private readonly shift = uniform(new THREE.Vector2());
  private readonly wind = uniform(new THREE.Vector3());
  constructor(private readonly e: RenderEngine) {
    const g = (this.geo = new THREE.InstancedBufferGeometry());
    g.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3),
    );
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.buf = new THREE.InstancedInterleavedBuffer(new Float32Array(MAX * STRIDE), STRIDE, 1);
    for (let i = 0; i < 4; i++) g.setAttribute('q' + i, new THREE.InterleavedBufferAttribute(this.buf, 4, i * 4));
    g.instanceCount = MAX;
    this.mesh = new THREE.Mesh(g, this.material());
    this.mesh.name = 'puffs';
    this.mesh.frustumCulled = false;
    this.mesh.layers.set(LAYER.MAIN);
    this.mesh.renderOrder = 41;
    this.mesh.visible = false;
    e.scene.add(this.mesh);
  }
  private rnd() {
    return ((this.seed = (this.seed * 16807) % 2147483647) & 0xffff) / 65536;
  }
  add(f: Puff) {
    const D = this.buf.array as Float32Array,
      o = (this.i++ % MAX) * STRIDE;
    if (this.t > this.until) {
      this.ref[0] = f.p[0];
      this.ref[2] = f.p[2];
    }
    D.set(
      [
        f.p[0] - this.ref[0],
        f.p[1],
        f.p[2] - this.ref[2],
        this.t,
        f.v[0],
        f.v[1],
        f.v[2],
        f.life,
        f.r0,
        f.r1,
        f.a,
        this.rnd() + LOOK[f.kind] * 2,
        f.floor,
        f.drag ?? 1.6,
        f.rise ?? 0,
        0,
      ],
      o,
    );
    this.until = Math.max(this.until, this.t + f.life);
    this.buf.needsUpdate = true;
  }
  reset() {
    (this.buf.array as Float32Array).fill(0);
    this.buf.needsUpdate = true;
    this.until = 0;
    this.mesh.visible = false;
  }
  update(wind: V3, dt: number) {
    this.t += dt;
    this.now.value = this.t;
    const o = this.e.origin;
    (this.shift.value as THREE.Vector2).set(this.ref[0] - o[0], this.ref[2] - o[2]);
    (this.wind.value as THREE.Vector3).set(wind[0], wind[1], wind[2]);
    this.mesh.visible = this.t < this.until;
    void this.geo;
  }
  private material() {
    const { light, atm, frame: F, noise } = this.e,
      curve = makeCurve(F),
      vQ = varyingProperty('vec4', 'fQ'),
      vP = varyingProperty('vec3', 'fP'),
      vK = varyingProperty('vec4', 'fK'),
      vE = varyingProperty('float', 'fE');
    const vertex = Fn(() => {
      const c = attribute('position', 'vec3').xy,
        a = attribute('q0', 'vec4'),
        b = attribute('q1', 'vec4'),
        s = attribute('q2', 'vec4'),
        g = attribute('q3', 'vec4'),
        age = this.now.sub(a.w).toVar(),
        k = age.div(max(b.w, 0.01)).toVar(),
        kd = max(g.y, 0.05);
      const go = float(1)
          .sub(exp(age.mul(kd).negate()))
          .div(kd),
        p = vec3(a.x.add(this.shift.x), a.y, a.z.add(this.shift.y))
          .add(b.xyz.mul(go))
          .add(this.wind.mul(age.sub(go)))
          .add(vec3(0, g.z.mul(age), 0))
          .toVar(),
        kind = s.w.mul(0.5).floor(),
        sd = s.w.sub(kind.mul(2)),
        r = mix(s.x, s.y, pow(saturate(k), 0.55)).toVar();
      const rot = sd.mul(6.283).add(age.mul(sd.sub(0.5)).mul(0.7)),
        cs = cos(rot),
        sn = sin(rot),
        q = vec2(c.x.mul(cs).sub(c.y.mul(sn)), c.x.mul(sn).add(c.y.mul(cs)));
      p.y.assign(max(p.y, g.x.add(r.mul(0.35))));
      const w = p
        .add(cameraWorldMatrix.element(0).xyz.mul(c.x.mul(r)))
        .add(cameraWorldMatrix.element(1).xyz.mul(c.y.mul(r)))
        .toVar();
      vP.assign(w);
      vQ.assign(vec4(q, sd, k));
      vE.assign(this.e.post.exposure);
      vK.assign(vec4(s.z, kind, g.x, r));
      const o = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(curve(w), 1))).toVar();
      return vec4(o.xyz, select(k.lessThan(0).or(k.greaterThanEqual(1)).or(b.w.lessThan(0.01)), float(-1), o.w));
    })();
    const fragment = Fn(() => {
      const q = vQ.xy,
        sd = vQ.z,
        k = vQ.w,
        d = vP.sub(F.camPos).toVar(),
        dist = length(d).toVar(),
        V = d.div(dist).toVar(),
        r2 = dot(q, q).toVar(),
        n = texture(noise, q.mul(0.13).add(vec2(sd.mul(7.1), sd.mul(3.7).add(k.mul(0.06))))).rg.toVar(),
        n2 = texture(noise, q.mul(0.37).add(vec2(sd.mul(2.3).sub(k.mul(0.1)), sd))).g;
      const body = smoothstep(1, 0.72, r2.sqrt()).mul(
          smoothstep(1, 0.1, r2.sqrt().add(n.x.sub(0.5).mul(1.1)).add(n2.sub(0.5).mul(0.35))),
        ),
        soft = smoothstep(0, 0.4, vP.y.sub(vK.z).div(max(vK.w, 0.1)).add(0.05)),
        near = smoothstep(0.4, 2.5, dist),
        fade = pow(saturate(k.oneMinus()), 1.3).mul(smoothstep(0, 0.04, k)),
        al = saturate(body.mul(soft).mul(near).mul(fade).mul(vK.x)).toVar();
      const R = cameraWorldMatrix,
        z = max(float(1).sub(r2), 0).sqrt(),
        nn = normalize(
          R.element(0)
            .xyz.mul(q.x.add(n.x.sub(0.5).mul(2.2)))
            .add(R.element(1).xyz.mul(q.y.add(n.y.sub(0.5).mul(2.2))))
            .add(R.element(2).xyz.mul(z.add(0.25))),
        ),
        is = (i: number) => step(vK.y.sub(i).abs(), 0.5);
      const alb = vec3(0.7, 0.71, 0.73)
        .mul(is(0))
        .add(vec3(0.06, 0.054, 0.048).mul(is(1)))
        .add(vec3(0.52, 0.41, 0.29).mul(is(2)))
        .add(vec3(0.88, 0.91, 0.93).mul(is(3)))
        .add(mix(vec3(0.066, 0.06, 0.056), vec3(0.15, 0.144, 0.138), k).mul(is(4))); // thinning smoke turns from black to grey
      const sh = light.occlusion(vP),
        c = dot(V, light.dir),
        E = light.lightAt(vP.y).mul(sh),
        wrap = saturate(dot(nn, light.dir).mul(0.55).add(0.45)),
        fwd = pow(saturate(c), 6).mul(0.6);
      const col = alb.mul(E.mul(wrap.add(fwd)).div(Math.PI).add(light.skyDiffuse(nn)).add(light.local(vP, nn))).toVar(),
        young = is(1)
          .mul(smoothstep(0.78, 0.0, k.add(n.y.mul(0.5))))
          .toVar(),
        heat = young.mul(smoothstep(0.34, 0.62, n2.mul(0.62).add(n.x.mul(0.38)).add(young.mul(0.2)))).toVar(); // tongues of flame between lanes of soot
      col.addAssign(
        mix(vec3(1, 0.19, 0.022), vec3(1, 0.58, 0.17), heat)
          .mul(heat.mul(heat))
          .mul(min(F.pre.mul(28), float(3.4).div(vE))),
      );
      return vec4(atm.aerial(col, dist, screenUV).mul(al), al);
    })();
    const m = rawMaterial('puffs', vertex, fragment, {
      transparent: true,
      blending: THREE.CustomBlending,
      depthWrite: false,
    });
    m.blendSrc = THREE.OneFactor;
    m.blendDst = THREE.OneMinusSrcAlphaFactor;
    m.blendEquation = THREE.AddEquation;
    return m;
  }
}
