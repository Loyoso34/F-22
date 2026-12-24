import * as THREE from 'three/webgpu';
import { TOWN_COLOR } from './atmosphere/towns';
import type { AtmosphereModel, RGB } from './atmosphere/model';
import { lerp, sat, smooth } from '../core/math';

/** Clouds as a light source: share of the sky they cover, 0..1 how far the camera has climbed above them, and the veil of cirrus. */
export interface CloudDeck {
  /** height of their undersides above the sea in km */
  base: number;
  cover: number;
  above: number;
  cirrus: number;
  /** 0..1: how far the deck shuts out direct light from places below it, however far away the sun would have to slip through */
  closed: number;
  /** 0..1: how dark it is below the deck */
  gloom: number;
}
/** What lights the scene. Heights in km above the sea, strengths pre-exposed. */
export interface SkyState {
  sun: THREE.Vector3;
  sunE: THREE.Color;
  moon: THREE.Vector3;
  moonE: THREE.Color;
  /** glow of the night sky itself, more than nothing by day as well */
  glow: number;
  /** mean colour of the ground */
  albedo: RGB;
  /** light that a town sends up from its streets, as radiance */
  town: number;
  deck: CloudDeck;
  /** height of the country below the camera */
  land: number;
}
/** The light around one place. */
export interface Surround {
  /** spherical harmonics: light falling on a surface, divided by pi */
  sh: THREE.Vector3[];
  /** light falling on a level surface from above */
  up: RGB;
  /** radiance of the ground, and of the buildings along a street */
  ground: RGB;
  wall: RGB;
}
const surround = (): Surround => ({
  sh: Array.from({ length: 9 }, () => new THREE.Vector3()),
  up: [0, 0, 0],
  ground: [0, 0, 0],
  wall: [0, 0, 0],
});
const BASIS = [0.282095, 0.488603, 0.488603, 0.488603, 1.092548, 1.092548, 0.315392, 1.092548, 0.546274],
  COSINE = [1, 2 / 3, 2 / 3, 2 / 3, 0.25, 0.25, 0.25, 0.25, 0.25],
  CHANNELS = [0, 1, 2] as const,
  /** below this a direction counts as pointing at the ground */
  RIM = -0.02,
  /** heights in km at which the clear sky is measured for `height` */
  MARKS = [0, 1.5, 4.5];

/**
 * Light of sky, clouds, haze and ground, worked out on the CPU. It is needed for two places: for the aircraft and for the country it
 * flies over. They are not alike: 12 km up the sky is four to nine times darker than at the coast, and most light comes from below.
 */
export class Skylight {
  readonly camera = surround();
  readonly country = surround();
  /** Logarithm of the sky light at height `a` km, less that at sea level: a * (height[0] + height[1] * a). */
  readonly height = [new THREE.Vector3(), new THREE.Vector3()];
  /** how much more light of the clear sky a cloud below the camera gets than the camera */
  readonly cloud: RGB = [1, 1, 1];
  /** Light of the ground and its haze on the underside of the clouds, divided by pi. Towns are left out: they do not lie below every cloud. */
  readonly under: RGB = [0, 0, 0];
  private readonly T: RGB = [0, 0, 0];
  private readonly Tc: RGB = [0, 0, 0];
  private readonly dirs = fibonacci(48);
  private readonly L = this.dirs.map((): RGB => [0, 0, 0]);
  private key = '';
  /** clear sky light at sea level in units of the glow of the night sky, which unlike sun and moon never goes out */
  private readonly base: RGB = [0, 0, 0];
  constructor(private readonly m: AtmosphereModel) {}

