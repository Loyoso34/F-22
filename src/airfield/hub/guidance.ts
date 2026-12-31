/** What shows a pilot the way at the large airport: signs, names painted on the ground, lights along the taxiways and at the hold lines. */
import { DEG, hyp } from '../../core/math';
import { MAT } from '../../city/mesh';
import { LC, LM } from '../../render/lights';
import type { LightList } from '../../render/lights';
import type { Airfield, Runway } from '../../world/design';
import { HUB } from '../../world/hub';
import type { FieldBuild } from '../build';
import { FACE, fixture, LETTERS, lettering, remaining, shine } from '../detail';
import type { Clutter } from '../detail';
import { exitLine } from '../markings';
import { middles } from './lanes';
import { rim } from './roads';
import { INK, Paint } from './paint';

interface Way {
  name: string;
  w: number;
  rapid: boolean;
  p: number[][];
  /** the middle line as painted */
  line: number[][];
}
type Dist = (x: number, z: number) => number;
/** Text, colour of the panel and of the letters: runways ahead in white on red, the way one is on in yellow on black, others in black on yellow. */
type Panel = readonly [text: string, panel: number, letters: number];
const RUNWAY = (s: string): Panel => [s, INK.red, INK.white],
  HERE = (s: string): Panel => [s, INK.black, INK.yellow],
  THERE = (s: string): Panel => [s, INK.yellow, INK.black];
/** Distance of the hold lines from the edge of a runway, as painted by `lines`. */
const HOLD = 52;

const width = (p: readonly Panel[], h: number) => p.reduce((a, [s]) => a + (s.length * 0.78 + 0.45) * h, 0);
/** Row of lit panels on short legs, facing somebody who travels along `hdg`. */
function row(
  c: Clutter,
  x: number,
  z: number,
  hdg: number,
  front: readonly Panel[],
  back: readonly Panel[] = [],
  h = 0.62,
) {
  const b = c.at(x, z, hdg),
    w = Math.max(width(front, h), width(back, h)),
    y0 = 0.32,
    y1 = y0 + h * 1.55;
  b.use(MAT.STEEL, 7, 1);
  b.box(0, 0, w + 0.12, 0.26, y0 - 0.05, y1 + 0.05, true);
  for (const s of [-1, 1]) b.box(s * w * 0.38, 0, 0.08, 0.08, 0, y0, false);
  for (const [list, e] of [
    [front, 1],
    [back, -1],
  ] as const) {
    let u = -width(list, h) / 2;
    for (const [s, panel, txt] of list) {
      const l = (s.length * 0.78 + 0.45) * h,
        a = u * e,
        q = (u + l) * e,
        z1 = FACE * e;
      b.use(MAT.METAL, panel, 1, shine(panel));
      b.quad([a, y0, z1], [q, y0, z1], [q, y1, z1], [a, y1, z1]);
      b.use(MAT.METAL, txt, 1, shine(txt));
      b.whole(() => lettering(b, s, (u + l / 2) * e, y0 + h * 0.275, h, LETTERS, e < 0));
      u += l;
    }
  }
}
/** Two amber lamps that flash in turn, on both sides of a hold line. */
function guard(c: Clutter, L: LightList, x: number, y: number, z: number, hdg: number) {
  const b = c.at(x, z, hdg),
    k = Math.cos(hdg),
    s = Math.sin(hdg);
  b.use(MAT.METAL, 28, 1);
  b.box(0, 0, 0.95, 0.24, 0.42, 0.86, true, true);
  b.use(MAT.STEEL, 7, 1);
  b.cyl(0, 0, 0.05, 0.05, 0, 0.42, 5, false);
  for (const e of [-1, 1]) {
    b.use(MAT.GLASS, 10, 1);
    b.quad(
      [e * 0.24 - 0.13, 0.52, 0.17],
      [e * 0.24 + 0.13, 0.52, 0.17],
      [e * 0.24 + 0.13, 0.78, 0.17],
      [e * 0.24 - 0.13, 0.78, 0.17],
    );
    // the glow belongs in front of the housing, which would hide it otherwise
    L.add(x + k * e * 0.24 - s * 0.3, y + 0.65, z + s * e * 0.24 + k * 0.3, LC.amber, 1600, {
      hdg: hdg + Math.PI,
      beam: 0.7,
      elev: 0.04,
      mode: LM.RED_BLINK,
      phase: e > 0 ? 0 : 0.5,
    });
  }
}

