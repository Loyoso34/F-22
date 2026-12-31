/**
 * Towers that are still going up: bare storeys above a facade that climbs after them, the lift core ahead of everything in its climbing
 * form, cranes and a hoist beside them, and the yard behind its fence.
 */
import { hyp } from '../../core/math';
import { MAT } from '../mesh';
import { fuselage, lattice, loft, wheel } from '../parts';
import { Deck } from './kit';
import type { Site } from './kit';
import { RX } from './recipes';
import { along, bounds, bow, fill, inset, ledge, move, oval, rect, soften } from './shell';
import type { P2 } from './shell';

/** Height of a storey, the same as that of the facades that are hung in front, and how thick a floor is. */
const FH = 4,
  T = 0.3;
/** Rust of reinforcement, plywood, timber, concrete fresh and old. */
const RUST = 14,
  PLY = 10,
  BEAM = 52,
  FRESH = 42,
  OLD = 1;

/** The outline with its long edges divided, so that single panels can be hung on it. */
const cut = (p: P2[], step: number): P2[] =>
  p.flatMap((a, i) => {
    const c = p[(i + 1) % p.length],
      n = Math.max(1, Math.round(hyp(c[0] - a[0], c[1] - a[1]) / step));
    return Array.from({ length: n }, (_, k) => [a[0] + ((c[0] - a[0]) * k) / n, a[1] + ((c[1] - a[1]) * k) / n]);
  });
/** The front of an outline at x: how far it reaches towards -z. */
const front = (p: P2[], x: number) =>
  p.reduce((z, a, i) => {
    const c = p[(i + 1) % p.length],
      f = (x - a[0]) / (c[0] - a[0] || 1e-9);
    return f >= 0 && f <= 1 ? Math.min(z, a[1] + (c[1] - a[1]) * f) : z;
  }, 1e9);
/** An upright panel between two points of an outline, seen from outside, from inside and from above. */
function plate(s: Site, a: P2, c: P2, y0: number, y1: number, t = 0.08) {
  const { b } = s,
    l = hyp(c[0] - a[0], c[1] - a[1]) || 1,
    nx = ((c[1] - a[1]) / l) * t,
    nz = (-(c[0] - a[0]) / l) * t,
    P = (q: P2, o: number, y: number) => [q[0] + nx * o, y, q[1] + nz * o];
  b.whole(() => {
    b.quad(P(c, 1, y0), P(a, 1, y0), P(a, 1, y1), P(c, 1, y1));
    b.quad(P(a, 0, y0), P(c, 0, y0), P(c, 0, y1), P(a, 0, y1));
    b.quad(P(c, 1, y1), P(a, 1, y1), P(a, 0, y1), P(c, 0, y1));
  });
}
/** A bare floor: its edge, unless the facade already hides it, its top and its ceiling, both darker towards the middle. */
function storey(s: Site, p: P2[], y: number, lit: number, sky: boolean, edge: boolean) {
  const { b, id } = s,
    q = inset(p, 3.2),
    face = (at: number, up: boolean, deep: number) => {
      const k = b.nv;
      b.ao = deep;
      ledge(b, p, q, at, up);
      p.forEach((_, i) => b.shade(k + i * 2, sky && up ? 1 : 0.8));
      fill(b, q, at, up);
      b.ao = 1;
    };
  b.use(MAT.CONCRETE, FRESH, id);
  if (edge) b.prism(p, y - T, y, 0, p.length > 12);
  face(y, true, sky ? 1 : 0.42);
  b.use(MAT.SLAB, FRESH, id, lit);
  face(y - T, false, 0.34);
}

