import { DEG, clamp, lerp, sat, smooth } from '../core/math';
import type { RenderEngine } from '../render/engine';
import { Country } from '../world/country';
import type { World } from '../world/world';
import type { Wind } from '../sim/wind';

export type WeatherId = 'clear' | 'fair' | 'broken' | 'overcast' | 'rain' | 'haze';
export interface Weather {
  /** cloud cover 0..1, base and top in metres above the country, optical density multiplier */
  cover: number;
  base: number;
  top: number;
  density: number;
  /** thin high cloud 0..1 */
  cirrus: number;
  /** aerosol multiplier, ground fog extinction per km and its depth in km */
  mie: number;
  fog: number;
  fogH: number;
  /** surface wind m/s, direction it blows from, turbulence and gusts 0..1 */
  wind: number;
  from: number;
  turb: number;
  gust: number;
  rain: number;
  wet: number;
  swell: number;
  dT: number;
  /** relative humidity near the surface 0..1, drives condensation effects */
  humid: number;
}
/** The weather of one hour at one place. Here `base` and `top` count from the sea; `land` is the height of the country. */
export interface Sky extends Weather {
  land: number;
}
export const WEATHER: Record<WeatherId, Weather> = {
  clear: {
    cover: 0.0,
    base: 1400,
    top: 2300,
    density: 1,
    cirrus: 0.18,
    mie: 6,
    fog: 0,
    fogH: 0.12,
    wind: 3.5,
    from: 95,
    turb: 0.1,
    gust: 0.05,
    rain: 0,
    wet: 0,
    swell: 0.9,
    dT: 8,
    humid: 0.6,
  },
  fair: {
    cover: 0.27,
    base: 1150,
    top: 2700,
    density: 1,
    cirrus: 0.3,
    mie: 7,
    fog: 0,
    fogH: 0.12,
    wind: 5.5,
    from: 105,
    turb: 0.2,
    gust: 0.12,
    rain: 0,
    wet: 0,
    swell: 1.2,
    dT: 8,
    humid: 0.72,
  },
  broken: {
    cover: 0.55,
    base: 1000,
    top: 3600,
    density: 1.15,
    cirrus: 0.45,
    mie: 8,
    fog: 0.002,
    fogH: 0.4,
    wind: 8,
    from: 130,
    turb: 0.38,
    gust: 0.28,
    rain: 0,
    wet: 0,
    swell: 1.8,
    dT: 5,
    humid: 0.82,
  },
  overcast: {
    cover: 0.86,
    base: 850,
    top: 2500,
    density: 1.3,
    cirrus: 0.6,
    mie: 11,
    fog: 0.012,
    fogH: 0.5,
    wind: 7,
    from: 160,
    turb: 0.3,
    gust: 0.2,
    rain: 0,
    wet: 0.15,
    swell: 1.7,
    dT: 0,
    humid: 0.9,
  },
  rain: {
    cover: 0.92,
    base: 520,
    top: 4200,
    density: 1.7,
    cirrus: 0.7,
    mie: 14,
    fog: 0.2,
    fogH: 0.8,
    wind: 11,
    from: 175,
    turb: 0.62,
    gust: 0.55,
    rain: 1,
    wet: 1,
    swell: 2.6,
    dT: -3,
    humid: 0.98,
  },
  haze: {
    cover: 0.06,
    base: 1500,
    top: 2300,
    density: 0.8,
    cirrus: 0.25,
    mie: 26,
    fog: 0.05,
    fogH: 0.35,
    wind: 2,
    from: 240,
    turb: 0.06,
    gust: 0,
    rain: 0,
    wet: 0,
    swell: 0.6,
    dT: 11,
    humid: 0.86,
  },
};
const now0 = (e: Environment) => e.now.wet;
const LAT = 25.8 * DEG,
  DECL = -20 * DEG;
/** Direction towards the sun for a local solar time in hours, in world axes (x east, y up, z south). */
export function sunDirection(hours: number, o: { x: number; y: number; z: number }, decl = DECL) {
  const H = (hours - 12) * 15 * DEG,
    cd = Math.cos(decl),
    sd = Math.sin(decl),
    cl = Math.cos(LAT),
    sl = Math.sin(LAT);
  o.x = -cd * Math.sin(H);
  o.y = sl * sd + cl * cd * Math.cos(H);
  o.z = -(cl * sd - sl * cd * Math.cos(H));
  return o;
}
/** Clock hour of sunrise and sunset for the simulated date. */
export const SUNSET = 12 + Math.acos(-Math.tan(LAT) * Math.tan(DECL)) / (15 * DEG),
  SUNRISE = 24 - SUNSET;

/** Time of day and weather: owns their state and feeds light, atmosphere, sea, wind and clouds. */
export class Environment {
  /** water left on the ground 0..1: rises in rain and dries slowly afterwards */
  soaked = 0;
  /** keep `soaked` as it is */
  holdWet = false;
  hours = 17.2;
  /** simulated seconds per real second for the sun */
  timeScale = 1;
  readonly now: Weather = { ...WEATHER.fair };
  private target: Weather = { ...WEATHER.fair };
  id: WeatherId = 'fair';
  /** seconds over which a weather change plays out */
  private span = 1;
  private left = 0;
  private readonly from: Weather = { ...WEATHER.fair };
  private seaKey = '';
  private airKey = '';
  private wait = 0;
  /** let conditions evolve on their own */
  dynamic = false;
  private drift = 0;
  private seed = 1;
  private readonly country: Country;
  constructor(
    private readonly e: RenderEngine,
    private readonly w: World,
    private readonly wind: Wind,
  ) {
    this.country = new Country(w.shape);
  }

