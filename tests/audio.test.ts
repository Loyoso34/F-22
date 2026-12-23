import { describe, expect, it } from 'vitest';
import type { V3 } from '../src/core/math';
import { P, PARAMS, WARN } from '../src/audio/dsp/params';
import type { Param } from '../src/audio/dsp/params';
import { Synth } from '../src/audio/dsp/synth';
import { SOUND_SPEED, SoundPath, bladeBeam, jetBeam } from '../src/audio/path';

const SR = 48000;
const render = (set: Partial<Record<Param, number>>, sec = 1.2, before?: (s: Synth) => void) => {
  const s = new Synth(SR),
    c = new Float32Array(PARAMS.length);
  for (const [k, v] of Object.entries({
    master: 0.9,
    gEngine: 1,
    gSystems: 1,
    gAmbience: 1,
    dirRoar: 1,
    dirWhine: 0.5,
    delay: 0.05,
    gain: 1,
    cut: 16000,
    ...set,
  }))
    c[P[k as Param]] = v as number;
  s.message({ p: c });
  s.message({ flush: true });
  before?.(s);
  const n = Math.floor(sec * SR),
    L = new Float32Array(n),
    R = new Float32Array(n),
    Q = new Float32Array(n);
  for (let i = 0; i < n; i += 128) s.process(L.subarray(i, i + 128), R.subarray(i, i + 128), Q.subarray(i, i + 128));
  return { L, R, Q };
};
const db = (x: Float32Array, from = 0.3) => {
  let e = 0,
    n = 0;
  for (let i = Math.floor(from * SR); i < x.length; i++) {
    e += x[i] * x[i];
    n++;
  }
  return 10 * Math.log10(e / n + 1e-12);
};
const engines = (n1: number, n2: number, jet: number, ab: number) => ({
  n1L: n1,
  n1R: n1,
  n2L: n2,
  n2R: n2,
  jetL: jet,
  jetR: jet,
  abL: ab,
  abR: ab,
});

describe('synthesiser', () => {
  it('orders loudness: idle, military power, afterburner; and the cockpit is much quieter than outside', () => {
    const idle = db(render(engines(0.32, 0.62, 0.06, 0)).L),
      mil = db(render(engines(1, 1, 1, 0)).L),
      ab = db(render(engines(1, 1, 1, 1)).L),
      seat = db(render({ ...engines(1, 1, 1, 0), inside: 1, power: 1, wind: 0.6, mach: 0.7 }).L);
    expect(mil).toBeGreaterThan(idle + 9);
    expect(ab).toBeGreaterThan(mil + 4);
    expect(ab).toBeGreaterThan(-18);
    expect(ab).toBeLessThan(-9);
    expect(seat).toBeLessThan(mil - 1.5);
  });
  it('is silent when nothing runs and never exceeds full scale, whatever the controls', () => {
    expect(db(render({ gain: 1 }).L)).toBeLessThan(-70);
    let s = 3;
    const r = () => (s = (s * 48271) % 2147483647) / 2147483647;
    for (let k = 0; k < 6; k++) {
      const set = Object.fromEntries(
        PARAMS.map((n) => [
          n,
          n === 'master'
            ? 1
            : n === 'delay'
              ? r() * 12
              : n === 'cut'
                ? r() * 20000
                : n === 'speed'
                  ? r() * 700
                  : n === 'warn'
                    ? Math.floor(r() * 32)
                    : r() * 2,
        ]),
      );
      const o = render(set, 0.5, (y) => {
        for (const shot of ['boom', 'blast', 'chirp', 'ignite', 'crunch'] as const)
          y.message({ shot, level: 1.2, tone: 1 });
      });
      for (const x of o.L) if (!(Math.abs(x) <= 1)) throw new Error('out of range ' + x);
      expect(db(o.L, 0)).toBeGreaterThan(-60);
    }
  });
  it('sounds warnings in the cockpit', () => {
    const quiet = db(render({ inside: 1 }).L);
    for (const w of Object.values(WARN)) expect(db(render({ inside: 1, warn: w }).L)).toBeGreaterThan(quiet + 15);
  });
  it('delays scheduled events by their travel time', () => {
    const { L } = render({}, 1.5, (y) => y.message({ shot: 'boom', level: 1, tone: 0, wait: 0.7 })),
      at = L.findIndex((x) => Math.abs(x) > 0.1) / SR;
    expect(at).toBeGreaterThan(0.69);
    expect(at).toBeLessThan(0.73);
  });
});

describe('sound path', () => {
  const fly = (v: number, height: number, sec = 40) => {
    const p = new SoundPath(),
      dt = 1 / 60,
      out: { t: number; heard: boolean; delay: number; boom: boolean; x: number }[] = [];
    for (let t = -sec / 2; t < sec / 2; t += dt) {
      p.move([v * t, height, 0] as V3, dt);
      const a = p.hear([0, 0, 0]);
      out.push({ t, heard: a.heard, delay: a.delay, boom: a.boom, x: v * t });
    }
    return out;
  };
  it('hears a subsonic pass late, with the pitch falling as it goes by', () => {
    const o = fly(200, 300),
      rate = (i: number) => 1 - (o[i + 30].delay - o[i].delay) / 0.5,
      near = o.findIndex((x) => x.t > -8),
      gone = o.findIndex((x) => x.t > 8);
    expect(rate(near)).toBeCloseTo(1 / (1 - 200 / SOUND_SPEED), 0);
    expect(rate(gone)).toBeCloseTo(1 / (1 + 200 / SOUND_SPEED), 1);
    expect(o.some((x) => x.boom)).toBe(false);
  });
  it('hears nothing of a supersonic pass until one boom, after the aircraft has gone overhead', () => {
    const v = 1.5 * SOUND_SPEED,
      h = 3000,
      o = fly(v, h),
      booms = o.filter((x) => x.boom);
    expect(booms.length).toBe(1);
    // Mach cone: the shock arrives when the aircraft is h * sqrt(M^2 - 1) past
    expect(booms[0].x).toBeGreaterThan(h * Math.sqrt(1.25) * 0.93);
    expect(booms[0].x).toBeLessThan(h * Math.sqrt(1.25) * 1.1);
    expect(o.filter((x) => x.t > -12 && x.t < booms[0].t - 0.1).every((x) => !x.heard)).toBe(true);
    expect(o[o.length - 1].heard).toBe(true);
  });
  it('radiates jet noise backwards at an angle and blade tones forwards', () => {
    expect(jetBeam(0.78)).toBeGreaterThan(jetBeam(0));
    expect(jetBeam(0.78)).toBeGreaterThan(3 * jetBeam(Math.PI));
    expect(bladeBeam(Math.PI)).toBeGreaterThan(3 * bladeBeam(1.5));
  });
});