/** Tower crane on a mast from y0 to y1. Its jib points along `a`: level, or raised where there is little room; a load hangs down to `hang`. */
function towerCrane(
  s: Site,
  x: number,
  z: number,
  y0: number,
  y1: number,
  a: number,
  reach: number,
  col: number,
  raised: number,
  hang: number,
) {
  const { b, id, lod } = s;
  s.within(x, z, 0, () => {
    s.upto(2, () => {
      b.use(MAT.STEEL, col, id);
      b.whole(() => {
        if (lod > 1) b.box(0, 0, 1.2, 1.2, y0, y1, false);
        else lattice(b, [0, y0, 0], [0, y1, 0], 2, 2, Math.max(3, Math.round((y1 - y0) / (lod ? 15 : 5.5))), 0.21);
      });
    });
    s.upto(1, () => {
      b.use(MAT.CONCRETE, OLD, id);
      if (y0 < 1) b.box(0, 0, 5.6, 5.6, -0.3, 0.9);
      // the frame that the mast has grown through
      b.use(MAT.STEEL, 28, id);
      if (y1 - y0 > 40) b.box(0, 0, 2.7, 2.7, y1 - 15, y1 - 8.6);
    });
  });
  const e = raised,
    ce = Math.cos(e),
    se = Math.sin(e),
    tip = [1 + ce * reach, y1 + 1.6 + se * reach, 0],
    at = (t: number, up = 0) => [1 + ce * reach * t - se * up, y1 + 1.6 + se * reach * t + ce * up, 0],
    tail = raised ? -7.5 : -15.5,
    // the head leans back over the tail when the jib is a raised one
    head = raised ? [-4.2, y1 + 10.5, 0] : [0, y1 + 8.6, 0];
  s.within(x, z, a, () => {
    s.upto(2, () => {
      b.use(MAT.STEEL, col, id);
      b.whole(() => {
        if (lod > 1) {
          b.beam([tail, y1 + 1.4, 0], [1, y1 + 1.6, 0], 1);
          b.beam([1, y1 + 1.6, 0], tip, 0.8);
        } else {
          lattice(b, [1, y1 + 1.6, 0], tip, 1.5, 0.8, lod ? 5 : Math.round(reach / 3), 0.16);
          b.box(tail / 2, 0, -tail, 1.5, y1 + 0.9, y1 + 1.2);
        }
      });
    });
    s.upto(1, () => {
      b.use(MAT.STEEL, col, id);
      b.cyl(0, 0, 1.5, 1.5, y1 - 0.4, y1 + 1.2, lod ? 6 : 12);
      for (const k of [-0.7, 0.7]) {
        b.beam([0.8, y1 + 1.2, k], [head[0], head[1], k * 0.3], 0.26);
        b.beam([raised ? tail + 1 : -0.8, y1 + 1.2, k], [head[0], head[1], k * 0.3], 0.26);
      }
      b.use(MAT.CONCRETE, 2, id);
      for (let i = 0; i < 3; i++) b.box(tail + 0.8 + i * 0.95, 0, 0.8, 2.4, y1 - (raised ? 0.6 : 1.7), y1 + 1.5);
      // the cab hangs beside the jib
      b.use(MAT.GLOSS, 0, id);
      b.box(1.5, 1.7, 2, 1.5, y1 - 0.6, y1 + 1.7, true, true);
      b.use(MAT.GLASS, 30, id);
      b.quad([2.56, y1 - 0.2, 2.3], [2.56, y1 - 0.2, 1.1], [2.56, y1 + 1.4, 1.1], [2.56, y1 + 1.4, 2.3]);
      b.quad([0.7, y1 + 0.2, 2.51], [2.3, y1 + 0.2, 2.51], [2.3, y1 + 1.4, 2.51], [0.7, y1 + 1.4, 2.51]);
    });
    s.upto(0, () => {
      b.use(MAT.STEEL, 7, id);
      if (raised) {
        b.beam(head, at(0.97, 0.5), 0.09);
        b.beam(head, [tail + 1, y1 + 1.2, 0], 0.12);
      } else {
        b.beam(head, at(0.36, 0.7), 0.1);
        b.beam(head, at(0.74, 0.6), 0.1);
        b.beam(head, [tail + 1.6, y1 + 1.2, 0], 0.12);
      }
      b.use(MAT.METAL, 29, id);
      b.box(tail + 4.6, 0, 1.8, 1.3, y1 + 1.2, y1 + 2.5);
      // rope, hook and what it carries
      const [hx, hy] = raised ? tip : at(0.62, -0.9);
      b.use(MAT.STEEL, 7, id);
      if (!raised) b.box(hx, 0, 1.6, 1.5, hy - 0.2, hy + 0.2);
      for (const k of [-0.22, 0.22]) b.beam([hx, hy, k], [hx, hang + 3.2, k], 0.05);
      b.use(MAT.GLOSS, 28, id);
      b.box(hx, 0, 0.7, 0.5, hang + 2.2, hang + 3.2, true, true);
      b.use(MAT.STEEL, 7, id);
      for (const k of [-2.6, 2.6]) b.beam([hx, hang + 2.3, 0], [hx, hang + 0.6, k], 0.05);
      b.use(MAT.FLAT, RUST, id);
      b.box(hx, 0, 0.7, 9, hang, hang + 0.6, true, true);
    });
    s.q.light(head[0], head[1] + 0.6, 0, 'beacon', 700);
    s.q.light(tip[0], tip[1] + 0.6, 0, 'beacon', 400);
    if (!raised) s.q.light(reach * 0.25, y1 + 0.6, 0, 'flood', 1500);
  });
  s.q.solid(x, z, 1.3, 1.3, y0, y1 + 2);
}

