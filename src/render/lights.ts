import * as THREE from 'three/webgpu';
import {
  Fn,
  abs,
  attribute,
  cameraProjectionMatrix,
  clamp,
  cos,
  dot,
  exp,
  float,
  floor,
  fract,
  length,
  max,
  min,
  mix,
  modelWorldMatrix,
  normalize,
  pow,
  saturate,
  select,
  sin,
  smoothstep,
  sqrt,
  step,
  uniform,
  varyingProperty,
  vec2,
  vec3,
  vec4,
} from './tsl';
import { rawMaterial, squares } from './gpu';
import { giveAway } from './thrift';
import type { FrameUniforms } from './lighting';
import { LAYER } from './shadows';
import { makeCurve, mirrored, toClipNear } from './space';
import type { N } from './tsl';

/** Behaviour of a light over time. */
export const LM = {
  STEADY: 0,
  RED_BLINK: 1,
  STROBE: 2,
  SEQUENCE: 3,
  FLICKER: 4,
  PAPI: 5,
  SIGNAL: 6,
  SWEEP: 7,
  /** lamp of a main road, drawn with its stretch of road up to `LightSprites.reach` */
  ROAD: 8,
  /** the same lamp beyond that distance, one of a list that holds those of all roads */
  ROAD_FAR: 9,
} as const;
/**
 * x y z, r g b, candela, mode + phase (integer part mode, fraction phase), beam direction xz, elevation centre (rad), beam half width (rad, 0 = omnidirectional).
 * A sweeping beam turns about the vertical: its elevation holds the seconds one turn takes, its phase the share of a turn it is ahead.
 */
export const LIGHT_STRIDE = 12;
export class LightList {
  d: number[] = [];
  add(
    x: number,
    y: number,
    z: number,
    c: readonly [number, number, number],
    cd: number,
    o: { mode?: number; phase?: number; hdg?: number; elev?: number; beam?: number } = {},
  ) {
    const h = o.hdg ?? 0;
    this.d.push(
      x,
      y,
      z,
      c[0],
      c[1],
      c[2],
      cd,
      (o.mode ?? 0) + Math.min(0.999, o.phase ?? 0),
      Math.sin(h),
      -Math.cos(h),
      o.elev ?? 0,
      o.beam ?? 0,
    );
  }
  get count() {
    return this.d.length / LIGHT_STRIDE;
  }
  done() {
    return new Float32Array(this.d);
  }
}
export const LC = {
  white: [1, 0.9, 0.72],
  cool: [0.85, 0.93, 1],
  amber: [1, 0.62, 0.16],
  sodium: [1, 0.55, 0.19],
  red: [1, 0.045, 0.02],
  green: [0.04, 1, 0.32],
  blue: [0.05, 0.17, 1],
  yellow: [1, 0.72, 0.12],
} as const satisfies Record<string, readonly [number, number, number]>;

