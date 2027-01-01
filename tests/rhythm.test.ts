import { expect, test } from 'vitest';
import { due } from '../src/render/shadows';

test('the wide shadow maps and the water mirror take turns', () => {
  for (const n of [1, 2, 3, 4])
    for (const idle of [false, true]) {
      const round = Array.from({ length: 2 * n }, (_, turn) => ({
        mirror: turn % n === 0,
        near: due(0, turn, n, idle),
        mid: due(1, turn, n, idle),
        far: due(2, turn, n, idle),
      }));
      expect(round.every((p) => p.near)).toBe(true);
      expect(round.filter((p) => p.far)).toHaveLength(1);
      expect(round.filter((p) => p.mid)).toHaveLength(n === 2 && !idle ? 1 : 2);
      if (n === 1) continue;
      for (const p of round) {
        expect(p.mid && (p.far || p.mirror)).toBe(false);
        if (n !== 2 || !idle) expect(p.far && p.mirror).toBe(false);
      }
    }
});
