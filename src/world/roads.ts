/**
 * The road network as geometry: smooth alignments with vertical profiles, interchange ramps, and queries for terrain
 * grading, painting, planting, traffic and landing on decks. Deterministic, built once per thread.
 */
import { clamp, lerp, sat, smooth, hyp } from '../core/math';
import { AIRFIELDS, ROADS } from './design';

export type PathKind = 'freeway' | 'causeway' | 'rural' | 'ramp' | 'loop';
export interface Bridge {
  i0: number;
  i1: number;
  type: 'girder' | 'cable' | 'suspension';
  h: number;
}
export interface Path {
  id: number;
  name: string;
  kind: PathKind;
  w: number;
  lanes: number;
  n: number;
  len: number;
  x: Float64Array;
  y: Float64Array;
  z: Float64Array;
  s: Float64Array;
  /** unit vector to the right of the direction of travel */
  rx: Float64Array;
  rz: Float64Array;
  /** ground or water surface below, and 1 where that is water */
  g: Float64Array;
  wet: Uint8Array;
  /** 0 on the ground, 1 on columns, 2 inside a tunnel */
  mode: Uint8Array;
  bridges: Bridge[];
  /** how many samples into a tunnel, 0 outside */
  deep: Uint8Array;
  /** width of the slopes of a cutting relative to the usual one; they close in towards the mouth of a tunnel */
  slope: Float32Array;
  /** openings in the barriers where another road or a lane joins: from and to in metres along the road, side (1 right, -1 left) */
  gaps: [number, number, number][];
  /** share of the usual traffic */
  flow: number;
  /** samples between which it runs level on columns, and its altitude there */
  deck?: { i0: number; i1: number; h: number };
}
export const STEP = 20;
/** How far a cutting reaches into the mouth of a tunnel, in metres. The portal covers what lies open. */
const MOUTH = 10;
/** Samples per streamed section. */
export const SEC = 32;
type Ground = (x: number, z: number) => { h: number; water: boolean; town: boolean };
const HC = 256,
  key = (i: number, j: number) => (j + 4096) * 8192 + i + 4096;

/** Tangents joined by circular arcs, sampled at even spacing. */
function align(pts: readonly (readonly number[])[], R0: number): [number, number][] {
  const P = pts.map((p) => [p[0] * 1000, p[1] * 1000]),
    out: [number, number][] = [[P[0][0], P[0][1]]],
    line = (a: number[], b: number[]) => {
      const l = hyp(b[0] - a[0], b[1] - a[1]),
        n = Math.max(1, Math.round(l / 5));
      for (let i = 1; i <= n; i++) out.push([lerp(a[0], b[0], i / n), lerp(a[1], b[1], i / n)]);
    };
  let at = P[0];
  for (let i = 1; i < P.length - 1; i++) {
    const [a, b, c] = [P[i - 1], P[i], P[i + 1]],
      u = [b[0] - a[0], b[1] - a[1]],
      v = [c[0] - b[0], c[1] - b[1]],
      lu = hyp(u[0], u[1]),
      lv = hyp(v[0], v[1]);
    u[0] /= lu;
    u[1] /= lu;
    v[0] /= lv;
    v[1] /= lv;
    const cr = u[0] * v[1] - u[1] * v[0],
      th = Math.acos(clamp(u[0] * v[0] + u[1] * v[1], -1, 1));
    if (th < 0.004) {
      line(at, b);
      at = b;
      continue;
    }
    const t = Math.min(R0 * Math.tan(th / 2), 0.46 * Math.min(lu, lv)),
      R = t / Math.tan(th / 2),
      p0 = [b[0] - u[0] * t, b[1] - u[1] * t];
    line(at, p0);
    const s = Math.sign(cr),
      cx = p0[0] - u[1] * R * s,
      cz = p0[1] + u[0] * R * s,
      n = Math.max(2, Math.ceil((R * th) / 5));
    for (let k = 1; k <= n; k++) {
      const f = (k / n) * th * s,
        dx = p0[0] - cx,
        dz = p0[1] - cz;
      out.push([cx + dx * Math.cos(f) - dz * Math.sin(f), cz + dx * Math.sin(f) + dz * Math.cos(f)]);
    }
    at = [b[0] + v[0] * t, b[1] + v[1] * t];
  }
  line(at, P[P.length - 1]);
  return out;
}

