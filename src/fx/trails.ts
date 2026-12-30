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
  /** vortices: turns per metre of the strands wound up in them; 0 for diffuse trails */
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
  /** Seen from behind, trails lie in front of the cloud around the aircraft and are drawn after it, otherwise before it. */
  set nearer(on: boolean) {
    this.mesh.renderOrder = on ? 61.5 : 42;
  }
  constructor(
    private readonly e: RenderEngine,
    readonly emitters: number,
    readonly s: TrailStyle,
    name: string,
    /** width of each trail compared to the style */
    private readonly size: readonly number[] = Array.from({ length: emitters }, () => 1),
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
      vL = varyingProperty('vec4', 'rL'),
      vA = varyingProperty('vec2', 'rA');
    // row 2k: position and birth time | row 2k+1: strength, life in seconds, distance flown, relative width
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
        wide = float(s.w0).add(age.sqrt().mul(s.grow)).mul(b.w).toVar();
      const T = p1.sub(p0).toVar();
      if (s.twist > 0) {
        // a vortex starts to swing by itself, and stays where it is in the air
        const u = b.z.add(instanceIndex.toFloat().mul(41)).toVar(),
          e1 = cross(T, vec3(0.05, 1, 0.1))
            .normalize()
            .toVar(),
          wave = (k: number, at: number) => u.mul(k).add(at).sin(),
          swing = (f: number) =>
            wave(0.71 * f, 0)
              .mul(0.4)
              .add(wave(0.43 * f, 1.3).mul(0.65))
              .add(wave(0.187 * f, 4).mul(1.2)),
          far = min(age.mul(0.3), 0.24)
            .mul(step(1e-3, length(T)))
            .toVar();
        p.addAssign(
          e1
            .mul(swing(1))
            .add(cross(T, e1).normalize().mul(swing(1.17)))
            .mul(far),
        );
        wide.mulAssign(b.x.mul(0.45).add(0.55));
      }
      const V = p.sub(F.camPos).toVar(),
        side = cross(T, V).toVar(),
        L = length(side).toVar(),
        dist = length(V).toVar(),
        vis = max(wide, dist.mul(F.pixel).mul(s.twist > 0 ? 1.5 : 0.8)).toVar();
      side.assign(side.div(max(L, 1e-4)));
      const P = p.add(side.mul(q.y.mul(vis)).mul(step(1e-3, L))).toVar();
      vP.assign(P);
      vA.assign(vec2(age, age.div(max(b.y, 0.05))));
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
        // looking along a thin veil one sees through so many billows that none of them stands out; a dense trail hides
        // all but the nearest
        whole = max(smoothstep(0.07, 0.34, vL.w), saturate(vL.z.mul(s.depth * 0.8))),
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
        front = smoothstep(0.42, 0.12, vL.w).toVar();
      const r = v.add(nz.mul(front.mul(0.5).add(0.55))).add(nf.mul(front.mul(0.35).add(0.3))),
        prof = (s.twist > 0 ? this.rope(v, u, vA.x, vA.y) : exp(r.mul(r).mul(-3.4))).mul(smoothstep(1, 0.72, v.abs())),
        tau = prof
          .mul(vQ.z)
          .mul(s.depth)
          .mul(s.twist > 0 ? float(1) : nz.mul(1.5).add(nf.mul(0.9)).add(1).max(0.06))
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
  /**
   * Water in the core of a vortex, across at -1..1 and `u` metres along: walls around an empty middle in the first metres behind the
   * wing, then strands wound around each other, at last pieces of them.
   */
  private rope(v: N, u: N, age: N, old: N): N {
    const { noise } = this.e,
      turns = this.s.twist,
      nz = texture(noise, vec2(u.div(41), v.mul(0.09).add(0.3)))
        .r.sub(0.5)
        .toVar(),
      nf = texture(noise, vec2(u.div(7.3), v.mul(0.3)))
        .g.sub(0.5)
        .toVar(),
      // strands finer than the picture blur into one haze
      wideEnough = smoothstep(0.42, 0.16, length(vec2(dFdx(v), dFdy(v)))).toVar(),
      fine = smoothstep(0.75, 0.2, length(vec2(dFdx(u), dFdy(u))).mul(turns * 3))
        .mul(wideEnough)
        .toVar(),
      ph = u
        .mul(turns * 2 * Math.PI)
        .add(nz.mul(9))
        .toVar(),
      w = v.add(nz.mul(0.5)).add(nf.mul(0.35)).toVar();
    let strands: N = float(0);
    for (let j = 0; j < 3; j++) {
      const a = ph.add((j * 2 * Math.PI) / 3),
        q = w.sub(a.sin().mul(0.5));
      // none of them carries the same amount of water all the way
      const much = smoothstep(0.3, 0.62, texture(noise, vec2(u.div(23), 0.17 + j * 0.31)).r)
        .mul(1.1)
        .add(0.25);
      strands = strands.add(exp(q.mul(q).mul(-24)).mul(a.cos().mul(0.3).add(0.7)).mul(much));
    }
    const haze = exp(w.mul(w).mul(-4.6)),
      full = mix(haze.mul(0.8), strands.mul(0.62).add(haze.mul(0.3)), fine),
      q = w.abs().sub(0.5),
      hollow = mix(haze.mul(0.45), exp(q.mul(q).mul(-40)).mul(0.75).add(haze.mul(0.14)), wideEnough);
    return mix(hollow, full, smoothstep(0.018, 0.06, age)).mul(
      mix(float(1), smoothstep(-0.13, 0.16, nz.add(nf.mul(0.45))).mul(1.15), smoothstep(0.12, 0.6, old)),
    );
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
          D.set([0, 1, 0, this.size[e]], r2 + i * 4);
        }
        this.last.set([x, y, z], e * 3);
        if (past && past.k > 0.004) {
          const u = hyp3(...past.v);
          for (let i = 1; i < W; i++) {
            const t = (i * s.gap) / u;
            D.set([x - past.v[0] * t, y - past.v[1] * t, z - past.v[2] * t, this.t - t], row + i * 4);
            D.set([past.k, life, -i * s.gap, this.size[e]], r2 + i * 4);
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
        D.set([k[e], life, flown, this.size[e]], r2 + 4);
      }
      D.set([x, y, z, this.t], row);
      D.set([k[e], life, flown, this.size[e]], r2);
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
