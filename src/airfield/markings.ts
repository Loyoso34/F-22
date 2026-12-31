/** Taxi lines, hold-short bars and road edges, painted as line decals. */
import { DEG, hyp } from '../core/math';
import { MeshBuf } from '../city/mesh';
import { HEAVIES, LAKE_RUNWAY, LINE, ROSE, SPOTS } from '../world/design';
import { HUB } from '../world/hub';
import { supportLines } from './support';
import type { Airfield } from '../world/design';
import type { FieldBuild } from './build';

/** How far from the middle line of a runway a taxi line runs along it, in metres. */
const BESIDE = 0.9;
/**
 * Middle line of a fast exit as it is painted and lit: first beside the middle line of the runway, away from it in one long bend, and at the
 * other end into the taxiway in a second one.
 */
export function exitLine(a: Airfield, t: Airfield['taxiways'][number]): number[][] {
  const P = t.pts.map((p) => [p[0] * 1000, p[1] * 1000]),
    n = P.length - 1,
    [e, o] = [P[n], P[n - 1]],
    l = hyp(e[0] - o[0], e[1] - o[1]),
    u = [(e[0] - o[0]) / l, (e[1] - o[1]) / l],
    // direction of the taxiway in which it ends
    v =
      a.taxiways
        .flatMap((w) => w.pts.slice(1).map((q, i) => [w.pts[i][0], w.pts[i][1], q[0], q[1]].map((m) => m * 1000)))
        .filter((q) => {
          const m = hyp(q[2] - q[0], q[3] - q[1]);
          return Math.abs((e[0] - q[0]) * (q[3] - q[1]) - (e[1] - q[1]) * (q[2] - q[0])) / m < 1;
        })
        .map((q) => {
          const m = hyp(q[2] - q[0], q[3] - q[1]) * Math.sign((q[2] - q[0]) * u[0] + (q[3] - q[1]) * u[1] || 1);
          return [(q[2] - q[0]) / m, (q[3] - q[1]) / m];
        })
        .find((q) => q[0] * u[0] + q[1] * u[1] < 0.99) ?? u,
    out: number[][] = [],
    /** from the direction `f` into the direction `g`, around the corner `c`, which lies `R` metres from both ends */
    bend = (c: number[], f: number[], g: number[], R: number, k: number) => {
      for (let i = 0; i <= k; i++) {
        const m = i / k,
          [x, y] = [R * (1 - m) ** 2, R * m * m];
        out.push([c[0] - f[0] * x + g[0] * y, c[1] - f[1] * x + g[1] * y]);
      }
    };
  // along the runway in the direction in which one leaves it, and to the side of the exit
  const r = a.runways.find((q) => {
      const h = q.hdg * DEG;
      return Math.abs((P[0][0] - q.x * 1000) * Math.cos(h) + (P[0][1] - q.z * 1000) * Math.sin(h)) < 1;
    })!,
    h = r.hdg * DEG,
    k = Math.sign(u[0] * Math.sin(h) - u[1] * Math.cos(h)),
    d = [Math.sin(h) * k, -Math.cos(h) * k],
    c = u[0] * d[0] + u[1] * d[1],
    s = Math.sqrt(1 - c * c),
    q = [(u[0] - d[0] * c) / s, (u[1] - d[1] * c) / s],
    m = ((e[0] - P[0][0]) * q[0] + (e[1] - P[0][1]) * q[1] - BESIDE) / s,
    corner = [e[0] - u[0] * m, e[1] - u[1] * m],
    R = 100;
  out.push([corner[0] - d[0] * (R + 60), corner[1] - d[1] * (R + 60)]);
  bend(corner, d, u, R, 16);
  bend(e, u, v, 62, 12);
  return out;
}

