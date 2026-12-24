/** Finds mountain and desert road alignments: least-cost paths over the terrain that avoid steep grades and water.
 *  usage: node tools/dev/run.mjs tools/world/routes.ts <repo>   (writes src/world/routes.ts) */
import { readFileSync, writeFileSync } from 'node:fs';
import { WORLD_FILES, decodeWorld } from '../../src/world/protocol';
import { WorldShape } from '../../src/world/shape';

const root = process.argv[2],
  files: Record<string, Uint8Array> = {};
for (const f of WORLD_FILES) files[f] = new Uint8Array(readFileSync(`${root}/public/assets/world/${f}`));
const S = new WorldShape(await decodeWorld(files)),
  C = 0.2;
const MOVES: [number, number][] = [];
for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) if (gcd(Math.abs(a), Math.abs(b)) === 1) MOVES.push([a, b]);
function gcd(a: number, b: number): number {
  return b ? gcd(b, a % b) : a;
}

/** Shortest path between two points in km. The state includes the heading so sharp turns can be discouraged. */
function route(a: number[], b: number[], maxGrade: number, head?: number[], margin = 14): number[][] {
  const x0 = Math.min(a[0], b[0]) - margin,
    z0 = Math.min(a[1], b[1]) - margin,
    W = Math.ceil((Math.max(a[0], b[0]) + margin - x0) / C),
    H = Math.ceil((Math.max(a[1], b[1]) + margin - z0) / C),
    h = new Float32Array(W * H),
    wet = new Uint8Array(W * H);
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const y = S.at((x0 + i * C) * 1000, (z0 + j * C) * 1000, 100);
      h[j * W + i] = y;
      wet[j * W + i] = y < 1 || (S.inland && y < S.water) ? 1 : 0;
    }
  const M = MOVES.length,
    N = W * H,
    g = new Float32Array(N * M).fill(1e30),
    from = new Int32Array(N * M).fill(-1),
    id = (p: number[]) => Math.round((p[1] - z0) / C) * W + Math.round((p[0] - x0) / C),
    s = id(a),
    t = id(b),
    heap: number[] = [],
    key: number[] = [];
  const push = (n: number, k: number) => {
    let i = heap.length;
    heap.push(n);
    key.push(k);
    while (i) {
      const p = (i - 1) >> 1;
      if (key[p] <= k) break;
      heap[i] = heap[p];
      key[i] = key[p];
      i = p;
    }
    heap[i] = n;
    key[i] = k;
  };
  const pop = () => {
    const r = heap[0],
      n = heap.pop()!,
      k = key.pop()!;
    if (heap.length) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= heap.length) break;
        if (c + 1 < heap.length && key[c + 1] < key[c]) c++;
        if (key[c] >= k) break;
        heap[i] = heap[c];
        key[i] = key[c];
        i = c;
      }
      heap[i] = n;
      key[i] = k;
    }
    return r;
  };
  const est = (n: number) => Math.hypot((n % W) - (t % W), Math.floor(n / W) - Math.floor(t / W)) * C;
  for (let m = 0; m < M; m++) {
    if (
      head &&
      (MOVES[m][0] * head[0] + MOVES[m][1] * head[1]) / Math.hypot(...MOVES[m]) / Math.hypot(head[0], head[1]) < 0.8
    )
      continue;
    g[s * M + m] = 0;
    push(s * M + m, est(s));
  }
  const done = new Uint8Array(N * M);
  let end = -1;
  while (heap.length) {
    const q = pop();
    if (done[q]) continue;
    done[q] = 1;
    const n = Math.floor(q / M),
      m = q % M;
    if (n === t) {
      end = q;
      break;
    }
    const i = n % W,
      j = Math.floor(n / W),
      [ma, mb] = MOVES[m],
      lm = Math.hypot(ma, mb);
    for (let k = 0; k < M; k++) {
      const [da, db] = MOVES[k],
        I = i + da,
        J = j + db;
      if (I < 1 || J < 1 || I >= W - 1 || J >= H - 1) continue;
      const l = Math.hypot(da, db),
        cos = (da * ma + db * mb) / (l * lm);
      if (cos < 0.55) continue;
      const o = J * W + I,
        d = l * C * 1000;
      let gr = Math.abs(h[o] - h[n]) / d,
        w = 0;
      for (let u = 1; u < 3; u++) {
        const a2 = Math.round(i + (da * u) / 3),
          b2 = Math.round(j + (db * u) / 3),
          c2 = b2 * W + a2,
          e = h[n] + ((h[o] - h[n]) * u) / 3;
        gr = Math.max(gr, (Math.abs(h[c2] - e) / d) * 1.6);
        w += wet[c2];
      }
      const cross = Math.abs((h[o + 1] - h[o - 1]) * db - (h[o + W] - h[o - W]) * da) / (l * 2 * C * 1000),
        cost =
          (d / 1000) *
            (1 +
              (gr / maxGrade) ** 2 * 2.5 +
              (gr > maxGrade * 1.5 ? 40 * (gr / maxGrade - 1.5) : 0) +
              cross * 4 +
              (w + wet[o]) * 14 +
              Math.max(0, h[o] - 1900) / 700) +
          (1 - cos) * 1.6;
      const v = o * M + k,
        c = g[q] + cost;
      if (c < g[v]) {
        g[v] = c;
        from[v] = q;
        push(v, c + est(o));
      }
    }
  }
  const out: number[][] = [];
  for (let q = end; q >= 0; q = from[q]) {
    const n = Math.floor(q / M);
    out.push([x0 + (n % W) * C, z0 + Math.floor(n / W) * C]);
  }
  return out.reverse();
}
/** Relax towards smoothness, then keep corner points only. */
function tidy(p: number[][]): number[][] {
  let q = p.map((v) => v.slice());
  for (let k = 0; k < 10; k++)
    q = q.map((v, i) =>
      i === 0 || i === q.length - 1
        ? v
        : [0.25 * q[i - 1][0] + 0.5 * v[0] + 0.25 * q[i + 1][0], 0.25 * q[i - 1][1] + 0.5 * v[1] + 0.25 * q[i + 1][1]],
    );
  const keep = (a: number, b: number): number[] => {
    let m = 0,
      k = -1;
    const [ax, az] = q[a],
      ex = q[b][0] - ax,
      ez = q[b][1] - az,
      l = Math.hypot(ex, ez) || 1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((q[i][0] - ax) * ez - (q[i][1] - az) * ex) / l;
      if (d > m) {
        m = d;
        k = i;
      }
    }
    return m > 0.045 ? [...keep(a, k), ...keep(k, b).slice(1)] : [a, b];
  };
  return keep(0, q.length - 1).map((i) => [+q[i][0].toFixed(2), +q[i][1].toFixed(2)]);
}
const legs = (pts: number[][], gr: number) => {
  const o: number[][] = [];
  let head: number[] | undefined;
  for (let i = 1; i < pts.length; i++) {
    const r = route(pts[i - 1], pts[i], gr, head),
      n = r.length;
    head = [r[n - 1][0] - r[n - 3][0], r[n - 1][1] - r[n - 3][1]];
    o.push(...(i > 1 ? r.slice(1) : r));
  }
  return tidy(o);
};
const R = {
  SIERRA: legs(
    [
      [-45, -13.8],
      [-58.3, -17.2],
      [-147.2, -18.6],
      [-178, -26],
    ],
    0.06,
  ),
  MIRAGE: legs(
    [
      [-147.9, -18.6],
      [-161.2, 46.8],
      [-166.2, 50.3],
    ],
    0.05,
  ),
  DESOLATION: legs(
    [
      [-178, -26],
      [-230.4, 13.4],
    ],
    0.05,
  ),
};
writeFileSync(
  `${root}/src/world/routes.ts`,
  `/** Generated by tools/world/routes.ts: road alignments found on the terrain, in km. */\n` +
    Object.entries(R)
      .map(
        ([k, v]) =>
          `export const ${k}: [number, number][] = ${JSON.stringify(v)
            .replace(/,\[/g, ', [')
            .replace(/(\d),(-?\d)/g, '$1, $2')};`,
      )
      .join('\n') +
    '\n',
);
console.log(
  Object.entries(R)
    .map(([k, v]) => `${k} ${v.length} points`)
    .join('\n'),
);
