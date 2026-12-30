import { describe, expect, it } from 'vitest';
import { surplus } from '../src/world/stock';
import type { Stocked } from '../src/world/stock';

const thing = (used: number, bytes: number): Stocked => ({ used, bytes });
describe('what was streamed in', () => {
  it('stays as long as it is needed, whatever it takes', () => {
    const all = [thing(5, 100), thing(5, 900), thing(5, 1)];
    expect(surplus(all, 5, 0)).toEqual([]);
  });
  it('goes some seconds after it was last needed', () => {
    const old = thing(1, 10),
      young = thing(6, 10);
    expect(surplus([young, old, thing(12, 10)], 12, 1000, 10)).toEqual([old]);
  });
  it('goes sooner, longest unused first, when it takes too much room', () => {
    const a = thing(7, 40),
      b = thing(8, 40),
      c = thing(9, 40);
    expect(surplus([c, a, thing(10, 500), b], 10, 100, 10)).toEqual([a]);
    expect(surplus([c, a, thing(10, 500), b], 10, 40, 10)).toEqual([a, b]);
    expect(surplus([c, a, thing(10, 500), b], 10, 0, 10)).toEqual([a, b, c]);
  });
  it('takes no more room on a slow device than on a fast one', () => {
    const most = [60, 10].map((rate) => {
      const all = new Map<number, Stocked>();
      let top = 0;
      // over rows of cells 512 m apart at 250 m/s; those nearer than a kilometre are needed
      for (let t = 0; t < 120; t += 1 / rate) {
        const x = 250 * t;
        for (let i = Math.floor((x - 1000) / 512); i <= Math.floor((x + 1000) / 512); i++) {
          const c = all.get(i) ?? thing(0, 8);
          c.used = t;
          all.set(i, c);
        }
        for (const c of surplus(all.values(), t, 24)) for (const [k, v] of all) if (v === c) all.delete(k);
        top = Math.max(top, all.size);
      }
      return top;
    });
    expect(most[0]).toBe(most[1]);
    expect(most[0]).toBeLessThanOrEqual(5 + 3);
  });
});
