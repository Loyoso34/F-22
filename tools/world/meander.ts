/** Lets the rivers wind. The drainage network runs along a raster and so crosses level ground in ruler-straight lines; a real river swings
 *  from side to side there, in loops about eleven times as long as it is wide. Every loop is as wide as the valley floor allows. Bridges,
 *  towns, airfields, lakes, junctions, rapids and the surveyed courses near the city stay where they are.
 *  usage: node tools/dev/run.mjs tools/world/meander.ts <repo>   once after bake.py; rewrites public/assets/world/rivers.bin */
import { readFileSync, writeFileSync } from 'node:fs';
import { clamp, hyp, lerp, sat, smooth } from '../../src/core/math';
import { AIRFIELDS, LAKES, PLAYA, TOWNS } from '../../src/world/design';
import { noise2 } from '../../src/world/noise';
import { WORLD_FILES, decodeWorld } from '../../src/world/protocol';
import { Poly, WorldShape } from '../../src/world/shape';

type River = [number, number, number, number][]; // x, z, width, level in metres
/** The last courses in the file: the canyon's river and those of the surveyed region. */
const SURVEYED = 7,
  DS = 20;
const root = process.argv[2],
  files: Record<string, Uint8Array> = {};
for (const f of WORLD_FILES) files[f] = new Uint8Array(readFileSync(`${root}/public/assets/world/${f}`));

function read(d: Uint8Array): River[] {
  const v = new DataView(d.buffer, d.byteOffset),
    n = v.getUint32(0, true),
    b = 12 + n * 4;
  return Array.from({ length: n }, (_, r) => {
    const i0 = v.getUint32(8 + r * 4, true),
      i1 = v.getUint32(12 + r * 4, true);
    return Array.from({ length: i1 - i0 }, (_, i) => {
      const o = b + (i0 + i) * 16;
      return [0, 4, 8, 12].map((k) => v.getFloat32(o + k, true)) as River[number];
    });
  });
}
function write(R: River[]): Uint8Array {
  const total = R.reduce((s, r) => s + r.length, 0),
    b = 12 + R.length * 4,
    d = new Uint8Array(b + total * 16),
    v = new DataView(d.buffer);
  v.setUint32(0, R.length, true);
  v.setUint32(4, total, true);
  let i = 0;
  R.forEach((r, k) => {
    v.setUint32(8 + k * 4, i, true);
    for (const p of r) (p.forEach((q, j) => v.setFloat32(b + i * 16 + j * 4, q, true)), i++);
  });
  v.setUint32(8 + R.length * 4, i, true);
  return d;
}
/** Points in a grid, to find the nearest one. */
class Near {
  private readonly cells = new Map<number, number[]>();
  private readonly key = (x: number, z: number) => Math.floor(z / 1000) * 4096 + Math.floor(x / 1000);
  add(x: number, z: number, id: number, w: number) {
    const k = this.key(x, z),
      l = this.cells.get(k) ?? [];
    if (!l.length) this.cells.set(k, l);
    l.push(x, z, id, w);
  }
  /** Distance to the nearest point that does not belong to `id`, less its half width; at most 3 km. */
  dist(x: number, z: number, id: number) {
    let d = 3000;
    for (let j = -3; j <= 3; j++)
      for (let i = -3; i <= 3; i++) {
        const l = this.cells.get(this.key(x + i * 1000, z + j * 1000));
        if (l)
          for (let k = 0; k < l.length; k += 4)
            if (l[k + 2] !== id) d = Math.min(d, hyp(l[k] - x, l[k + 1] - z) - l[k + 3]);
      }
    return d;
  }
}
const along = (q: readonly (readonly number[])[]) => {
  const s = [0];
  for (let i = 1; i < q.length; i++) s.push(s[i - 1] + hyp(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]));
  return s;
};
/** Moving average (or minimum) over `half` samples to both sides. */
const spread = (a: number[], half: (i: number) => number, least = false) =>
  a.map((_, i) => {
    const h = Math.max(0, Math.round(half(i)));
    let s = least ? 1e9 : 0,
      n = 0;
    for (let k = -h; k <= h; k++) {
      const v = a[clamp(i + k, 0, a.length - 1)];
      if (least) s = Math.min(s, v);
      else s += v;
      n++;
    }
    return least ? s : s / n;
  });

const R = read(files['rivers.bin']),
  S = new WorldShape(await decodeWorld(files)),
  gaps = R.flatMap((r) => r.slice(1).map((p, i) => hyp(p[0] - r[i][0], p[1] - r[i][1]))).sort((a, b) => a - b);
if (gaps[gaps.length >> 1] < 240) throw new Error('These rivers wind already. Run bake.py first.');
const roads = new Near(),
  water = new Near();
