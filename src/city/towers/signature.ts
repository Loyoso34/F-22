/** The eight towers of which there is only one each: fixed points of the skyline, to be told apart from every side. */
import type { Build } from '../buildings';
import { MAT } from '../mesh';
import { NAME, board } from '../parts';
import { base, hall, porch } from './bases';
import { ENDS, beacons, cornice, crownHome, gable, homeRoof, storeys, strip } from './details';
import { Site, blades, hedge, plantRoom, screen, spire, tree } from './kit';
import { RX } from './recipes';
import * as roofs from './roofs';
import { basin, ledgeGarden, surface } from './roofs';
import { along, bounds, crescent, facets, fill, inset, ledge, move, oval, rect, size, soften, turn } from './shell';
import type { P2, Ring, SideLook } from './shell';

export type Signature = 'halcyon' | 'twins' | 'pyramid' | 'sail' | 'exo' | 'tiers' | 'deco' | 'blade';

/** Square around a tower that comes down to the ground: lawns with trees at its sides, water in front, palms along the street. */
function square(s: Site, W: number, D: number, foot: P2[]) {
  const { b, id } = s,
    r = s.dice(600),
    f = bounds(foot),
    y = 0.35;
  for (const k of [-1, 1]) {
    const room = W / 2 - (k > 0 ? f.x1 : -f.x0) - 4;
    if (room > 4)
      for (const e of [-1, 0, 1]) {
        const p = soften(rect(room, D * 0.26, k * (W / 2 - 2 - room / 2), e * D * 0.31), room * 0.45, s.lod ? 2 : 5);
        s.upto(1, () => {
          b.use(MAT.LAWN, 32, id);
          fill(b, p, y + 0.42);
          if (s.lod) return;
          b.use(MAT.CONCRETE, 0, id);
          b.prism(p, y - 0.1, y + 0.42);
        });
        for (const m of [-1, 1])
          tree(
            s,
            k * (W / 2 - 2 - room / 2),
            y + 0.3,
            e * D * 0.31 + m * D * 0.07,
            r.range(5.5, 8.5),
            7 * e + m + 3 * k,
          );
      }
    basin(s, k * W * 0.3, -D / 2 + 4.6, W * 0.24, 4.6, y, 1, 0.45, 56);
    for (let i = 0; i < 3; i++) s.palm(k * (6 + i * (W / 2 - 9) * 0.5), y, -D / 2 + 1.2, r.range(9, 11.5), i);
    hedge(s, k * W * 0.3, D / 2 - 2.4, W * 0.3, 1.6, y, 1.1);
  }
}

type Make = (s: Site, W: number, D: number) => void;

/** Four quarters of one tapering body wind upwards around a shaft of light and end one after the other, like the turns of a shell. */
const halcyon: Make = (s, W, D) => {
  const { b, id, lod } = s,
    H = 318,
    y0 = 14,
    a = 25,
    k = (y: number) => 1 - 0.3 * Math.pow(y / H, 1.8),
    Q = soften(
      [
        [0.9, 0.9],
        [a, 0.9],
        [a, a],
        [0.9, a],
      ],
      (i) => (i === 2 ? 15 : 0),
      lod > 1 ? 3 : 7,
    ),
    lobby = soften(rect(2 * a, 2 * a), 15, lod > 1 ? 3 : 7),
    shaft = oval(13, 13, s.seg(20)),
    programme = [roofs.garden, roofs.club, roofs.dining, roofs.plant];
  hall(s, lobby, y0, 3.2, 0, 51);
  s.block(lobby, 0, y0);
  porch(s, 0, -a - 3.4, 18, 9, 5.4, 0);
  square(s, W, D, lobby);
  // the light in the middle shows through the slits and rises above the roofs
  s.tube(shaft, y0, H + 22, RX.LANTERN, 51);
  for (let i = 0; i < 4; i++) {
    const p = turn(Q, (i * Math.PI) / 2),
      Y = storeys(y0, H * [0.73, 0.82, 0.91, 1][i], RX.SILVER),
      m = Math.max(3, Math.round(((Y - y0) / H) * [13, 13, 7, 4][lod])),
      rings: Ring[] = Array.from({ length: m + 1 }, (_, j) => {
        const y = y0 + ((Y - y0) * j) / m;
        return { y, p: size(p, k(y)) };
      }),
      T = rings[m].p,
      ys = T.map((_, j) => Y + 3 + (13 * Math.atan2(Q[j][1], Q[j][0])) / (Math.PI / 2));
    s.shaft(rings, { rx: RX.SILVER, col: 51, v0: y0, side: (j) => (j === 1 ? undefined : { rx: RX.CLEAR, col: 54 }) });
    s.block(rings[m >> 1].p, 0, Y + 6);
    screen(s, T, Y, Y + 8, RX.CLEAR, 51, 0.5, ys, y0);
    programme[i](s, inset(T, 0.7), Y, i);
    s.upto(2, () => {
      b.use(MAT.STEEL, 51, id);
      b.always(() => {
        for (const c of [1, p.length - 1])
          for (let j = 0; j < m; j++) {
            const A = rings[j].p[c],
              B = rings[j + 1].p[c];
            b.beam([A[0], rings[j].y, A[1]], [B[0], rings[j + 1].y, B[1]], 0.7);
          }
      });
    });
    beacons(s, T, Y + 14, Y);
  }
  s.upto(2, () => {
    b.use(MAT.STEEL, 51, id);
    b.cap(shaft, H + 22);
    for (const y of [H + 4, H + 13, H + 22]) b.prism(inset(shaft, -0.5), y - 0.6, y + 0.4, 0, true);
  });
  spire(s, 0, 0, H + 22, 54, 1.7);
};

