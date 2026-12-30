import * as THREE from 'three/webgpu';
import {
  Fn,
  Loop,
  abs,
  atan,
  attribute,
  cameraProjectionMatrix,
  cameraViewMatrix,
  ceil,
  clamp as between,
  cos,
  exp,
  exp2,
  float,
  floor,
  fract,
  instanceIndex,
  int,
  length,
  max,
  min,
  mix,
  modelWorldMatrix,
  normalize,
  pow,
  saturate,
  screenCoordinate,
  screenUV,
  select,
  sin,
  dot,
  smoothstep,
  step,
  texture3D,
  uniform,
  uniformArray,
  varyingProperty,
  vec2,
  vec3,
  vec4,
} from '../render/tsl';
import type { N } from '../render/tsl';
import { clamp, damp, lerp, sat, smooth } from '../core/math';
import { draw, rawMaterial } from '../render/gpu';
import type { RenderEngine } from '../render/engine';
import { LC, LIGHT_STRIDE, LightList } from '../render/lights';
import type { LightSprites } from '../render/lights';
import { LAYER } from '../render/shadows';
import { makeCurve } from '../render/space';
import { NIT } from '../render/units';
import { hash01 } from '../world/noise';
import { CELL, CELLS, LIPS, SHRINK, cellTexture, exitHalf } from './cells';
import { CH } from '../sim/snapshot';
import type { Snapshot } from '../sim/snapshot';
import type { AircraftVisual } from '../aircraft/visual';

/** height of the middle of the throat in the aircraft's axes, and, in metres behind the hinge of the flaps, where the fire begins and the jet */
const THROAT_Y = 0.045,
  FLAME0 = -1.26,
  JET0 = 0.25;
/** length of the hot air behind the nozzles that bends light */
const HAZE = 20;
/** values per engine in the shared list, see `d` */
const ROWS = 8;
/** Where the rings of the tube around the fire lie in metres behind the hinge of the flaps, and corners of each ring; the jet has as many. */
const RINGS = [FLAME0, -0.95, -0.7, -0.5, -0.34, -0.17, -0.01, 0.1, 0.3, 0.6, 0.93],
  SIDES = 16;
/**
 * Brightness in cd/m2 (red channel, per metre of flame), judged from photographs whose exposure is known: the jet behind the nozzle is
 * hardly brighter than the sky and nearly clear, its knots several times as bright, while the fire in the nozzle would dazzle.
 */
const BODY = 2700,
  KNOTS = 25000,
  FIRE = 26000;