/** The lift core above the floors, in the form it climbs with: steel panels on all sides and three platforms around them. */
function climbing(s: Site, c: P2[], y0: number, y1: number, col: number) {
  const { b, id, lod } = s,
    out = inset(c, -0.45),
    far = inset(c, -1.9);
  b.use(MAT.FACADE, OLD, id, RX.WALL);
  b.prism(c, y0, y1 - 0.8);
  b.use(MAT.METAL, col, id);
  b.prism(out, y1 - 1, y1 + 3.6);
  b.use(MAT.FLAT, 3, id);
  fill(b, inset(c, 0.5), y1 + 1.4);
  s.upto(1, () => {
    b.use(MAT.METAL, col, id);
    ledge(b, out, inset(c, 0.5), y1 + 3.6);
    b.ao = 0.4;
    b.prism([...inset(c, 0.5)].reverse(), y1 + 1.4, y1 + 3.6);
    b.ao = 1;
    for (const [y, m] of [
      [y1 - 5.4, inset(c, -0.02)],
      [y1 - 1.6, inset(c, -0.02)],
      [y1 + 2.2, out],
    ] as [number, P2[]][]) {
      b.use(MAT.WOOD, BEAM, id);
      b.prism(far, y - 0.18, y);
      ledge(b, far, m, y);
      b.ao = 0.5;
      ledge(b, far, m, y - 0.18, false);
      b.ao = 1;
    }
  });
  if (lod) return;
  s.upto(0, () => {
    // railings with their nets, brackets, and the steel of the next lift
    for (const y of [y1 - 5.4, y1 - 1.6, y1 + 2.2]) {
      b.use(MAT.STEEL, y > y1 ? col : 31, id);
      far.forEach((a, i) => plate(s, a, far[(i + 1) % far.length], y + 0.12, y + 1.15, 0.05));
    }
    b.use(MAT.FLAT, RUST, id);
    const n = 26,
      ring = inset(c, 0.25);
    for (let i = 0; i < n; i++) {
      const [x, z] = along(ring, i / n);
      b.box(x, z, 0.12, 0.12, y1 + 1.4, y1 + 4.6 + (i % 3) * 0.35, false);
    }
  });
}

/** Lift for people and material on the outside: a mast on ties, two cages and a way in on every floor that is still open. */
function hoist(s: Site, p: P2[], x: number, y0: number, top: number, cages: number[]) {
  const { b, id } = s,
    wall = front(p, x),
    z = wall - 2.3;
  s.upto(1, () => {
    b.use(MAT.STEEL, 31, id);
    b.whole(() => {
      for (const [i, j] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ])
        b.beam([x + i * 0.36, 0, z + j * 0.36], [x + i * 0.36, top + 3, z + j * 0.36], 0.13);
    });
    b.use(MAT.METAL, 28, id);
    cages.forEach((y, i) => {
      const e = i ? 1.35 : -1.35;
      b.box(x + e, z, 1.5, 3, y, y + 2.7, true, true);
    });
  });
  s.upto(0, () => {
    b.use(MAT.STEEL, 31, id);
    for (let y = 0, k = 1; y < top; y += 4, k = -k) {
      b.beam([x - 0.36 * k, y, z - 0.36], [x + 0.36 * k, y + 4, z - 0.36], 0.08);
      if (y % 12 === 8)
        for (const e of [-0.36, 0.36]) b.beam([x + e, y - 0.6, z + 0.36], [x + e * 3, y - 0.6, wall + 0.2], 0.12);
    }
    for (let y = y0 + FH; y <= top; y += FH) {
      b.use(MAT.WOOD, BEAM, id);
      for (const e of [-1.35, 1.35]) b.box(x + e, wall - 0.35, 1.7, 0.7, y - 0.1, y + 0.05, true, true);
      b.use(MAT.STEEL, 28, id);
      for (const e of [-2.3, 0, 2.3]) b.box(x + e, wall - 0.1, 0.1, 0.1, y, y + 2.1, false);
    }
    b.use(MAT.FENCE, 31, id);
    b.box(x, z - 0.3, 5, 4.4, 0, 2.3, false);
  });
}