/** A pair of curved slabs that shelter a court between them, joined high up by a garden with a pool. */
const twins: Make = (s) => {
  const { b, id } = s,
    y0 = base(s, { foot: rect(62, 50), home: true, build() {} }, { w: 72, d: 72 }, 2, 0, 0),
    Y = [storeys(y0, 211, RX.VERANDA), storeys(y0, 194, RX.VERANDA)];
  [-1, 1].forEach((k, i) => {
    const p = move(turn(crescent(50, 15, 46, s.seg(22)), (k * Math.PI) / 2), k * 19, 0);
    s.tube(p, y0, Y[i], RX.VERANDA, 0, { side: (j) => (j === 0 ? undefined : { rx: j === 2 ? RX.FLUSH : RX.ENDS }) });
    if (i) homeRoof(s, inset(p, 0.3), Y[i], 1);
    else crownHome(s, p, Y[i], 0, 0, 2.6);
    beacons(s, p, Y[i] + 6, Y[i]);
  });
  const deck = oval(35, 30, s.seg(36)),
    y = storeys(y0, 166, RX.VERANDA);
  s.shaft(
    [
      { y, p: inset(deck, 1.6) },
      { y: y + 7.6, p: inset(deck, 1.6) },
    ],
    { rx: RX.LOBBY, col: 48 },
  );
  s.block(deck, y - 1, y + 9);
  cornice(s, inset(deck, 0.6), y - 1.4, 1.4, 0.6, 0);
  cornice(s, inset(deck, 0.6), y + 7.6, 0.8, 0.6, 0, false);
  s.upto(3, () => {
    b.use(MAT.SLAB, 53, id, 2);
    b.ao = 0.6;
    fill(b, s.lod > 1 ? deck : inset(deck, 0.6), y - 1.4, false);
    b.ao = 1;
  });
  roofs.club(s, deck, y + 8.4, 3);
  for (const k of [-1, 1]) strip(s, [-11, y - 1.5, k * 13.2], [11, y - 1.5, k * 13.2]);
};

