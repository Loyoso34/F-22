import * as THREE from 'three/webgpu';
import {
  Fn,
  If,
  Loop,
  abs,
  cameraProjectionMatrix,
  cameraViewMatrix,
  dot,
  exp,
  float,
  int,
  length,
  log,
  max,
  min,
  normalize,
  saturate,
  ivec2,
  select,
  smoothstep,
  sqrt,
  step,
  texture,
  textureLoad,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from './tsl';
import type { N } from './tsl';
import { Pass, draw, makeTarget } from './gpu';
import { recheckTextures } from './notes';
import { LAYER } from './shadows';
import { depthMode, makeCurve, mirrorY, mirrored, toneCap, toneWeight } from './space';
import type { RenderEngine } from './engine';

/** The main camera reflected in the water plane. The picture comes out upside down, which keeps triangle winding intact. */
class MirrorCamera extends THREE.PerspectiveCamera {
  main?: THREE.PerspectiveCamera;
  override updateProjectionMatrix() {
    if (!this.main) return;
    this.projectionMatrix.copy(this.main.projectionMatrix);
    const e = this.projectionMatrix.elements;
    e[1] *= -1;
    e[5] *= -1;
    e[9] *= -1;
    e[13] *= -1;
    this.projectionMatrixInverse.copy(this.projectionMatrix).invert();
  }
}
const FLIP = new THREE.Matrix4(),
  R_EARTH = 6.371e6;

/**
 * Mirror image of coast, city, ships and lamps, drawn small and sampled by water through the shared screen atlas.
 * Colour is premultiplied by coverage; where nothing stands the water falls back to the sky panorama.
 */
export class Mirror {
  readonly depth = new THREE.DepthTexture(4, 4, THREE.FloatType);
  readonly target = makeTarget(4, 4, { depth: this.depth, name: 'mirror' });
  /** strength, fades out with height */
  readonly on = uniform(0);
  /** draw every n-th frame, see `Shadows.every` */
  every = 2;
  /** largest height at which the pass still runs */
  ceiling = 2600;
  /** something in view may show this picture: water, or wet pavement */
  seen = true;
  /** no ground is wet enough to show it, only water */
  shore = false;
  /** height of the reflecting surface, set by `follow` */
  plane = 0;
  private fade = 1;
  readonly cam = new MirrorCamera();
  /** has been drawn since it came into view */
  private drawn = false;
  /** triangles in it, 0 as long as it is not drawn */
  drew = 0;
  private readonly size = uniform(new THREE.Vector2(4, 4));
  /** reads the shared atlas: (screen uv, 2 colour | 3 distances) */
  read?: (suv: N, panel: 2 | 3) => N;
  /** what stands around each place of the picture, in the direction waves smear it: (logarithm of its distance, coverage), both weighted */
  private readonly around = makeTarget(4, 4, { name: 'mirror-around' });
  private wide!: Pass;
  constructor(private readonly e: RenderEngine) {
    const c = this.cam;
    c.main = e.camera;
    c.layers.set(LAYER.MIRROR);
    c.matrixAutoUpdate = false;
    c.matrixWorldAutoUpdate = false;
  }

  build() {
    this.wide = new Pass(this.aroundNode(), 'mirror-around', this.around);
  }
  /** Keep to the level of the water around the camera. Another body of water takes over with a short fade, or at once after a cut. */
  follow(h: number, dt: number, cut = false) {
    if (cut || Math.abs(h - this.plane) < 5) {
      this.plane = h;
      this.fade = cut ? 1 : Math.min(1, this.fade + dt * 3);
    } else if ((this.fade -= dt * 3) <= 0) {
      this.fade = 0;
      this.plane = h;
    }
  }
  /** `turn`: number of the picture */
  render(r: THREE.WebGPURenderer, turn: number) {
    const { e, cam } = this,
      h = e.camAbs[1] - this.plane;
    mirrorY.value = this.plane;
    const k = Math.min(1, Math.max(0, (this.ceiling - h) / (this.ceiling * 0.45))) * this.fade;
    this.on.value = k;
    // drawn once in any case: drivers finish part of their work on a shader only when it is first used
    if ((k <= 0 || !this.seen) && this.target.width > 4) {
      this.drawn = false;
      this.drew = 0;
      return;
    }
    if (this.drawn && turn % this.every && this.target.width > 4) return;
    this.drawn = true;
    const w = Math.max(32, Math.round(e.width / 3)),
      v = Math.max(16, Math.round(e.height / 3));
    if (this.target.width !== w || this.target.height !== v) {
      e.send();
      this.target.setSize(w, v);
      this.around.setSize(Math.ceil(w / 6), Math.ceil(v / 6));
      this.size.value.set(w, v);
      recheckTextures();
    }
    FLIP.makeScale(1, -1, 1).setPosition(0, 2 * this.plane, 0);
    cam.fov = e.camera.fov;
    cam.near = e.camera.near;
    cam.far = e.camera.far;
    cam.updateProjectionMatrix();
    cam.matrixWorld.multiplyMatrices(FLIP, e.camera.matrixWorld);
    cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    const px = e.frame.pixel.value as number;
    e.frame.pixel.value = (px * e.height) / v;
    mirrored.value = 1;
    const tw = toneWeight.value,
      tc = toneCap.value;
    toneWeight.value = 0;
    toneCap.value = 5;
    r.setClearColor(0x000000, 0);
    e.view(0, e.frame.pixel.value as number, 1.4, this.shore);
    const n = r.info.render.triangles;
    draw(r, this.target, e.scene, cam);
    this.drew = r.info.render.triangles - n;
    mirrored.value = 0;
    toneWeight.value = tw;
    toneCap.value = tc;
    e.frame.pixel.value = px;
    this.wide.render(r);
  }
  /** Direction in which waves spread a reflection on the screen: up, whatever the roll of the camera. */
  private smear(): N {
    const a = this.e.atm,
      up = vec2(a.camRight.y, a.camUp.y.negate()).toVar();
    return up.div(max(length(up), 1e-4));
  }
  private aroundNode(): N {
    return Fn(() => {
      const dir = this.smear().toVar(),
        // the nearest water in this cell: whatever stands in front of it cannot be reflected there
        shore = this.along(this.ray(uv().sub(dir.mul(3).div(this.size))), float(0))
          .mul(0.9)
          .toVar(),
        sum = vec2(0).toVar();
      Loop({ start: int(-10), end: int(30), type: 'int', condition: '<' }, ({ i }: { i: N }) => {
        // three rows between two steps, so that a bridge deck of one line of pixels is not missed
        for (let j = 0; j < 3; j++) {
          const t = float(i)
              .add(j / 3)
              .mul(0.01)
              .toVar(),
            q = uv()
              .add(dir.mul(t))
              .add(
                vec2(
                  float(((j * 2) % 3) - 1)
                    .mul(2)
                    .div(this.size.x),
                  0,
                ),
              )
              .toVar(),
            d = this.depthAt(q).toVar();
          sum.addAssign(
            vec2(log(max(d, 1e-3)), 1).mul(
              exp(t.mul(t).mul(-34)).mul(step(shore, d)).mul(step(0, q.y)).mul(step(q.y, 1)),
            ),
          );
        }
      });
      return vec4(sum.div(40), 0, 1);
    })();
  }
  /** Ray through a screen position, with unit depth along the view axis. */
  private ray(suv: N): N {
    return this.e.atm.viewRay(vec2(suv.x.mul(2).sub(1), suv.y.mul(-2).add(1))).toVar();
  }
  /** Distance in km along such a ray to a place that is `q` above the water per unit of depth. */
  private along(ray: N, q: N): N {
    const g = dot(ray.xz, ray.xz).div(2 * R_EARTH),
      b = q.add(ray.y).negate(),
      H = this.e.frame.camAlt.sub(mirrorY);
    return min(
      H.mul(2)
        .div(max(b.add(sqrt(max(b.mul(b).sub(g.mul(H).mul(4)), 0))), 1e-6))
        .mul(length(ray))
        .div(1000),
      400,
    );
  }
  /** Distance in km to what the mirror shows at a screen position, 0 for sky. */
  private depthAt(suv: N): N {
    const d = textureLoad(
      this.depth,
      ivec2(vec2(suv.x, suv.y.oneMinus()).mul(this.size).clamp(vec2(0), this.size.sub(1))),
    ).r.toVar();
    return select(
      depthMode.reversed ? d.lessThanEqual(1e-6) : d.greaterThanEqual(1 - 1e-6),
      float(0),
      this.along(this.ray(suv), depthMode.reversed ? d.oneMinus().mul(2) : d.mul(2)),
    );
  }
  /** The same, extended beyond the outline of things so that waves near it are displaced alike on both sides. */
  distance(suv: N): N {
    const d = this.depthAt(suv).toVar(),
      n = texture(this.around.texture, suv).level(0).toVar();
    return select(d.greaterThan(0), d, select(n.y.greaterThan(2e-4), exp(n.x.div(max(n.y, 2e-4))), float(0)));
  }
  /**
   * The picture itself, softened along the smear as far as the samples of `reflect` will lie apart for the water seen here: a low coast or
   * a single line of pixels would otherwise show up once per sample.
   */
  colour(suv: N): N {
    const F = this.e.frame,
      s = this.smear().toVar(),
      at = vec2(suv.x, suv.y.oneMinus()).toVar(),
      ray = this.ray(suv);
    const away = F.camAlt.sub(mirrorY).mul(length(ray)).div(max(ray.y.negate(), 1e-4)),
      gap = smoothstep(60, 1500, away)
        .mul(0.13 * SPREAD)
        .div(F.pixel.mul(3))
        .clamp(3, 14),
      o = vec2(s.x, s.y.negate()).div(this.size).mul(gap.div(4)).toVar();
    let sum: N = texture(this.target.texture, at).level(0).mul(TENT[0]);
    for (let k = 1; k < 5; k++)
      for (const e of [-k, k])
        sum = sum.add(
          texture(this.target.texture, at.add(o.mul(e)))
            .level(0)
            .mul(TENT[k]),
        );
    return sum;
  }
  /** Replace sky by reflected scenery. `p` surface point, `r` reflected direction, `sig` slope spread of waves too small to see. */
  reflect(p: N, r: N, sig: N, sky: N, suv: N, dist: N): N {
    const F = this.e.frame,
      out = vec3(sky).toVar(),
      d0 = this.read!(suv, 3).a.toVar(),
      level = smoothstep(9, 4.5, abs(p.y.sub(mirrorY))).toVar(); // the picture only suits water at the height of the plane
    If(d0.greaterThan(0).and(this.on.mul(level).greaterThan(0)), () => {
      // how far away the reflected thing is decides how much waves displace it
      const P = makeCurve(F)(p).toVar(),
        t = max(d0.mul(1000).sub(dist), 8).toVar(),
        sum = vec4(0).toVar(),
        behind = float(0).toVar(),
        step = sig.mul(SPREAD).toVar();
      // a ray that would go down meets the next wave and leaves upwards; piling such rays up at the horizon would make a dark band of any low coast there
      for (const i of [0, -2, -1, -4, -3, 2, 1, 4, 3]) {
        const q = normalize(vec3(r.x, max(abs(r.y.add(step.mul(i))), 0.0015), r.z)),
          c = cameraProjectionMatrix
            .mul(cameraViewMatrix.mul(vec4(P.add(vec3(q.x, q.y.negate(), q.z).mul(t)), 1)))
            .toVar(),
          u = vec2(c.x.div(c.w).mul(0.5).add(0.5), c.y.div(c.w).mul(-0.5).add(0.5)).toVar();
        const edge = smoothstep(0, 0.03, u.x)
          .mul(smoothstep(1, 0.97, u.x))
          .mul(smoothstep(1.02, 0.98, u.y))
          .mul(smoothstep(-0.02, 0.02, u.y));
        // things between the camera and this water may lie close by on the screen, but no ray from here reaches them
        if (!(i & 1)) behind.assign(smoothstep(0.75, 0.95, this.read!(saturate(u), 3).a.mul(1000).div(dist)));
        sum.addAssign(this.read!(saturate(u), 2).mul(edge.mul(GAUSS[Math.abs(i)]).mul(behind)));
      }
      sum.mulAssign(this.on.mul(level));
      out.assign(out.mul(saturate(sum.a).oneMinus()).add(sum.rgb));
    });
    return out;
  }
}
/** Slope between two samples of a reflection, in standard deviations of the slope of the waves. */
const SPREAD = 1.9 / 4;
/** Weights of nine samples that fill the gap from one sample of a reflection to the next. */
const TENT = [5, 4, 3, 2, 1].map((v) => v / 25);
/** Weights of nine samples spread over almost two standard deviations. */
const GAUSS = [0, 1, 2, 3, 4].map(
  (k) =>
    Math.exp(-((k * 0.475) ** 2) / 2) /
    [0, 1, 2, 3, 4].reduce((s, j) => s + Math.exp(-((j * 0.475) ** 2) / 2) * (j ? 2 : 1), 0),
);