/** Truck with a mixing drum, bonnet towards -z. */
function mixer(s: Site, col: number, drum: number) {
  const { b, id } = s;
  b.whole(() => {
    b.use(MAT.GLOSS, col, id);
    loft(b, [
      [-4.4, 0.7, 1.9, 1.16, 1.12],
      [-4.1, 0.55, 3, 1.22, 1.08],
      [-2.4, 0.55, 3.05, 1.22, 1.08],
    ]);
    b.use(MAT.GLASS, 30, id);
    b.quad([1.05, 1.95, -4.43], [-1.05, 1.95, -4.43], [-0.98, 2.75, -4.21], [0.98, 2.75, -4.21]);
    b.use(MAT.STEEL, 30, id);
    b.box(0, 0.9, 1.1, 6.8, 0.75, 1.1);
    b.use(MAT.GLOSS, drum, id);
    fuselage(
      b,
      [
        [0, 0.7, 0.7, 2.15],
        [0.7, 1.12, 1.12, 2.25],
        [2.6, 1.22, 1.22, 2.5],
        [5.1, 0.62, 0.62, 2.85],
      ],
      -1.9,
      12,
    );
    b.use(MAT.STEEL, col, id);
    b.box(0, 3.5, 1.2, 0.9, 1.1, 3.3);
    b.use(MAT.CONCRETE, 30, id);
    for (const z of [-3.3, 1.7, 3]) for (const e of [-1, 1]) wheel(b, e * 1.08, 0.52, z, 0.52, 0.34, 8);
  });
}
/** Excavator on its tracks, arm towards -z. */
function digger(s: Site) {
  const { b, id } = s;
  b.whole(() => {
    b.use(MAT.CONCRETE, 30, id);
    for (const e of [-1, 1]) b.box(e * 1.1, 0, 0.6, 3.8, 0, 0.9);
    b.use(MAT.GLOSS, 28, id);
    b.box(0, 0.6, 2.6, 3.2, 1, 2.2);
    b.beam([0.3, 1.8, -0.9], [0.3, 4.3, -3.4], 0.45);
    b.beam([0.3, 4.3, -3.4], [0.3, 1.6, -5.6], 0.36);
    b.use(MAT.GLASS, 30, id);
    b.box(-0.75, -0.3, 1, 1.5, 2.2, 3.1);
    b.use(MAT.STEEL, 30, id);
    b.box(0.3, -5.7, 1.1, 0.9, 0.7, 1.7, true, true);
  });
}
const CABINS = [0, 60, 11, 0];
/** Offices of the site: cabins side by side and on top of each other, with a stair at the end. */
function cabins(s: Site, n: number, high: number, col: number) {
  const { b, id } = s,
    w = 2.5,
    L = n * w;
  s.upto(1, () => {
    b.use(MAT.METAL, col, id);
    b.box(0, 0, L, 6, 0.1, high * 2.7);
  });
  s.upto(0, () => {
    for (let k = 0; k < high; k++)
      for (let i = 0; i < n; i++) {
        const x = (i + 0.5) * w - L / 2,
          y = k * 2.7 + 0.1;
        b.use(MAT.GLASS, 30, id);
        b.quad(
          [x + 0.75, y + 1, -3.05],
          [x - 0.75, y + 1, -3.05],
          [x - 0.75, y + 2.1, -3.05],
          [x + 0.75, y + 2.1, -3.05],
        );
        b.use(MAT.STEEL, 7, id);
        b.box(x + w / 2 - 0.03, -3.05, 0.1, 0.1, y, y + 2.6, false);
      }
    b.use(MAT.STEEL, 31, id);
    for (let k = 1; k < high; k++) {
      b.box(0, -3.7, L, 1.2, k * 2.7 - 0.05, k * 2.7 + 0.08, true, true);
      b.beam([-L / 2, k * 2.7 + 1.1, -4.25], [L / 2, k * 2.7 + 1.1, -4.25], 0.07);
      b.beam([L / 2 + 3.6, (k - 1) * 2.7 + 0.1, -3.7], [L / 2 + 0.2, k * 2.7, -3.7], 0.16, 1);
    }
    b.use(MAT.LAMP, 60, id, 90);
    b.quad([0.3, 2.45, -3.08], [-0.3, 2.45, -3.08], [-0.3, 2.65, -3.08], [0.3, 2.65, -3.08]);
  });
}

