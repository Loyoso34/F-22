import * as THREE from 'three/webgpu';
import {
  Fn,
  If,
  abs,
  clamp,
  dot,
  exp2,
  float,
  floor,
  fn,
  log2,
  max,
  mix,
  saturate,
  smoothstep,
  sqrt,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from './tsl';
import type { V3 } from '../core/math';
import { Pass, draw, makeTarget } from './gpu';
import type { N } from './tsl';

/** Object layers: what the main camera draws and which shadow maps an object is drawn into. */
export const LAYER = { MAIN: 0, SHADOW_AIR: 1, SHADOW_NEAR: 2, SHADOW_MID: 3, SHADOW_FAR: 4, MIRROR: 5 } as const;

const MASK = 1024;
/** Metres along the light from which the aircraft no longer casts a shadow: it covers next to nothing of the sun there. */
const REACH = 3200;

/** One orthographic shadow map around a moving centre. */
class ShadowMap {
  readonly depth: THREE.DepthTexture;
  readonly rt: THREE.RenderTarget;
  readonly cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  readonly center = uniform(new THREE.Vector3());
  readonly right = uniform(new THREE.Vector3(1, 0, 0));
  readonly up = uniform(new THREE.Vector3(0, 1, 0));
  readonly to = uniform(new THREE.Vector3(0, 0, 1));
  readonly radius = uniform(1);
  readonly range = uniform(1);
  valid = uniform(0);
  /** triangles in it */
  drew = 0;
  /** where the grid of texels lies, in metres along `right` and `up` */
  private gx = 0;
  private gy = 0;
  constructor(
    readonly size: number,
    layer: number,
    readonly reversed: boolean,
    name: string,
  ) {
    // 16 bits are steps of 0.4 mm for the aircraft and of 3, 5 and 21 cm for the country, well below what the bias allows for
    this.depth = new THREE.DepthTexture(size, size, THREE.UnsignedShortType);
    this.depth.compareFunction = reversed ? THREE.GreaterEqualCompare : THREE.LessEqualCompare;
    this.depth.minFilter = this.depth.magFilter = THREE.LinearFilter;
    this.depth.name = name;
    this.rt = new THREE.RenderTarget(size, size, { count: 0, depthTexture: this.depth, depthBuffer: true });
    this.cam.layers.set(layer);
    this.cam.matrixAutoUpdate = false;
  }
  /** Fit to a sphere; the centre is snapped to texels so static shadows do not crawl. */
  fit(c: THREE.Vector3, r: number, range: number, dir: THREE.Vector3, snap: boolean) {
    const R = this.right.value.set(dir.z, 0, -dir.x);
    if (R.lengthSq() < 1e-6) R.set(1, 0, 0);
    R.normalize();
    const U = this.up.value.crossVectors(dir, R).normalize();
    this.to.value.copy(dir);
    const p = this.center.value.copy(c);
    if (snap) {
      const t = (2 * r) / this.size,
        x = p.dot(R) + this.gx,
        y = p.dot(U) + this.gy;
      p.addScaledVector(R, Math.round(x / t) * t - x).addScaledVector(U, Math.round(y / t) * t - y);
    }
    this.radius.value = r;
    this.range.value = range;
    const cam = this.cam;
    cam.left = -r;
    cam.right = r;
    cam.top = r;
    cam.bottom = -r;
    cam.near = 0;
    cam.far = 2 * range;
    cam.updateProjectionMatrix();
    const m = cam.matrix,
      q = _v.copy(p).addScaledVector(dir, range);
    m.makeBasis(R, U, dir);
    m.setPosition(q);
    cam.matrixWorld.copy(m);
    cam.matrixWorldInverse.copy(m).invert();
    cam.matrixWorldNeedsUpdate = false;
  }
  /** The origin has moved by dx, dz: map and texels stay where they are on the ground, whether the map is drawn again now or later. */
  shift(dx: number, dz: number) {
    const c = this.center.value,
      R = this.right.value,
      U = this.up.value;
    c.x -= dx;
    c.z -= dz;
    this.gx += dx * R.x + dz * R.z;
    this.gy += dx * U.x + dz * U.z;
  }
  /** Light-space coordinates: xy in texture space, z as stored depth. */
  coords(p: N, bias: N): N {
    const d = p.sub(this.center),
      r = this.radius;
    const z = dot(d, this.to).add(bias).div(this.range.mul(2)).add(0.5).clamp(0, 1); // beyond either plane nothing was drawn: treat as lit
    return vec3(
      dot(d, this.right).div(r).mul(0.5).add(0.5),
      dot(d, this.up).div(r).mul(-0.5).add(0.5),
      this.reversed ? z : z.oneMinus(),
    );
  }
}
const _v = new THREE.Vector3();

/**
 * Is map number `i` of the country drawn in this picture? The first always, the second every n-th and the third every 2n-th time, none of
 * them together with another or with the water mirror, which is drawn in the pictures 0, n, 2n, ... So no picture takes much longer than
 * the next. With n = 2 there is one place too few: the third map goes with the mirror as long as that is `idle`, otherwise it takes every
 * other turn of the second.
 */
export function due(i: number, turn: number, n: number, idle: boolean): boolean {
  const at = turn % (2 * n);
  if (i === 0) return true;
  if (i === 1) return at % n === 1 % n && (n !== 2 || idle || at === 1);
  return at === (n > 2 || (n === 2 && idle) ? 2 : 2 * n - 1);
}

/** Aircraft map plus three world cascades. */
export class Shadows {
  readonly air: ShadowMap;
  readonly cascades: ShadowMap[];
  private readonly radii = [55, 330, 2400];
  private readonly at = [0, 0];
  /** the rhythm of the two wider maps, see `due` */
  every = 2;
  /** the mirror has next to nothing to draw */
  private idle = false;
  readonly strength = uniform(1);
  /** silhouette of the aircraft seen from the light, with mips */
  private readonly mask = makeTarget(MASK, MASK, {
    mip: 9,
    format: THREE.RedFormat,
    type: THREE.UnsignedByteType,
    name: 'silhouette',
  });
  private readonly maskPass: Pass;
  private masked = false;
  constructor(reversed: boolean, q: { air: number; world: number }) {
    this.air = new ShadowMap(q.air, LAYER.SHADOW_AIR, reversed, 'shAir');
    this.maskPass = new Pass(
      Fn(() => {
        const z = texture(this.air.depth, uv()).compare(float(reversed ? 1e-6 : 1 - 1e-6));
        return vec4(vec3(z.oneMinus()), 1);
      })(),
      'silhouette',
      this.mask,
    );
    this.cascades = [
      new ShadowMap(q.world, LAYER.SHADOW_NEAR, reversed, 'sh0'),
      new ShadowMap(q.world, LAYER.SHADOW_MID, reversed, 'sh1'),
      new ShadowMap(q.world, LAYER.SHADOW_FAR, reversed, 'sh2'),
    ];
  }
  /** Tent-filtered comparison built from bilinear hardware taps: smooth edges without noise. `wide` covers 5x5 texels. */
  private pcf(m: ShadowMap, c: N, wide: boolean): N {
    const S = m.size,
      q = c.xy.mul(S),
      b0 = floor(q.add(0.5)).toVar(),
      f = q.add(0.5).sub(b0).toVar(),
      b = b0.sub(0.5);
    const tap = (u: N, v: N) => texture(m.depth, b.add(vec2(u, v)).div(S)).compare(c.z);
    if (!wide) {
      const w0 = f.mul(-2).add(3),
        w1 = f.mul(2).add(1),
        o0 = f.negate().add(2).div(w0).sub(1).toVar(),
        o1 = f.div(w1).add(1).toVar();
      return tap(o0.x, o0.y)
        .mul(w0.x.mul(w0.y))
        .add(tap(o1.x, o0.y).mul(w1.x.mul(w0.y)))
        .add(tap(o0.x, o1.y).mul(w0.x.mul(w1.y)))
        .add(tap(o1.x, o1.y).mul(w1.x.mul(w1.y)))
        .div(16);
    }
    const w = [f.mul(-3).add(4), vec2(7), f.mul(3).add(1)],
      o = [f.mul(-2).add(3).div(w[0]).sub(2).toVar(), f.add(3).div(7).toVar(), f.div(w[2]).add(2).toVar()];
    let s: N = float(0);
    for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) s = s.add(tap(o[i].x, o[j].y).mul(w[i].x.mul(w[j].y)));
    return s.div(144);
  }
  /** Aircraft shadow on itself. `n` is the geometric normal in world orientation. */
  readonly onAircraft = fn(([p, n]) => {
    // the offset along the normal must cover the filter radius of 2.5 texels at grazing light
    const nl = dot(n, this.air.to),
      sinT = sqrt(saturate(nl.mul(nl).oneMinus()));
    const c = this.air
      .coords(p.add(n.mul(sinT.mul(this.air.radius.mul(6 / this.air.size)).add(0.004))), float(0.003))
      .toVar();
    return mix(float(1), this.pcf(this.air, c, true), this.strength);
  });
  /** Aircraft shadow on the world below: a prefiltered silhouette whose blur follows the sun's angular size. */
  readonly fromAircraft = fn(([p]) => {
    const d = p.sub(this.air.center),
      along = dot(d, this.air.to).negate().toVar();
    const q = vec2(dot(d, this.air.right), dot(d, this.air.up).negate()).div(this.air.radius).toVar(),
      lat = max(abs(q.x), abs(q.y)),
      out = float(1).toVar();
    If(lat.lessThan(1.4).and(along.greaterThan(-3)).and(along.lessThan(REACH)), () => {
      const texel = this.air.radius.mul(2 / MASK),
        lod = clamp(log2(max(max(along, 0).mul(0.0062).div(texel), 1)), 0, 8).toVar();
      const o = exp2(lod).mul(0.5 / MASK),
        uv = q.mul(0.5).add(0.5),
        t = (x: number, y: number) => texture(this.mask.texture, uv.add(vec2(o.mul(x), o.mul(y)))).level(lod).r;
      const occ = t(-0.5, -0.5).add(t(0.5, -0.5)).add(t(-0.5, 0.5)).add(t(0.5, 0.5)).mul(0.25);
      out.assign(
        occ
          .mul(this.air.valid)
          .mul(this.strength)
          .mul(smoothstep(REACH, 1200, along))
          .oneMinus(),
      );
    });
    return out;
  });
  /** Samples only the finest cascade that covers the point, with a short cross-fade. */
  private pick(p: N, A: () => N, B: () => N, C: () => N, beyond: N): N {
    const e = (m: ShadowMap) => {
      const d = p.sub(m.center);
      return max(abs(dot(d, m.right)), abs(dot(d, m.up))).div(m.radius);
    };
    const [a, b, c] = this.cascades,
      ea = e(a).toVar(),
      eb = e(b).toVar(),
      ec = e(c).toVar(),
      s = float(beyond).toVar();
    If(ea.lessThan(0.98), () => {
      s.assign(A());
      If(ea.greaterThan(0.86), () => {
        s.assign(mix(s, B(), smoothstep(0.86, 0.98, ea)));
      });
    })
      .ElseIf(eb.lessThan(0.98), () => {
        s.assign(B());
        If(eb.greaterThan(0.86), () => {
          s.assign(mix(s, C(), smoothstep(0.86, 0.98, eb)));
        });
      })
      .ElseIf(ec.lessThan(0.98), () => {
        s.assign(mix(C(), beyond, smoothstep(0.8, 0.98, ec)));
      });
    return mix(float(1), s, a.valid.mul(this.strength));
  }
  /** World shadows (buildings, trees, structures) at a point. */
  readonly world = fn(([p, n]) => {
    const [a, b, c] = this.cascades,
      nl = dot(n, a.to),
      sinT = sqrt(saturate(nl.mul(nl).oneMinus())).toVar();
    // step off the surface: about two texels at grazing light, where the filter would otherwise reach below a flat surface and darken it in stripes
    const near = (m: ShadowMap, k0: number, k1: number, bias: number) =>
      m.coords(
        p.add(
          n.mul(
            sinT
              .mul((k1 * 2) / m.size)
              .add(k0 / m.size)
              .mul(m.radius),
          ),
        ),
        m.radius.mul((bias * 2) / m.size),
      );
    return this.pick(
      p,
      () => this.pcf(a, near(a, 0.8, 1.7, 0.5), false),
      () => this.pcf(b, near(b, 0.6, 1.2, 0.5), false),
      () => this.pcf(c, c.coords(p.add(n.mul(3.5)), float(1.8)), false),
      float(1),
    );
  });
  /**
   * The same for a point in the crown of a tree that reaches `out` metres towards the light. The widest map is too coarse to
   * tell crowns apart: there the point is taken clear of its neighbours, whose average shade `own` is worked out by the caller.
   * `far` 0..1: how little is left of the trees in the finer maps, where they stop casting shadows with distance.
   */
  readonly crown = fn(([p, out, own, far]) => {
    const [a, b, c] = this.cascades,
      q = p
        .add(a.to.mul(out))
        .add(vec3(0, 0.6, 0))
        .toVar(),
      kept = mix(float(1), own, far).toVar();
    return this.pick(
      p,
      () => this.pcf(a, a.coords(q, a.radius.mul(1 / a.size)), false).mul(kept),
      () => this.pcf(b, b.coords(q, b.radius.mul(1 / b.size)), false).mul(kept),
      () => this.pcf(c, c.coords(p.add(a.to.mul(28)), float(1.8)), false).mul(own),
      own,
    );
  });

  /** Whether something on the ground may be close enough to be in the shade of the aircraft; hills and towers between the probes included. */
  private touches(a: THREE.Vector3, light: THREE.Vector3, ground: (x: number, z: number) => number) {
    for (let s = 0; s <= REACH; s += REACH / 4)
      if (a.y - light.y * s - ground(a.x - light.x * s, a.z - light.z * s) < 700) return true;
    return false;
  }
  /** The origin has moved. The maps follow at once and not with the next `update`: the water mirror is drawn before it and shows shadows too. */
  settle(origin: V3) {
    for (const m of [this.air, ...this.cascades]) m.shift(origin[0] - this.at[0], origin[2] - this.at[1]);
    this.at[0] = origin[0];
    this.at[1] = origin[2];
  }
  update(
    r: THREE.WebGPURenderer,
    scene: THREE.Scene,
    o: {
      light: THREE.Vector3;
      cam: THREE.Vector3;
      fwd: THREE.Vector3;
      aircraft: THREE.Vector3 | null;
      /** height of the ground at a place relative to the origin */
      ground: (x: number, z: number) => number;
      world: boolean;
      /** number of the picture */
      turn: number;
      /** triangles in the last water mirror, 0 as long as none is drawn */
      mirror: number;
      force?: boolean;
      send: () => void;
      /** see `RenderEngine.view` */
      view: (width: number, angle: number) => void;
    },
  ) {
    if (o.light.y < -0.02) {
      this.air.valid.value = 0;
      for (const c of this.cascades) c.valid.value = 0;
      return;
    }
    if (o.aircraft) {
      this.air.fit(o.aircraft, 11.2, 13, o.light, false);
      draw(r, this.air.rt, scene, this.air.cam);
      if (!this.masked || this.touches(o.aircraft, o.light, o.ground)) this.maskPass.render(r);
      this.masked = true;
      this.air.valid.value = 1;
    } else this.air.valid.value = 0;
    if (!o.world) {
      for (const c of this.cascades) c.valid.value = 0;
      return;
    }
    const { every, cascades } = this;
    if (o.turn % (2 * every) === 0) this.idle = o.mirror * 4 < cascades[1].drew;
    cascades.forEach((c, i) => {
      if (!o.force && !due(i, o.turn, every, this.idle)) return;
      const R = this.radii[i],
        ctr = _c.copy(o.cam).addScaledVector(_h.set(o.fwd.x, 0, o.fwd.z).normalize(), R * 0.62);
      // where the things are that cast shadows: near the ground there, however high the camera or the country is
      ctr.y = Math.min(o.cam.y, o.ground(ctr.x, ctr.z) + [60, 260, 500][i]);
      c.fit(ctr, R, R * 2.6 + 700, o.light, true);
      o.send();
      o.view((2 * R) / c.size, 0);
      const n = r.info.render.triangles;
      draw(r, c.rt, scene, c.cam);
      c.drew = r.info.render.triangles - n;
      c.valid.value = 1; // all maps are drawn with the same materials and buffers
    });
  }
  dispose() {
    for (const m of [this.air, ...this.cascades]) {
      m.rt.dispose();
      m.depth.dispose();
    }
  }
}
const _c = new THREE.Vector3(),
  _h = new THREE.Vector3();