/** Bank of pale stone that narrows in terraces to a pyramid of glass, lit from within after dark. */
const pyramid: Make = (s, W, D) => {
  const { b, id } = s,
    n = 23,
    m = 11.5,
    e = 3,
    cross: P2[] = [
      [-n, -n],
      [-m, -n],
      [-m, -n - e],
      [m, -n - e],
      [m, -n],
      [n, -n],
      [n, -m],
      [n + e, -m],
      [n + e, m],
      [n, m],
      [n, n],
      [m, n],
      [m, n + e],
      [-m, n + e],
      [-m, n],
      [-n, n],
      [-n, m],
      [-n - e, m],
      [-n - e, -m],
      [-n, -m],
    ],
    k = [1, 0.84, 0.66],
    top = [150, 184, 206],
    y0 = 13;
  hall(s, cross, y0, 2.6, 49, 48);
  s.block(cross, 0, y0);
  porch(s, 0, -n - 7, 16, 8, 5.2, 50);
  square(s, W, D, cross);
  let y = y0;
  k.forEach((q, i) => {
    const p = size(cross, q),
      Y = storeys(y0, top[i], RX.PINSTRIPE);
    s.tube(p, y, Y, RX.PINSTRIPE, 49, { v0: y0 });
    cornice(s, p, Y, 0.8, 0.5, 50);
    if (i < 2) ledgeGarden(s, p, Y + 0.8, [bounds(size(cross, k[i + 1]))], i, false);
    else surface(s, p, Y + 0.8, roofs.PAVE.STONE, 60);
    y = Y;
  });
  const a = 13.4,
    y1 = y + 7,
    tip = y1 + 36,
    P = rect(2 * a, 2 * a);
  s.tube(P, y + 0.8, y1, RX.LOBBY, 48);
  blades(s, inset(P, -0.3), y + 0.8, y1, 2.6, 0.7, 48);
  facets(
    b,
    P.map((_, i) => [
      [P[(i + 1) % 4][0], y1, P[(i + 1) % 4][1]],
      [P[i][0], y1, P[i][1]],
      [0, tip, 0],
    ]),
    { rx: RX.LANTERN, col: 48, seed: id, v0: y1 },
  );
  s.upto(3, () => {
    b.use(MAT.STEEL, 48, id);
    b.always(() => {
      P.forEach((q, i) => {
        const c = P[(i + 1) % 4];
        b.beam([q[0], y1, q[1]], [0, tip, 0], 0.7);
        b.beam([q[0], y1, q[1]], [c[0], y1, c[1]], 0.9);
      });
    });
  });
  s.block(rect(16, 16), y, y1 + 18);
  spire(s, 0, 0, tip - 2, 22, 0.55, 48);
};

/** Glass in a skeleton of white concrete that opens like a flower at the foot and closes again under the roof. */
const exo: Make = (s, W, D) => {
  const { b, id, lod } = s,
    H = 216,
    y0 = 11,
    shape = (y: number) => 1 - 0.13 * Math.sin((y / H) * Math.PI) + 0.07 * Math.cos((y / H) * Math.PI * 2),
    p = soften(rect(41, 31), 7, lod > 1 ? 3 : 6),
    m = [12, 12, 7, 4][lod],
    Y = storeys(y0, H, RX.FLUSH),
    rings: Ring[] = Array.from({ length: m + 1 }, (_, i) => {
      const y = y0 + ((Y - y0) * i) / m;
      return { y, p: size(p, shape(y)) };
    });
  hall(s, size(p, shape(0) * 0.98), y0, 2.2, 0, 51);
  s.block(p, 0, y0);
  porch(s, 0, -20, 15, 8, 5, 0);
  square(s, W, D, size(p, 1.12));
  s.shaft(rings, { rx: RX.FLUSH, col: 0, v0: y0 });
  s.block(size(p, 0.94), y0, Y);
  const T = Y + 9,
    n = [26, 16, 10, 6][lod],
    path = (q: number, t: number): number[] => {
      // members run in pairs that part at the foot, meet a third of the way up, part again and meet under the crown
      const c = Math.floor(q / 2) / 5 + 0.1,
        f = (q & 1 ? 1 : -1) * (0.088 * Math.abs(Math.cos(t * Math.PI * 1.5)) ** 1.3 + 0.005),
        y = T * t,
        [x, z, nx, nz] = along(size(p, shape(Math.min(y, H))), c + f),
        o = 1.1 + 3.4 * Math.max(0, 1 - t * 9) ** 2;
      return [x + nx * o, y, z + nz * o];
    };
  s.upto(3, () => {
    b.use(MAT.CONCRETE, 0, id);
    b.always(() => {
      for (let q = 0; q < 10; q++)
        for (let i = 0; i < n; i++)
          b.beam(path(q, i / n), path(q, (i + 1) / n), 2.2 - (0.9 * i) / n, 1.8 - (0.6 * i) / n);
    });
  });
  const crown = inset(size(p, shape(H)), -1.1);
  s.upto(2, () => {
    b.use(MAT.CONCRETE, 0, id);
    b.prism(crown, T - 1.4, T, 0, true);
    b.prism(inset(crown, 1.5).reverse(), T - 1.4, T, 0, true);
    ledge(b, crown, inset(crown, 1.5), T);
  });
  const top = roofs.heli(s, inset(rings[m].p, 0.4), Y, 0);
  beacons(s, crown, Math.max(T, top), Y);
};