/** The place on a road that is nearest to a point: distance from the middle line, metres along the road, sample, height. */
function foot(p: Path, x: number, z: number) {
  const o = { d: 1e9, s: 0, i: 0, y: 0 };
  for (let i = 0; i < p.n - 1; i++) {
    const ex = p.x[i + 1] - p.x[i],
      ez = p.z[i + 1] - p.z[i],
      t = sat(((x - p.x[i]) * ex + (z - p.z[i]) * ez) / (ex * ex + ez * ez)),
      d = hyp(x - p.x[i] - ex * t, z - p.z[i] - ez * t);
    if (d < o.d) {
      o.d = d;
      o.i = i;
      o.s = lerp(p.s[i], p.s[i + 1], t);
      o.y = lerp(p.y[i], p.y[i + 1], t);
    }
  }
  return o;
}
/** Leads one end of a profile to a given height, over a stretch long enough to stay easy to drive: `rate` metres a sample. */
function settle(p: Path, end: 0 | 1, y: number, rate = 0.45) {
  const e = end ? p.n - 1 : 0,
    d = y - p.y[e],
    k = Math.min(p.n - 1, Math.max(5, Math.ceil(Math.abs(d) / rate)));
  for (let i = 0; i < k; i++) p.y[end ? e - i : i] += d * smooth(k, 0, i);
}

/** Brings a causeway down to the level of the streets it crosses; between two crossings on one island it stays there. */
function land(p: Path, at: { s: number; i: number }[]) {
  const q = [...at].sort((a, b) => a.s - b.s);
  for (let i = 0; i < p.n; i++) {
    let d = 1e9,
      g = 0;
    q.forEach((c, k) => {
      const a = q[k - 1],
        e = a && c.s - a.s < 250 && p.s[i] > a.s && p.s[i] < c.s ? 0 : Math.abs(p.s[i] - c.s);
      if (e < d) {
        d = e;
        g = p.g[c.i];
      }
    });
    p.y[i] = lerp(p.y[i], g + 0.4, smooth(115, 15, d));
  }
}

/** Is the deck carried by cables here? */
export const hung = (p: Path, i: number) =>
  p.bridges.some((b) => {
    if (b.type === 'girder') return false;
    const f = (i - b.i0) / (b.i1 - b.i0),
      m = b.type === 'suspension' ? 0.05 : 0.08;
    return f > m && f < 1 - m;
  });

