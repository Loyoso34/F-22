import * as THREE from 'three/webgpu';
import {
  Fn,
  attribute,
  cameraProjectionMatrix,
  cameraViewMatrix,
  cross,
  dFdx,
  dFdy,
  dot,
  exp,
  exp2,
  float,
  floor,
  instanceIndex,
  int,
  ivec2,
  length,
  log2,
  max,
  min,
  mix,
  pow,
  saturate,
  screenUV,
  smoothstep,
  step,
  texture,
  textureLoad,
  uniform,
  varyingProperty,
  vec2,
  vec3,
  vec4,
} from '../render/tsl';
import type { N } from '../render/tsl';
import type { V3 } from '../core/math';
import { rawMaterial } from '../render/gpu';
import type { RenderEngine } from '../render/engine';
import { LAYER } from '../render/shadows';
import { makeCurve } from '../render/space';
import { hyp3 } from '../core/math';

export interface TrailStyle {
  /** points kept */
  n: number;
  /** metres between points */
  gap: number;
  /** width in metres at birth, and growth: w = w0 + k * sqrt(age) */
  w0: number;
  grow: number;
  /** optical depth across a fresh trail */
  depth: number;
  /** ropes twist: turns per metre, 0 for diffuse trails */
  twist: number;
  /** seconds to form behind the emitter */
  onset: number;
}
/** Ribbons of condensed water left behind in the air by any number of emitters sharing one style. */
export class Trails {
  readonly mesh: THREE.Mesh;
  private readonly tex: THREE.DataTexture;
  private readonly data: Float32Array;
  private readonly head: Int32Array;
  private readonly last: Float64Array;
  private readonly live: Uint8Array;
  private readonly wind = uniform(new THREE.Vector3());
  private readonly now = uniform(0);
  private readonly shiftBy = uniform(new THREE.Vector2());
  private readonly W: number;
  private t = 0;
  private alive = 0;
  private readonly ref: V3 = [0, 0, 0];
  /** share of sunlight reaching the trails */
  readonly sun = uniform(1);
  constructor(
    private readonly e: RenderEngine,
    readonly emitters: number,
    readonly s: TrailStyle,
    name: string,
  ) {
    const n = (this.W = s.n),
      g = new THREE.InstancedBufferGeometry(),
      P: number[] = [],
      I: number[] = [];
    for (let i = 0; i < n; i++) {
      P.push(i, -1, 0, i, 1, 0);
      if (i) I.push(2 * i - 2, 2 * i - 1, 2 * i, 2 * i, 2 * i - 1, 2 * i + 1);
    }
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
    g.setIndex(I);
    g.instanceCount = emitters;
    this.data = new Float32Array(n * emitters * 2 * 4);
    this.tex = new THREE.DataTexture(this.data, n, emitters * 2, THREE.RGBAFormat, THREE.FloatType);
    this.tex.name = name;
    this.head = new Int32Array(emitters);
    this.last = new Float64Array(emitters * 3);
    this.live = new Uint8Array(emitters);
    this.mesh = new THREE.Mesh(g, this.material(name));
    this.mesh.name = name;
    this.mesh.frustumCulled = false;
    this.mesh.layers.set(LAYER.MAIN);
    this.mesh.renderOrder = 42;
    this.mesh.visible = false;
    e.scene.add(this.mesh);
  }
  private material(name: string) {
    const { light, atm, frame: F, noise } = this.e,
      s = this.s,
      W = this.W,
      curve = makeCurve(F),
      vQ = varyingProperty('vec4', 'rQ'),
      vP = varyingProperty('vec3', 'rP'),
      vL = varyingProperty('vec4', 'rL');
    // row 2k: position and birth time | row 2k+1: strength, life in seconds, distance flown
    const at = (i: N, row: N): N => textureLoad(this.tex, ivec2(i, instanceIndex.toInt().mul(2).add(row)));
    const pos = (i: N): N => {
      const a = at(i, int(0)),
        age = max(this.now.sub(a.w), 0);
      return vec3(a.x.add(this.shiftBy.x), a.y, a.z.add(this.shiftBy.y)).add(this.wind.mul(age));
    };
    const vertex = Fn(() => {
      const q = attribute('position', 'vec3'),
        i = q.x.toInt().toVar(),
        a = at(i, int(0)).toVar(),
        b = at(i, int(1)).toVar(),
        p = pos(i).toVar(),
        p0 = pos(max(i.sub(1), 0)).toVar(),
        p1 = pos(min(i.add(1), W - 1)).toVar(),
        age = max(this.now.sub(a.w), 0).toVar(),
        wide = float(s.w0).add(age.sqrt().mul(s.grow)).toVar();
      const T = p1.sub(p0).toVar(),
        V = p.sub(F.camPos).toVar(),
        side = cross(T, V).toVar(),
        L = length(side).toVar(),
        dist = length(V).toVar(),
        vis = max(wide, dist.mul(F.pixel).mul(0.8)).toVar();
      side.assign(side.div(max(L, 1e-4)));
      const P = p.add(side.mul(q.y.mul(vis)).mul(step(1e-3, L))).toVar();
      vP.assign(P);
      const fade = smoothstep(s.onset * 0.3, s.onset * 2.4, age)
        .pow(2.2)
        .mul(smoothstep(1, 0.45, age.div(max(b.y, 0.05))))
        .mul(b.x);
      // seen along its length a trail is much deeper than across
      const along = min(float(1).div(max(L.div(max(length(T).mul(dist), 1e-3)), 0.12)), 6);
      const deep = fade.mul(wide.div(vis)).mul(float(s.w0).div(wide).pow(0.62)).toVar();
      vQ.assign(vec4(q.y, b.z, deep.mul(along), wide));
      // the light in the axes of the cross-section: along the ribbon and towards the camera
      const face = cross(side, T)
        .div(max(length(T), 1e-3))
        .toVar();
      vL.assign(
        vec4(
          dot(side, light.dir),
          dot(face, light.dir).mul(dot(face, V).sign().negate()),
          deep,
          L.div(max(length(T).mul(dist), 1e-3)),
        ),
      );
      // points never written lie on top of each other; moving them behind the camera would drag the last segment across the sky
      return cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(curve(P), 1)));
    })();
    const fragment = Fn(() => {
      const d = vP.sub(F.camPos).toVar(),
        dist = length(d).toVar(),
        V = d.div(dist),
        v = vQ.x,
        u = vQ.y,
        rope =
          s.twist > 0
            ? u
                .mul(s.twist * 6.283)
                .sin()
                .mul(0.22)
            : float(0),
        // looking along a thin veil one sees through so many billows that none of them stands out; a dense trail hides
        // all but the nearest
        whole = s.twist > 0 ? float(1) : max(smoothstep(0.07, 0.34, vL.w), saturate(vL.z.mul(s.depth * 0.8))),
        m = v.mul(vQ.w).div(s.w0).toVar(),
        l = u.div(s.w0).toVar();
      // Billows are about as long as wide, foreshortened ones too, because the nearer hide part of the farther. So the
      // pattern grows along the trail with the angle of view, in octaves that stay fixed to the air and run into each other.
      const k = max(log2(max(vL.w, 0.01)).negate(), 0).toVar(),
        k0 = floor(k).toVar(),
        f = smoothstep(0.15, 0.85, k.sub(k0)).toVar(),
        even = float(1)
          .div(f.mul(f).add(f.oneMinus().mul(f.oneMinus())).sqrt())
          .mul(whole)
          .toVar(),
        gx = vec2(dFdx(l), dFdx(m)).toVar(),
        gy = vec2(dFdy(l), dFdy(m)).toVar();
      const billows = (along: number, across: number, off: N): N => {
        const at = (o: N): N => {
          const per = vec2(exp2(o.negate()).div(along), 1 / across).toVar();
          return texture(noise, vec2(l, m).mul(per).add(vec2(0, off)))
            .grad(gx.mul(per), gy.mul(per))
            .sub(0.5);
        };
        return mix(at(k0), at(k0.add(1)), f).mul(even);
      };
      const nz = billows(74, 41, l.div(911)).r.toVar(),
        nf = billows(17, 13, float(0.4)).g.toVar(),
        // from ahead or behind the trail is opaque, and only light and shadow tell its billows apart
        front = s.twist > 0 ? float(0) : smoothstep(0.42, 0.12, vL.w).toVar();
      const r = v
          .add(rope)
          .add(nz.mul(front.mul(0.5).add(0.55)))
          .add(nf.mul(front.mul(0.35).add(0.3))),
        prof = exp(r.mul(r).mul(-3.4)).mul(smoothstep(1, 0.72, v.abs())),
        tau = prof
          .mul(vQ.z)
          .mul(s.depth)
          .mul(nz.mul(1.5).add(nf.mul(0.9)).add(1).max(0.06))
          .toVar(),
        a = saturate(
          float(1)
            .sub(exp(tau.negate()))
            .mul(smoothstep(0.6, 3.5, dist)),
        ).toVar();
      const c = dot(V, light.dir),
        hg = (g: number) =>
          float((1 - g * g) / (4 * Math.PI)).div(pow(max(float(1 + g * g).sub(c.mul(2 * g)), 1e-3), 1.5)),
        L = light.lightAt(vP.y).mul(this.sun).mul(light.occlusion(vP));
      // a dense trail has a lit and a shaded side like any cloud; its billows catch the light one by one
      const nl = v
          .mul(vL.x)
          .add(saturate(v.mul(v).oneMinus()).sqrt().mul(vL.y))
          .add(nf.mul(front.mul(1.2).add(0.9)))
          .add(nz.mul(front.mul(1.4).add(0.6))),
        dense = saturate(vL.z.mul(s.depth * 0.5)).toVar(),
        lit = mix(float(1), smoothstep(-1.1, 0.8, nl).mul(0.62).add(0.38), dense),
        // the light of all the other billows fills the gaps with a bluish grey
        gaps = mix(
          vec3(0.62, 0.67, 0.75),
          vec3(1),
          smoothstep(-0.32, 0.18, nz.add(nf.mul(0.7))).max(dense.mul(front).oneMinus()),
        );
      const col = L.mul(lit)
        .mul(hg(0.6).mul(0.75).add(0.085).add(0.05))
        .add(
          light
            .skyDiffuse(vec3(0, 1, 0))
            .add(light.skyDiffuse(vec3(0, -1, 0)))
            .mul(0.5),
        )
        .mul(gaps);
      const o = atm.aerial(col, dist, screenUV);
      return vec4(o.mul(a), a);
    })();
    const m = rawMaterial(name, vertex, fragment, {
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
  reset() {
    this.data.fill(0);
    this.live.fill(0);
    this.head.fill(0);
    this.alive = 0;
    this.mesh.visible = false;
    this.tex.needsUpdate = true;
  }
  /** `p` holds absolute emitter positions, `k` their strengths; `life` seconds until gone. `past` is given when a flight begins under way: the velocity so far, and the strength of the trail that has been left behind already. */
  update(p: readonly V3[], k: readonly number[], life: number, wind: V3, dt: number, past?: { v: V3; k: number }) {
    this.t += dt;
    const { W, data: D, s, ref } = this,
      o = this.e.origin;
    let any = false;
    if (!this.alive) {
      ref[0] = p[0][0];
      ref[2] = p[0][2];
    }
    (this.shiftBy.value as THREE.Vector2).set(ref[0] - o[0], ref[2] - o[2]);
    (this.wind.value as THREE.Vector3).set(wind[0], wind[1], wind[2]);
    this.now.value = this.t;
    for (let e = 0; e < this.emitters; e++) {
      const row = e * 2 * W * 4,
        r2 = row + W * 4,
        on = k[e] > 0.004 || (!!past && past.k > 0.004);
      if (!on && !this.live[e]) continue;
      const x = p[e][0] - ref[0],
        y = p[e][1],
        z = p[e][2] - ref[2];
      if (!this.live[e]) {
        this.live[e] = 1;
        for (let i = 0; i < W; i++) {
          D.set([x, y, z, this.t], row + i * 4);
          D.set([0, 1, 0, 0], r2 + i * 4);
        }
        this.last.set([x, y, z], e * 3);
        if (past && past.k > 0.004) {
          const u = hyp3(...past.v);
          for (let i = 1; i < W; i++) {
            const t = (i * s.gap) / u;
            D.set([x - past.v[0] * t, y - past.v[1] * t, z - past.v[2] * t, this.t - t], row + i * 4);
            D.set([past.k, life, -i * s.gap, 0], r2 + i * 4);
          }
        }
      }
      // points shift towards the tail once the emitter has moved far enough; point 0 stays on the emitter
      const d = hyp3(x - this.last[e * 3], y - this.last[e * 3 + 1], z - this.last[e * 3 + 2]),
        flown = D[r2 + 6] + d;
      if (d > s.gap) {
        D.copyWithin(row + 4, row, row + (W - 1) * 4);
        D.copyWithin(r2 + 4, r2, r2 + (W - 1) * 4);
        this.last.set([x, y, z], e * 3);
        D.set([x, y, z, this.t], row + 4);
        D.set([k[e], life, flown, 0], r2 + 4);
      }
      D.set([x, y, z, this.t], row);
      D.set([k[e], life, flown, 0], r2);
      let left = on;
      if (!on)
        for (let i = 1; i < W && !left; i++)
          if (D[r2 + i * 4] > 0.004 && this.t - D[row + i * 4 + 3] < D[r2 + i * 4 + 1]) left = true;
      this.live[e] = left ? 1 : 0;
      any ||= left;
    }
    this.alive = any ? 1 : 0;
    this.mesh.visible = any;
    if (any) this.tex.needsUpdate = true;
  }
}
