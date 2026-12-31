import * as THREE from 'three/webgpu';
import {
  Fn,
  If,
  acos,
  atan,
  clamp,
  dot,
  exp,
  float,
  max,
  min,
  mix,
  normalize,
  pow,
  saturate,
  smoothstep,
  texture,
  uniform,
  uniformArray,
  uv,
  vec2,
  vec3,
  vec4,
  cos,
  sin,
  fn,
  abs,
  dFdx,
  dFdy,
  sqrt,
  reflect,
} from './tsl';
import type { N } from './tsl';
import { Pass, makeTarget } from './gpu';
import type { Atmosphere } from './atmosphere/sky';
import type { RGB } from './atmosphere/model';
import { Skylight } from './skylight';
import type { SkyState } from './skylight';
import { clamp as clampJs } from '../core/math';

/** Per-frame values shared by every material. Positions are relative to the floating origin, in metres. */
export class FrameUniforms {
  readonly camPos = uniform(new THREE.Vector3());
  readonly camAlt = uniform(0);
  /** origin position modulo 4096 m, keeps procedural patterns stable across origin shifts */
  readonly originMod = uniform(new THREE.Vector2());
  /** absolute origin in km, for low-frequency lookups */
  readonly originKm = uniform(new THREE.Vector2());
  readonly time = uniform(0);
  readonly pre = uniform(1);
  readonly pixel = uniform(0.001); // tangent of one pixel, for distance-based filtering
  readonly night = uniform(0);
  readonly wet = uniform(0);
}

const ENV_W = 256,
  ENV_H = 128;
const vectors = (length: number) =>
    uniformArray(
      Array.from({ length }, () => new THREE.Vector3()),
      'vec3',
    ),
  harmonics = () => vectors(9);
/** The directions of `Lighting.sides`. */
const SIDES = [
  [0, 1, 0],
  [1, 0, 0],
  [-1, 0, 0],
  [0, 0, 1],
  [0, 0, -1],
];
/** What a rough matt surface sends back towards the light beyond the cosine law (Oren-Nayar, slope spread 0.35 rad). `lv` is the cosine between light and view. */
export const retro = (lv: N, nl: N, nv: N): N =>
  max(lv.sub(nl.mul(nv)), 0)
    .mul(nl)
    .div(max(max(nl, nv), 1e-3))
    .mul(0.26);
/** Light scattered by a layer of blades and leaves (Lommel-Seeliger): it stays bright under a low sun, where flat ground would go dark. */
export const foliage = (lv: N, nl: N, nv: N): N =>
  nl
    .mul(2)
    .div(nl.add(nv).add(0.02))
    .mul(
      pow(saturate(lv), 10)
        .add(pow(saturate(lv.negate()), 3).mul(0.4))
        .add(1),
    );