/** Exhaust of both engines: the fire inside the nozzle, the glowing jet with its shock cells when the afterburner burns, and refracting hot air always. */
export class Plumes {
  readonly root = new THREE.Group();
  readonly haze = new THREE.Scene();
  private readonly hazeMesh: THREE.Mesh;
  private readonly solid: THREE.Mesh[];
  /** 0.9 pixels of the small picture in clip space */
  private readonly texel = uniform(new THREE.Vector2());
  private readonly jet: THREE.Mesh;
  private readonly burner: THREE.Mesh;
  private readonly halo: THREE.Mesh;
  private readonly haloBuf: THREE.InstancedInterleavedBuffer;
  /**
   * per engine: middle of the throat as seen from the camera, visible length | axis of the jet, half height between the ends of the
   * flaps | its up direction, metres of `shockCells` in one metre of jet | its right direction, brightness of the jet | camera in
   * these axes, haze | drift of the large eddies, brightness of the fire in the nozzle | drift of the small eddies, widening in thin
   * air | cosine and sine of the vector angle, slope of the airstream across the jet
   */
  private readonly d = Array.from({ length: 2 * ROWS }, () => new THREE.Vector4());
  private readonly u = uniformArray(this.d, 'vec4');
  private readonly cam = uniform(new THREE.Vector3());
  private readonly cells = cellTexture();
  /** what follows the engines with the inertia of a real flame: fire in the nozzle, brightness and length of the jet */
  private readonly now = [0, 1].map(() => ({ inner: 0, outer: 0, length: 2.5 }));
  private readonly drift = [0, 1].map((i) => [
    i * 0.37,
    0.21 + i * 0.53,
    i * 0.71,
    0.4 + i * 0.29,
    i * 0.83,
    0.6 + i * 0.17,
  ]);
  private t = 0;
  private hot = 0;
  private shown = false;
  private fresh = true;
  constructor(
    private readonly e: RenderEngine,
    private readonly ac: AircraftVisual,
    sprites: LightSprites,
  ) {
    const box = new THREE.BoxGeometry(2, 2, 1).translate(0, 0, 0.5),
      pair = (from: THREE.BufferGeometry) => {
        const g = new THREE.InstancedBufferGeometry();
        for (const k in from.attributes) g.setAttribute(k, from.attributes[k]);
        g.setIndex(from.getIndex());
        g.instanceCount = 2;
        return g;
      },
      tube = pair(makeTube());
    this.burner = new THREE.Mesh(tube, this.inside());
    this.burner.name = 'burner';
    this.burner.renderOrder = 43.9;
    this.jet = new THREE.Mesh(tube, this.outside());
    this.jet.name = 'plume';
    this.jet.renderOrder = 44;
    this.hazeMesh = new THREE.Mesh(pair(box), this.shimmer());
    this.hazeMesh.name = 'shimmer';
    this.haze.matrixWorldAutoUpdate = false;
    this.solid = this.cutout();
    this.haze.add(this.hazeMesh, ...this.solid);
    e.extras.push({ scene: this.haze, target: e.distortion, camera: e.camera });
    for (const m of [this.burner, this.jet, this.hazeMesh, ...this.solid]) {
      m.frustumCulled = false;
      m.layers.set(LAYER.MAIN);
      m.matrixAutoUpdate = false;
    }
    const L = new LightList();
    L.add(0, 0, 0, LC.sodium, 0);
    L.add(0, 0, 0, LC.sodium, 0);
    this.halo = sprites.make(L.done(), 60, true);
    this.haloBuf = (this.halo.geometry.getAttribute('l0') as unknown as THREE.InterleavedBufferAttribute)
      .data as THREE.InstancedInterleavedBuffer;
    this.halo.frustumCulled = false;
    this.root.add(this.burner, this.jet, this.halo);
    this.root.name = 'exhaust';
    e.scene.add(this.root);
    this.jet.visible = this.burner.visible = this.halo.visible = false;
  }
  /** Seen from behind, the jets lie in front of the cloud around the aircraft and are drawn after it, otherwise before it. */
  set nearer(on: boolean) {
    this.burner.renderOrder = on ? 62 : 43.9;
    this.jet.renderOrder = on ? 62.1 : 44;
  }
  /** A new flight: the flames start as the engines are, without lighting up first. */
  reset() {
    this.fresh = true;
  }
  private row(k: number): N {
    return this.u.element(instanceIndex.mul(ROWS).add(k));
  }
  private rows(vI: N) {
    const i = int(vI.add(0.5)).mul(ROWS).toVar();
    return Array.from({ length: ROWS }, (_, k) => this.u.element(i.add(k)).toVar()) as N[];
  }
  /** Shape of the way out: half width, half height and how round it is at `z` metres behind the hinge of the flaps, `b` being half the height at their ends. */
  private duct(z: N, b: N) {
    const t = saturate(z.div(-1.89)).toVar(),
      round = smoothstep(0.15, 0.6, t).toVar(),
      open = mix(float(0.155), b, pow(saturate(z.div(0.85)), 0.85));
    return {
      w: mix(float(LIPS.half + 0.012), float(0.47), round),
      h: mix(open.add(smoothstep(0, 0.35, t).mul(0.245)), float(0.47), round),
      round,
    };
  }
  /**
   * The tube around the fire in the nozzle or the jet behind it. Its far side is what gets drawn: it lies just inside the metal, so
   * the airframe hides exactly what it should, chevrons included, from whatever side one looks, even from the middle of the jet.
   */
  private tube(jet: boolean) {
    const vL = varyingProperty('vec3', jet ? 'jL' : 'bL'),
      vI = varyingProperty('float', jet ? 'jI' : 'bI'),
      vE = varyingProperty('float', jet ? 'jE' : 'bE'),
      curve = makeCurve(this.e.frame);
    const vertex = Fn(() => {
      const p = attribute('position', 'vec3'),
        [O, Z, Y, X, , , S, V] = Array.from({ length: ROWS }, (_, k) => this.row(k)),
        flat = p.xy.div(max(max(abs(p.x), abs(p.y)), 1e-4)),
        at = vec3(0).toVar();
      if (jet) {
        const z = O.w.sub(JET0).mul(pow(p.z, 1.6)).add(JET0).toVar(),
          far = smoothstep(1.5, 3.2, z),
          w = mix(float(0.512), float(0.62), far).mul(S.w.mul(saturate(z.sub(0.9))).add(1)),
          h = mix(Z.w.add(0.02), float(0.5), smoothstep(0.7, 2.6, z)).mul(S.w.mul(saturate(z.sub(0.9))).add(1)),
          // between the flaps it stays inside of them
          size = vec2(w, h).toVar();
        size.assign(select(z.lessThan(0.9), min(size, vec2(LIPS.half, this.duct(z, Z.w).h.sub(0.022))), size));
        at.assign(
          vec3(
            flat
              .mul(length(p.xy).min(1))
              .mul(size)
              .add(V.zw.mul(sag(z))),
            z,
          ),
        );
      } else {
        const z = attribute('ring', 'float').toVar(),
          D = this.duct(z, Z.w),
          q = mix(flat.mul(length(p.xy).min(1)), p.xy, D.round)
            // close to the narrowest part, or rays could slip through between tube and metal
            .mul(vec2(D.w, D.h).sub(smoothstep(0, 0.12, abs(z)).mul(0.019).add(0.003)))
            .toVar();
        // ahead of the hinge the duct is fixed to the airframe, behind it everything turns with the flaps
        at.assign(
          select(z.lessThan(0), vec3(q.x, q.y.mul(V.x).add(z.mul(V.y)), z.mul(V.x).sub(q.y.mul(V.y))), vec3(q, z)),
        );
      }
      vL.assign(at);
      vI.assign(float(instanceIndex));
      vE.assign(this.e.post.exposure);
      const w = this.cam.add(O.xyz).add(X.xyz.mul(at.x)).add(Y.xyz.mul(at.y)).add(Z.xyz.mul(at.z));
      return cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(curve(w), 1)));
    })();
    /** The way of the ray through a box of the given size, up to the far side of the tube. */
    const ray = (box: (R: N[], d: N) => [N, N]) => {
      const R = this.rows(vI),
        o = R[4].xyz.toVar(),
        v = vL.sub(o).toVar(),
        end = length(v).toVar(),
        d = v.div(max(end, 1e-4)).toVar(),
        [lo, hi] = box(R, d),
        inv = vec3(1).div(d.add(vec3(1e-5))),
        a = lo.sub(o).mul(inv).toVar(),
        b = hi.sub(o).mul(inv).toVar(),
        n = min(a, b),
        t0 = max(max(n.x, n.y), max(n.z, 0)).toVar(),
        span = max(end.sub(t0), 0).toVar();
      return { R, o, d, t0, span, mid: t0.add(span.mul(0.5)) };
    };
    return { vertex, ray, exposure: vE, vL };
  }
  /** Dither that starts every ray at a different depth, and at another one in the next frame. */
  private grain(): N {
    return fract(
      fract(dot(floor(screenCoordinate.xy), vec2(0.06711056, 0.00583715)))
        .mul(52.9829189)
        .add(floor(this.e.frame.time.mul(60)).mul(0.618)),
    );
  }
  /** The jet behind the nozzle. */
  private outside() {
    const { vertex, ray, exposure, vL } = this.tube(true),
      F = this.e.frame,
      eddy = (p: N) => texture3D(this.e.turbulence, p).level(0);
    const fragment = Fn(() => {
      const { R, o, d, t0, span, mid } = ray((R, d) => {
          const w = R[6].w.add(1),
            s = R[7].zw.mul(sag(R[0].w)).toVar(),
            // rays across the jet meet it at one place, where it is as high as the opening or, further on, higher
            m = vec2(
              0.63,
              mix(
                mix(R[1].w.add(0.03), float(0.5), smoothstep(0.5, 2.4, vL.z)),
                float(0.52),
                saturate(abs(d.z).mul(1.6)),
              ),
            ).mul(w);
          return [vec3(min(s, 0).sub(m), JET0), vec3(max(s, 0).add(m), R[0].w)];
        }),
        L = R[0].w,
        cs = R[2].w,
        steps = between(ceil(span.mul(18)), 12, 44).toVar(),
        dt = span.div(steps).toVar(),
        // features along the jet can be no sharper than the distance between two samples: crisp from the side, smooth from behind
        slur = saturate(dt.mul(abs(d.z)).mul(5).sub(0.35)).toVar(),
        t = t0.add(dt.mul(this.grain().mul(0.7).add(0.15))).toVar(),
        body = vec3(0).toVar(),
        knots = vec3(0).toVar();
      Loop({ start: int(0), end: int(steps), type: 'int', condition: '<' }, () => {
        const p = o.add(d.mul(t)).toVar(),
          z = p.z.toVar(),
          zc = z.mul(cs).toVar(),
          far = smoothstep(0.7, 6, zc).toVar();
        p.xy.subAssign(R[7].zw.mul(sag(z)));
        // the gas swells and is squeezed again in every cell, less and less on the way
        const fat = max(zc.mul(-SHRINK).add(1), 0.3)
          .mul(R[6].w.mul(exp(z.negate()).oneMinus()).add(1))
          .mul(
            sin(zc.sub(0.55).mul((2 * Math.PI) / CELL))
              .mul(exp(zc.mul(-0.3)))
              .mul(0.045)
              .add(1),
          )
          .toVar();
        const q = p.xy.div(vec2(LIPS.half, mix(R[1].w, float(LIPS.high), smoothstep(0.8, 3, z))).mul(fat)).toVar();
        // long streaks and small eddies, both carried along with the gas
        const a = eddy(vec3(p.xy.mul(0.85), z.mul(0.19)).add(R[5].xyz)).toVar(),
          b = eddy(vec3(p.yx.mul(2.3), z.mul(0.62)).add(R[6].xyz)).toVar();
        const push = a.rgb
          .sub(0.5)
          .mul(far.mul(0.95).add(0.1))
          .add(b.gbr.sub(0.5).mul(far.mul(0.42).add(0.1)))
          .toVar();
        q.addAssign(push.xy);
        const c = texture3D(
            this.cells,
            vec3(abs(q.x), q.y.mul(0.5).add(0.5), zc.add(push.z.mul(0.5)).sub(CELLS.from).div(CELLS.len)),
          )
            .level(0)
            .toVar(),
          P = mix(c.r, c.g, slur).mul(CELLS.span).add(CELLS.low).toVar(),
          m = abs(q).toVar(),
          rho = mix(max(m.x, m.y), length(q), smoothstep(0.6, 4.5, zc).mul(0.8).add(0.1)).toVar(),
          within = smoothstep(1.05, far.mul(-0.4).add(0.86), rho).toVar(),
          skin = smoothstep(0.45, 0.95, rho).mul(within).toVar(),
          fade = smoothstep(L, L.mul(0.35), z)
            .mul(exp(zc.mul(-0.1)))
            .toVar(),
          web = a.a.mul(0.75).add(b.a.mul(0.6)).toVar();
        // what is squeezed is hot and shines: far more than in proportion. Between the flaps nothing has been squeezed yet
        const hot = exp(
          min(
            P.mul(exp(zc.mul(0.06)))
              .mul(0.69)
              .sub(1),
            0.25,
          ).mul(5.2),
        )
          .mul(smoothstep(0.95, 1.45, zc))
          .mul(within)
          .mul(fade)
          .mul(b.a.mul(1.2).add(0.45))
          .toVar();
        const dim = within
          .mul(fade)
          .mul(smoothstep(0.55, 1.25, zc))
          .mul(
            skin
              .mul(exp(zc.mul(-0.3)))
              .mul(1.35)
              .add(0.3),
          )
          // in the dark the eye sees a glow where a camera sees threads by day
          .mul(web.mul(F.night.mul(-0.5).add(1.35)).add(F.night.mul(0.24).add(0.14)))
          .mul(P.mul(0.4).add(0.8));
        body.addAssign(
          mix(vec3(1, 0.5, 0.6), vec3(1, 0.46, 0.38), far)
            .mul(dim)
            .add(vec3(0.24, 0.27, 0.85).mul(dim.mul(exp(zc.mul(-0.55))).mul(F.night.mul(0.45).add(0.4)))),
        );
        knots.addAssign(mix(vec3(1, 0.35, 0.2), vec3(1, 0.5, 0.12), saturate(hot.mul(1.4))).mul(hot));
        t.addAssign(dt);
      });
      // Its true brightness, up to the point where film would still show its colours
      const lum = F.pre.mul(NIT).mul(R[3].w).toVar(),
        // a ray along the jet collects light over many metres; some of it is lost on the way
        long = saturate(abs(d.z).mul(1.5).sub(0.5)).mul(F.night.mul(-0.1).sub(0.82)).add(1),
        glow = held(body.mul(dt).mul(long), lum.mul(BODY), exposure, mix(float(1.1), float(0.72), F.night), 0.5)
          .add(held(knots.mul(dt), lum.mul(KNOTS), exposure, mix(float(6), float(4.6), F.night), 3))
          .toVar(),
        // hardly anything hides what is behind it
        hide = saturate(dot(glow, vec3(0.3, 0.6, 0.1)).mul(exposure))
          .mul(0.3)
          .toVar(),
        v = this.e.atm.veil(mid, screenUV);
      return vec4(glow.mul(v.T).add(v.L.mul(hide)), hide);
    })();
    return glowing('plume', vertex, fragment);
  }
  /** The fire between flame holder and flaps, seen through the opening of the nozzle. */
  private inside() {
    const { vertex, ray, exposure, vL } = this.tube(false),
      F = this.e.frame,
      eddy = (p: N) => texture3D(this.e.turbulence, p).level(0);
    const fragment = Fn(() => {
      const { R, o, d, t0, span, mid } = ray(() => [vec3(-0.5, -0.75, FLAME0), vec3(0.5, 0.75, 0.6)]),
        steps = between(ceil(span.mul(24)), 16, 40).toVar(),
        shift = this.grain().mul(0.5).add(0.25).toVar(),
        // the fire hides what lies deeper in it: the steps are short where the ray enters and grow on the way
        t = float(0).toVar(),
        dt = float(0).toVar(),
        clear = float(1).toVar(),
        sum = vec3(0).toVar(),
        V = R[7],
        level = R[5].w;
      Loop({ start: int(0), end: int(steps), type: 'int', condition: '<' }, ({ i }: { i: N }) => {
        const k = float(i).add(shift).div(steps).toVar();
        t.assign(k.mul(k.mul(0.7).add(0.3)).mul(span).add(t0));
        dt.assign(k.mul(1.4).add(0.3).mul(span).div(steps));
        const j = o.add(d.mul(t)).toVar(),
          p = select(
            j.z.lessThan(0),
            vec3(j.x, j.y.mul(V.x).sub(j.z.mul(V.y)), j.y.mul(V.y).add(j.z.mul(V.x))),
            j,
          ).toVar(),
          D = this.duct(p.z, R[1].w),
          q = abs(p.xy).div(vec2(D.w, D.h)).toVar(),
          within = smoothstep(1.02, 0.93, mix(max(q.x, q.y), length(q), D.round)).toVar(),
          s = max(p.z.sub(FLAME0), 0).toVar(),
          r = length(p.xy).toVar();
        // the flame hangs on the two rings and twelve struts of the flame holder and closes up on its way out; behind the hub it stays dark
        const a = eddy(vec3(p.xy.mul(1.15), p.z.mul(0.24)).add(R[5].xyz.yxz)).toVar(),
          b = eddy(vec3(p.yx.mul(2.6), p.z.mul(1.5)).add(R[6].xyz)).toVar(),
          rr = r.add(a.r.sub(0.5).mul(0.09)).toVar(),
          wide = s.mul(0.09).add(0.035).toVar(),
          ring = exp(rr.sub(0.4).div(wide).pow2().negate()).add(exp(rr.sub(0.29).div(wide).pow2().negate())),
          spoke = pow(
            cos(atan(p.y, p.x).mul(12).add(a.g.sub(0.5).mul(4)))
              .mul(0.5)
              .add(0.5),
            4,
          ).mul(smoothstep(0.13, 0.2, rr)),
          held0 = saturate(ring.add(spoke.mul(0.9))),
          full = smoothstep(0.1, 1.15, s).toVar(),
          hub = smoothstep(full.mul(-0.03).add(0.18), 0.05, rr).mul(full.mul(-0.4).add(0.95)).oneMinus(),
          rag = a.a.mul(0.6).add(b.g.mul(0.6)).toVar(),
          // it dies soon behind the throat, but licks over the flaps in tongues
          out = max(p.z.add(a.g.sub(0.5).mul(0.65)).add(b.b.sub(0.5).mul(0.3)), 0).toVar();
        const dense = mix(held0, float(0.85), full.mul(0.75))
            .mul(hub)
            .mul(rag.mul(1.25).add(0.2))
            .mul(within)
            .mul(exp(out.mul(-5.5)))
            .toVar(),
          take = exp(dense.mul(dt).mul(-2.3)).oneMinus().mul(clear).toVar(),
          // broad soft patches of white heat in orange fire, with a few threads in them. It is cooler along the walls, and a dark core
          // trails behind the hub, torn by the eddies
          core = exp(
            length(p.xy.add(a.rg.sub(0.5).mul(0.3)))
              .div(0.16)
              .pow2()
              .negate(),
          ).mul(b.b.add(0.5)),
          heat = a.b
            .mul(1.25)
            .add(a.a.mul(0.35))
            .add(b.r.mul(0.45))
            .sub(0.46)
            .sub(out.mul(0.75))
            .sub(core.mul(0.9))
            .sub(smoothstep(0.55, 1, max(q.x, q.y)).mul(0.25))
            .toVar();
        // soot shines the brighter and the whiter the hotter it is
        sum.addAssign(
          vec3(1.7, 0.52, 0.024)
            .mul(
              exp2(
                min(heat, 0.85)
                  .sub(0.5)
                  .mul(vec3(4, 5.2, 9)),
              ),
            )
            .mul(take),
        );
        clear.subAssign(take);
      });
      // The far side of the hull lies on the flaps and side walls: lit by the fire, of which they see less and less on the way out, and
      // red-hot themselves, so they are bright orange at the throat and a dull red at their edges. Beyond those nothing is left to glow
      const w = vL.toVar(),
        tip = saturate(abs(w.x).div(-LIPS.half).add(1)),
        ends = select(
          w.y.greaterThan(0),
          tip.mul(LIPS.upper[1]).add(LIPS.upper[0]),
          tip.mul(LIPS.lower[1]).add(LIPS.lower[0]),
        ),
        // towards the edges the metal shows its own colour again
        wall = smoothstep(-0.12, 0.02, w.z)
          .mul(smoothstep(0, -0.42, w.z.sub(ends)))
          .mul(0.8)
          .toVar(),
        soot = eddy(vec3(w.x.mul(1.7), w.y.sign().mul(0.31), w.z.mul(0.35)))
          .r.mul(0.5)
          .add(0.75),
        near = float(1).div(max(w.z, 0).div(0.17).pow2().add(1));
      const flaps = mix(vec3(0.07, 0.011, 0.002), vec3(0.72, 0.22, 0.013), near)
        .mul(soot)
        .mul(wall.mul(clear));
      clear.mulAssign(wall.oneMinus());
      const lum = F.pre.mul(NIT).mul(level).toVar(),
        glow = held(sum, lum.mul(FIRE), exposure, mix(float(4), float(2.3), F.night), 5)
          .add(held(flaps, lum.mul(FIRE), exposure, mix(float(4), float(2.3), F.night), 4))
          .toVar(),
        hide = clear
          .oneMinus()
          .mul(saturate(level.mul(2.5)))
          .toVar(),
        v = this.e.atm.veil(mid, screenUV);
      return vec4(glow.mul(v.T).add(v.L.mul(hide)), hide);
    })();
    return glowing('burner', vertex, fragment);
  }
  /** Screen-space displacement from density differences in the hot jet. */
  private shimmer() {
    const vL = varyingProperty('vec3', 'hL'),
      vI = varyingProperty('float', 'hI'),
      curve = makeCurve(this.e.frame),
      eddy = (p: N) => texture3D(this.e.turbulence, p).level(0),
      N = 4;
    const vertex = Fn(() => {
      const p = attribute('position', 'vec3'),
        [O, Z, Y, X, , , , V] = Array.from({ length: ROWS }, (_, k) => this.row(k)),
        z = p.z.mul(HAZE),
        at = vec3(p.xy.mul(z.mul(0.1).add(0.75)).add(V.zw.mul(sag(z))), z).toVar();
      vL.assign(at);
      vI.assign(float(instanceIndex));
      const w = this.cam.add(O.xyz).add(X.xyz.mul(at.x)).add(Y.xyz.mul(at.y)).add(Z.xyz.mul(at.z));
      return cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(curve(w), 1)));
    })();
    const fragment = Fn(() => {
      const R = this.rows(vI),
        o = R[4].xyz.toVar(),
        d = normalize(vL.sub(o)).toVar(),
        // the stretch around the point where the ray comes closest to the axis of the jet
        flat = max(dot(d.xy, d.xy), 1e-4).toVar(),
        near = dot(o.xy, d.xy).negate().div(flat).toVar(),
        z0 = between(o.z.add(d.z.mul(near)), 0, HAZE).toVar(),
        half = mix(z0.mul(0.09).add(0.6), length(o.xy).add(2.6), saturate(abs(d.z).mul(1.6).sub(0.6)))
          .div(flat.sqrt())
          .toVar(),
        inv = float(1)
          .div(select(abs(d.z).lessThan(1e-4), float(1e-4), d.z))
          .toVar(),
        za = o.z.negate().mul(inv),
        zb = float(HAZE).sub(o.z).mul(inv),
        t0 = max(max(near.sub(half), min(za, zb)), 0).toVar(),
        dt = max(min(near.add(half), max(za, zb)).sub(t0), 0)
          .div(N)
          .toVar(),
        sum = vec2(0).toVar(),
        // where the flame itself is: it moves with the aircraft and stays sharp, and bends less than what is seen through it
        flame = float(0).toVar();
      for (let i = 0; i < N; i++) {
        const p = o.add(d.mul(t0.add(dt.mul(i + 0.5)))).toVar(),
          z = max(p.z, 0).toVar(),
          q = p.xy.sub(R[7].zw.mul(sag(z))).toVar(),
          rho = length(q.div(z.mul(0.08).add(0.5))).toVar(),
          w = smoothstep(1.25, 0.25, rho)
            .mul(smoothstep(0, 0.7, p.z))
            .mul(pow(saturate(z.div(HAZE).oneMinus()), 1.3))
            .toVar();
        const a = eddy(
            vec3(q.mul(0.5), z.mul(0.21))
              .add(R[5].yzx.mul(vec3(1, 1, 0)))
              .add(vec3(0, 0, R[5].z)),
          ),
          b = eddy(vec3(q.yx.mul(1.55), z.mul(0.6)).add(vec3(R[6].yx, R[6].z)));
        sum.addAssign(a.rg.sub(0.5).mul(0.7).add(b.gb.sub(0.5)).mul(w));
        flame.assign(
          max(
            flame,
            smoothstep(1.25, 0.8, length(q.div(vec2(0.58, 0.48)))).mul(smoothstep(R[0].w, R[0].w.mul(0.8), p.z)),
          ),
        );
      }
      flame.mulAssign(saturate(R[3].w.mul(2)));
      // light is turned by up to a few thousandths of a radian, however far away one stands: a telephoto lens shows it best
      return vec4(
        sum
          .mul(min(dt, 1.2))
          .mul(R[4].w.mul(flame.mul(-0.6).add(1)))
          .mul(0.0022)
          .div(this.e.post.tan),
        0,
        flame,
      );
    })();
    const m = rawMaterial('shimmer', vertex, fragment, {
      transparent: true,
      blending: THREE.CustomBlending,
      depthWrite: false,
      depthTest: false,
    });
    m.blendSrc = THREE.OneFactor;
    m.blendDst = THREE.OneFactor;
    m.blendEquation = THREE.AddEquation;
    return m;
  }
  /** Marks the airframe, which motion blur leaves alone (alpha) and whose edges the shimmer must not bend (blue), or only a little where they lie behind the jet. */
  private cutout() {
    const n = int(instanceIndex),
      corner = vec2(float(n.mod(2)), float(n.div(2)))
        .mul(2)
        .sub(1);
    return this.ac.outline(4, corner.mul(this.texel), (clip, local) => {
      const fragment = Fn(() => {
        const p = modelWorldMatrix.mul(vec4(local, 1)).xyz.sub(this.cam).toVar(),
          behind = float(0).toVar();
        for (let i = 0; i < 2; i++) {
          const [A, B, C, D, E] = [0, 1, 2, 3, 4].map((k) => this.u.element(int(i * ROWS + k))),
            v = p.sub(A.xyz),
            eye = E.xyz,
            inv = vec3(1)
              .div(vec3(dot(v, D.xyz), dot(v, C.xyz), dot(v, B.xyz)).sub(eye).add(vec3(1e-5)))
              .toVar();
          const a = vec3(-0.75, -0.55, 0).sub(eye).mul(inv),
            b = vec3(0.75, 0.55, HAZE).sub(eye).mul(inv),
            lo = min(a, b).toVar(),
            hi = max(a, b).toVar();
          behind.assign(max(behind, step(max(max(lo.x, lo.y), max(lo.z, 0)), min(min(hi.x, hi.y), min(hi.z, 1)))));
        }
        // what is close behind the hot air hardly seems to move
        return vec4(-9, -9, mix(float(1), float(0.2), behind), 1);
      })();
      const m = rawMaterial('cutout', clip, fragment, {
        transparent: true,
        blending: THREE.CustomBlending,
        depthWrite: false,
        depthTest: false,
      });
      m.blendSrc = THREE.OneFactor;
      m.blendDst = THREE.OneFactor;
      m.blendEquation = THREE.MaxEquation;
      return m;
    });
  }

  update(v: Snapshot, pos: THREE.Vector3, rot: THREE.Quaternion, dt: number) {
    this.t += dt;
    const { ac, e, d, t } = this,
      N0 = ac.man.nozzle,
      cam = e.camera.position,
      pre = e.frame.pre.value as number,
      press = v[CH.press] / 101325,
      // thin air feeds the flame less and lets the jet spread
      air = clamp(press ** 0.18, 0.6, 1),
      ap = this.haloBuf.array as Float32Array,
      q = 0.7 * v[CH.press] * v[CH.mach] ** 2,
      drag = q / (q + 15000),
      jump = this.fresh || dt > 0.2;
    this.fresh = false;
    let glow = 0,
      lit = 0,
      fire = 0,
      heat = 0;
    (this.cam.value as THREE.Vector3).copy(cam);
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1,
        ab = v[CH.abL + i],
        kick = v[CH.kickL + i],
        npr = v[CH.nprL + i],
        tv = v[CH.tvL + i],
        now = this.now[i],
        c = Math.cos(tv),
        n = Math.sin(tv),
        X = _r.set(1, 0, 0).applyQuaternion(rot),
        Z = _z.set(0, -n, c).applyQuaternion(rot),
        Y = _y.set(0, c, n).applyQuaternion(rot),
        O = _o
          .set(s * N0.hinge[0], THROAT_Y, N0.hinge[2])
          .applyQuaternion(rot)
          .add(pos)
          .sub(cam),
        k = i * ROWS;
      // cells grow with the speed of the jet and with the size of the opening
      const M = Math.sqrt(Math.max(1.3, (npr ** 0.2308 - 1) * 6.67)),
        half = exitHalf(v[CH.nozL + i]),
        high = clamp(half * 0.88, 0.15, 0.31),
        cell =
          clamp(
            (2 * Math.PI * Math.sqrt(M * M - 1)) / Math.hypot(Math.PI / (2 * LIPS.half), Math.PI / (2 * high)),
            0.5,
            2.4,
          ) *
          (1 + 0.015 * wander(t * 2.7, 31 + i)),
        long = lerp(2.3, 7.4, ab ** 0.9) * clamp(cell / CELL, 0.7, 1.6) * (1 + 0.3 * kick);
      // The flame shoots out as fast as the fuel lights, and dies from the outside in when the fuel is cut. No two flames flicker alike
      const follow = (a: number, b: number, up: number, down: number) => (jump ? b : damp(a, b, b > a ? up : down, dt));
      now.inner = follow(now.inner, ab > 0 ? 0.45 + 0.55 * ab + 0.45 * kick : 0, 22, 9);
      now.outer = follow(now.outer, ab > 0 ? ab ** 0.8 * (1 + 1.3 * kick) * air : 0, 13, 11);
      now.length = follow(now.length, ab > 0 ? long : 1.4, 12, 7);
      const beat = 1 + 0.06 * wander(t * 6.3, i) + 0.05 * wander(t * 17.1, 7 + i) + 0.03 * wander(t * 41, 13 + i),
        // eddies pass by with the speed of the gas and wander sideways at the same time, so that no pattern ever comes back
        D = this.drift[i],
        U = 1 + 0.04 * i;
      const run = (j: number, r: number) => (D[j] = (((D[j] + r * dt) % 1) + 1) % 1);
      run(0, 2.31);
      run(1, 1.73 * U);
      run(2, -8.7 * U);
      run(3, -3.17 * U);
      run(4, 2.69);
      run(5, -23.9 * U);
      const h = sat((v[CH.n2L + i] - 0.45) * 2.2) * (0.35 + 0.65 * sat(v[CH.thrustL + i] / 90000)) + now.outer * 0.5;
      d[k].set(O.x, O.y, O.z, now.length * (1 + 0.05 * wander(t * 9.1, 23 + i)));
      d[k + 1].set(Z.x, Z.y, Z.z, half);
      d[k + 2].set(Y.x, Y.y, Y.z, CELL / cell);
      d[k + 3].set(X.x, X.y, X.z, now.outer * beat);
      const w = _w.copy(O).negate();
      // hidden behind the aircraft when seen from ahead: no shimmer drawn over the airframe
      const front = clamp((w.dot(Z) / Math.max(1, w.length()) + 0.75) / 0.6, 0, 1);
      d[k + 4].set(w.dot(X), w.dot(Y), w.dot(Z), h * front);
      d[k + 5].set(D[0], D[1], D[2], now.inner * (1 + (beat - 1) * 0.7));
      d[k + 6].set(D[3], D[4], D[5], clamp((npr / 5.5 - 1) * 0.16, 0, 0.35));
      d[k + 7].set(
        c,
        n,
        -Math.tan(clamp(v[CH.beta], -0.6, 0.6)) * drag,
        Math.tan(clamp(v[CH.alpha] + tv, -0.8, 0.8)) * drag,
      );
      glow += now.outer * beat;
      lit = Math.max(lit, now.outer);
      fire = Math.max(fire, now.inner);
      heat = Math.max(heat, h);
      const o = i * LIGHT_STRIDE;
      ap[o] = O.x + Z.x * 1.8;
      ap[o + 1] = O.y + Z.y * 1.8;
      ap[o + 2] = O.z + Z.z * 1.8;
      ap[o + 6] = now.outer * 42000 * smooth(120, 600, O.length()); // from afar, where the volume is smaller than a pixel, a point of light takes over
      if (!i) {
        const g = e.light.glowPos.value as THREE.Vector3;
        g.copy(O).addScaledVector(Z, 2.9).addScaledVector(X, N0.exit[0]).add(cam);
      }
    }
    this.hot = heat;
    this.jet.visible = this.halo.visible = lit > 0.004;
    this.burner.visible = fire > 0.004;
    if (this.halo.visible) {
      this.haloBuf.needsUpdate = true;
      this.halo.position.copy(cam);
    }
    // light thrown on the ground, the tail and anything nearby: a luminous intensity of about 22,000 cd per engine. An eye used to
    // the dark would be dazzled by the fins next to the flame, so they get a little less at night
    const c = glow * 22000 * NIT,
      ground = c * Math.min(pre, 20),
      fins = c * Math.min(pre, 14);
    (e.light.glowE.value as THREE.Color).setRGB(ground, ground * 0.46, ground * 0.13);
    (ac.spill.value as THREE.Color).setRGB(fins, fins * 0.46, fins * 0.13);
  }
  /** Draw the refraction offsets and the outline of the aircraft that the final image uses. Runs before the main pass. */
  distort(r: THREE.WebGPURenderer) {
    const { e, ac } = this,
      hot = this.hot > 0.02,
      on = ac.root.visible && (hot || e.post.moving);
    if (on || this.shown) {
      this.hazeMesh.visible = on && hot;
      (this.texel.value as THREE.Vector2).set(1.8 / e.distortion.width, 1.8 / e.distortion.height);
      for (const q of this.solid) {
        q.visible = on;
        q.matrixWorld.copy(ac.root.matrixWorld);
      }
      this.solid[2].visible &&= ac.gearShown;
      r.setClearColor(0x000000, 0);
      draw(r, e.distortion, this.haze, e.camera);
    }
    this.shown = on;
  }
  /** The jet's shimmer is subtle next to its glare. */
  get heat() {
    return this.hot;
  }
}
/** A tube of unit size with closed ends: around the axis in x and y, from 0 to 1 in z, which stands for the places in RINGS. Its triangles face outwards. */
function makeTube() {
  const P: number[] = [],
    Z: number[] = [],
    I: number[] = [],
    n = RINGS.length,
    end = n * SIDES,
    at = (k: number, i: number) => k * SIDES + (i % SIDES);
  RINGS.forEach((z, k) => {
    for (let i = 0; i < SIDES; i++) {
      const a = (i / SIDES) * 2 * Math.PI;
      P.push(Math.cos(a), Math.sin(a), k / (n - 1));
      Z.push(z);
    }
  });
  P.push(0, 0, 0, 0, 0, 1);
  Z.push(RINGS[0], RINGS[n - 1]);
  for (let i = 0; i < SIDES; i++) {
    for (let k = 0; k < n - 1; k++)
      I.push(at(k, i), at(k, i + 1), at(k + 1, i + 1), at(k, i), at(k + 1, i + 1), at(k + 1, i));
    I.push(end, at(0, i + 1), at(0, i), end + 1, at(n - 1, i), at(n - 1, i + 1));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
  g.setAttribute('ring', new THREE.BufferAttribute(new Float32Array(Z), 1));
  g.setIndex(I);
  return g;
}
/** How far the jet has given way to an airstream of slope 1 across it, `z` metres behind the nozzle: hardly at first, in the end entirely. */
const sag = (z: N): N => z.mul(z).div(z.add(40));
/**
 * Light of brightness `k` as a camera shows it. By day that is what it really is; in the dark, where it would be a white blot, it is
 * held at `cap`, and whatever still exceeds `top` is pressed together without a change of hue.
 */
function held(c: N, k: N, exposure: N, cap: N, top: number): N {
  const x = c.mul(min(k, cap.div(exposure))).toVar();
  return x.div(
    dot(x, vec3(0.3, 0.6, 0.1))
      .mul(exposure)
      .div(top)
      .add(1),
  );
}
/** Adds light and hides a little of what is behind; drawn on the far side of its hull. */
function glowing(name: string, vertex: N, fragment: N) {
  const m = rawMaterial(name, vertex, fragment, {
    transparent: true,
    blending: THREE.CustomBlending,
    depthWrite: false,
    side: THREE.BackSide,
  });
  m.blendSrc = THREE.OneFactor;
  m.blendDst = THREE.OneMinusSrcAlphaFactor;
  m.blendEquation = THREE.AddEquation;
  return m;
}
/** Smooth random values between -1 and 1 that never repeat. */
export function wander(x: number, seed: number) {
  const i = Math.floor(x),
    f = x - i;
  return lerp(hash01(i, seed, 77), hash01(i + 1, seed, 77), f * f * (3 - 2 * f)) * 2 - 1;
}
const _r = new THREE.Vector3(),
  _y = new THREE.Vector3(),
  _z = new THREE.Vector3(),
  _o = new THREE.Vector3(),
  _w = new THREE.Vector3();