/** Yellow taxi lines, hold-short bars and service-road edges as line decals. */
export function lines(a: Airfield, out: FieldBuild['decals'], D: (x: number, z: number) => number) {
  const ox = Math.round(a.runways[0].x * 1000),
    oz = Math.round(a.runways[0].z * 1000),
    b = new MeshBuf(8),
    onRunway = (x: number, z: number, m: number) =>
      a.runways.some((r) => {
        const t = r.hdg * DEG,
          dx = x - r.x * 1000,
          dz = z - r.z * 1000;
        return (
          Math.abs(dx * Math.sin(t) - dz * Math.cos(t)) < r.len / 2 + 5 &&
          Math.abs(dx * Math.cos(t) + dz * Math.sin(t)) < r.wid / 2 + m
        );
      });
  const line = (p: number[], q: number[], w: number, col: number, dash = 0) =>
      longLine(b, [p[0] - ox, p[1] - oz], [q[0] - ox, q[1] - oz], w, col, dash),
    /** on the blast pad behind the end of a runway */
    behind = (x: number, z: number) =>
      a.runways.some((r) => {
        const t = r.hdg * DEG,
          dx = x - r.x * 1000,
          dz = z - r.z * 1000;
        return (
          Math.abs(dx * Math.sin(t) - dz * Math.cos(t)) > r.len / 2 - 1 &&
          Math.abs(dx * Math.cos(t) + dz * Math.sin(t)) < r.wid / 2
        );
      });
  /** on the middle line of a runway */
  const middle = (x: number, z: number) =>
    a.runways.some((r) => {
      const t = r.hdg * DEG;
      return Math.abs((x - r.x * 1000) * Math.cos(t) + (z - r.z * 1000) * Math.sin(t)) < 1 && onRunway(x, z, 0);
    });
  for (const t of a.taxiways) {
    const P = t.pts.map((p) => [p[0] * 1000, p[1] * 1000]);
    if (t.rapid) {
      const q = exitLine(a, t);
      for (let i = 1; i < q.length; i++) line(q[i - 1], q[i], 0.22, 28);
    } else for (let i = 1; i < P.length; i++) line(P[i - 1], P[i], 0.22, 28);
    // curved leads where a stub meets a crossing line
    for (const [e, o] of t.rapid
      ? []
      : [
          [P[0], P[1]],
          [P[P.length - 1], P[P.length - 2]],
        ]) {
      const l = hyp(o[0] - e[0], o[1] - e[1]),
        u = [(o[0] - e[0]) / l, (o[1] - e[1]) / l],
        R = Math.min(34, l * 0.45),
        // on a runway the line ends beside the middle line and runs on along it
        off = a.id === HUB.id && middle(e[0], e[1]) ? BESIDE : 0,
        n = a.id === HUB.id ? 14 : 8;
      for (const s of [-1, 1]) {
        let last: number[] | null = null;
        if (behind(e[0] - u[1] * s * R, e[1] + u[0] * s * R)) continue;
        for (let k = 0; k <= (off ? n + 1 : n); k++) {
          const th = (Math.min(k, n) / n) * Math.PI * 0.5,
            f = off + (R - off) * (1 - Math.sin(th)),
            r = R * (1 - Math.cos(th)) + (k > n ? 60 : 0),
            x = e[0] + u[0] * f - u[1] * s * r,
            z = e[1] + u[1] * f + u[0] * s * r;
          if (last && D(x, z) > 2) line(last, [x, z], 0.22, 28);
          last = [x, z];
        }
      }
    }
    // hold-short markings 75 m from the runway centre line
    for (let i = 1; i < P.length; i++) {
      const l = hyp(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]),
        u = [(P[i][0] - P[i - 1][0]) / l, (P[i][1] - P[i - 1][1]) / l];
      let was = onRunway(P[i - 1][0], P[i - 1][1], 52);
      for (let s = 0; s <= l; s += 1) {
        const x = P[i - 1][0] + u[0] * s,
          z = P[i - 1][1] + u[1] * s,
          now = onRunway(x, z, 52);
        if (now !== was) {
          const sg = now ? -1 : 1,
            hw = t.w / 2;
          for (let k = 0; k < 4; k++) {
            const o = sg * (k * 0.62);
            line(
              [x + u[0] * o - u[1] * hw, z + u[1] * o + u[0] * hw],
              [x + u[0] * o + u[1] * hw, z + u[1] * o - u[0] * hw],
              0.32,
              28,
              k < 2 ? 18 : 0,
            );
          }
          was = now;
        }
      }
    }
  }
  if (a.id === 'halcyon') {
    // parking place on the bay ramp: black-edged lead-in line from the hangar door and a stop bar at the nose wheel
    const s = SPOTS.stage,
      x = s.x * 1000,
      z = s.z * 1000;
    for (const [w, c] of [
      [0.34, 30],
      [0.17, 28],
    ]) {
      line([x - 62, z], [x + 52, z], w, c);
      line([x + 4.78, z - 1], [x + 4.78, z + 1], w, c);
    }
    // flight line: a taxi lane in front of the stands, a curved lead to each, a stop bar and white limits between them
    const lane = LINE.z + 58,
      end = LINE.x + (LINE.n - 1) * LINE.pitch,
      R = 26,
      turn = (cx: number, cz: number, a0: number, w: number, c: number) => {
        for (let k = 0; k < 10; k++) {
          const a = a0 + (k / 10) * Math.PI * 0.5,
            e = a + Math.PI * 0.05;
          line([cx + Math.cos(a) * R, cz + Math.sin(a) * R], [cx + Math.cos(e) * R, cz + Math.sin(e) * R], w, c);
        }
      };
    for (const [w, c] of [
      [0.34, 30],
      [0.17, 28],
    ]) {
      line([11450, -12250], [11450, lane - R], w, c);
      turn(11450 + R, lane - R, Math.PI * 0.5, w, c);
      line([11450 + R, lane], [end - R, lane], w, c);
      for (let i = 0; i < LINE.n; i++) {
        const sx = LINE.x + i * LINE.pitch,
          stop = LINE.z + 4.78 - (i >= LINE.shade ? 4 : 0);
        line([sx, stop], [sx, lane - R], w, c);
        turn(sx - R, lane - R, 0, w, c);
        line([sx - 1, stop], [sx + 1, stop], w, c);
      }
    }
    // main apron: a lane for the heavy aircraft between its two entrances, a curved lead to every stand, a bar for the nose wheel
    const H = HEAVIES,
      stands = [...H.transports, ...H.tankers, ...H.free].sort((p, q) => p - q),
      r = 30;
    for (const [w, c] of [
      [0.44, 30],
      [0.22, 28],
    ]) {
      line([stands[0] + r, H.lane], [stands[stands.length - 1] + 60, H.lane], w, c);
      for (const x of [13400, 14400]) line([x, -14250], [x, H.lane], w, c);
      for (const x of stands) {
        line([x, H.lane + r], [x, H.stop + 2], w, c);
        line([x - 3, H.stop], [x + 3, H.stop], w, c);
        for (let k = 0; k < 10; k++) {
          const at = (t: number) => [x + r * (1 - Math.cos(t)), H.lane + r * (1 - Math.sin(t))];
          line(at((k / 20) * Math.PI), at(((k + 1) / 20) * Math.PI), w, c);
        }
      }
    }
    // red line that machines stay behind, white road for them along the tails
    line([stands[0] - 34, -14103], [stands[stands.length - 1] + 34, -14103], 0.2, 24);
    for (const z of [-14099, -14091.5]) line([12965, z], [14835, z], 0.15, 0);
    line([12965, -14095.2], [14835, -14095.2], 0.12, 0, 6);
    supportLines(line);
    for (let i = 0; i <= LINE.n; i++) {
      const sx = LINE.x + (i - 0.5) * LINE.pitch;
      line([sx, LINE.z - 16], [sx, LINE.z + 16], 0.15, 0);
    }
    line([LINE.x - LINE.pitch / 2, LINE.z + 16], [end + LINE.pitch / 2, LINE.z + 16], 0.2, 24, 12);
  }
  if (!b.empty) out.push({ x: ox, z: oz, m: b.done() });
  if (a.id === 'mirage') lakeBed(out);
}