export class RoadNet {
  readonly paths: Path[] = [];
  private readonly hash = new Map<number, number[]>();
  /** results of the last query */
  d = 1e9;
  path: Path | null = null;
  i = 0;
  t = 0;
  y = 0;
  constructor(ground: Ground) {
    const joins: { p: Path; main: Path }[] = [],
      crossings: { p: Path; at: readonly (readonly number[])[] }[] = [],
      gates: Path[] = [];
    for (const r of ROADS) {
      if (r.grid) continue;
      const main = r.from ? this.paths.find((q) => q.name === r.from) : undefined,
        line = align(r.pts, r.kind === 'freeway' ? 1400 : r.kind === 'rural' ? 420 : 520),
        p = this.add(r.name, r.kind as PathKind, r.w, r.lanes, main ? this.outside(main, line) : line);
      p.flow = r.flow ?? 1;
      if (main) joins.push({ p, main });
      if (r.open) crossings.push({ p, at: r.open });
      const spot = (q: readonly number[]) => foot(p, q[0] * 1000, q[1] * 1000);
      if (r.deck) p.deck = { i0: spot(r.deck.from).i, i1: spot(r.deck.to).i + 1, h: r.deck.h };
      if (r.kerb) for (const side of r.deck ? [1] : [1, -1]) p.gaps.push([spot(r.kerb[0]).s, spot(r.kerb[1]).s, side]);
      if (r.gate) gates.push(p);
      for (const b of r.bridges ?? [])
        p.bridges.push({
          i0: Math.round(b.a * (p.n - 1)),
          i1: Math.round(b.b * (p.n - 1)),
          type: b.type as Bridge['type'],
          h: b.h,
        });
    }
    const ends = this.trim();
    for (const p of this.paths) this.survey(p, ground);
    this.profiles(ends);
    this.junctions(ends, ground);
    for (const { p, main } of joins) {
      // starts at the height of the deck it leaves and ends level with a lane
      const f = foot(main, p.x[0], p.z[0]),
        side = Math.sign((p.x[1] - p.x[0]) * main.rx[f.i] + (p.z[1] - p.z[0]) * main.rz[f.i]);
      settle(p, 0, f.y);
      settle(p, 1, p.g[p.n - 1] + 0.14);
      main.gaps.push([f.s - p.w / 2, f.s + p.w / 2, side]);
    }
    for (const p of gates) settle(p, 1, AIRFIELDS.find((a) => a.id === 'halcyon')!.elev + 0.03, 0.3);
    for (const { p, at } of crossings) {
      const f = at.map((q) => foot(p, q[0] * 1000, q[1] * 1000));
      land(p, f);
      for (const { s } of f) p.gaps.push([s - 6.2, s + 6.2, 1], [s - 6.2, s + 6.2, -1]);
    }
    for (const p of this.paths) this.finish(p);
    this.paths.forEach((p) => {
      for (let i = 0; i < p.n - 1; i++) {
        const m = p.w / 2 + 70,
          x0 = Math.min(p.x[i], p.x[i + 1]) - m,
          x1 = Math.max(p.x[i], p.x[i + 1]) + m,
          z0 = Math.min(p.z[i], p.z[i + 1]) - m,
          z1 = Math.max(p.z[i], p.z[i + 1]) + m;
        for (let c = Math.floor(z0 / HC); c <= Math.floor(z1 / HC); c++)
          for (let a = Math.floor(x0 / HC); a <= Math.floor(x1 / HC); a++) {
            const k = key(a, c),
              l = this.hash.get(k);
            if (l) l.push(p.id, i);
            else this.hash.set(k, [p.id, i]);
          }
      }
    });
  }
  /** The part of a line that lies beyond the edge of the road it starts on. */
  private outside(main: Path, line: [number, number][]): [number, number][] {
    const h = main.w / 2;
    let k = 0,
      a = foot(main, line[0][0], line[0][1]).d,
      b = a;
    while (k < line.length - 2 && b < h) {
      a = b;
      b = foot(main, line[++k][0], line[k][1]).d;
    }
    if (!k) return line;
    const t = (h - a) / (b - a);
    return [[lerp(line[k - 1][0], line[k][0], t), lerp(line[k - 1][1], line[k][1], t)], ...line.slice(k)];
  }
  private add(
    name: string,
    kind: PathKind,
    w: number,
    lanes: number,
    line: [number, number][],
    ys?: (f: number) => number,
  ): Path {
    let L = 0;
    const acc = [0];
    for (let i = 1; i < line.length; i++) {
      L += hyp(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
      acc.push(L);
    }
    const n = Math.max(3, Math.round(L / STEP) + 1),
      F = () => new Float64Array(n),
      p: Path = {
        id: this.paths.length,
        name,
        kind,
        w,
        lanes,
        n,
        len: L,
        x: F(),
        y: F(),
        z: F(),
        s: F(),
        rx: F(),
        rz: F(),
        g: F(),
        wet: new Uint8Array(n),
        mode: new Uint8Array(n),
        bridges: [],
        deep: new Uint8Array(n),
        slope: new Float32Array(n),
        gaps: [],
        flow: 1,
      };
    for (let i = 0, k = 1; i < n; i++) {
      const s = (L * i) / (n - 1);
      while (k < acc.length - 1 && acc[k] < s) k++;
      const t = (s - acc[k - 1]) / Math.max(1e-6, acc[k] - acc[k - 1]);
      p.s[i] = s;
      p.x[i] = lerp(line[k - 1][0], line[k][0], t);
      p.z[i] = lerp(line[k - 1][1], line[k][1], t);
      if (ys) p.y[i] = ys(s / L);
    }
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1),
        b = Math.min(n - 1, i + 1),
        dx = p.x[b] - p.x[a],
        dz = p.z[b] - p.z[a],
        l = hyp(dx, dz) || 1;
      p.rx[i] = -dz / l;
      p.rz[i] = dx / l;
    }
    this.paths.push(p);
    return p;
  }
  /** Find ends that meet another freeway from the side; the last stretch is replaced by ramps. */
  private trim() {
    const out: { b: Path; end: 0 | 1; a: Path; ia: number }[] = [];
    for (const b of this.paths) {
      if (b.kind === 'rural' || b.kind === 'loop') continue;
      for (const end of [0, 1] as const) {
        const i = end ? b.n - 1 : 0;
        for (const a of this.paths) {
          if (a === b || a.kind !== 'freeway') continue;
          let m = 1e9,
            k = 0;
          for (let q = 0; q < a.n; q++) {
            const d = hyp(a.x[q] - b.x[i], a.z[q] - b.z[i]);
            if (d < m) {
              m = d;
              k = q;
            }
          }
          if (m < 200 && a.s[k] > 500 && a.len - a.s[k] > 500) out.push({ b, end, a, ia: k });
        }
      }
    }
    return out;
  }
  private survey(p: Path, ground: Ground) {
    for (let i = 0; i < p.n; i++) {
      const g = ground(p.x[i], p.z[i]);
      p.g[i] = g.h;
      p.wet[i] = g.water ? 1 : 0;
      if (p.kind === 'freeway' && g.town) p.mode[i] = 1;
    }
  }
  private readonly cross: { a: Path; b: Path; ia: number; ib: number }[] = [];
  private profiles(ends: { b: Path; end: 0 | 1; a: Path; ia: number }[]) {
    for (const p of this.paths) {
      const { n, g, y } = p,
        rural = p.kind === 'rural',
        need = new Float64Array(n),
        base = new Float64Array(n),
        m = rural ? 0.075 : 0.045;
      for (let i = 0; i < n; i++) {
        const el = p.mode[i] === 1 ? 8.4 : 0;
        base[i] = p.wet[i] ? g[i] + 5 : Math.max(g[i], 0.8) + 0.4;
        need[i] = p.wet[i] ? g[i] + (rural ? 6 : 5) : el ? g[i] + el : -1e9;
      }
      for (const e of ends)
        if (e.b === p)
          for (let k = 0; k < 30; k++) {
            const i = e.end ? n - 1 - k : k;
            if (i >= 0 && i < n) need[i] = Math.max(need[i], g[i] + 8.4);
          }
      // a road that continues another elevated one starts at its height
      if (p.kind === 'causeway')
        for (const e of [0, n - 1])
          for (const o of this.paths)
            if (
              o.kind === 'freeway' &&
              [0, o.n - 1].some((k) => hyp(o.x[k] - p.x[e], o.z[k] - p.z[e]) < 90 && o.mode[k] === 1)
            )
              for (let k = 0; k < 4; k++) need[e ? n - 1 - k : k] = g[e] + 8.4;
      for (const b of p.bridges)
        for (let i = b.i0; i <= b.i1; i++) {
          const t = (i - b.i0) / (b.i1 - b.i0),
            k =
              b.type === 'suspension'
                ? smooth(0, 0.3, t) * smooth(1, 0.7, t) * (0.9 + 0.1 * Math.sin(Math.PI * t))
                : Math.pow(Math.sin(Math.PI * t), 0.6);
          need[i] = Math.max(need[i], lerp(p.wet[i] ? 5 : 1.5, b.h, k));
        }
      if (p.deck) need.fill(p.deck.h, p.deck.i0, p.deck.i1 + 1);
      // follow the ground, then rise where something must be cleared, within the permitted gradient
      const blur = (a: Float64Array, r: number) => {
        const o = a.slice();
        for (let i = 0; i < n; i++) {
          let s = 0,
            c = 0;
          for (let k = -r; k <= r; k++) {
            const q = i + k;
            if (q < 0 || q >= n) continue;
            s += o[q];
            c++;
          }
          a[i] = s / c;
        }
      };
      y.set(base);
      blur(y, rural ? 5 : 8);
      blur(y, 4);
      const up = y.slice(),
        dn = y.slice(),
        q = m * STEP;
      for (let i = 1; i < n; i++) up[i] = clamp(y[i], up[i - 1] - q, up[i - 1] + q);
      for (let i = n - 2; i >= 0; i--) dn[i] = clamp(y[i], dn[i + 1] - q, dn[i + 1] + q);
      for (let i = 0; i < n; i++) y[i] = (up[i] + dn[i]) / 2;
      for (let i = 0; i < n; i++) {
        y[i] = Math.max(y[i], need[i]);
        if (i) y[i] = Math.max(y[i], y[i - 1] - m * STEP);
      }
      for (let i = n - 2; i >= 0; i--) y[i] = Math.max(y[i], y[i + 1] - m * STEP);
      blur(y, 3);
      blur(y, 2);
    }
    // where two main roads cross, the later one is lifted over the earlier one
    const Q = 8,
      F = this.paths.filter((p) => p.kind === 'freeway');
    for (let u = 0; u < F.length; u++)
      for (let v = u + 1; v < F.length; v++) {
        const a = F[u],
          b = F[v];
        for (let i = 0; i < a.n - Q; i += Q)
          for (let j = 0; j < b.n - Q; j += Q) {
            if (Math.abs(a.x[i] - b.x[j]) > 330 || Math.abs(a.z[i] - b.z[j]) > 330) continue;
            const ax = a.x[i + Q] - a.x[i],
              az = a.z[i + Q] - a.z[i],
              bx = b.x[j + Q] - b.x[j],
              bz = b.z[j + Q] - b.z[j],
              q = ax * bz - az * bx;
            if (Math.abs(q) < 5000) continue;
            const cx = b.x[j] - a.x[i],
              cz = b.z[j] - a.z[i],
              t = (cx * bz - cz * bx) / q,
              s = (cx * az - cz * ax) / q;
            if (t < 0 || t >= 1 || s < 0 || s >= 1) continue;
            if (ends.some((e) => (e.b === b && e.a === a) || (e.b === a && e.a === b))) continue;
            const ia = Math.round(i + t * Q),
              ib = Math.round(j + s * Q);
            this.cross.push({ a, b, ia, ib });
            const top = a.y[ia] + 7.6;
            for (let k = 0; k < b.n; k++) {
              const d = Math.abs(k - ib) * STEP,
                lift = top - Math.max(0, d - 40) * 0.045;
              if (lift > b.y[k]) b.y[k] = lift;
            }
          }
      }
  }
  /** Ramps: right turns stay low, left turns fly over everything. Directions are +1 along the path or -1 against it. */
  private ramp(name: string, a: Path, ia: number, da: number, b: Path, ib: number, db: number, D: number, top: number) {
    const lead = top > 0 ? 15 : 0,
      at = (i: number, k: number, n: number) => clamp(i + k, 0, n - 1),
      W = 4.6,
      ka = at(ia, -Math.round((da * D) / STEP), a.n),
      kb = at(ib, Math.round((db * D) / STEP), b.n),
      P = (p: Path, k: number, d: number): [number, number] => [
        p.x[k] + p.rx[k] * d * (p.w / 2 + W * 0.55),
        p.z[k] + p.rz[k] * d * (p.w / 2 + W * 0.55),
      ],
      T = (p: Path, k: number, d: number): number[] => [p.rz[k] * d, -p.rx[k] * d],
      p0 = P(a, ka, da),
      p1 = P(b, kb, db),
      t0 = T(a, ka, da),
      t1 = T(b, kb, db),
      L = hyp(p1[0] - p0[0], p1[1] - p0[1]) * 1.18,
      line: [number, number][] = [];
    for (let k = lead; k > 0; k--) line.push(P(a, at(ka, -da * k, a.n), da));
    for (let k = 0; k <= 60; k++) {
      const t = k / 60,
        h0 = (1 + 2 * t) * (1 - t) ** 2,
        h1 = t * (1 - t) ** 2,
        h2 = t * t * (3 - 2 * t),
        h3 = t * t * (t - 1);
      line.push([
        h0 * p0[0] + h1 * L * t0[0] + h2 * p1[0] + h3 * L * t1[0],
        h0 * p0[1] + h1 * L * t0[1] + h2 * p1[1] + h3 * L * t1[1],
      ]);
    }
    for (let k = 1; k <= lead; k++) line.push(P(b, at(kb, db * k, b.n), db));
    const y0 = a.y[at(ka, -da * lead, a.n)],
      y1 = b.y[at(kb, db * lead, b.n)],
      q = this.add(name, 'ramp', 9.2, 2, line, (f) => {
        const y = lerp(y0, y1, smooth(0, 1, f));
        return y + Math.max(0, top - y) * smooth(0, 0.3, f) * smooth(1, 0.7, f);
      });
    return q;
  }
  private junctions(ends: { b: Path; end: 0 | 1; a: Path; ia: number }[], ground: Ground) {
    const n0 = this.paths.length;
    for (const c of this.cross) {
      const top = c.b.y[c.ib];
      for (const da of [1, -1])
        for (const db of [1, -1])
          for (const [p, ip, dp, q, iq, dq, lv] of [
            [c.a, c.ia, da, c.b, c.ib, db, 1],
            [c.b, c.ib, db, c.a, c.ia, da, 2],
          ] as const) {
            const tx = q.rz[iq] * dq,
              tz = -q.rx[iq] * dq,
              right = tx * p.rx[ip] * dp + tz * p.rz[ip] * dp > 0;
            this.ramp('Ramp', p, ip, dp, q, iq, dq, right ? 380 : 540 + 60 * lv, right ? 0 : top + 7.4 * lv);
          }
    }
    for (const e of ends) {
      const { a, b } = e,
        i = e.end ? b.n - 1 : 0,
        out = e.end ? -1 : 1,
        cut = Math.round(340 / STEP),
        k = clamp(i + out * cut, 0, b.n - 1),
        top = a.y[e.ia] + 7.6;
      for (const da of [1, -1])
        for (const into of [true, false]) {
          const tx = a.rz[e.ia] * da,
            tz = -a.rx[e.ia] * da,
            bx = b.rz[i] * out,
            bz = -b.rx[i] * out,
            right = into
              ? tx * -(-b.rx[i] * out) + tz * (b.rz[i] * out) < 0
              : bx * a.rx[e.ia] * da + bz * a.rz[e.ia] * da > 0;
          const D = right ? 420 : 560;
          if (into) this.ramp('Ramp', b, k, -out, a, e.ia, da, D, right ? 0 : top);
          else this.ramp('Ramp', a, e.ia, da, b, k, out, D, right ? 0 : top);
        }
    }
    for (let i = n0; i < this.paths.length; i++) this.survey(this.paths[i], ground);
    // remove the stub of the joining road
    for (const e of ends) {
      const cut = Math.round(340 / STEP) - 1,
        { b } = e;
      const keep = (a: Float64Array | Uint8Array) => (e.end ? a.slice(0, b.n - cut) : a.slice(cut));
      for (const f of ['x', 'y', 'z', 's', 'rx', 'rz', 'g', 'wet', 'mode'] as const)
        (b as unknown as Record<string, unknown>)[f] = keep(b[f]);
      b.n -= cut;
      if (!e.end) {
        const s0 = b.s[0];
        for (let i = 0; i < b.n; i++) b.s[i] -= s0;
        for (const q of b.bridges) {
          q.i0 = Math.max(0, q.i0 - cut);
          q.i1 -= cut;
        }
      }
      b.len = b.s[b.n - 1];
    }
  }
  private finish(p: Path) {
    const { n, mode, deep } = p;
    for (let i = 0; i < n; i++)
      mode[i] = p.g[i] - p.y[i] > 17 ? 2 : p.wet[i] || p.y[i] - p.g[i] > (p.kind === 'rural' ? 5 : 3) ? 1 : 0;
    // two tunnels with a slit between them become one, a very short one becomes a cutting
    const runs = (inside: boolean, most: number, to: number, ok: (i: number) => boolean) => {
      for (let i = 0; i < n;) {
        let j = i;
        while (j < n && (mode[j] === 2) === inside) j++;
        if (i > 0 && j < n && j > i && j - i <= most) {
          let all = true;
          for (let k = i; k < j; k++) all &&= ok(k);
          if (all) mode.fill(to, i, j);
        }
        i = Math.max(j, i + 1);
      }
    };
    runs(false, 5, 2, (i) => p.g[i] - p.y[i] > 7);
    runs(true, 5, 0, () => true);
    for (let i = 1; i < n; i++) deep[i] = mode[i] === 2 ? Math.min(250, deep[i - 1] + 1) : 0;
    for (let i = n - 2; i >= 0; i--) deep[i] = Math.min(deep[i], deep[i + 1] + 1);
    let d = 99;
    for (let i = 0; i < n; i++) p.slope[i] = d = mode[i] === 2 ? 0 : d + 1;
    d = 99;
    for (let i = n - 1; i >= 0; i--) {
      d = mode[i] === 2 ? 0 : d + 1;
      p.slope[i] = lerp(0.35, 1, smooth(0, 7, Math.min(d, p.slope[i])));
    }
  }

  // ---------------------------------------------------------------- queries
  /** Nearest centreline within reach; fills d, path, i, t and y. */
  near(x: number, z: number): boolean {
    this.d = 1e9;
    this.path = null;
    const l = this.hash.get(key(Math.floor(x / HC), Math.floor(z / HC)));
    if (!l) return false;
    for (let k = 0; k < l.length; k += 2) {
      const p = this.paths[l[k]],
        i = l[k + 1],
        ex = p.x[i + 1] - p.x[i],
        ez = p.z[i + 1] - p.z[i],
        t = sat(((x - p.x[i]) * ex + (z - p.z[i]) * ez) / (ex * ex + ez * ez)),
        d = hyp(x - p.x[i] - ex * t, z - p.z[i] - ez * t) - p.w / 2;
      if (d < this.d) {
        this.d = d;
        this.path = p;
        this.i = i;
        this.t = t;
      }
    }
    if (this.path) this.y = lerp(this.path.y[this.i], this.path.y[this.i + 1], this.t);
    return this.path !== null;
  }
  /** Height of the highest road surface at a point that is not above `y`, or -1e9. */
  deck(x: number, z: number, y: number): number {
    const l = this.hash.get(key(Math.floor(x / HC), Math.floor(z / HC)));
    let best = -1e9;
    if (!l) return best;
    for (let k = 0; k < l.length; k += 2) {
      const p = this.paths[l[k]],
        i = l[k + 1];
      if (p.deep[i] && p.deep[i + 1]) continue;
      const ex = p.x[i + 1] - p.x[i],
        ez = p.z[i + 1] - p.z[i],
        t = ((x - p.x[i]) * ex + (z - p.z[i]) * ez) / (ex * ex + ez * ez);
      if (t < -0.02 || t > 1.02 || hyp(x - p.x[i] - ex * t, z - p.z[i] - ez * t) > p.w / 2) continue;
      const h = lerp(p.y[i], p.y[i + 1], t);
      if (h <= y && h > best) best = h;
    }
    return best;
  }
  /** Is a point inside a deck or one of the columns below it? */
  hit(x: number, y: number, z: number): boolean {
    const l = this.hash.get(key(Math.floor(x / HC), Math.floor(z / HC)));
    if (!l) return false;
    for (let k = 0; k < l.length; k += 2) {
      const p = this.paths[l[k]],
        i = l[k + 1];
      if (p.mode[i] !== 1 || y > p.y[i] + 4 || y < p.g[i] - 2) continue;
      const ex = p.x[i + 1] - p.x[i],
        ez = p.z[i + 1] - p.z[i],
        t = ((x - p.x[i]) * ex + (z - p.z[i]) * ez) / (ex * ex + ez * ez);
      if (t < 0 || t > 1 || hyp(x - p.x[i] - ex * t, z - p.z[i] - ez * t) > p.w / 2) continue;
      const h = lerp(p.y[i], p.y[i + 1], t);
      if (y < h - 0.4 && y > h - 2) return true;
      if (y >= h) continue;
      const c = t > 0.5 ? i + 1 : i;
      if (c & 1 || p.mode[c] !== 1 || hung(p, c)) continue;
      const dx = x - p.x[c],
        dz = z - p.z[c],
        side = Math.abs(dx * p.rx[c] + dz * p.rz[c]),
        along = Math.abs(dx * p.rz[c] - dz * p.rx[c]);
      if (along < 1.2 && (p.w > 20 ? Math.abs(side - p.w * 0.27) < 1.2 : side < 1.4)) return true;
    }
    return false;
  }
  /** Segments that touch a rectangle, packed as path * 65536 + index; optionally only those lying on the ground, up to the mouths of tunnels. */
  within(x0: number, z0: number, x1: number, z1: number, low = false): number[] {
    if (x1 - x0 > 9000) return NONE;
    const s = new Set<number>();
    for (let c = Math.floor(z0 / HC); c <= Math.floor(z1 / HC); c++)
      for (let a = Math.floor(x0 / HC); a <= Math.floor(x1 / HC); a++) {
        const l = this.hash.get(key(a, c));
        if (l)
          for (let k = 0; k < l.length; k += 2)
            if (!low || lies(this.paths[l[k]], l[k + 1])) s.add(l[k] * 65536 + l[k + 1]);
      }
    return s.size ? [...s] : NONE;
  }
  /** Cut and fill: ground height next to roads that lie on it. `list` comes from `within`. */
  grade(x: number, z: number, h: number, list: number[]): number {
    let b = 1e9,
      ty = 0,
      w = 1,
      cap = 1e9; // cap: a road is never buried by the embankment of its neighbour
    for (let k = 0; k < list.length; k++) {
      const p = this.paths[(list[k] / 65536) | 0],
        i = list[k] & 65535,
        ex = p.x[i + 1] - p.x[i],
        ez = p.z[i + 1] - p.z[i],
        px = x - p.x[i],
        pz = z - p.z[i],
        q = ex * ex + ez * ez,
        e = p.mode[i] || p.mode[i + 1] ? MOUTH / Math.sqrt(q) : 0;
      const t = clamp((px * ex + pz * ez) / q, p.mode[i] ? -e : 0, p.mode[i + 1] ? 1 + e : 1),
        dx = px - ex * t,
        dz = pz - ez * t,
        d2 = dx * dx + dz * dz,
        m = p.w / 2 + 62;
      if (d2 > m * m) continue;
      const d = Math.sqrt(d2) - p.w / 2,
        y = p.y[i] + (p.y[i + 1] - p.y[i]) * t - 0.35;
      if (d < 8) cap = Math.min(cap, y + Math.max(0, d - 1) * 2.5);
      if (d < b) {
        b = d;
        ty = y;
        w = p.slope[i] + (p.slope[i + 1] - p.slope[i]) * sat(t);
      }
    }
    if (b > 60) return h;
    const B = clamp(Math.abs(h - ty) * 2.4 * w, 5, 56 * w),
      a = 1.5 + 4 * (1 - w);
    return Math.min(ty + (h - ty) * smooth(a, a + B, b), cap);
  }
}
/** Does the ground follow the road between samples i and i + 1? Not on columns and not inside a tunnel. */
const lies = (p: Path, i: number) => {
  const a = p.mode[i],
    b = p.mode[i + 1];
  return a !== 1 && b !== 1 && !(a && b);
};
const NONE: number[] = [];
