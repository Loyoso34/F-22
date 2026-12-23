import { describe, expect, it } from 'vitest';
import { MAP_M, MAP_N, REACH_N, cloudMap, reachMap } from '../src/weather/cloudnoise';
import { Rng } from '../src/core/rng';

describe('cloud map', () => {
  it('never promises clear air where there is cloud', () => {
    const map = cloudMap(),
      reach = reachMap(map),
      r = new Rng(3),
      cell = MAP_M / MAP_N,
      field = (x: number, y: number) => {
        const q = ((((y % MAP_N) + MAP_N) % MAP_N) * MAP_N + (((x % MAP_N) + MAP_N) % MAP_N)) * 4;
        return (map[q] + map[q + 1] / 255) / 255;
      };
    const radii = [512, 1024, 2048, 4096],
      used = [0, 0, 0, 0];
    let bad = 0;
    for (let k = 0; k < 6000; k++) {
      const x = r.next() * MAP_M,
        z = r.next() * MAP_M,
        level = 0.15 + 0.6 * r.next(),
        q = (Math.floor((z / MAP_M) * REACH_N) * REACH_N + Math.floor((x / MAP_M) * REACH_N)) * 4;
      let i = -1;
      while (i < 3 && reach[q + i + 1] / 255 < level) i++;
      if (i < 0) continue;
      used[i]++;
      // nearest cell of the map that could hold cloud at this level
      const R = radii[i],
        n = Math.ceil(R / cell),
        cx = Math.floor(x / cell),
        cz = Math.floor(z / cell);
      for (let j = -n; j <= n; j++)
        for (let a = -n; a <= n; a++)
          if (Math.hypot((cx + a + 0.5) * cell - x, (cz + j + 0.5) * cell - z) < R && field(cx + a, cz + j) >= level)
            bad++;
    }
    expect(bad).toBe(0);
    for (const u of used) expect(u).toBeGreaterThan(50);
  });
});
