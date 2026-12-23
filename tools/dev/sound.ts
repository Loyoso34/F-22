/** Render scenes of the synthesiser to 16-bit WAV files for measurement: node tools/dev/run.mjs tools/dev/sound.ts <dir> [names] */
import { mkdirSync, writeFileSync } from 'node:fs';
import { P, PARAMS, WARN } from '../../src/audio/dsp/params';
import type { Param } from '../../src/audio/dsp/params';
import { Synth } from '../../src/audio/dsp/synth';

const SR = 48000,
  dir = process.argv[2],
  only = process.argv.slice(3);
type Set = Partial<Record<Param, number>>;
const base: Set = {
  master: 0.9,
  gEngine: 1,
  gSystems: 0.9,
  gAmbience: 0.8,
  dirRoar: 1,
  dirWhine: 0.5,
  delay: 0.06,
  gain: 1,
  cut: 16000,
};
const run = (n1: number, n2: number, jet: number, ab: number): Set => ({
  n1L: n1,
  n1R: n1,
  n2L: n2,
  n2R: n2,
  jetL: jet,
  jetR: jet,
  abL: ab,
  abR: ab,
});
const cockpit: Set = { inside: 1, power: 1, breath: 1 };
const SCENES: Record<string, { sec: number; at: (t: number, s: Synth) => Set }> = {
  idle: { sec: 4, at: () => run(0.32, 0.62, 0.07, 0) },
  front: { sec: 4, at: () => ({ ...run(0.32, 0.62, 0.07, 0), dirWhine: 1.3, dirRoar: 0.4 }) },
  mil: { sec: 4, at: () => run(1, 1, 1, 0) },
  burner: { sec: 4, at: () => run(1, 1, 1, 1) },
  far: { sec: 4, at: () => ({ ...run(1, 1, 1, 1), gain: 0.12, cut: 900, wet: 0.4 }) },
  cruise: { sec: 4, at: () => ({ ...run(0.85, 0.9, 0.5, 0), ...cockpit, wind: 0.7, mach: 0.75 }) },
  fast: { sec: 4, at: () => ({ ...run(1, 1, 1, 1), ...cockpit, wind: 1.8, mach: 1.3 }) },
  taxi: { sec: 4, at: () => ({ ...run(0.35, 0.64, 0.08, 0), ...cockpit, roll: 1, speed: 12, joints: 1 }) },
  turn: { sec: 4, at: () => ({ ...run(1, 1, 1, 1), ...cockpit, wind: 0.9, mach: 0.7, buffet: 0.8, load: 6 }) },
  menu: { sec: 24, at: () => ({ gain: 0, sea: 0.5, breeze: 0.4, birds: 0.4, music: 1 }) },
  start: {
    sec: 26,
    at: (t) => {
      const n2 = Math.min(0.62, t * 0.026),
        n1 = Math.max(0, (n2 - 0.15) * 0.68);
      return { ...run(n1, n2, n2 > 0.3 ? 0.07 * ((n2 - 0.3) / 0.32) : 0, 0), apu: t < 22 ? 1 : 0 };
    },
  },
  light: {
    sec: 6,
    at: (t, s) => {
      const k = s as Synth & { lit?: boolean };
      if (t > 2 && !k.lit) {
        k.lit = true;
        s.message({ shot: 'ignite', level: 1, tone: 1 });
      }
      return run(1, 1, 1, Math.max(0, Math.min(1, (t - 2.05) / 0.9)));
    },
  },
  pass: {
    sec: 16,
    at: (t) => {
      const x = (t - 8) * 230,
        r = Math.hypot(x, 90),
        c = 340,
        rx = (t - r / c - 8) * 230,
        q = Math.hypot(rx, 90),
        th = Math.acos(rx / q);
      return {
        ...run(1, 1, 1, 0.8),
        delay: q / c,
        gain: Math.min(1.2, Math.pow(45 / q, 0.8)),
        cut: 16000 / (1 + q / 160),
        pan: Math.max(-1, Math.min(1, rx / q)),
        dirRoar: 0.25 + Math.max(0, Math.cos(th - 0.8)) * 0.9,
        dirWhine: 0.3 + (1 - Math.cos(th)) * 0.4,
        wet: 0.2,
      };
    },
  },
  touch: {
    sec: 5,
    at: (t, s) => {
      const k = s as Synth & { a?: number };
      if (t > 0.5 && !k.a) {
        k.a = 1;
        for (const [d, n] of [
          ['chirp', 1],
          ['thump', 0.9],
        ] as const)
          s.message({ shot: d, level: 0.8, tone: n });
      }
      return {
        ...run(0.35, 0.65, 0.08, 0),
        ...cockpit,
        wind: 0.3,
        mach: 0.2,
        roll: t > 0.5 ? 1 : 0,
        speed: 65,
        joints: 1,
        skid: t > 0.5 && t < 0.62 ? 0.8 : 0,
      };
    },
  },
  warn: {
    sec: 10,
    at: (t) => ({
      ...cockpit,
      warn: [WARN.pullup, WARN.aoa, WARN.overg, WARN.speed, WARN.gear][Math.min(4, Math.floor(t / 2))],
    }),
  },
  boom: {
    sec: 5,
    at: (t, s) => {
      const k = s as Synth & { a?: number };
      if (t > 0.5 && !k.a) {
        k.a = 1;
        s.message({ shot: 'boom', level: 0.9, tone: 0.2 });
      }
      return { gain: 0, wet: 0.7 };
    },
  },
  rain: { sec: 4, at: () => ({ ...run(0.32, 0.62, 0.07, 0), ...cockpit, rain: 1, speed: 2 }) },
};
function wav(L: Float32Array, R: Float32Array) {
  const n = L.length,
    b = Buffer.alloc(44 + n * 4);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + n * 4, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(2, 22);
  b.writeUInt32LE(SR, 24);
  b.writeUInt32LE(SR * 4, 28);
  b.writeUInt16LE(4, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, L[i])) * 32767), 44 + i * 4);
    b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, R[i])) * 32767), 46 + i * 4);
  }
  return b;
}
mkdirSync(dir, { recursive: true });
for (const [name, sc] of Object.entries(SCENES)) {
  if (only.length && !only.includes(name)) continue;
  const s = new Synth(SR),
    N = Math.floor(sc.sec * SR),
    L = new Float32Array(N),
    R = new Float32Array(N),
    Q = new Float32Array(N),
    t0 = performance.now();
  const put = (t: number) => {
    const c = new Float32Array(PARAMS.length);
    for (const [k, v] of Object.entries({ ...base, ...sc.at(t, s) })) c[P[k as Param]] = v as number;
    s.message({ p: c });
  };
  put(0);
  s.message({ flush: true });
  for (let i = 0; i < N; i += 128) {
    if (i % 768 === 0) put(i / SR);
    const m = Math.min(N, i + 128);
    s.process(L.subarray(i, m), R.subarray(i, m), Q.subarray(i, m));
  }
  writeFileSync(`${dir}/${name}.wav`, wav(L, R));
  console.log(name, `${((performance.now() - t0) / sc.sec / 10).toFixed(1)}% of one core`);
}
