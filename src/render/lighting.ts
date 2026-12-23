import * as THREE from 'three/webgpu';
import {
  Fn,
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
import { TOWN_COLOR } from './atmosphere/towns';
import type { RGB } from './atmosphere/model';
import { smooth } from '../core/math';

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
/** Clouds as a light source: share of the sky they cover, 0..1 how far the camera has climbed above them, and the veil of cirrus. */
/** `closed` 0..1: how far the deck shuts out direct light from places below it, however far away the sun would have to slip through. */
export interface CloudDeck {
  cover: number;
  above: number;
  cirrus: number;
  closed: number;
}
const NO_DECK: CloudDeck = { cover: 0, above: 0, cirrus: 0, closed: 0 };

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
  readonly sh = uniformArray(
    Array.from({ length: 9 }, () => new THREE.Vector3()),
    'vec3',
  );
  readonly ground = uniform(new THREE.Color()); // average radiance of the surface below, for reflections
  readonly wall = uniform(new THREE.Color()); // and of the buildings around a street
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
    const a = this.spotPos.sub(p),
      r2 = max(dot(a, a), 1),
      l = a.div(sqrt(r2)),
      cone = smoothstep(0.86, 0.985, dot(l.negate(), this.spotDir)),
      b = this.glowPos.sub(p),
      q2 = dot(b, b),
      m = b.div(sqrt(max(q2, 0.01)));
    return this.spotE
      .mul(cone.mul(saturate(dot(n, l))).div(r2))
      .add(this.glowE.mul(saturate(dot(n, m).mul(0.75).add(0.25))).div(q2.add(6)))
      .div(Math.PI);
  });
  /** Extra light occlusion supplied by the weather and terrain systems: (position) => 0..1 */
  occluders: ((p: N) => N)[] = [];
  /** Cloud radiance for reflections, supplied by the cloud system: (direction, colour) => colour */
  envClouds?: (dir: N, c: N) => N;
  /** light colour at the camera, for the CPU side */
  readonly sunAtCam: RGB = [1, 1, 1];
  readonly ambient: RGB = [0.1, 0.1, 0.1];

  constructor(
    readonly atm: Atmosphere,
    readonly frame: FrameUniforms,
  ) {}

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
    );
  }
  renderEnv(r: THREE.WebGPURenderer) {
    this.envPass!.render(r, this.envRT);
  }

  // ---------------------------------------------------------------- shader functions
  /** Diffuse sky light arriving on a surface, divided by pi. */
  readonly skyDiffuse = fn(([n]) => {
    const c = (i: number) => this.sh.element(i);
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
  });
  readonly env = fn(([d, rough]) => {
    const u = atan(d.x, d.z.negate())
        .div(Math.PI * 2)
        .add(0.5),
      v = acos(clamp(d.y, -1, 1)).div(Math.PI);
    const lod = pow(rough, 0.6).mul(5.6);
    return texture(this.envRT.texture, vec2(u, clamp(v, 0.5 / ENV_H, 1 - 0.5 / ENV_H))).level(lod).rgb;
  });
  /** Light colour at a height above sea level in metres. */
  readonly lightAt = fn(([alt]) => this.E.mul(this.atm.lightT(max(alt, 0).div(1000).add(0.001), this.dir.y)));
  occlusion(p: N): N {
    let o: N = float(1);
    for (const f of this.occluders) o = o.mul(f(p));
    return o;
  }

  /**
   * Physically based shading: GGX sun/moon, Lambert diffuse, sky irradiance and prefiltered reflections.
   * `shadow` is the direct-light visibility and `ao` the ambient visibility.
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
      nh = saturate(dot(n, H)),
      vh = saturate(dot(V, H));
    const a = rough.mul(rough),
      a2 = a.mul(a).toVar();
    const d = nh.mul(nh).mul(a2.sub(1)).add(1),
      D = a2.div(d.mul(d).mul(Math.PI));
    const vis = float(0.5).div(mix(nl.mul(nv).mul(2), nl.add(nv), a).add(1e-4));
    const F = f0.add(f0.oneMinus().mul(pow(vh.oneMinus(), 5)));
    const E = s.light.mul(s.shadow).mul(nl).toVar();
    const spec = min(D.mul(vis), 260).mul(F);
    // rough surfaces throw light back towards its source (Oren-Nayar): walls and pavements stay bright under a low sun
    const matt = smoothstep(0.6, 0.95, rough),
      lit = nl.mul(matt.mul(-0.13).add(1)).add(retro(dot(this.dir, V), nl, nv).mul(matt));
    let out = s.light.mul(s.shadow).mul(diff.div(Math.PI)).mul(lit).mul(F.oneMinus()).add(E.mul(spec));
    // ambient diffuse
    const amb = this.skyDiffuse(n);
    out = out.add(diff.mul(s.bounce ? amb.add(s.bounce) : amb).mul(ao));
    // ambient specular with the analytic environment BRDF
    const R = reflect(V.negate(), n),
      envL = s.env ?? this.env(R, rough);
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
  private readonly dirs = fibonacci(48);
  /**
   * Recompute sky irradiance from the atmosphere model. Amortised by the caller. Broken cloud is a light source of its own:
   * its white flanks make shade brighter and far less blue than a clear sky would, and from above it lights an aircraft from below.
   */
  updateAmbient(
    hKm: number,
    sun: THREE.Vector3,
    sunE: THREE.Color,
    moon: THREE.Vector3,
    moonE: THREE.Color,
    floor: number,
    groundAlbedo: RGB,
    overcast: number,
    town = 0,
    deck: CloudDeck = NO_DECK,
  ) {
    const m = this.atm.model,
      c = Array.from({ length: 9 }, () => [0, 0, 0]),
      o: RGB = [0, 0, 0],
      T: RGB = [0, 0, 0];
    const n = this.dirs.length,
      w = (4 * Math.PI) / n;
    // light falling on the ground, for bounce
    m.sunColor(Math.max(0, hKm * 0.2), sun.y, T);
    const S = [sunE.r, sunE.g, sunE.b],
      Tc: RGB = [0, 0, 0],
      sy = Math.max(0, sun.y),
      cu = deck.cover * (1 - deck.above) * (1 - overcast);
    m.sunColor(2, sun.y, Tc);
    const up = [0, 0, 0],
      L: number[][] = [],
      open = 1 - deck.closed * (1 - deck.above),
      flank = (0.3 * Math.sqrt(1 - sy * sy) + 0.7 * sy) * open;
    for (const d of this.dirs) {
      const l = [0, 0, 0];
      if (d.y > -0.02) {
        const y = Math.max(d.y, 0.012);
        m.sky(hKm, y, d.dot(sun), sun.y, 14, o);
        l[0] = o[0] * sunE.r;
        l[1] = o[1] * sunE.g;
        l[2] = o[2] * sunE.b;
        if (moonE.g > 0) {
          m.sky(hKm, y, d.dot(moon), moon.y, 8, o);
          l[0] += o[0] * moonE.r;
          l[1] += o[1] * moonE.g;
          l[2] += o[2] * moonE.b;
        }
        l[0] += floor * 0.35;
        l[1] += floor * 0.5;
        l[2] += floor;
        if (overcast > 0) {
          const g = ((l[0] + l[1] + l[2]) / 3) * (1 - 0.25 * overcast);
          for (let k = 0; k < 3; k++) l[k] += (g * 1.15 - l[k]) * overcast * (0.8 + 0.28 * deck.closed);
        }
        // three wavelengths stand in for the spectrum, which makes scattered light too blue: measured light of a whole clear sky lies near 12 000 K
        const grey = l[0] * 0.2126 + l[1] * 0.7152 + l[2] * 0.0722;
        for (let k = 0; k < 3; k++) {
          l[k] += (grey - l[k]) * 0.4;
          up[k] += l[k] * Math.max(0, d.y) * w;
        }
      }
      L.push(l);
    }
    if (cu > 0 || deck.cirrus > 0) {
      const clear = [...up];
      up.fill(0);
      this.dirs.forEach((d, i) => {
        if (d.y <= -0.02) return;
        const l = L[i],
          y = Math.max(0, d.y),
          toSun = d.dot(sun),
          hide = 1 - (1 - cu) ** (1 + (0.5 * (1 - y)) / (y + 0.2)),
          veil = deck.cirrus * open * 0.1 * (0.6 + 1.2 * Math.max(0, toSun) ** 4);
        for (let k = 0; k < 3; k++) {
          l[k] += (Tc[k] * S[k] * veil) / Math.PI;
          l[k] += ((0.5 / Math.PI) * (1 - 0.25 * toSun) * (Tc[k] * S[k] * flank + clear[k]) - l[k]) * hide;
          up[k] += l[k] * y * w;
        }
      });
    }
    const sunK = sy * (1 - 0.85 * overcast) * (1 - 0.6 * cu) * (0.1 + 0.9 * open),
      below = deck.above * deck.cover * 0.9;
    const gr = [0, 1, 2].map((k) => {
      const g = (groundAlbedo[k] / Math.PI) * (up[k] + T[k] * S[k] * sunK) + town * TOWN_COLOR[k];
      return g + ((0.6 / Math.PI) * (up[k] + Tc[k] * S[k] * sy) - g) * below;
    });
    this.ground.value.setRGB(gr[0], gr[1], gr[2]);
    // what the facades around a street send back: part of them stands in the sun, all of them see half the sky and the ground
    const side =
        Math.sqrt(1 - sy * sy) *
        0.2 *
        smooth(-0.02, 0.05, sun.y) *
        (1 - 0.85 * overcast) *
        (1 - 0.6 * cu) *
        (0.1 + 0.9 * open),
      wl = [0, 1, 2].map((k) => (0.42 / Math.PI) * (0.5 * up[k] + T[k] * S[k] * side + 0.5 * Math.PI * gr[k]));
    this.wall.value.setRGB(wl[0], wl[1], wl[2]);
    this.dirs.forEach((d, i) => {
      const l = d.y > -0.02 ? L[i] : gr;
      const b = [
        0.282095,
        0.488603 * d.y,
        0.488603 * d.z,
        0.488603 * d.x,
        1.092548 * d.x * d.y,
        1.092548 * d.y * d.z,
        0.315392 * (3 * d.z * d.z - 1),
        1.092548 * d.x * d.z,
        0.546274 * (d.x * d.x - d.y * d.y),
      ];
      for (let j = 0; j < 9; j++) for (let k = 0; k < 3; k++) c[j][k] += l[k] * b[j] * w;
    });
    const basis = [0.282095, 0.488603, 0.488603, 0.488603, 1.092548, 1.092548, 0.315392, 1.092548, 0.546274];
    const conv = [1, 2 / 3, 2 / 3, 2 / 3, 0.25, 0.25, 0.25, 0.25, 0.25];
    const arr = (this.sh as N).array as THREE.Vector3[];
    for (let j = 0; j < 9; j++) arr[j].set(c[j][0], c[j][1], c[j][2]).multiplyScalar(basis[j] * conv[j]);
    for (let k = 0; k < 3; k++) this.ambient[k] = up[k];
  }
}
function fibonacci(n: number) {
  return Array.from({ length: n }, (_, i) => {
    const y = 1 - (2 * (i + 0.5)) / n,
      r = Math.sqrt(1 - y * y),
      a = i * 2.399963;
    return new THREE.Vector3(r * Math.cos(a), y, r * Math.sin(a));
  });
}