/** Sun or moon, sky light as spherical harmonics, and a small prefiltered environment panorama. */
export class Lighting {
  readonly dir = uniform(new THREE.Vector3(0, 1, 0));
  readonly E = uniform(new THREE.Color()); // outer-space irradiance of the active light, pre-exposed
  readonly sea = uniform(new THREE.Color()); // the same light at sea level, for materials short of texture slots
  /** sky light around the camera, for the aircraft and what surrounds it, and around the country below */
  readonly sh = harmonics();
  readonly shLand = harmonics();
  /** `skyOn` at sea level for whatever only faces up (0), towards +x, -x (1, 2), or +z, -z (3, 4) */
  readonly sides = vectors(5);
  readonly ground = uniform(new THREE.Color()); // average radiance of what lies below the camera, for reflections
  readonly floor = uniform(new THREE.Color()); // of the ground, for whatever stands on it
  readonly wall = uniform(new THREE.Color()); // and of the buildings around a street
  private readonly landKm = uniform(0);
  private readonly height1 = uniform(new THREE.Vector3());
  private readonly height2 = uniform(new THREE.Vector3());
  /** how much more light the country gets from the sky than the camera */
  private readonly high = uniform(new THREE.Vector3(1, 1, 1));
  /** and how much more a cloud below the camera gets */
  readonly cloudK = uniform(new THREE.Vector3(1, 1, 1));
  /** light from below on the clouds, divided by pi */
  readonly cloudFloor = uniform(new THREE.Vector3());
  readonly envRT = makeTarget(ENV_W, ENV_H, { mip: true, wrapS: THREE.RepeatWrapping, name: 'env' });
  private envPass?: Pass;
  /** Aircraft lamps and afterburner glow lighting the world around them; colours are pre-exposed. */
  readonly spotPos = uniform(new THREE.Vector3());
  readonly spotDir = uniform(new THREE.Vector3(0, 0, -1));
  readonly spotE = uniform(new THREE.Color(0, 0, 0));
  readonly glowPos = uniform(new THREE.Vector3());
  readonly glowE = uniform(new THREE.Color(0, 0, 0));
  /** Irradiance over pi from those local lights at a surface point. */
  readonly local = fn(([p, n]) => {
    const out = vec3(0).toVar();
    // by day they are off as a rule
    If(dot(this.spotE.add(this.glowE), vec3(1)).greaterThan(0), () => {
      const a = this.spotPos.sub(p),
        r2 = max(dot(a, a), 1),
        l = a.div(sqrt(r2)),
        cone = smoothstep(0.86, 0.985, dot(l.negate(), this.spotDir)),
        b = this.glowPos.sub(p),
        q2 = dot(b, b),
        m = b.div(sqrt(max(q2, 0.01)));
      out.assign(
        this.spotE
          .mul(cone.mul(saturate(dot(n, l))).div(r2))
          .add(this.glowE.mul(saturate(dot(n, m).mul(0.75).add(0.25))).div(q2.add(6)))
          .div(Math.PI),
      );
    });
    return out;
  });
  /** Extra light occlusion supplied by the weather and terrain systems: (position) => 0..1 */
  occluders: ((p: N) => N)[] = [];
  /** Cloud radiance for reflections, supplied by the cloud system: (direction, colour) => colour */
  envClouds?: (dir: N, c: N) => N;
  /** light colour at the camera, for the CPU side */
  readonly sunAtCam: RGB = [1, 1, 1];

  constructor(
    readonly atm: Atmosphere,
    readonly frame: FrameUniforms,
  ) {
    this.skylight = new Skylight(atm.model);
  }

  build() {
    this.envPass = new Pass(
      Fn(() => {
        const q = uv(),
          ph = q.x.sub(0.5).mul(Math.PI * 2),
          th = q.y.mul(Math.PI);
        const d = vec3(sin(th).mul(sin(ph)), cos(th), sin(th).mul(cos(ph)).negate()).toVar();
        const h = this.atm.horizonMu(max(this.atm.camH, 0.002));
        let sky: N = this.atm.radiance(d).add(this.atm.townSky(d));
        if (this.envClouds) sky = this.envClouds(d, sky);
        const dist = this.atm.camH.div(max(d.y.negate(), 1e-3)),
          hz = this.atm.radiance(normalize(vec3(d.x, h.add(0.004), d.z)));
        const g = mix(hz, this.ground, exp(dist.div(-22)));
        return vec4(min(mix(g, sky, smoothstep(-0.012, 0.004, d.y.sub(h))), vec3(60)), 1);
      })(),
      'env',
      this.envRT,
    );
  }
  renderEnv(r: THREE.WebGPURenderer) {
    this.envPass!.render(r);
  }