/** Everything between the fence and the tower. */
function yard(s: Site, W: number, D: number, foot: P2[], keep: number[][], gate: number, tone: number) {
  const { b, id, lod } = s,
    r = s.dice(41),
    G = 0.1,
    lot = rect(W - 0.6, D - 0.6);
  b.use(MAT.CONCRETE, 44, id);
  fill(b, lot, G);
  s.upto(2, () => {
    // fence of tall panels, open at the gate
    b.use(MAT.METAL, tone, id);
    const w = W / 2 - 0.35,
      d = D / 2 - 0.35,
      run = (a: P2, c: P2) => plate(s, a, c, -0.3, 2.5, 0.12);
    run([-w, -d], [gate - 5, -d]);
    run([gate + 5, -d], [w, -d]);
    run([w, -d], [w, d]);
    run([w, d], [-w, d]);
    run([-w, d], [-w, -d]);
  });
  if (lod > 1) return;
  const Y = new Deck(rect(W - 2, D - 2), G),
    f = bounds(foot);
  Y.take((f.x0 + f.x1) / 2, (f.z0 + f.z1) / 2, f.x1 - f.x0 + 5, f.z1 - f.z0 + 5);
  for (const [x, z, w, d] of keep) Y.take(x, z, w, d);
  // a paved way from the gate to the tower stays free for whatever is delivered
  const end = f.z0 - 3,
    len = end + D / 2;
  Y.take(gate, end - len / 2, 7.4, len);
  s.upto(1, () => {
    b.use(MAT.CONCRETE, 41, id);
    b.flat(gate - 3.6, -D / 2 + 0.6, gate + 3.6, end, G + 0.05);
  });
  const side = gate > 0 ? -1 : 1,
    put = (x: number, z: number, w: number, d: number, make: (turn: number) => void, turn = 0) => {
      const at = Y.put(x, z, w, d, 0.7);
      if (at) s.within(at[0], at[1], turn, () => make(turn));
      return !!at;
    };
  const n = W > 60 ? 5 : 3,
    high = r.pick([2, 3, 2]),
    white = r.pick(CABINS);
  put(side * (W / 2 - 9), -D / 2 + 7, n * 2.5 + 4.5, 8, () => cabins(s, n, high, white));
  const drum = r.pick([0, 24, 25, 0]),
    trucks = r.pick([1, 2, 2]);
  s.upto(1, () => {
    for (let i = 0; i < trucks; i++)
      s.within(gate + (i ? 0.6 : -0.4), end - 6 - i * 11.5, i ? Math.PI : Math.PI + 0.04, () =>
        mixer(s, i ? 0 : drum, i ? 0 : 0),
      );
    for (let i = 0; i < 2; i++)
      put(f.x0 - 3 + i * 3.4, f.z0 - 6, 2.9, 2.9, () => {
        // silos for dry mortar
        b.use(MAT.GLOSS, 0, id);
        b.cyl(0, 0, 1.25, 1.25, 3, 8.4, lod ? 7 : 14);
        b.cyl(0, 0, 0.3, 1.25, 1.5, 3, lod ? 7 : 14, false);
        b.use(MAT.STEEL, 31, id);
        for (const [x, z] of rect(1.8, 1.8)) b.box(x, z, 0.14, 0.14, G, 3.4, false);
      });
  });
  s.upto(0, () => {
    if (r.chance(0.7)) put(side * W * 0.2, -D * 0.2, 5, 9.5, () => digger(s), 0);
    for (let i = 0; i < 4; i++)
      put(side * (W / 2 - 4), -D / 2 + 17 + i * 1.5, 1.3, 1.3, () => {
        b.use(MAT.GLOSS, 45, id);
        b.box(0, 0, 1.15, 1.15, G, 2.35);
      });
    // stacks: reinforcement, forms, blocks, glass on its frames, pipes, a skip or two
    const kinds = W > 60 ? 26 : 15;
    for (let i = 0; i < kinds; i++) {
      const k = r.int(7),
        x = r.range(-0.46, 0.46) * W,
        z = r.range(-0.46, 0.3) * D,
        h = r.next();
      if (k === 0)
        put(x, z, 1.6, 12, () => {
          b.use(MAT.FLAT, RUST, id + i);
          for (const e of [-0.4, 0.4]) b.box(e, 0, 0.62, 11.5, G + 0.15, G + 0.45 + h * 0.4);
        });
      else if (k === 1)
        put(x, z, 3, 1.8, () => {
          b.use(MAT.WOOD, PLY, id + i);
          b.box(0, 0, 2.7, 1.4, G + 0.1, G + 0.6 + h);
        });
      else if (k === 2)
        put(x, z, 4.4, 1.6, () => {
          b.use(MAT.CONCRETE, r.pick([1, 2, 61]), id + i);
          for (let q = 0; q < 3; q++) b.box((q - 1) * 1.4, 0, 1.15, 1.15, G + 0.12, G + 1.15 + (q === 1 ? h : 0));
        });
      else if (k === 3)
        put(x, z, 4, 2.4, () => {
          // panes of the facade, leaning back to back
          b.use(MAT.GLASS, 23, id);
          for (const e of [-1, 1]) {
            const P = (u: number, v: number) => [u * 1.7 * -e, G + 0.3 + v * 2.6, e * (1 - v * 0.75)];
            b.quad(P(-1, 0), P(1, 0), P(1, 1), P(-1, 1));
          }
          b.use(MAT.STEEL, 28, id);
          for (const e of [-1.75, 1.75]) b.beam([e, G, -1.05], [e, G + 3.1, 0], 0.12);
          for (const e of [-1.75, 1.75]) b.beam([e, G, 1.05], [e, G + 3.1, 0], 0.12);
        });
      else if (k === 4)
        put(x, z, 2.6, 6.4, () => {
          b.use(MAT.METAL, r.pick([29, 31, 0]), id + i);
          for (const [u, v] of [
            [-0.8, 0.35],
            [0, 0.35],
            [0.8, 0.35],
            [-0.4, 0.95],
            [0.4, 0.95],
          ])
            b.beam([u, G + v, -3], [u, G + v, 3], 0.6);
        });
      else if (k === 5)
        put(x, z, 2.8, 6.4, () => {
          b.use(MAT.METAL, r.pick([27, 45, 26]), id + i);
          const o = rect(2.4, 5.8),
            u = rect(2.2, 5.4);
          b.prism(u, G, G + 1.5, 0, false, o);
          b.ao = 0.5;
          b.prism([...o].reverse(), G + 0.9, G + 1.5);
          b.ao = 1;
          b.use(MAT.CONCRETE, 61, id);
          fill(b, inset(o, 0.05), G + 1.0 + h * 0.3);
        });
      else
        put(x, z, 6.4, 2.8, () => {
          b.use(MAT.CONTAINER, r.pick([25, 0, 45, 24]), id + i);
          b.box(0, 0, 6.05, 2.44, G, G + 2.6);
        });
    }
  });
}

