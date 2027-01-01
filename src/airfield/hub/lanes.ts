/** The taxi lanes on the aprons: their middle lines with curved leads from one into the other, and what wheels and engines have left on the concrete. */
import { hyp } from '../../core/math';
import { LANES } from '../../world/hub';
import { hash01 } from '../../world/noise';
import { INK, TRACE } from './paint';
import type { Paint } from './paint';
import { NARROW, STANDS, TAXI, WIDE } from './plan';

type P2 = readonly [x: number, z: number];
/** Radius of the leads, and of those from the lanes to the stands. */
export const TURN = 45,
  LEAD = 34;
/** a stop bar, metres behind the nose */
const STOP = 5.1;

const go = (p: readonly number[], q: readonly number[]) => {
  const l = hyp(q[0] - p[0], q[1] - p[1]);
  return { l, u: [(q[0] - p[0]) / l, (q[1] - p[1]) / l] as const };
};
/** Everything that a lane can run into: the others and the two taxiways along the aprons. */
const NET: readonly (readonly (readonly number[])[])[] = [
  ...TAXI,
  ...[LANES.L, LANES.B].map((z) => [
    [-5750, z],
    [-2960, z],
  ]),
];

/** Straight lines and leads of all lanes, as points that follow each other. */
export function middles() {
  const out: { line: [P2, P2][]; bend: [P2, P2, P2][] } = { line: [], bend: [] };
  TAXI.forEach((lane, i) => {
    const { l, u } = go(lane[0], lane[1]),
      cut = [0, 0];
    lane.forEach((e, end) => {
      const back = end ? [-u[0], -u[1]] : u;
      NET.forEach((other, j) => {
        if (i === j) return;
        const { l: long, u: v } = go(other[0], other[1]),
          dx = e[0] - other[0][0],
          dz = e[1] - other[0][1],
          s = dx * v[0] + dz * v[1];
        if (Math.abs(dx * v[1] - dz * v[0]) > 1 || s < -1 || s > long + 1) return;
        // where two of them end in the same corner the line goes around it, and is painted once
        const corner = s < 1 || s > long - 1;
        if (corner) cut[end] = TURN;
        if (corner && j < i) return;
        for (const [k, room] of [
          [1, long - s],
          [-1, s],
        ])
          if (room > TURN)
            out.bend.push([
              [e[0] + back[0] * TURN, e[1] + back[1] * TURN],
              [e[0], e[1]],
              [e[0] + v[0] * k * TURN, e[1] + v[1] * k * TURN],
            ]);
      });
    });
    const at = (t: number): P2 => [lane[0][0] + u[0] * t, lane[0][1] + u[1] * t];
    out.line.push([at(cut[0]), at(l - cut[1])]);
  });
  return out;
}

/** Tyres and exhaust along the lanes and into the stands, oil under the engines. Under all lines, so to be painted before them. */
export function traces(g: Paint) {
  for (const [p, q] of TAXI) {
    const { l, u } = go(p, q),
      at = (t: number) => [p[0] + u[0] * t, p[1] + u[1] * t],
      joins = [p, q].map((e) => NET.filter((n) => n[0] !== p && off(e, n) < 1).length > 0),
      a = joins[0] ? 0 : 50,
      b = joins[1] ? l : l - 50;
    // a lane that ends between two piers is used less and less
    if (a) g.line(at(0), at(a), 1, INK.black, TRACE, 17);
    g.line(at(a), at(b), 17, INK.black, TRACE);
    if (b < l) g.line(at(b), at(l), 17, INK.black, TRACE, 1);
  }
  for (const s of STANDS) {
    const { k } = s.wide ? WIDE : NARROW,
      c = Math.cos(s.hdg),
      n = Math.sin(s.hdg),
      at = (x: number, z: number) => [s.x + x * c - z * n, s.z + x * n + z * c],
      by = (i: number) => hash01(s.seed, i, 577);
    if (s.lane < 300) g.line(at(0, STOP - 1), at(0, s.lane - LEAD * 0.6), 8.5 * Math.sqrt(k), INK.black, TRACE);
    // under the nose wheel, the engines and the wheels of the wing, on some stands more than on others
    [
      [0, STOP + 0.4, 0.9],
      [-5.9 * k, 17 * k, 2.3],
      [5.9 * k, 17 * k, 2.3],
      [-3.8 * k, 19.5 * k, 1.7],
      [3.8 * k, 19.5 * k, 1.7],
    ].forEach(([x, z, r], i) => {
      const m = r * Math.sqrt(k) * (0.55 + 0.75 * by(i * 3));
      if (by(i * 3 + 1) < 0.8) g.stain(...(at(x + by(i * 3 + 2) - 0.5, z + by(i + 40) * 2 - 1) as [number, number]), m);
    });
  }
}
function off(e: readonly number[], n: readonly (readonly number[])[]) {
  const { l, u } = go(n[0], n[1]),
    dx = e[0] - n[0][0],
    dz = e[1] - n[0][1],
    s = Math.max(0, Math.min(l, dx * u[0] + dz * u[1]));
  return hyp(dx - u[0] * s, dz - u[1] * s);
}

/** The middle lines, yellow and set off from the light concrete by black edges. */
export function lanes(g: Paint) {
  const all = middles();
  for (const [w, col] of [
    [0.62, INK.black],
    [0.3, INK.yellow],
  ] as const) {
    for (const [p, q] of all.line) g.line(p, q, w, col);
    for (const [p, c, q] of all.bend) g.bend(p, c, q, w, col, 10);
  }
}
