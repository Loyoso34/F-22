import { hyp } from '../core/math';
/** Runway designation characters after the FAA pattern: 6.1 x 18.3 m, 1.5 m strokes. Rasterised once into a distance field. */
type P = [number, number];
const L = 0,
  R = 20,
  M = 10; // feet, y up from the base
const S: Record<string, P[][]> = {
  '0': [
    [
      [4, 0],
      [16, 0],
      [20, 6],
      [20, 54],
      [16, 60],
      [4, 60],
      [0, 54],
      [0, 6],
      [4, 0],
    ],
  ],
  '1': [
    [
      [M, 0],
      [M, 60],
      [3, 50],
    ],
  ],
  '2': [
    [
      [R, 2.5],
      [L + 1, 2.5],
      [18, 30],
      [19, 48],
      [14, 58],
      [6, 58],
      [1, 48],
    ],
  ],
  '3': [
    [
      [1, 12],
      [5, 2],
      [14, 2],
      [19, 11],
      [19, 24],
      [12, 32],
      [19, 40],
      [19, 50],
      [14, 58],
      [6, 58],
      [1, 48],
    ],
    [
      [12, 32],
      [7, 32],
    ],
  ],
  '4': [
    [
      [15, 0],
      [15, 60],
      [0, 18],
      [R, 18],
    ],
  ],
  '5': [
    [
      [1, 11],
      [6, 2],
      [14, 2],
      [19, 12],
      [19, 26],
      [14, 36],
      [2, 34],
      [3, 57.5],
      [18, 57.5],
    ],
  ],
  '6': [
    [
      [17, 57],
      [8, 48],
      [2, 30],
      [1, 12],
      [6, 2],
      [14, 2],
      [19, 11],
      [19, 24],
      [14, 33],
      [6, 33],
      [2, 26],
    ],
  ],
  '7': [
    [
      [1, 57.5],
      [19, 57.5],
      [6, 0],
    ],
  ],
  '8': [
    [
      [10, 32],
      [3, 38],
      [2, 50],
      [7, 58],
      [13, 58],
      [18, 50],
      [17, 38],
      [10, 32],
      [2, 24],
      [1, 11],
      [6, 2],
      [14, 2],
      [19, 11],
      [18, 24],
      [10, 32],
    ],
  ],
  '9': [
    [
      [3, 3],
      [12, 12],
      [18, 30],
      [19, 48],
      [14, 58],
      [6, 58],
      [1, 49],
      [1, 36],
      [6, 27],
      [14, 27],
      [18, 34],
    ],
  ],
  L: [
    [
      [2.5, 60],
      [2.5, 2.5],
      [18, 2.5],
    ],
  ],
  R: [
    [
      [2.5, 0],
      [2.5, 57.5],
      [13, 57.5],
      [18, 50],
      [18, 40],
      [13, 32],
      [2.5, 32],
    ],
    [
      [10, 32],
      [18, 0],
    ],
  ],
  C: [
    [
      [18, 12],
      [14, 2.5],
      [6, 2.5],
      [2, 12],
      [2, 48],
      [6, 57.5],
      [14, 57.5],
      [18, 48],
    ],
  ],
};
export const GLYPHS = '0123456789LRC',
  GW = 32,
  GH = 80,
  GPAD = 6; // cell covers 32 x 80 feet with padding
export function makeDigits(): Uint8Array {
  const n = GLYPHS.length,
    o = new Uint8Array(GW * n * GH);
  for (let g = 0; g < n; g++)
    for (let y = 0; y < GH; y++)
      for (let x = 0; x < GW; x++) {
        const px = x + 0.5 - GPAD,
          py = GH - (y + 0.5) - 10;
        let d = 1e9;
        for (const line of S[GLYPHS[g]])
          for (let i = 1; i < line.length; i++) {
            const [ax, ay] = line[i - 1],
              [bx, by] = line[i],
              ex = bx - ax,
              ey = by - ay,
              t = Math.max(0, Math.min(1, ((px - ax) * ex + (py - ay) * ey) / (ex * ex + ey * ey)));
            d = Math.min(d, hyp(px - ax - ex * t, py - ay - ey * t));
          }
        o[y * GW * n + g * GW + x] = Math.max(0, Math.min(255, 127.5 + (2.5 - d) * 16));
      }
  return o;
}
