/** The quality governor against a simple model of a phone: GPU time by picture size, a display that shows whole refreshes only. */
import { describe, expect, it } from 'vitest';
import { Governor, LEVELS } from '../src/perf/governor';

interface Phone {
  /** GPU time at full internal scale, ms */
  full: number;
  base?: number;
  cpu?: number;
  /** the browser tells when the GPU is done */
  tells?: boolean;
  /** refreshes per picture at least */
  least?: number;
}
function run(g: Governor, sec: number, phone: (t: number) => Phone) {
  const log: { t: number; level: number; ms: number }[] = [];
  let seed = 1;
  const noise = () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647 - 0.5;
  };
  for (let t = 0; t < sec;) {
    const p = phone(t),
      gpu = ((p.base ?? 2) + p.full * g.q.scale ** 2 * (0.7 + 0.3 * g.q.clouds)) * (1 + 0.06 * noise()),
      n = Math.max(p.least ?? 1, Math.ceil(Math.max(gpu, p.cpu ?? 5) / 16.667)),
      ms = n * 16.667 + 0.5 * noise();
    if (p.tells ?? true) g.gpuSample(gpu);
    g.frame(ms, p.cpu ?? 5);
    t += ms / 1000;
    log.push({ t, level: g.level, ms });
  }
  return log;
}
const make = () => {
    const g = new Governor();
    g.mode('auto');
    return g;
  },
  tail = (l: ReturnType<typeof run>, sec: number) => l.filter((q) => q.t > l[l.length - 1].t - sec),
  changes = (l: ReturnType<typeof run>) => l.reduce((s, q, i) => s + (i && q.level !== l[i - 1].level ? 1 : 0), 0),
  mean = (l: ReturnType<typeof run>) => l.reduce((s, q) => s + q.ms, 0) / l.length;

describe('quality governor', () => {
  it('settles at a level that holds 60 pictures a second and stays there', () => {
    for (const full of [18, 30, 45, 60, 80]) {
      const l = run(make(), 240, () => ({ full })),
        end = tail(l, 100);
      expect(mean(end), `full ${full}`).toBeLessThan(17);
      expect(changes(end), `full ${full}`).toBeLessThanOrEqual(2);
    }
  });
  it('uses the best quality on a fast phone', () => {
    const g = make();
    run(g, 120, () => ({ full: 10 }));
    expect(g.level).toBe(LEVELS.length - 1);
  });
  it('keeps the quality in low-power mode, where the browser shows 30 pictures a second', () => {
    const g = make(),
      l = run(g, 60, () => ({ full: 20, least: 2 }));
    expect(Math.min(...l.map((q) => q.level))).toBeGreaterThanOrEqual(3);
    expect(g.target).toBeGreaterThan(30);
  });
  it('finds the 30 Hz limit also without GPU times, and returns to 60 when it ends', () => {
    const g = make(),
      l = run(g, 180, (t) => ({ full: 20, tells: false, least: t < 90 ? 2 : 1 })),
      mid = l.filter((q) => q.t > 50 && q.t < 90);
    expect(Math.min(...mid.map((q) => q.level))).toBeGreaterThanOrEqual(3);
    expect(g.target).toBeLessThan(17);
    expect(mean(tail(l, 40))).toBeLessThan(17);
    expect(g.level).toBeGreaterThanOrEqual(3);
  });
  it('takes 30 pictures a second with a decent picture where even the lowest level is too slow', () => {
    const g = make(),
      l = run(g, 200, () => ({ full: 40, base: 14 })),
      end = tail(l, 60);
    expect(mean(end)).toBeLessThan(34);
    expect(g.level).toBeGreaterThan(0);
    expect(changes(end)).toBeLessThanOrEqual(1);
  });
  it('follows a change of scene without swinging', () => {
    const l = run(make(), 300, (t) => ({ full: t < 100 || t > 200 ? 25 : 55 }));
    expect(mean(l.filter((q) => q.t > 120 && q.t < 200))).toBeLessThan(17.2);
    expect(changes(l)).toBeLessThan(16);
  });
});