/** Three drums of glass stand on each other in steps, with bands of light under their roofs and gardens on them. */
const tiers: Make = (s) => {
  const y0 = base(s, { foot: rect(54, 54), home: false, build() {} }, { w: 68, d: 68 }, 1, 0, 0),
    R = [26, 20.8, 15.4],
    h = [84, 66, 48];
  let y = y0;
  R.forEach((q, i) => {
    const p = oval(2 * q, 2 * q, s.seg(48)),
      lit = storeys(y, y + h[i] - 9, RX.LEDGE),
      Y = lit + 8;
    s.tube(p, y, lit, RX.LEDGE, 0);
    s.tube(inset(p, 0.5), lit, Y, RX.LANTERN, 0);
    cornice(s, p, Y, 0.9, 0.9, 0);
    if (i < 2) ledgeGarden(s, inset(p, -0.8), Y + 0.96, [bounds(oval(2 * R[i + 1], 2 * R[i + 1], 8))], i);
    y = Y;
  });
  const top = roofs.club(s, oval(2 * R[2] + 1.6, 2 * R[2] + 1.6, s.seg(48)), y + 0.96, 0);
  spire(s, 0, 0, top - 0.5, 26, 0.6, 0);
  beacons(s, rect(24, 24), top, y);
};

/** Hotel under full sail: a bellied front of verandas, slender behind, held by white spars and a mast. */
const sail: Make = (s) => {
  const { b, id, lod } = s,
    y0 = base(s, { foot: rect(62, 26), home: true, build() {} }, { w: 70, d: 66 }, 3, 0, 6),
    H = 178,
    n = [14, 14, 8, 4][lod],
    at = (f: number): P2[] => {
      const L = 29 * Math.sqrt(1 - 0.93 * f * f),
        o: P2[] = [];
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        o.push([-L + 2 * L * t, 2 - 8 * Math.sin(t * Math.PI) * (1 - f * 0.45)]);
      }
      o.push([L, 14 - 4 * f], [-L, 14 - 4 * f]);
      return o;
    },
    m = [16, 16, 9, 5][lod],
    Y = storeys(y0, H, RX.VERANDA),
    rings: Ring[] = Array.from({ length: m + 1 }, (_, i) => {
      const f = Math.sin(((i / m) * Math.PI) / 2);
      return { y: y0 + (Y - y0) * f, p: at(f) };
    });
  s.shaft(rings, {
    rx: RX.VERANDA,
    col: 0,
    v0: y0,
    side: (j) => (j === 0 ? undefined : { rx: j === 2 ? RX.FLUSH : RX.WALL }),
  });
  for (let i = 0; i < 4; i++)
    s.block(at((i + 0.5) / 4), i ? y0 + ((Y - y0) * i) / 4 : 0, y0 + ((Y - y0) * (i + 1)) / 4);
  s.upto(3, () => {
    b.use(MAT.CONCRETE, 0, id);
    b.always(() => {
      for (const c of [n, 0, n + 1, n + 2])
        for (let i = 0; i < m; i++) {
          const A = rings[i],
            B = rings[i + 1];
          b.beam([A.p[c][0], A.y, A.p[c][1]], [B.p[c][0], B.y, B.p[c][1]], c === n || !c ? 1.5 : 1);
        }
    });
  });
  // mast behind the slab, tied to it by struts
  const z = 19.5;
  s.upto(3, () => {
    b.use(MAT.STEEL, 0, id);
    b.cyl(0, z, 1.5, 1.2, y0, Y, lod > 1 ? 6 : 12, false);
    b.cyl(0, z, 1.2, 0.2, Y, Y + 40, lod > 1 ? 5 : 10, false);
  });
  s.upto(1, () => {
    b.use(MAT.STEEL, 0, id);
    b.whole(() => {
      for (let i = 1; i < 8; i++) {
        const f = i / 8,
          y = y0 + (Y - y0) * f,
          q = at(f)[n + 1];
        for (const k of [-1, 1]) b.beam([0, y - 5, z], [k * q[0] * 0.8, y, q[1]], 0.5);
      }
    });
  });
  s.q.light(0, Y + 41, z, 'beacon', 2000);
  // restaurant that hangs out over the garden
  const g = move(oval(26, 13, s.seg(28)), 0, 15.5),
    yr = storeys(y0, y0 + (Y - y0) * 0.72, RX.VERANDA);
  s.shaft(
    [
      { y: yr, p: g },
      { y: yr + 5.4, p: g },
    ],
    { rx: RX.LOBBY, col: 0 },
  );
  cornice(s, g, yr - 1, 1, 0.7, 0);
  cornice(s, g, yr + 5.4, 0.6, 0.9, 0);
  s.upto(2, () => {
    b.use(MAT.CONCRETE, 0, id);
    fill(b, g, yr - 1, false);
    b.use(MAT.FLAT, 60, id, 1);
    fill(b, g, yr + 6);
  });
  const T = rings[m].p;
  surface(s, T, Y, roofs.PAVE.STONE, 60);
  plantRoom(s, 0, 5, 8, 6, Y, 3.2, 60);
};

