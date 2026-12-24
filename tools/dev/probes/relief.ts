import { loadShape, png } from './node-world';
const out = process.argv[2],
  S = await loadShape();
const N = 520;
for (const w of process.argv.slice(3)) {
  const [name, cx, cz, km] = w.split(','),
    size = +km * 1000,
    st = size / N,
    x0 = +cx * 1000 - size / 2,
    z0 = +cz * 1000 - size / 2;
  const H = new Float32Array(N * N),
    W = new Uint8Array(N * N),
    t0 = performance.now();
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      H[j * N + i] = S.at(x0 + i * st, z0 + j * st, st);
      W[j * N + i] = S.inland && S.h < S.water ? 1 : 0;
    }
  const ms = performance.now() - t0,
    o = new Uint8Array(N * N * 3);
  let lo = 1e9,
    hi = -1e9;
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const k = j * N + i,
        h = H[k],
        a = H[j * N + Math.min(N - 1, i + 1)] - H[j * N + Math.max(0, i - 1)],
        b = H[Math.min(N - 1, j + 1) * N + i] - H[Math.max(0, j - 1) * N + i];
      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
      const nx = (-a / (2 * st)) * 1.4,
        nz = (-b / (2 * st)) * 1.4,
        l = Math.hypot(nx, 1, nz),
        s = Math.max(0, (-nx * 0.6 + 0.55 - nz * 0.58) / l) * 1.25 + 0.1;
      let c =
        h < 0 || W[k]
          ? [40 + 60 * Math.exp(h / 4), 110 + 70 * Math.exp(h / 9), 140 + 50 * Math.exp(h / 20)]
          : h < 1.2
            ? [226, 214, 180]
            : h < 900
              ? [150 + h * 0.05, 165, 110]
              : h < 2600
                ? [160, 140, 115]
                : [235, 235, 240];
      if (h >= 0 && !W[k]) c = c.map((v) => v * s);
      o.set(
        c.map((v) => Math.max(0, Math.min(255, v))),
        k * 3,
      );
    }
  png(`${out}/${name}.png`, N, N, o);
  console.log(name, `${((ms / (N * N)) * 1000).toFixed(2)} us/sample`, `h ${lo.toFixed(1)}..${hi.toFixed(1)}`);
}