/** Top of the building: a form for the next floor on one half, steel and stores on the other, and the boom that brings the concrete. */
function top(s: Site, p: P2[], c: P2[], y: number, turn: number) {
  const { b, id } = s,
    q = bounds(inset(p, 1.6)),
    k = bounds(inset(c, -2.4)),
    r = s.dice(42),
    left = turn > 0;
  // tables of plywood on props, set up from one end
  const tx = 5.2,
    tz = 3.6;
  s.upto(1, () => {
    b.use(MAT.WOOD, PLY, id);
    for (let x = left ? q.x0 + tx / 2 : q.x1 - tx / 2, i = 0; i < 3; i++, x += left ? tx : -tx)
      for (let z = q.z0 + tz / 2; z < q.z1 - tz / 2 + 0.1; z += tz) {
        if (x + tx / 2 > k.x0 && x - tx / 2 < k.x1) continue;
        const far = [
          [x - tx / 2, z - tz / 2],
          [x + tx / 2, z + tz / 2],
          [x + tx / 2, z - tz / 2],
          [x - tx / 2, z + tz / 2],
        ];
        if (far.some(([u, v]) => front(p, u) > v || Math.abs(u) > Math.max(Math.abs(q.x0), q.x1) + 0.2)) continue;
        b.box(x, z, tx - 0.12, tz - 0.12, y + 3.45, y + 3.7, true, true);
        if (s.lod) continue;
        b.use(MAT.STEEL, 28, id);
        for (const [u, v] of far) b.box(u + (x - u) * 0.3, v + (z - v) * 0.3, 0.1, 0.1, y, y + 3.45, false);
        b.use(MAT.WOOD, PLY, id);
      }
  });
  s.upto(0, () => {
    const D = new Deck(inset(p, 1.8), y),
      mid = (k.x0 + k.x1) / 2;
    D.take(mid, (k.z0 + k.z1) / 2, k.x1 - k.x0, k.z1 - k.z0);
    D.take(left ? q.x0 + tx * 1.5 : q.x1 - tx * 1.5, (q.z0 + q.z1) / 2, tx * 3, q.z1 - q.z0);
    const free = left ? 1 : -1;
    for (let i = 0; i < 9; i++) {
      const x = mid + free * r.range(4, 18),
        z = r.range(q.z0, q.z1),
        what = i % 3,
        at = what === 0 ? D.put(x, z, 1.4, 6.4) : what === 1 ? D.put(x, z, 2.8, 1.6) : D.put(x, z, 1.5, 1.5);
      if (!at) continue;
      if (what === 0) {
        b.use(MAT.FLAT, RUST, id + i);
        b.box(at[0], at[1], 1.1, 6, y + 0.1, y + 0.5);
      } else if (what === 1) {
        b.use(MAT.WOOD, PLY, id + i);
        b.box(at[0], at[1], 2.5, 1.25, y + 0.1, y + 0.9);
      } else {
        b.use(MAT.GLOSS, r.pick([45, 28, 0]), id + i);
        b.box(at[0], at[1], 1.2, 1.2, y, y + (i === 2 ? 2.3 : 1.1));
      }
    }
    // the boom stands beside the core and reaches over the deck
    const x = free > 0 ? k.x1 + 0.4 : k.x0 - 0.4,
      z = (k.z0 + k.z1) / 2,
      a = r.range(-0.5, 0.5),
      P = (l: number, h: number) => [x + free * Math.cos(a) * l, y + h, z + Math.sin(a) * l];
    b.use(MAT.STEEL, 24, id);
    b.box(x, z, 0.8, 0.8, y, y + 11, false);
    b.beam(P(0, 11), P(4.5, 17), 0.42);
    b.use(MAT.STEEL, 0, id);
    b.beam(P(4.5, 17), P(10.5, 13), 0.36);
    b.beam(P(10.5, 13), P(13.6, 6.5), 0.28);
    b.use(MAT.STEEL, 30, id);
    b.beam(P(13.6, 6.5), P(13.6, 2.4), 0.18);
  });
}