export function guidance(a: Airfield, c: Clutter, L: LightList, decals: FieldBuild['decals'], D: Dist) {
  const y = a.elev,
    paint = new Paint(2600),
    ways: Way[] = a.taxiways.map((t) => ({
      name: t.name ?? '',
      w: t.w,
      rapid: !!t.rapid,
      p: t.pts.map((p) => [p[0] * 1000, p[1] * 1000]),
      line: t.rapid ? exitLine(a, t) : t.pts.map((p) => [p[0] * 1000, p[1] * 1000]),
    })),
    free = (x: number, z: number) => D(x, z) < 0.5,
    /** places of the lamps in the middle of the ways: none twice where two of them meet */
    lit = new Set<number>(),
    /** a row of panels beside a way, `side` -1 to the left; false if there is pavement */
    beside = (x: number, z: number, u: number[], side: number, out: number, front: Panel[], back: Panel[] = []) => {
      const w = Math.max(width(front, 0.62), width(back, 0.62)),
        at = (d: number) => [x - u[1] * d * side, z + u[0] * d * side],
        p = at(out + w / 2);
      if (!free(...(at(out) as [number, number])) || !free(...(at(out + w) as [number, number]))) return false;
      row(c, p[0], p[1], Math.atan2(u[0], -u[1]), front, back);
      return true;
    };
  for (const r of a.runways) {
    holds(r);
    exits(r);
    remaining(r, c, D, 1);
  }
  for (const w of ways) if (w.name) junctions(w);
  for (const w of ways) greens(w.line, w.rapid);
  for (const [p, q] of middles().line) greens([p, q], false);
  for (const l of a.lawns ?? []) {
    // blue lamps along the grass on the apron, just inside of it; beside a taxiway it has those of the taxiway
    const p = rim(l, -1);
    let next = 9,
      s0 = 0;
    for (let i = 1; i < p.length; i++) {
      const [q, r] = [p[i - 1], p[i]],
        long = hyp(r[0] - q[0], r[1] - q[1]);
      for (; next < s0 + long; next += 36) {
        const t = (next - s0) / long,
          [x, z] = [q[0] + (r[0] - q[0]) * t, q[1] + (r[1] - q[1]) * t];
        if (Math.abs(z - HUB.z) > 706) continue;
        fixture(c, x, z, 0.34, 'blue');
        L.add(x, y + 0.35, z, LC.blue, 26);
      }
      s0 += long;
    }
  }
  decals.push(...paint.done());

  /** metres along a runway from its middle, and to the right of it */
  function from(r: Runway, q: readonly number[]) {
    const h = r.hdg * DEG,
      dx = q[0] - r.x * 1000,
      dz = q[1] - r.z * 1000;
    return [dx * Math.sin(h) - dz * Math.cos(h), dx * Math.cos(h) + dz * Math.sin(h)];
  }
  /** Hold lines: names of the runway on both sides and on the ground, flashing lamps, and dashes that announce the line. */
  function holds(r: Runway) {
    const H = r.wid / 2 + HOLD;
    for (const w of ways)
      for (let i = 1; i < w.p.length; i++)
        for (const [p, q] of [
          [w.p[i - 1], w.p[i]],
          [w.p[i], w.p[i - 1]],
        ]) {
          const P = from(r, p),
            Q = from(r, q),
            d0 = Math.abs(P[1]),
            d1 = Math.abs(Q[1]);
          if (Math.abs(Q[0]) > r.len / 2 + 5 || d0 < H || d1 >= H || (P[1] > 0 !== Q[1] > 0 && d1 > 1)) continue;
          const l = hyp(q[0] - p[0], q[1] - p[1]),
            u = [(q[0] - p[0]) / l, (q[1] - p[1]) / l],
            s = ((d0 - H) / (d0 - (P[1] > 0 === Q[1] > 0 ? d1 : -d1))) * l,
            x = p[0] + u[0] * s,
            z = p[1] + u[1] * s,
            // as they lie to the left and to the right of somebody who comes to the line
            [A, B] = P[1] > 0 ? [r.names[0], r.names[1]] : [r.names[1], r.names[0]],
            text = A + '-' + B;
          for (const e of [-1, 1]) {
            const pair = [RUNWAY(text), HERE(w.name)];
            beside(x - u[0] * 1.5, z - u[1] * 1.5, u, e, w.w / 2 + 5.6, e < 0 ? pair.reverse() : pair, [HERE(w.name)]);
            const o = (w.w / 2 + 4.4) * e;
            guard(c, L, x - u[1] * o, y, z + u[0] * o, Math.atan2(u[0], -u[1]));
          }
          if (w.rapid) continue;
          const back = (d: number, e = 0) => [x - u[0] * d - u[1] * e, z - u[1] * d + u[0] * e];
          for (const e of [-1, 1]) {
            const m = back(6, e * 6.6);
            paint.text(text, m[0], m[1], u[0], u[1], 3.4, 1.42, INK.white, INK.red);
            paint.line(back(2.4, e * 0.42), back(Math.min(48, s), e * 0.42), 0.16, INK.yellow, 36);
          }
        }
  }
  /** Ways off a runway, announced on the side where they leave it. */
  function exits(r: Runway) {
    const h = r.hdg * DEG,
      t = [Math.sin(h), -Math.cos(h)];
    for (const w of ways)
      for (const [e, o] of [
        [w.p[0], w.p[1]],
        [w.p[w.p.length - 1], w.p[w.p.length - 2]],
      ]) {
        const E = from(r, e),
          O = from(r, o);
        if (Math.abs(E[1]) > 1 || Math.abs(E[0]) > r.len / 2 + 5) continue;
        const right = O[1] > 0;
        for (const k of w.rapid ? [Math.sign(O[0] - E[0])] : [-1, 1]) {
          const side = right === k > 0 ? 1 : -1,
            u = [t[0] * k, t[1] * k],
            s = w.rapid ? 25 : w.w / 2 + 38,
            text = side < 0 ? (w.rapid ? '\\' : '<') + w.name : w.name + (w.rapid ? '/' : '>');
          beside(e[0] - u[0] * s, e[1] - u[1] * s, u, side, r.wid / 2 + 11, [THERE(text)]);
        }
      }
  }
  /** Before a way meets others: what leaves to the left, the name of this one, and what leaves to the right. */
  function junctions(T: Way) {
    const found: { x: number; z: number; i: number; s: number; list: Way[] }[] = [];
    let s0 = 0;
    for (let i = 1; i < T.p.length; i++) {
      const p = T.p[i - 1],
        q = T.p[i],
        l = hyp(q[0] - p[0], q[1] - p[1]);
      for (const U of ways) {
        if (U === T || U.rapid || !U.name) continue;
        for (let k = 1; k < U.p.length; k++) {
          const m = meet(p, q, U.p[k - 1], U.p[k]);
          if (!m || a.runways.some((r) => Math.abs(from(r, m)[1]) < r.wid / 2 + HOLD)) continue;
          const s = s0 + hyp(m[0] - p[0], m[1] - p[1]),
            old = found.find((f) => Math.abs(f.s - s) < 8);
          if (old) {
            if (!old.list.includes(U)) old.list.push(U);
          } else found.push({ x: m[0], z: m[1], i, s, list: [U] });
        }
      }
      s0 += l;
    }
    for (const f of found)
      for (const k of [1, -1]) {
        const p = T.p[k > 0 ? f.i - 1 : f.i],
          room = hyp(f.x - p[0], f.z - p[1]);
        if (room < 60) continue; // somebody who has only just turned in has seen the last one
        const u = [(f.x - p[0]) / room, (f.z - p[1]) / room],
          left: [number, string][] = [],
          right: [number, string][] = [];
        for (const U of f.list)
          for (const end of [U.p[0], U.p[U.p.length - 1]]) {
            const l = hyp(end[0] - f.x, end[1] - f.z);
            if (l < 25) continue;
            const v = [(end[0] - f.x) / l, (end[1] - f.z) / l],
              turn = Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]) / DEG;
            if (Math.abs(turn) < 12 || Math.abs(turn) > 165) continue;
            const near = Math.abs(turn) < 60;
            if (turn < 0) left.push([turn, (near ? '\\' : '<') + U.name]);
            else right.push([turn, U.name + (near ? '/' : '>')]);
          }
        if (!left.length && !right.length) continue;
        const by = (a: [number, string], b: [number, string]) => a[0] - b[0],
          list = [...left.sort(by).map(([, s]) => THERE(s)), HERE(T.name), ...right.sort(by).map(([, s]) => THERE(s))],
          d = Math.max(...f.list.map((U) => U.w)) / 2 + 26;
        for (const e of [-1, 1]) if (beside(f.x - u[0] * d, f.z - u[1] * d, u, e, T.w / 2 + 5.6, list)) break;
      }
  }
  /** Lamps sunk into the middle line of a way: green, and in turn yellow where a fast exit leaves the strip kept free around a runway. */
  function greens(line: readonly (readonly number[])[], rapid: boolean) {
    const step = rapid ? 15 : 30;
    let next = rapid ? 6 : step / 2,
      s0 = 0,
      n = 0;
    for (let i = 1; i < line.length; i++) {
      const p = line[i - 1],
        q = line[i],
        l = hyp(q[0] - p[0], q[1] - p[1]);
      for (; next < s0 + l; next += step, n++) {
        const t = (next - s0) / l,
          x = p[0] + (q[0] - p[0]) * t,
          z = p[1] + (q[1] - p[1]) * t,
          k = Math.round(x / 9) * 100003 + Math.round(z / 9),
          on = a.runways.some((r) => {
            const f = from(r, [x, z]);
            return Math.abs(f[1]) < r.wid / 2 && Math.abs(f[0]) < r.len / 2;
          }),
          strip = a.runways.some((r) => Math.abs(from(r, [x, z])[1]) < r.wid / 2 + HOLD);
        if (lit.has(k) || (on && !rapid)) continue;
        lit.add(k);
        L.add(x, y + 0.08, z, rapid && strip && n % 2 ? LC.yellow : LC.green, 42);
      }
      s0 += l;
    }
  }
}
/** Point where two stretches of way cross or touch. */
function meet(p: number[], q: number[], a: number[], b: number[]): number[] | null {
  const dx = q[0] - p[0],
    dz = q[1] - p[1],
    ex = b[0] - a[0],
    ez = b[1] - a[1],
    D = dx * ez - dz * ex;
  if (Math.abs(D) < 1e-6 * hyp(dx, dz) * hyp(ex, ez)) return null;
  const t = ((a[0] - p[0]) * ez - (a[1] - p[1]) * ex) / D,
    s = ((a[0] - p[0]) * dz - (a[1] - p[1]) * dx) / D,
    e = 2 / hyp(dx, dz),
    f = 2 / hyp(ex, ez);
  return t > -e && t < 1 + e && s > -f && s < 1 + f ? [p[0] + dx * t, p[1] + dz * t] : null;
}