/** Limestone from the twenties: setbacks, corner piers with urns, and a round temple with a copper dome. */
const deco: Make = (s, W, D) => {
  const { b, id } = s;
  let y = 0;
  const T: [number, number, number, number][] = [
    [48, 44, 26, RX.STONE],
    [33, 30, 50, RX.STONE],
    [24, 22, 30, RX.STONE],
    [16.5, 15.5, 14, RX.TALLGRID],
  ];
  T.forEach(([w, d, h, rx], i) => {
    const p = soften(rect(w, d), i ? 1.6 : 2.2, 1),
      Y = i ? storeys(y, y + h, rx) : 27.3;
    if (!i) {
      // tall arcade on the ground
      hall(s, p, 7.8, 1.4, 50, 48);
      s.block(p, 0, 7.8);
      s.tube(p, 7.8, Y, rx, 50);
      porch(s, 0, -d / 2 - 2.4, 13, 6, 5, 50);
    } else s.tube(p, y, Y, rx, 50);
    cornice(s, p, Y, 1, 0.8, 50);
    s.upto(3, () => {
      b.use(MAT.FACADE, 50, id, RX.CLAD);
      b.always(() => {
        for (const [X, Z] of rect(w - 1.6, d - 1.6)) b.box(X, Z, 2.8, 2.8, y, Y + 4.4);
      });
    });
    s.upto(0, () => {
      b.use(MAT.CONCRETE, 49, id);
      for (const [X, Z] of rect(w - 1.6, d - 1.6)) {
        b.cyl(X, Z, 0.55, 1, Y + 4.4, Y + 5.6, 8, false);
        b.cyl(X, Z, 1, 0.12, Y + 5.6, Y + 7, 8, false);
      }
    });
    const next = T[i + 1];
    if (next) ledgeGarden(s, p, Y + 1, [bounds(rect(next[0], next[1]))], i, false);
    else surface(s, p, Y + 1, roofs.PAVE.STONE, 60);
    y = Y;
  });
  square(s, W, D, rect(48, 44));
  y += 1;
  const n = s.seg(24),
    ring = (r: number) => oval(2 * r, 2 * r, n);
  s.tube(ring(4), y, y + 9, RX.LANTERN, 48);
  s.upto(3, () => {
    b.use(MAT.CONCRETE, 50, id);
    b.always(() => {
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        b.cyl(Math.cos(a) * 5.4, Math.sin(a) * 5.4, 0.5, 0.45, y, y + 9, s.lod > 1 ? 4 : 8, false);
      }
    });
    b.prism(ring(6.4), y + 9, y + 10.4, 0, true);
    b.cap(ring(6.4), y + 10.4);
    b.use(MAT.METAL, 46, id);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 0.5,
        c = ((i + 1) / 4) * Math.PI * 0.5;
      b.prism(
        ring(5.6 * Math.cos(a)),
        y + 10.4 + 6.4 * Math.sin(a),
        y + 10.4 + 6.4 * Math.sin(c),
        0,
        true,
        ring(Math.max(0.3, 5.6 * Math.cos(c))),
      );
    }
  });
  spire(s, 0, 0, y + 16.6, 12, 0.4, 48);
};

