/**
 * Pictures on their way through a graphics processor, together with the governor, in a browser that asks for a new picture at every
 * refresh however far behind the graphics processor is.
 */
import { describe, expect, it } from 'vitest';
import { Flow } from '../src/perf/flow';
import { Governor } from '../src/perf/governor';

const REFRESH = 1000 / 60;
/** `cost`: ms the graphics processor needs for a picture at a level. */
function fly(sec: number, cost: (level: number, t: number) => number, o: { flow?: boolean; tells?: boolean } = {}) {
  let now = 0,
    free = 0,
    last = 0,
    behind = 0,
    late = 0,
    drawn = 0;
  const g = new Governor();
  g.mode('auto');
  const done: { at: number; f: () => void }[] = [],
    flow = new Flow(
      {
        after: (f) => void done.push({ at: free, f }),
        ...(o.tells === false && { ask: () => settle() }),
      },
      () => now,
    ),
    settle = () => {
      while (done.length && done[0].at <= now) done.shift()!.f();
    };
  flow.onDone = (ms) => g.gpuSample(ms);
  for (let t = 0; t < sec * 1000; t += REFRESH) {
    // the browser tells of a finished picture when it happens
    if (o.tells !== false)
      while (done.length && done[0].at <= t) {
        now = done[0].at;
        done.shift()!.f();
      }
    now = t;
    const full = flow.full();
    if (o.flow !== false && full) continue;
    const ms = last ? t - last : REFRESH;
    last = t;
    now = t + 6; // scripts
    free = Math.max(free, now) + cost(g.level, t / 1000);
    drawn++;
    flow.push();
    g.frame(ms, 6);
    if (t > sec * 500) {
      behind = Math.max(behind, flow.depth);
      late = Math.max(late, free - now);
    }
  }
  return { behind, late, level: g.level, fps: drawn / sec };
}
describe('pictures under way', () => {
  it('never pile up, and the quality follows the graphics processor', () => {
    for (const tells of [true, false]) {
      const r = fly(60, (l) => 9 + l * 4, { tells });
      expect(r.behind, `tells ${tells}`).toBeLessThanOrEqual(3);
      expect(r.late).toBeLessThan(60);
      expect(r.level).toBeLessThanOrEqual(1);
      expect(r.fps).toBeGreaterThan(55);
    }
  });
  it('piled up for seconds before anybody watched them', () => {
    const r = fly(60, (l) => 9 + l * 4, { flow: false });
    expect(r.level).toBe(3); // the display was asked, and saw nothing
    expect(r.late).toBeGreaterThan(3000);
  });
  it('are not held up on a graphics processor that keeps up, whatever the display', () => {
    const r = fly(30, () => 9);
    expect(r.fps).toBeGreaterThan(59);
    // a fast display that hears of finished pictures a little late
    let now = 0,
      held = 0;
    const done: { at: number; f: () => void }[] = [],
      flow = new Flow({ after: (f) => void done.push({ at: now + 11, f }) }, () => now);
    for (; now < 2000; now += 1000 / 240) {
      while (done.length && done[0].at <= now) done.shift()!.f();
      if (flow.full()) held++;
      else flow.push();
    }
    expect(held).toBe(0);
  });
  it('are not held up for taking long, as long as they come at the pace of the display', () => {
    // a process of the browser that checks and translates the commands, then the graphics processor, then the way back
    const through = (stages: number[], way: number) => {
      let now = 0,
        drawn = 0,
        n = 0;
      const free = stages.map(() => 0),
        done: { at: number; f: () => void }[] = [],
        flow = new Flow({ after: (f) => void done.push({ at: free[free.length - 1] + way, f }) }, () => now);
      for (let t = 0; t < 20000; t += REFRESH, n++) {
        while (done.length && done[0].at <= t) {
          now = done[0].at;
          done.shift()!.f();
        }
        now = t;
        if (flow.full()) continue;
        now = t + 6;
        let at = now;
        for (let i = 0; i < stages.length; i++) at = free[i] = Math.max(free[i], at) + stages[i];
        flow.push();
        drawn++;
      }
      return drawn / n;
    };
    expect(through([10, 15], 3)).toBe(1);
    expect(through([16, 16], 4)).toBe(1);
    // one stage that cannot keep up is another matter
    expect(through([6, 25], 2)).toBeLessThan(0.7);
  });
  it('do not stop the game in a browser that never reports anything', () => {
    let now = 0,
      drawn = 0;
    const flow = new Flow({ after: () => {} }, () => now);
    for (; now < 60000; now += REFRESH)
      if (!flow.full()) {
        flow.push();
        drawn++;
      }
    expect(drawn).toBeGreaterThan(2000);
  });
});