/** Strokes of the numbers on the lake bed, in a box one wide and 1.7 high. */
const STROKES: Record<string, number[][]> = {
  0: [[0, 0], [1, 0], [1, 1.7], [0, 1.7], [0, 0]],
  2: [[0, 1.35], [0.3, 1.7], [0.7, 1.7], [1, 1.4], [1, 1.1], [0, 0], [1, 0]],
  5: [[1, 1.7], [0, 1.7], [0, 0.95], [0.7, 0.95], [1, 0.7], [1, 0.25], [0.7, 0], [0, 0]],
  7: [[0, 1.7], [1, 1.7], [0.35, 0]],
}; // prettier-ignore
/** A second runway and a compass rose on the dry lake, drawn with black oil in lines broad enough to be found from the air. */
function lakeBed(out: FieldBuild['decals']) {
  const BLACK = 30;
  const draw = (x: number, z: number, f: (line: (p: number[], q: number[], w: number) => void) => void) => {
    const b = new MeshBuf(8);
    f((p, q, w) => {
      const n = Math.ceil(hyp(q[0] - p[0], q[1] - p[1]) / 1000),
        at = (t: number) => [p[0] + ((q[0] - p[0]) * t) / n, p[1] + ((q[1] - p[1]) * t) / n];
      for (let i = 0; i < n; i++) decalLine(b, at(i), at(i + 1), w, BLACK);
    });
    out.push({ x, z, m: b.done() });
  };
  draw(LAKE_RUNWAY.x, LAKE_RUNWAY.z, (line) => {
    const { hdg, len, wid } = LAKE_RUNWAY;
    for (const [h, name] of [
      [hdg, '07'],
      [hdg + 180, '25'],
    ] as const) {
      const c = Math.cos(h * DEG),
        s = Math.sin(h * DEG),
        // metres to the right of the centre line and beyond the threshold
        P = (r: number, u: number) => [c * r + s * (u - len / 2), s * r - c * (u - len / 2)];
      line(P(-wid / 2, 0), P(-wid / 2, len), 2.4);
      line(P(-wid / 2, 0), P(wid / 2, 0), 2.4);
      [...name].forEach((d, k) => {
        const q = STROKES[d].map(([u, v]) => P((u - 0.5) * 24 + (k ? 18 : -18), 110 + v * 24));
        for (let i = 1; i < q.length; i++) line(q[i - 1], q[i], 2.4);
      });
    }
  });
  draw(ROSE.x, ROSE.z, (line) => {
    const P = (r: number, deg: number) => [Math.sin(deg * DEG) * r, -Math.cos(deg * DEG) * r];
    for (const [r, step] of [
      [240, 5],
      [150, 7.5],
    ])
      for (let d = 0; d < 360; d += step) line(P(r, d), P(r, d + step), 2.4);
    for (let d = 0; d < 360; d += 10) line(P(d % 30 ? 240 : 150, d), P(d % 30 ? 262 : 285, d), 2.4);
    for (const s of [-1, 1]) line(P(330, 0), P(292, s * 4.5), 3);
    line(P(292, -4.5), P(292, 4.5), 3);
  });
}