  // ---------------------------------------------------------------- shader functions
  /** Diffuse sky light arriving on a surface near the camera, divided by pi. */
  readonly skyDiffuse = fn(([n]) => this.fromAll(this.sh, n));
  /** The same for the country: `alt` is the height of the surface above the sea in metres. High up in the mountains the sky is darker. */
  readonly skyOn = fn(([n, alt]) => {
    const a = clamp(alt.div(1000), 0, 4.5).toVar();
    return this.fromAll(this.shLand, n).mul(
      exp(a.sub(this.landKm).mul(this.height1.add(this.height2.mul(a.add(this.landKm))))),
    );
  });
  private fromAll(sh: N, n: N): N {
    const c = (i: number) => sh.element(i);
    return max(
      c(0)
        .add(c(1).mul(n.y))
        .add(c(2).mul(n.z))
        .add(c(3).mul(n.x))
        .add(c(4).mul(n.x.mul(n.y)))
        .add(c(5).mul(n.y.mul(n.z)))
        .add(c(6).mul(n.z.mul(n.z).mul(3).sub(1)))
        .add(c(7).mul(n.x.mul(n.z)))
        .add(c(8).mul(n.x.mul(n.x).sub(n.y.mul(n.y)))),
      vec3(0),
    );
  }
  readonly env = fn(([d, rough]) => {
    const u = atan(d.x, d.z.negate())
        .div(Math.PI * 2)
        .add(0.5),
      v = acos(clamp(d.y, -1, 1)).div(Math.PI);
    const lod = pow(rough, 0.6).mul(5.6);
    return texture(this.envRT.texture, vec2(u, clamp(v, 0.5 / ENV_H, 1 - 0.5 / ENV_H))).level(lod).rgb;
  });
  /** The panorama is taken where the camera is. The country sees the same sky from further down, and brighter. */
  readonly envOn = fn(([d, rough]) => this.env(d, rough).mul(mix(vec3(1), this.high, smoothstep(-0.1, 0.15, d.y))));
  /** Light colour at a height above sea level in metres. */
  readonly lightAt = fn(([alt]) => this.E.mul(this.atm.lightT(max(alt, 0).div(1000).add(0.001), this.dir.y)));
  occlusion(p: N): N {
    let o: N = float(1);
    for (const f of this.occluders) o = o.mul(f(p));
    return o;
  }