for (const p of S.roads.paths) for (let i = 0; i < p.x.length; i += 3) roads.add(p.x[i], p.z[i], -1, 0);
R.forEach((r, id) => {
  for (let i = 1; i < r.length; i++) {
    const n = Math.ceil(hyp(r[i][0] - r[i - 1][0], r[i][1] - r[i - 1][1]) / 80);
    for (let k = 0; k <= n; k++) {
      const [x, z, w] = [0, 1, 2].map((q) => lerp(r[i - 1][q], r[i][q], k / n));
      water.add(x, z, id, w / 2);
    }
  }
});
const fields = AIRFIELDS.map((a) => new Poly(a.ground)),
  playa = new Poly(PLAYA.shore);
const city = (x: number, z: number) => Math.max(-26500 - x, x - 25000, -28500 - z, z - 23700);
/** Room for a loop at this place, as far as the works of man, other waters and the sea are concerned. */
const room = (x: number, z: number, id: number, w: number) => {
  let d = Math.min(0.42 * (water.dist(x, z, id) - w), 0.6 * (roads.dist(x, z, -2) - 90 - w / 2));
  for (const t of TOWNS) d = Math.min(d, 0.6 * (hyp(x - t.x * 1000, z - t.z * 1000) - t.r * 1000 - 400));
  for (const p of fields) if (p.near(x, z, 3000)) d = Math.min(d, 0.6 * (-p.sd(x, z) - 700));
  if (playa.near(x, z, 3000)) d = Math.min(d, 0.6 * (-playa.sd(x, z) - 500));
  for (const l of LAKES) d = Math.min(d, 0.5 * (hyp(x - l.x * 1000, z - l.z * 1000) - Math.max(l.a, l.b) * 1150));
  return Math.min(d, 0.5 * city(x, z));
};
/** Can the valley of a river of width `w` lead through this place? */
const passable = (x: number, z: number, id: number, w: number) =>
  water.dist(x, z, id) > 4 * w + 200 &&
  roads.dist(x, z, -2) > 3 * w + 250 &&
  city(x, z) > 2000 &&
  TOWNS.every((t) => hyp(x - t.x * 1000, z - t.z * 1000) > t.r * 1000 + 900) &&
  fields.every((p) => !p.near(x, z, 1200) || p.sd(x, z) < -1000) &&
  (!playa.near(x, z, 1000) || playa.sd(x, z) < -800) &&
  LAKES.every((l) => hyp(x - l.x * 1000, z - l.z * 1000) > Math.max(l.a, l.b) * 1150 + 500);

