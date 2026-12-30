import { describe, expect, it } from 'vitest';
import { CELL, CELLS, cellTexture, exitHalf, shockCells } from '../src/fx/cells';
import { wander } from '../src/fx/plume';
import { makeTurbulence } from '../src/render/noise';

const { x: nx, y: ny, z: nz, from, len } = CELLS,
  n = nx * ny;
describe('exhaust', () => {
  const p = shockCells(),
    z = (k: number) => from + ((k + 0.5) / nz) * len,
    slice = (k: number) => p.subarray(k * n, (k + 1) * n),
    /** pressure in the middle of the jet */
    core = Array.from({ length: nz }, (_, k) => {
      const s = slice(k);
      return (s[ny / 2 - 1] + s[ny / 2] + s[ny + ny / 2 - 1] + s[ny + ny / 2]) / 4;
    });
  it('has shock cells that repeat at the length theory gives and get weaker on the way', () => {
    const peaks = core.flatMap((v, k) =>
      k > 1 && k < nz - 2 && v > core[k - 1] && v >= core[k + 1] && v > 0.05 ? [z(k)] : [],
    );
    expect(peaks.length).toBeGreaterThan(3);
    // the first knot stands about one cell behind the throat, and the next ones follow ever closer
    expect(peaks[0]).toBeGreaterThan(CELL * 0.75);
    expect(peaks[0]).toBeLessThan(CELL * 1.5);
    expect(peaks[2] - peaks[1]).toBeLessThan(CELL * 1.25);
    const rms = (a: number, b: number) => {
      let s = 0;
      for (let i = a * n; i < b * n; i++) s += p[i] ** 2;
      return Math.sqrt(s / ((b - a) * n));
    };
    expect(rms(nz - 48, nz)).toBeLessThan(rms(0, 48) * 0.7);
    expect(p.every((v) => Number.isFinite(v) && Math.abs(v) < 5)).toBe(true);
  });
  it('fits into its texture', () => {
    const d = cellTexture().image.data as unknown as Uint8Array;
    expect(d.length).toBe(n * nz * 2);
    // hardly anything may be cut off at the ends of the scale
    expect(d.filter((v) => v === 0 || v === 255).length / d.length).toBeLessThan(0.01);
  });
  it('widens with the nozzle', () => {
    expect(exitHalf(1)).toBeGreaterThan(exitHalf(0) * 1.8);
  });
  it('flickers without jumps, and differently in both engines', () => {
    let worst = 0,
      far = 0;
    for (let t = 0; t < 200; t += 0.01) {
      worst = Math.max(worst, Math.abs(wander(t + 0.01, 1) - wander(t, 1)));
      far = Math.max(far, Math.abs(wander(t, 1) - wander(t, 2)));
      expect(Math.abs(wander(t, 1))).toBeLessThanOrEqual(1);
    }
    expect(worst).toBeLessThan(0.04);
    expect(far).toBeGreaterThan(0.8);
  });
  it('streams through turbulence without seams', () => {
    const m = 32,
      d = makeTurbulence(m).image.data as unknown as Uint8Array,
      at = (x: number, y: number, k: number, c: number) => d[((k * m + y) * m + x) * 4 + c];
    for (let c = 0; c < 4; c++) {
      let mean = 0,
        inside = 0,
        seam = 0;
      for (let i = c; i < d.length; i += 4) mean += d[i];
      mean /= d.length / 4;
      if (c < 3) expect(Math.abs(mean / 255 - 0.5)).toBeLessThan(0.02);
      for (let a = 0; a < m; a++)
        for (let b = 0; b < m; b++) {
          inside += Math.abs(at(15, a, b, c) - at(16, a, b, c)) + Math.abs(at(a, b, 15, c) - at(a, b, 16, c));
          seam += Math.abs(at(m - 1, a, b, c) - at(0, a, b, c)) + Math.abs(at(a, b, m - 1, c) - at(a, b, 0, c));
        }
      expect(seam).toBeLessThan(inside * 1.4);
    }
  });
});