  /**
   * Physically based shading: GGX sun/moon, Lambert diffuse, sky irradiance and prefiltered reflections.
   * `shadow` is the direct-light visibility and `ao` the ambient visibility. Things on the ground give their height `alt` in metres.
   */
  shade(s: {
    albedo: N;
    N: N;
    V: N;
    rough: N;
    metal?: N;
    ao?: N;
    shadow: N;
    light: N;
    alt?: N;
    /** `skyOn` for this surface, where the caller has it already */
    sky?: N;
    f0?: N;
    env?: N;
    envScale?: N;
    bounce?: N;
    coat?: N;
  }): N {
    const metal = s.metal ?? float(0),
      ao = s.ao ?? float(1),
      { N: n, V } = s;
    const rough = clamp(s.rough, 0.045, 1).toVar();
    const f0 = mix(vec3(s.f0 ?? 0.04), s.albedo, metal).toVar(),
      diff = s.albedo.mul(metal.oneMinus()).toVar();
    const nv = max(abs(dot(n, V)), 1e-3).toVar(),
      nl = saturate(dot(n, this.dir)).toVar();
    const H = normalize(V.add(this.dir)),
      nh = saturate(dot(n, H)).toVar(),
      E = s.light.mul(s.shadow).mul(nl).toVar(),
      sun = vec3(0).toVar();
    // about half of all surfaces lie in shade
    If(E.r.add(E.g).add(E.b).greaterThan(0), () => {
      const vh = saturate(dot(V, H)),
        a = rough.mul(rough),
        a2 = a.mul(a).toVar();
      const d = nh.mul(nh).mul(a2.sub(1)).add(1),
        D = a2.div(d.mul(d).mul(Math.PI));
      const vis = float(0.5).div(mix(nl.mul(nv).mul(2), nl.add(nv), a).add(1e-4));
      const F = f0.add(f0.oneMinus().mul(pow(vh.oneMinus(), 5)));
      const spec = min(D.mul(vis), 260).mul(F);
      // rough surfaces throw light back towards its source (Oren-Nayar): walls and pavements stay bright under a low sun
      const matt = smoothstep(0.6, 0.95, rough),
        lit = nl.mul(matt.mul(-0.13).add(1)).add(retro(dot(this.dir, V), nl, nv).mul(matt));
      sun.assign(s.light.mul(s.shadow).mul(diff.div(Math.PI)).mul(lit).mul(F.oneMinus()).add(E.mul(spec)));
    });
    let out: N = sun;
    // ambient diffuse
    const amb = s.sky ?? (s.alt ? this.skyOn(n, s.alt) : this.skyDiffuse(n));
    out = out.add(diff.mul(s.bounce ? amb.add(s.bounce) : amb).mul(ao));
    // ambient specular with the analytic environment BRDF
    const R = reflect(V.negate(), n),
      envL = s.env ?? (s.alt ? this.envOn(R, rough) : this.env(R, rough));
    const r4 = rough.mul(vec4(-1, -0.0275, -0.572, 0.022)).add(vec4(1, 0.0425, 1.04, -0.04));
    const a004 = min(r4.x.mul(r4.x), pow(float(2), nv.mul(-9.28)))
      .mul(r4.x)
      .add(r4.y);
    const ab = vec2(-1.04, 1.04).mul(a004).add(r4.zw);
    const so = saturate(pow(nv.add(ao), rough.mul(-16).sub(1).exp2()).sub(1).add(ao));
    out = out.add(
      envL
        .mul(f0.mul(ab.x).add(ab.y))
        .mul(so)
        .mul(s.envScale ?? 1),
    );
    if (s.coat) {
      // clear layer: acrylic, helmet visor, wet tarmac
      const Fc = pow(nv.oneMinus(), 5).mul(0.96).add(0.04).mul(s.coat);
      const dc = nh
          .mul(nh)
          .mul(0.0004 - 1)
          .add(1),
        Dc = min(float(0.0004 / Math.PI).div(dc.mul(dc)), 900).mul(0.25);
      out = out
        .mul(Fc.oneMinus())
        .add(this.env(R, float(0.06)).mul(Fc).mul(so))
        .add(E.mul(Dc).mul(Fc));
    }
    return out;
  }
  /** Widen roughness where the normal varies inside a pixel, which removes specular shimmer. */
  readonly filterRough = fn(([rough, n]) => {
    const dx = dFdx(n),
      dy = dFdy(n),
      v = min(dot(dx, dx).add(dot(dy, dy)).mul(0.5), 0.18),
      a = rough.mul(rough);
    return sqrt(sqrt(saturate(a.mul(a).add(v))));
  });

  // ---------------------------------------------------------------- CPU side
  private readonly skylight: Skylight;
  /** Work out sky light and ground light anew, for the camera at height `h` km and for the country below it. */
  updateAmbient(h: number, state: SkyState) {
    const q = this.skylight,
      { camera, country } = q,
      put = (u: N, v: THREE.Vector3[]) => (u.array as THREE.Vector3[]).forEach((o, i) => o.copy(v[i]));
    q.update(h, state);
    put(this.sh, camera.sh);
    put(this.shLand, country.sh);
    this.ground.value.setRGB(...camera.ground);
    this.floor.value.setRGB(...country.ground);
    this.wall.value.setRGB(...country.wall);
    this.landKm.value = state.land;
    this.height1.value.copy(q.height[0]);
    this.height2.value.copy(q.height[1]);
    SIDES.forEach(([x, y, z], i) => {
      const w = [1, y, z, x, x * y, y * z, 3 * z * z - 1, x * z, x * x - y * y],
        [a, b] = q.height,
        v = (this.sides.array as THREE.Vector3[])[i].set(0, 0, 0);
      country.sh.forEach((c, j) => v.addScaledVector(c, w[j]));
      for (const k of ['x', 'y', 'z'] as const)
        v[k] = Math.max(v[k], 0) * Math.exp(-state.land * (a[k] + b[k] * state.land));
    });
    const more = (k: 0 | 1 | 2) => clampJs(country.up[k] / Math.max(camera.up[k], 1e-12), 0.05, 20);
    this.high.value.set(more(0), more(1), more(2));
    this.cloudK.value.set(...q.cloud);
    this.cloudFloor.value.set(...q.under);
  }
}