/** Point lights seen as light sources: physically scaled sprites that stay at least about a pixel wide and dim with distance squared. */
export class LightSprites {
  readonly material: THREE.NodeMaterial;
  readonly gain = uniform(1);
  readonly haze = uniform(0.00006);
  /** position in the traffic signal cycle, 0..8 */
  readonly signal = uniform(0);
  /** distance at which `LM.ROAD_FAR` takes over from `LM.ROAD` */
  readonly reach = uniform(4100);
  constructor(readonly F: FrameUniforms) {
    this.material = this.build();
  }
  /** share of light that passes the clouds between a point and the camera: (distance, screen position) */
  through?: (dist: N, suv: N) => N;
  /** The same for a place in clip space. */
  dim(clip: N, dist: N): N {
    if (!this.through) return float(1);
    const q = clip.xy.div(max(clip.w, 1e-3)).toVar();
    return mix(this.through(dist, vec2(q.x.mul(0.5).add(0.5), q.y.mul(-0.5).add(0.5))), float(1), mirrored);
  }
  private build() {
    const F = this.F,
      curve = makeCurve(F),
      vQ = varyingProperty('vec4', 'lQ'),
      vC = varyingProperty('vec3', 'lC');
    const vertex = Fn(() => {
      const a = attribute('l0', 'vec4'),
        b = attribute('l1', 'vec4'),
        c = attribute('l2', 'vec4'),
        q = attribute('position', 'vec3').xy;
      const m = floor(b.w).toVar(),
        ph = fract(b.w),
        t = F.time;
      // traffic signals: red, amber and green follow the cycle, each lens at its own height
      const sx = fract(ph.sub(this.signal.div(8)).add(2))
          .mul(8)
          .toVar(),
        green = sx.greaterThan(7.65).or(sx.lessThan(2.6)),
        amber = sx.greaterThan(7.0),
        sig = select(green, vec3(0.08, 1, 0.55), select(amber, vec3(1, 0.62, 0.1), vec3(1, 0.05, 0.02))),
        lens = select(m.equal(6), select(green, float(-0.36), select(amber, float(0), float(0.36))), float(0));
      const p = curve(modelWorldMatrix.mul(vec4(a.x, a.y.add(lens), a.z, 1)).xyz).toVar(),
        dv = p.sub(F.camPos).toVar(),
        d = max(length(dv), 0.5).toVar(),
        afar = d.greaterThan(this.reach).toVar();
      const blink = select(
        m.equal(1),
        mix(float(0.12), float(1), step(0.5, fract(t.mul(0.5).add(ph)))),
        select(
          m.equal(2),
          step(0.955, fract(t.mul(0.9).add(ph))).mul(1),
          select(
            m.equal(3),
            step(0.93, fract(t.mul(2).add(ph))),
            select(
              m.equal(4),
              sin(t.mul(9).add(ph.mul(40)))
                .mul(0.15)
                .add(0.9),
              float(1),
            ),
          ),
        ),
      );
      // directional fixtures: a soft lobe in heading and elevation
      const to = dv.div(d.negate()),
        hz = normalize(to.xz.add(1e-5)),
        sweep = m.equal(7),
        turn = fract(t.div(max(c.z, 0.5)).add(ph)).mul(2 * Math.PI),
        ca = dot(hz, select(sweep, vec2(sin(turn), cos(turn)), c.xy)),
        be = c.w,
        lobe = select(
          be.greaterThan(0),
          pow(saturate(ca.mul(0.5).add(0.5)), float(2.77).div(max(be.mul(be), 1e-3))).mul(
            exp(
              to.y
                .asin()
                .sub(select(m.equal(5), float(0.06), select(sweep, float(0.03), c.z)))
                .div(max(be, select(sweep, float(0.09), float(0.02))))
                .pow(2)
                .negate(),
            ),
          ),
          float(1),
        );
      const e = b.z
        .mul(lobe)
        .mul(blink)
        .div(d.mul(d))
        .mul(2.0e-4)
        .mul(exp(d.mul(this.haze).negate()))
        .mul(this.gain)
        // approach path lights burn at full power by day; a pixel covers more than the eye resolves, which makes up for the rest
        .mul(select(m.equal(LM.PAPI), mix(float(8), float(1), F.night), float(1)))
        .toVar(); // illuminance at the eye, in radiance units
      // the lamp itself, never smaller than about a pixel, and the light it scatters in the eye: a veil that falls with the square of the angle (CIE disability glare, 10 E / angle^2)
      const px = F.pixel,
        el = e.mul(F.pre).toVar(),
        sz = max(float(0.05).div(d), px.mul(1.25)).toVar(),
        L = el.div(sz.mul(sz).mul(1.6)).toVar(),
        grow = clamp(min(sqrt(el).mul(0.25), 0.03).div(sz), 1.35, 16).toVar();
      const col = select(
        m.equal(6),
        sig,
        select(
          m.equal(5),
          mix(vec3(1, 0.05, 0.02), vec3(1, 0.93, 0.8), smoothstep(-0.0009, 0.0009, to.y.asin().sub(c.z))),
          vec3(a.w, b.x, b.y),
        ),
      );
      vC.assign(col.mul(min(L, 60)).mul(step(0.002, L)));
      vQ.assign(vec4(q.mul(grow), float(1).div(grow.mul(grow)), max(L.div(60), 1).mul(0.0049)));
      const cp = toClipNear(p, 0.0012).toVar();
      vC.mulAssign(this.dim(cp, d));
      return vec4(
        cp.xy.add(
          q
            .mul(sz)
            .mul(grow)
            .mul(d)
            .mul(vec2(cameraProjectionMatrix.element(0).x, abs(cameraProjectionMatrix.element(1).y))),
        ),
        cp.z,
        select(
          L.lessThan(0.002).or(m.equal(LM.ROAD).and(afar)).or(m.equal(LM.ROAD_FAR).and(afar.not())),
          float(-1),
          cp.w,
        ),
      );
    })();
    const fragment = Fn(() => {
      const r = dot(vQ.xy, vQ.xy).toVar(),
        rim = r.mul(vQ.z);
      /* glow ends in a circle inside the square */
      return vec4(vC.mul(exp(r.mul(-3.2)).add(vQ.w.div(r.add(0.35)))).mul(saturate(rim.oneMinus()).pow(2)), 0);
    })();
    const m = rawMaterial('lights', vertex, fragment, {
      transparent: true,
      blending: THREE.CustomBlending,
      depthWrite: false,
    });
    m.blendSrc = THREE.OneFactor;
    m.blendDst = THREE.OneFactor;
    m.blendEquation = THREE.AddEquation;
    return m;
  }
  /** A single lamp, see `RenderEngine.keep`. */
  specimen(): THREE.Mesh {
    return this.make(new Float32Array(LIGHT_STRIDE), 1);
  }
  /** Sprites positioned relative to the returned mesh's position. `live`: the data will be rewritten later. */
  make(data: Float32Array, radius: number, live = false): THREE.Mesh {
    const g = squares(),
      b = new THREE.InstancedInterleavedBuffer(data, LIGHT_STRIDE, 1);
    g.setAttribute('l0', new THREE.InterleavedBufferAttribute(b, 4, 0));
    g.setAttribute('l1', new THREE.InterleavedBufferAttribute(b, 4, 4));
    g.setAttribute('l2', new THREE.InterleavedBufferAttribute(b, 4, 8));
    g.instanceCount = data.length / LIGHT_STRIDE;
    let lo = 1e9,
      hi = -1e9;
    for (let i = 1; i < data.length; i += LIGHT_STRIDE) {
      lo = Math.min(lo, data[i]);
      hi = Math.max(hi, data[i]);
    }
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, live ? 0 : (lo + hi) / 2, 0), radius);
    if (!live) giveAway(g);
    const m = new THREE.Mesh(g, this.material);
    m.layers.set(LAYER.MAIN);
    m.layers.enable(LAYER.MIRROR);
    m.renderOrder = 55;
    m.name = 'lights';
    return m;
  }
}