/** `decalLine` in pieces short enough to follow the curve of the earth: in the middle of a long one the paint would lie below the ground. */
export function longLine(b: MeshBuf, p: number[], q: number[], w: number, col: number, dash = 0) {
  const l = hyp(q[0] - p[0], q[1] - p[1]),
    per = dash / 10 || 1,
    s = Math.floor(360 / per) * per;
  for (let a = 0; a < l - 1e-3; a += s) {
    const at = (t: number) => [p[0] + ((q[0] - p[0]) * t) / l, p[1] + ((q[1] - p[1]) * t) / l];
    decalLine(b, at(a), at(Math.min(l, a + s)), w, col, dash);
  }
}
/** A painted line, `w` wide where it begins and `e` where it ends; the material widens it to at least a pixel. Coordinates relative to the buffer origin. */
export function decalLine(b: MeshBuf, p: number[], q: number[], w: number, col: number, dash = 0, y = 0, e = w) {
  const l = hyp(q[0] - p[0], q[1] - p[1]) || 1,
    nx = -(q[1] - p[1]) / l,
    nz = (q[0] - p[0]) / l;
  b.frame(0, 0, 0, 0);
  b.use(0, col, 0, dash);
  const k = b.nv;
  b.v(p[0], y, p[1], nx, 0, nz, w * 10, 0);
  b.v(q[0], y, q[1], nx, 0, nz, e * 10, l);
  b.v(q[0], y, q[1], -nx, 0, -nz, e * 10, l);
  b.v(p[0], y, p[1], -nx, 0, -nz, w * 10, 0);
  b.tri(k, k + 1, k + 2);
  b.tri(k, k + 2, k + 3);
}