  set(id: WeatherId, seconds = 0) {
    if (seconds <= 0) {
      this.soaked = 0;
      this.holdWet = false;
    }
    this.id = id;
    this.target = { ...WEATHER[id] };
    Object.assign(this.from, this.now);
    this.span = Math.max(0.001, seconds);
    this.left = seconds;
    if (seconds <= 0) {
      Object.assign(this.now, this.target);
      this.apply(true);
    }
  }
  /** Adjust the present weather, for staged scenes. */
  tune(o: Partial<Weather>) {
    Object.assign(this.target, o);
    Object.assign(this.now, o);
    this.apply(true);
  }
  /** The weather of this hour where the camera is. */
  readonly sky: Sky = { ...WEATHER.fair, land: 0 };
  private local() {
    const o = Object.assign(this.sky, this.now),
      c = this.e.camAbs,
      k = smooth(0.8, 0.4, o.cover),
      heat = smooth(0.05, 0.45, this.e.sun.y);
    // fair-weather cumulus live on the warmth of the ground, so towards evening they shrink
    o.cover *= lerp(1, lerp(0.45, 1, heat), k);
    o.top = o.base + (o.top - o.base) * lerp(1, lerp(0.8, 1, heat), k);
    // clouds keep their distance from the country: over a high plateau they float higher above the sea
    const land = this.country.at(c[0], c[2]);
    o.land = land[0];
    for (let i = 0; i < 3; i++) this.e.groundAlbedo[i] = land[i + 1];
    o.base += o.land;
    o.top += o.land;
    // the desert has dry air near the ground until it rains
    const arid = smooth(0.45, 0.1, this.w.shape.biome.sample(c[0], c[2])[0]);
    o.humid *= 1 - 0.62 * arid * (1 - sat(Math.max(o.rain, o.wet) * 2));
    return o;
  }
  /** 0..1 how dark clouds make the ground */
  get overcast() {
    return smooth(0.45, 0.98, this.now.cover) * 0.9;
  }
  update(dt: number) {
    this.hours = (this.hours + (dt * this.timeScale) / 3600 + 24) % 24;
    if (this.dynamic) {
      this.drift += dt;
      if (this.drift > 240 && this.left <= 0) {
        this.drift = 0;
        this.seed = (this.seed * 16807) % 2147483647;
        const order: WeatherId[] = ['clear', 'fair', 'broken', 'overcast', 'rain'],
          i = Math.max(0, order.indexOf(this.id)),
          n = clamp(i + (this.seed % 2 ? 1 : -1), 0, 4);
        this.set(order[n], 150);
      }
    }
    if (this.left > 0) {
      this.left = Math.max(0, this.left - dt);
      const k = smooth(0, 1, 1 - this.left / this.span),
        a = this.from,
        b = this.target;
      for (const q of Object.keys(b) as (keyof Weather)[]) this.now[q] = lerp(a[q], b[q], k);
    }
    if (!this.holdWet && now0(this) < this.soaked) this.soaked = Math.max(now0(this), this.soaked - dt / 500);
    this.wait -= dt;
    this.apply(false);
  }
  private apply(force: boolean) {
    const { e, w, now } = this;
    sunDirection(this.hours, e.sun);
    e.sun.normalize();
    sunDirection(this.hours + 13.4, e.moon, 12 * DEG);
    e.moon.normalize();
    e.moonLight = 0.85;
    const q = this.local(),
      above = smooth(q.base + (q.top - q.base) * 0.25, q.top, e.camAbs[1]);
    e.overcast = this.overcast * (1 - above);
    e.deck.base = q.base / 1000;
    e.deck.cover = q.cover;
    e.deck.above = above;
    e.deck.cirrus = q.cirrus;
    e.deck.gloom = this.overcast;
    e.land = q.land;
    e.deck.closed = smooth(0.5, 0.9, q.cover);
    (e.atm.deck.value as { set(a: number, b: number, c: number, d: number): void }).set(
      q.base / 1000,
      (q.base + (q.top - q.base) * 0.45) / 1000,
      e.deck.closed * (q.density - 0.3) * 1.7,
      0,
    );
    if (!this.holdWet) this.soaked = Math.max(now.wet, this.soaked);
    e.frame.wet.value = sat(Math.max(now.wet, this.soaked));
    this.wind.settings = { speed: now.wind, from: now.from, turbulence: now.turb, gust: now.gust };
    if (this.wait > 0 && !force) return;
    this.wait = 1.0;
    // the scattering tables and the wave spectrum are rebuilt only when conditions have really changed
    const ak = [now.mie, now.fog * 200, now.fogH * 4].map((v) => v.toFixed(1)).join();
    if (ak !== this.airKey) {
      this.airKey = ak;
      e.atm.setParams({ mie: now.mie, fog: now.fog, fogH: now.fogH });
      e.cut();
    }
    const sk = [now.wind.toFixed(0), now.from.toFixed(0), now.swell.toFixed(1)].join();
    if (sk !== this.seaKey) {
      this.seaKey = sk;
      const to = (now.from + 180) * DEG,
        dir = Math.atan2(-Math.cos(to), Math.sin(to));
      w.waves.setState({ ...w.waves.state, wind: now.wind, dir, swell: now.swell, swellDir: dir + 0.5 });
    }
  }
}