  /** `h` is the height of the camera. */
  update(h: number, s: SkyState) {
    const { deck } = s;
    this.around(Math.max(0.002, s.land), s, 0, deck.cirrus, this.country);
    this.around(h, s, deck.above, deck.cirrus * smooth(12.8, 12, h), this.camera);
    this.underClouds(s);
    // the clear sky at three heights gives its light at any other
    const key = [s.sun.y.toFixed(3), s.moon.y.toFixed(2), s.sunE.g > 0, ...Object.values(this.m.params)].join();
    if (key !== this.key) {
      this.key = key;
      const E = MARKS.map((a) => this.clearUp(Math.max(0.002, a), s));
      for (const k of CHANNELS) {
        const [a, b, c] = E.map((e) => Math.log(Math.max(e[k], 1e-12))),
          s1 = (b - a) / MARKS[1],
          s2 = (c - a) / MARKS[2],
          q = (s2 - s1) / (MARKS[2] - MARKS[1]);
        this.height[1].setComponent(k, q);
        this.height[0].setComponent(k, s1 - q * MARKS[1]);
        this.base[k] = E[0][k] / s.glow;
      }
    }
    if (deck.above > 0) {
      const own = this.clearUp(h, s);
      for (const k of CHANNELS)
        this.cloud[k] = lerp(
          1,
          Math.max(1, (this.base[k] * s.glow * this.ratio(2.2 + s.land, k)) / own[k]),
          deck.above,
        );
    } else this.cloud.fill(1);
  }
  /** Light of the sky at a height in km against that at sea level. */
  ratio(a: number, k: number): number {
    const x = Math.min(a, MARKS[2]);
    return Math.exp(x * (this.height[0].getComponent(k) + this.height[1].getComponent(k) * x));
  }
  /**
   * Radiance of the clear sky, or of the haze in front of the ground. Three wavelengths stand in for the spectrum, which makes scattered
   * light too blue: measured light of a whole clear sky lies near 12 000 K.
   */
  private clear(h: number, d: THREE.Vector3, y: number, s: SkyState, l: RGB) {
    const { m } = this,
      o: RGB = [0, 0, 0];
    m.sky(h, y, d.dot(s.sun), s.sun.y, 14, o);
    l[0] = o[0] * s.sunE.r;
    l[1] = o[1] * s.sunE.g;
    l[2] = o[2] * s.sunE.b;
    if (s.moonE.g > 0) {
      m.sky(h, y, d.dot(s.moon), s.moon.y, 8, o);
      l[0] += o[0] * s.moonE.r;
      l[1] += o[1] * s.moonE.g;
      l[2] += o[2] * s.moonE.b;
    }
  }
  /** The ground as it looks from height `h`, through its haze, of which the share `lit` lies in the light. */
  private down(h: number, d: THREE.Vector3, s: SkyState, lit: number, ground: RGB, l: RGB) {
    const { m, T, Tc } = this;
    this.clear(h, d, d.y, s, l);
    this.paler(l);
    m.sampleT(s.land, -d.y, T);
    m.sampleT(h, -d.y, Tc);
    for (const k of CHANNELS) l[k] = l[k] * lit + (ground[k] * T[k]) / Math.max(Tc[k], 1e-4);
  }
  private underClouds(s: SkyState) {
    const { under, dirs } = this,
      h = Math.max(s.deck.base, s.land + 0.1),
      lit = (1 - s.land / h) * veil(s.deck, 0).dim,
      ground = this.country.ground.map((v, k) => v - s.town * TOWN_COLOR[k]) as RGB,
      l: RGB = [0, 0, 0];
    under.fill(0);
    for (const d of dirs) {
      if (d.y > RIM) continue;
      this.down(h, d, s, lit, ground, l);
      for (const k of CHANNELS) under[k] -= (l[k] * d.y * 4) / dirs.length;
    }
  }
  private readonly paler = (l: RGB) => {
    const grey = l[0] * 0.2126 + l[1] * 0.7152 + l[2] * 0.0722;
    for (const k of CHANNELS) l[k] += (grey - l[k]) * 0.4;
  };
  private night(l: RGB, glow: number) {
    l[0] += glow * 0.35;
    l[1] += glow * 0.5;
    l[2] += glow;
  }
  /** Light of the clear sky on a level surface. */
  private clearUp(h: number, s: SkyState): RGB {
    const up: RGB = [0, 0, 0],
      l: RGB = [0, 0, 0],
      w = (4 * Math.PI) / this.dirs.length;
    for (const d of this.dirs)
      if (d.y > 0) {
        this.clear(h, d, Math.max(d.y, 0.012), s, l);
        this.night(l, s.glow);
        this.paler(l);
        for (const k of CHANNELS) up[k] += l[k] * d.y * w;
      }
    return up;
  }
  /**
   * Broken cloud is a light source of its own: its white flanks make shade brighter and far less blue than a clear sky would, and from
   * above it lights an aircraft from below. The country has to be worked out before the camera, which looks at its ground.
   */
  private around(h: number, s: SkyState, above: number, cirrus: number, out: Surround) {
    const { m, L, dirs } = this,
      { sun, deck } = s,
      own = out === this.country,
      { T, Tc } = this,
      S = [s.sunE.r, s.sunE.g, s.sunE.b],
      w = (4 * Math.PI) / dirs.length,
      sy = Math.max(0, sun.y),
      { overcast, cu, open, dim } = veil(deck, above),
      flank = (0.3 * Math.sqrt(1 - sy * sy) + 0.7 * sy) * open,
      { up, ground: gr, wall } = out;
    m.sunColor(s.land, sun.y, T);
    m.sunColor(2, sun.y, Tc);
    up.fill(0);
    dirs.forEach((d, i) => {
      if (d.y <= RIM) return;
      const l = L[i];
      this.clear(h, d, Math.max(d.y, 0.012), s, l);
      this.night(l, s.glow);
      if (overcast > 0) {
        const g = ((l[0] + l[1] + l[2]) / 3) * (1 - 0.25 * overcast);
        for (const k of CHANNELS) l[k] += (g * 1.15 - l[k]) * overcast * (0.8 + 0.28 * deck.closed);
      }
      this.paler(l);
      for (const k of CHANNELS) up[k] += l[k] * Math.max(0, d.y) * w;
    });
    if (cu > 0 || cirrus > 0) {
      const clear = [...up];
      up.fill(0);
      dirs.forEach((d, i) => {
        if (d.y <= RIM) return;
        const l = L[i],
          y = Math.max(0, d.y),
          toSun = d.dot(sun),
          hide = 1 - (1 - cu) ** (1 + (0.5 * (1 - y)) / (y + 0.2)),
          veil = cirrus * open * 0.1 * (0.6 + 1.2 * Math.max(0, toSun) ** 4);
        for (const k of CHANNELS) {
          l[k] += (Tc[k] * S[k] * veil) / Math.PI;
          l[k] += ((0.5 / Math.PI) * (1 - 0.25 * toSun) * (Tc[k] * S[k] * flank + clear[k]) - l[k]) * hide;
          up[k] += l[k] * y * w;
        }
      });
    }
    if (own) {
      // what the facades around a street send back: part of them stands in the sun, all of them see half the sky and the ground
      const side = Math.sqrt(1 - sy * sy) * 0.2 * smooth(-0.02, 0.05, sun.y) * dim;
      for (const k of CHANNELS) {
        gr[k] = (s.albedo[k] / Math.PI) * (up[k] + T[k] * S[k] * sy * dim) + s.town * TOWN_COLOR[k];
        wall[k] = (0.42 / Math.PI) * (0.5 * up[k] + T[k] * S[k] * side + 0.5 * Math.PI * gr[k]);
      }
    } else {
      // the same ground, or the tops of the clouds above it; the light of a town spreads out on its way up
      const tops = above * deck.cover * 0.9,
        lost = s.town * (1 - Math.exp(-h / 2.5));
      for (const k of CHANNELS)
        gr[k] = lerp(
          this.country.ground[k] - lost * TOWN_COLOR[k],
          (0.6 / Math.PI) * (up[k] + Tc[k] * S[k] * sy),
          tops,
        );
    }
    // the haze between the camera and the ground
    const deep = own ? 0 : sat((h - s.land) / Math.max(h, 1e-3));
    dirs.forEach((d, i) => {
      if (d.y > RIM) return;
      const l = L[i];
      if (deep > 0) this.down(h, d, s, deep * dim, gr, l);
      else for (const k of CHANNELS) l[k] = gr[k];
    });
    // projection onto the harmonics
    const { sh } = out;
    for (const v of sh) v.set(0, 0, 0);
    dirs.forEach((d, i) => {
      const [r, g, b] = L[i],
        y = [1, d.y, d.z, d.x, d.x * d.y, d.y * d.z, 3 * d.z * d.z - 1, d.x * d.z, d.x * d.x - d.y * d.y];
      for (let j = 0; j < 9; j++) {
        const q = y[j] * BASIS[j] * BASIS[j] * COSINE[j] * w;
        sh[j].x += r * q;
        sh[j].y += g * q;
        sh[j].z += b * q;
      }
    });
  }
}
/** What clouds do to the light below them, or what is left of it for a camera that has climbed the share `above` through them. */
function veil(deck: CloudDeck, above: number) {
  const overcast = deck.gloom * (1 - above),
    cu = deck.cover * (1 - above) * (1 - overcast),
    open = 1 - deck.closed * (1 - above);
  /** dim: share of the ground, or of the haze above it, that lies in the sun */
  return { overcast, cu, open, dim: (1 - 0.85 * overcast) * (1 - 0.6 * cu) * (0.1 + 0.9 * open) };
}
function fibonacci(n: number) {
  return Array.from({ length: n }, (_, i) => {
    const y = 1 - (2 * (i + 0.5)) / n,
      r = Math.sqrt(1 - y * y),
      a = i * 2.399963;
    return new THREE.Vector3(r * Math.cos(a), y, r * Math.sin(a));
  });
}
