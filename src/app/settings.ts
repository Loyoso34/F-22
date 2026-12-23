import type { Lang } from './i18n';

export interface Settings {
  lang: Lang;
  quality: 'auto' | 'high' | 'balanced' | 'performance';
  /** interface to the graphics chip, see gpuwatch.ts */
  api: 'auto' | 'webgpu' | 'webgl2';
  motionBlur: boolean;
  strain: boolean;
  outsideHud: boolean;
  shake: number;
  overlay: boolean;
  fov: number;
  sensitivity: number;
  deadzone: number;
  curve: number;
  invert: boolean;
  stick: 'float' | 'fixed';
  size: number;
  tilt: boolean;
  tiltGain: number;
  lookReturn: boolean;
  master: number;
  engine: number;
  systems: number;
  ambience: number;
  hudBright: number;
  dynamicWeather: boolean;
  timeFlow: boolean;
}
export const DEFAULTS: Settings = {
  lang: 'en',
  quality: 'auto',
  api: 'auto',
  motionBlur: true,
  strain: true,
  outsideHud: true,
  shake: 1,
  overlay: false,
  fov: 54,
  sensitivity: 1,
  deadzone: 0.05,
  curve: 0.45,
  invert: false,
  stick: 'float',
  size: 1,
  tilt: false,
  tiltGain: 1,
  lookReturn: true,
  master: 0.9,
  engine: 1,
  systems: 0.9,
  ambience: 0.8,
  hudBright: 0.8,
  dynamicWeather: false,
  timeFlow: true,
};
const KEY = 'raptor.settings.1';
/** Preferences kept in local storage. Unknown or damaged values fall back to defaults one by one. */
export class SettingsStore {
  readonly v: Settings;
  private readonly subs: ((s: Settings, k: keyof Settings | null) => void)[] = [];
  constructor() {
    const d = { ...DEFAULTS, lang: /^tr\b/i.test(navigator.language) ? 'tr' : 'en' } as Settings;
    try {
      const s = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>;
      for (const k of Object.keys(DEFAULTS) as (keyof Settings)[])
        if (typeof s[k] === typeof DEFAULTS[k] && (typeof s[k] !== 'number' || Number.isFinite(s[k])))
          (d as unknown as Record<string, unknown>)[k] = s[k];
    } catch {
      /* storage can be blocked in private browsing */
    }
    this.v = d;
  }
  set<K extends keyof Settings>(k: K, v: Settings[K]) {
    if (this.v[k] === v) return;
    this.v[k] = v;
    this.save();
    for (const f of this.subs) f(this.v, k);
  }
  reset() {
    const l = this.v.lang;
    Object.assign(this.v, DEFAULTS, { lang: l });
    this.save();
    for (const f of this.subs) f(this.v, null);
  }
  on(f: (s: Settings, k: keyof Settings | null) => void) {
    this.subs.push(f);
    f(this.v, null);
  }
  private save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.v));
    } catch {
      /* preferences are optional */
    }
  }
}
