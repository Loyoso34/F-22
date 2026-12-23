import { loadShape, png } from './node-world';
import { TN, HN, makeTile } from '../../../src/world/tilegen';
const out = process.argv[2],
  S = await loadShape();
for (const w of process.argv.slice(3)) {
  const [name, cx, cz, km, nt] = w.split(','),
    T = +nt,
    size = (+km * 1000) / T,
    N = 128 * T,
    o = new Uint8Array(N * N * 3),
    t0 = performance.now();
  for (let b = 0; b < T; b++)
    for (let a = 0; a < T; a++) {
      const t = makeTile(S, +cx * 1000 + (a - T / 2) * size, +cz * 1000 + (b - T / 2) * size, size),
        m = t.maps,
        q = TN * TN * 4;
      for (let j = 0; j < 128; j++)
        for (let i = 0; i < 128; i++) {
          const k = (j + 2) * TN + i + 2,
            nx = m[k * 4] / 127.5 - 1,
            nz = m[k * 4 + 1] / 127.5 - 1,
            ny = Math.sqrt(Math.max(0, 1 - nx * nx - nz * nz)),
            wat = m[k * 4 + 2] < 127,
            d = wat ? 1.6 : Math.max(0, nx * -0.62 + ny * 0.55 + nz * -0.56) * 2.2 * (m[k * 4 + 3] / 255) + 0.25;
          for (let c = 0; c < 3; c++) {
            const v = (m[q + k * 4 + c] / 255) ** 2 * d * 1.5;
            o[((b * 128 + j) * N + a * 128 + i) * 3 + c] = 255 * Math.min(1, v) ** (1 / 2.2);
          }
        }
    }
  png(`${out}/${name}.png`, N, N, o);
  console.log(name, `${((performance.now() - t0) / T / T).toFixed(0)} ms/tile`);
}
void HN;