/** Two thin slabs with a gap of light between them, crossed by gardens, under one long deck. */
const blade: Make = (s) => {
  const { b, id } = s,
    y0 = base(s, { foot: rect(64, 22), home: true, build() {} }, { w: 70, d: 60 }, 1, 0, 5),
    z = 5,
    A = rect(25, 15, -18, z - 2),
    B = rect(25, 17, 18, z + 1),
    YA = storeys(y0, 196, RX.VERANDA),
    YB = storeys(y0, 164, RX.SILVER);
  const wall = (_: number, nx: number): SideLook | undefined =>
    Math.abs(nx) > 0.9 ? { rx: nx > 0 ? RX.SPINE : RX.WALL, col: 0 } : undefined;
  s.tube(A, y0, YA, RX.VERANDA, 0, { side: wall });
  gable(s, rect(1.2, 18, -31, z - 2), -1, 0, y0, YA, YA + 11, 0, ENDS[1]);
  gable(s, rect(1.2, 18, -5.2, z - 2), 1, 0, y0, YA, YA + 11, 0, RX.WALL);
  s.tube(B, y0, YB, RX.SILVER, 31);
  homeRoof(s, inset(A, 0.3), YA, 0);
  s.upto(2, () => {
    b.use(MAT.CONCRETE, 0, id);
    for (const k of [-1, 1]) b.box(-18, z - 2 + k * 8.3, 26, 0.9, YA + 10, YA + 11, true, true);
  });
  for (const x of [-31.6, -4.6]) for (const k of [-1, 1]) strip(s, [x, y0, z - 2 + k * 9], [x, YA + 11, z - 2 + k * 9]);
  // the deck reaches from the taller slab over the lower one and beyond it
  const deck = rect(40, 23, 15.6, z + 1);
  s.upto(3, () => {
    b.use(MAT.CONCRETE, 0, id);
    b.prism(deck, YB + 0.6, YB + 2.6);
    b.use(MAT.SLAB, 53, id, 2);
    b.ao = 0.6;
    fill(b, deck, YB + 0.6, false);
    b.ao = 1;
  });
  roofs.club(s, deck, YB + 2.6, 2);
  beacons(s, deck, YB + 6, YB);
  beacons(s, A, YA + 11, YA);
  [0.24, 0.5, 0.76].forEach((t, i) => {
    const y = y0 + Math.round(((YB - y0) * t) / 4) * 4,
      g = rect(11, 13, -0.2, z);
    s.upto(3, () => {
      b.use(MAT.CONCRETE, 0, id);
      b.box(-0.2, z, 11, 13, y - 1, y, false, true);
    });
    s.q.solid(-0.2, z, 5.5, 6.5, y - 1, y + 5);
    ledgeGarden(s, g, y, [], 5 + i);
    strip(s, [-5, y - 1.1, z - 6.4], [5, y - 1.1, z - 6.4]);
  });
};

const ALL: Record<Signature, Make> = { halcyon, twins, pyramid, sail, exo, tiers, deco, blade };
/** Builds one of them around the origin, on a paved square of W x D metres. */
export function signature(q: Build, kind: Signature, seed: number, W: number, D: number): void {
  const s = new Site(q, seed);
  ALL[kind](s, W, D);
  if (kind === 'tiers' || kind === 'blade')
    s.upto(2, () => {
      // the name over the entrance
      board(
        q.b,
        0,
        -D / 2 + (kind === 'tiers' ? 1.4 : 1.4),
        0,
        -1,
        8.4,
        16,
        2.4,
        NAME.OFFICES + (seed % NAME.OFFICE_N),
        0,
        0,
        s.lod < 2,
      );
    });
}
export const isSignature = (k: string): k is Signature => k in ALL;