function wind(r: River, id: number): River {
  const s0 = along(r),
    L = s0[s0.length - 1],
    n = Math.max(2, Math.round(L / DS)),
    ds = L / n;
  let k = 0;
  const q = Array.from({ length: n + 1 }, (_, i) => {
    const s = Math.min(L, i * ds);
    while (k < s0.length - 2 && s0[k + 1] < s) k++;
    const t = sat((s - s0[k]) / (s0[k + 1] - s0[k] || 1));
    return r[k].map((v, j) => lerp(v, r[k + 1][j], t)) as River[number];
  });
  const W = spread(
      q.map((p) => p[2]),
      () => 1500 / ds,
    ),
    wave = W.map((w) => 11.5 * w),
    half = (f: number) => (i: number) => (f * wave[i]) / ds,
    inside = (h: (i: number) => number) => (i: number) => Math.min(h(i), i, n - i);
  const smoothed = (l: number[][], h: (i: number) => number) => {
    const [x, z] = [0, 1].map((c) =>
      spread(
        l.map((p) => p[c]),
        inside(h),
      ),
    );
    return x.map((v, i) => [v, z[i]]);
  };
  const normals = (l: number[][]) =>
    l.map((_, i) => {
      const a = l[Math.max(0, i - 4)],
        b = l[Math.min(n, i + 4)],
        d = hyp(b[0] - a[0], b[1] - a[1]) || 1;
      return [-(b[1] - a[1]) / d, (b[0] - a[0]) / d];
    });
  /** How far the river may leave a line: as far as wanted, unless something stands there or the valley floor ends. */
  const allowed = (l: number[][], nor: number[][], want: (i: number) => number, ease: (i: number) => number) => {
    const A = l.map(([x, z], i) => {
      const w = W[i],
        y = q[i][3],
        a = Math.max(0, i - 40),
        b = Math.min(n, i + 40),
        fall = (q[a][3] - q[b][3]) / ((b - a) * ds);
      let A = want(i) * smooth(0.0035, 0.0012, fall) * smooth(0.8, 2.5, y);
      if (A < 0.3 * w) return 0;
      A = Math.min(A, room(x, z, id, w), 0.45 * Math.min(i, n - i) * ds - w);
      const top = Math.max(S.base(x, z), y) + 4;
      for (const side of [-1, 1])
        for (let t = 0.1; t <= 1.3; t += 0.1) {
          const h = S.base(x + nor[i][0] * A * t * side, z + nor[i][1] * A * t * side);
          if (h > top || h < y - 4) {
            A *= (t - 0.1) / 1.3;
            break;
          }
        }
      return Math.max(0, A);
    });
    return spread(spread(A, ease, true), ease);
  };
  // the valley the loops swing about: the course without its small kinks, wandering over the plain in bends of several kilometres
  const line = smoothed(q, half(0.5)),
    n0 = normals(line),
    reach = [-1, 1].map((side) => {
      const A = line.map(([x, z], i) => {
        const w = W[i],
          y = q[i][3],
          a = n0[Math.max(0, i - 30)],
          b = n0[Math.min(n, i + 30)],
          // on the inside of a bend the river must not cut across itself
          turn = (a[0] * b[1] - a[1] * b[0]) * side,
          most = Math.min(1700, turn > 0 ? (0.45 * 60 * ds) / turn : 1e9, 0.4 * Math.min(i, n - i) * ds);
        if (y < 2) return 0;
        const top = Math.max(S.base(x, z), y) + 4;
        let t = 0;
        for (; t < most; t += 100) {
          const X = x + n0[i][0] * t * side,
            Z = z + n0[i][1] * t * side,
            h = S.base(X, Z);
          if (h > top || h < y - 4 || !passable(X, Z, id, w)) break;
        }
        return Math.max(0, t - 200 - 2 * w);
      });
      const ease = () => 700 / ds;
      return spread(spread(A, ease, true), ease);
    }),
    roam = (s: number) => clamp(2.1 * noise2(s / 5200, id * 4.3, 75) + 0.8 * noise2(s / 2100, id * 6.1, 76), -1, 1),
    drift = line.map((_, i) => {
      const f = roam(i * ds);
      return f * reach[f > 0 ? 1 : 0][i];
    }),
    axis = smoothed(
      line.map((p, i) => [p[0] + n0[i][0] * drift[i], p[1] + n0[i][1] * drift[i]]),
      half(0.3),
    ),
    nor = normals(axis),
    amp = allowed(
      axis,
      nor,
      (i) => W[i] * lerp(1.4, 3.2, sat(0.5 + noise2((i * ds) / (6 * wave[i]), id * 3.7, 71))),
      half(0.3),
    );
  // off the kinks and into the loops wherever there is room for them
  const mixin = amp.map((a, i) =>
    Math.max(smooth(0.25, 0.7, a / W[i]), smooth(20, 90, Math.max(reach[0][i], reach[1][i]))),
  );
  let turn = noise2(id * 1.7, 3.1, 72) * 6;
  const C = q.map((p, i): River[number] => {
    turn += ((2 * Math.PI * ds) / wave[i]) * (1 + 0.6 * noise2((i * ds) / (1.4 * wave[i]), id * 5.1, 73));
    const a = amp[i] * clamp(0.85 + 0.9 * noise2((i * ds) / (0.7 * wave[i]), id * 2.9, 74), 0.25, 1.25),
      y = a * Math.sin(turn),
      x = a * (0.12 * Math.cos(turn) - 0.3 * Math.sin(2 * turn)),
      [nx, nz] = nor[i],
      m = mixin[i];
    return [lerp(p[0], axis[i][0] + nz * x + nx * y, m), lerp(p[1], axis[i][1] - nx * x + nz * y, m), p[2], p[3]];
  });
  if (Math.max(...mixin) < 0.01) return r;
  // as few points as the curve needs
  const keep = new Set([0, n]);
  const split = (a: number, b: number) => {
    let off = 0,
      at = (a + b) >> 1;
    const ex = C[b][0] - C[a][0],
      ez = C[b][1] - C[a][1],
      l = hyp(ex, ez) || 1;
    for (let i = a + 1; i < b; i++) {
      const u = clamp(((C[i][0] - C[a][0]) * ex + (C[i][1] - C[a][1]) * ez) / (l * l), 0, 1),
        d = hyp(C[i][0] - C[a][0] - ex * u, C[i][1] - C[a][1] - ez * u) / Math.max(12, C[i][2]);
      if (d > off) {
        off = d;
        at = i;
      }
    }
    if (b - a < 2 || (off < 0.07 && l < 430)) return;
    keep.add(at);
    split(a, at);
    split(at, b);
  };
  split(0, n);
  const out = [...keep].sort((a, b) => a - b).map((i) => C[i]);
  out[0] = r[0];
  out[out.length - 1] = r[r.length - 1];
  return out;
}

const N = R.map((r, id) => (id >= R.length - SURVEYED ? r : wind(r, id))),
  length = (l: River[]) => l.reduce((s, r) => s + along(r).at(-1)!, 0) / 1000,
  points = (l: River[]) => l.reduce((s, r) => s + r.length, 0);
writeFileSync(process.argv[3] ?? `${root}/public/assets/world/rivers.bin`, write(N));
console.log(
  `${N.filter((r, i) => r !== R[i]).length} of ${R.length} rivers wind now; ${length(R).toFixed(0)} -> ${length(N).toFixed(0)} km, ${points(R)} -> ${points(N)} points`,
);