/** Builds on a lot of W x D metres around the origin of the current frame, front at -z, with floors up to about H. */
export function works(s: Site, W: number, D: number, H: number) {
  const { b, id, lod } = s,
    r = s.dice(40),
    w = Math.min(W - 19, r.range(33, 41)),
    d = Math.min(D * 0.44, r.range(24, 30)),
    form = r.int(4),
    n = Math.max(6, Math.round(H / FH)),
    share = r.pick([0.2, 0.34, 0.5, 0.64]),
    rx = r.pick([RX.CLEAR, RX.AQUA, RX.GREY, RX.FIN]),
    metal = r.pick([51, 0, 54]),
    // the crane stands on one side, forms and hoist go by the other
    e = r.chance(0.5) ? 1 : -1,
    screen = r.pick([45, 0, 54, 25]),
    panels = r.pick([28, 24, 25, 28]),
    crane = r.pick([28, 0, 24, 28]),
    fence = r.pick([0, 25, 45, 60]),
    turn = r.next(),
    swing = r.range(-0.75, 0.75),
    lift = [r.next(), r.next()],
    clad = Math.max(3, Math.round(n * share)),
    y1 = n * FH,
    yc = clad * FH,
    z0 = D / 2 - d / 2 - 6.5,
    p = move(
      form === 0
        ? oval(w, d, s.seg(36), 2.7)
        : form === 1
          ? soften(rect(w, d), 6, lod ? 3 : 6)
          : form === 2
            ? soften(rect(w, d), 4.5, 1)
            : bow(w, d - 3, 3, 0, [12, 7, 5, 4][lod]),
      0,
      z0,
    ),
    c = rect(w * 0.36, d * 0.44, 0, z0),
    hx = -e * w * 0.3,
    lot = [e * (w / 2 + 4.2), z0 - d * 0.12];
  yard(
    s,
    W,
    D,
    p,
    [
      [lot[0], lot[1], 7, 7],
      [hx, front(p, hx) - 2.4, 6, 5.4],
    ],
    e * Math.min(10, W * 0.14),
    fence,
  );
  // ---- finished below: columns in front of a hall that is still boarded up, the facade above
  s.shaft(
    [
      { y: 2 * FH, p },
      { y: yc, p },
    ],
    { rx, col: metal, v0: 0 },
  );
  b.use(MAT.CONCRETE, 2, id);
  b.prism(inset(p, 3.4), 0, 2 * FH - T);
  s.block(p, 0, y1);
  const col = inset(p, 1.5),
    m = Math.round(
      col.reduce((l, a, i) => l + hyp(col[(i + 1) % col.length][0] - a[0], col[(i + 1) % col.length][1] - a[1]), 0) /
        7.6,
    ),
    posts = (y0: number, y2: number) => {
      for (let i = 0; i < m; i++) {
        const [x, z] = along(col, (i + 0.5) / m);
        b.box(x, z, 0.85, 0.85, y0, y2, false);
      }
    };
  s.upto(2, () => {
    b.use(MAT.CONCRETE, OLD, id);
    posts(0, 2 * FH);
  });
  // ---- bare above
  climbing(s, c, lod > 1 ? y1 : yc, y1 + 2 * FH, panels);
  s.q.solid(0, z0, w * 0.18 + 1, d * 0.22 + 1, y1, y1 + 2 * FH + 4);
  if (lod > 1) {
    s.shaft(
      [
        { y: yc, p },
        { y: y1, p },
      ],
      { rx: RX.RAW, col: FRESH, v0: 0 },
    );
    b.use(MAT.CONCRETE, FRESH, id);
    fill(b, p, y1);
  } else {
    b.use(MAT.SLAB, FRESH, id);
    b.ao = 0.6;
    ledge(b, p, inset(p, 3.4), 2 * FH - T, false);
    b.ao = 1;
    for (let i = clad; i <= n; i++)
      storey(s, p, i * FH, i > n - 3 || (i * 7 + id) % 5 === 0 ? 5 : 1, i === n, i > clad);
    b.use(MAT.CONCRETE, OLD, id);
    posts(yc, y1);
    top(s, p, c, y1, -e);
  }
  // ---- the facade goes up panel by panel around the building
  const P = inset(cut(p, 3), -0.06),
    N = P.length;
  s.upto(1, () => {
    b.use(MAT.FACADE, metal, id, rx);
    let u = 0;
    P.forEach((a, i) => {
      const g = P[(i + 1) % N],
        l = hyp(g[0] - a[0], g[1] - a[1]),
        q = (i / N + turn) % 1,
        up = Math.min(n - clad - 4, 3 - Math.floor(q * 4));
      if (up > 0)
        b.quad([g[0], yc, g[1]], [a[0], yc, a[1]], [a[0], yc + up * FH, a[1]], [g[0], yc + up * FH, g[1]], u, 0);
      u += Math.round(l / 1.5) * 1.5;
    });
  });
  // ---- screens around the topmost floors keep wind out and things in
  s.upto(3, () => {
    b.use(MAT.METAL, screen, id);
    const o = inset(cut(p, 4.4), -0.35),
      M = o.length;
    o.forEach((a, i) => {
      if ((i * 5 + id) % 7 === 0 || (hx < 0 ? a[0] < hx + 4 && a[0] > hx - 6 : a[0] > hx - 4 && a[0] < hx + 6)) return;
      plate(s, a, o[(i + 1) % M], y1 - 2 * FH - 0.6, y1 + 1.3, 0.1);
    });
  });
  s.upto(0, () => {
    // stores and work lights behind the edges
    for (let i = clad; i < n; i++)
      for (let k = 0; k < 4; k++) {
        const t = (i * 0.618 + k * 0.25 + turn) % 1,
          [x, z] = along(inset(p, 3), t),
          h = 0.7 + ((i * 13 + k * 5) % 7) * 0.2;
        if (k < 2) {
          b.use(MAT.FLAT, [0, PLY, 60, 11, 31][(i + k * 3) % 5], id + i);
          b.box(x, z, 2.2, 1.3, i * FH, i * FH + h);
        }
        const [lx, lz, nx, nz] = along(inset(p, 0.9), (t + 0.11) % 1),
          y = (i + 1) * FH - T - 0.35;
        b.use(MAT.LAMP, 60, id, 90);
        b.quad(
          [lx + nz * 0.35, y, lz - nx * 0.35],
          [lx - nz * 0.35, y, lz + nx * 0.35],
          [lx - nz * 0.35, y + 0.2, lz + nx * 0.35],
          [lx + nz * 0.35, y + 0.2, lz - nx * 0.35],
        );
      }
    // steel platforms where the crane sets things down
    for (let k = 0; k < Math.min(5, (n - clad) >> 1); k++) {
      const i = clad + 1 + ((k * 2 + (id & 1)) % Math.max(1, n - clad - 3)),
        [x, z, nx, nz] = along(p, (0.13 + k * 0.29 + turn) % 1);
      if (Math.abs(x - hx) < 6 || nx * nx + nz * nz < 0.5) continue;
      s.within(x + nx * 1.9, z + nz * 1.9, Math.atan2(nx, -nz), () => {
        const y = i * FH;
        b.use(MAT.STEEL, 28, id);
        b.box(0, 0, 3, 4.4, y - 0.1, y + 0.14, true, true);
        for (const q of [-1.45, 1.45]) b.box(q, 0, 0.08, 4.2, y + 0.14, y + 1.2);
        b.use(MAT.WOOD, PLY, id);
        b.box(0, 0.2, 1.4, 2, y + 0.14, y + 0.9);
      });
    }
  });
  hoist(s, p, hx, yc, y1, [Math.floor(lift[0] * n) * FH, Math.floor(lift[1] * n * 0.5) * FH]);
  // ---- cranes: one tied to the building, and in tall ones a second that climbs inside
  const mast = y1 + 25,
    a = (e > 0 ? Math.PI : 0) + swing;
  towerCrane(s, lot[0], lot[1], 0, mast, a, 47, crane, 0, y1 + 14);
  s.upto(0, () => {
    b.use(MAT.STEEL, crane, id);
    for (let y = 24; y < y1; y += 28)
      for (const k of [-3.4, 0, 3.4]) b.beam([lot[0], y, lot[1]], [e * (w / 2 - 1.2), y, lot[1] + k], 0.22);
  });
  if (n * FH > 84)
    towerCrane(
      s,
      -e * w * 0.26,
      z0 + d * 0.24,
      y1 - 3 * FH,
      y1 + 15,
      a + (e > 0 ? 2.2 : -2.2),
      34,
      crane === 0 ? 24 : 0,
      1.05,
      y1 + 20,
    );
}
