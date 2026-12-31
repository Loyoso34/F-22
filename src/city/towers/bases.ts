/** What the towers stand on: lobbies, forecourts, shops and garages with a garden on top. */
import { clamp } from '../../core/math';
import { smallCar } from '../houses';
import { MAT } from '../mesh';
import { hedge, tree } from './kit';
import type { Site } from './kit';
import type { Room, Tower } from './families';
import { RX } from './recipes';
import { basin, ledgeGarden, resort } from './roofs';
import { along, area, bounds, fill, inset, ledge, rect, soften } from './shell';
import type { P2 } from './shell';

/** Glass hall set back behind columns that carry what is above. */
export function hall(s: Site, p: P2[], h: number, back: number, col: number, metal: number) {
  const { b, id } = s,
    q = inset(p, back);
  s.upto(3, () => {
    b.use(MAT.FACADE, metal, id, RX.LOBBY);
    b.prism(q, -0.6, h, 0.2);
  });
  s.upto(2, () => {
    b.use(MAT.SLAB, 53, id, 1);
    b.ao = 0.6;
    fill(b, p, h, false);
    b.ao = 1;
    // seen where the body above is smaller than its foot
    b.use(MAT.FLAT, col, id, 1);
    fill(b, p, h);
  });
  s.upto(0, () => {
    b.use(MAT.CONCRETE, col, id);
    const c = inset(p, 0.8),
      o = bounds(p),
      n = clamp(Math.round((o.x1 - o.x0 + o.z1 - o.z0) / 4.6), 6, 34);
    b.always(() => {
      for (let i = 0; i < n; i++) {
        const [x, z] = along(c, (i + 0.5) / n);
        b.prism(rect(1.1, 1.1, x, z), -0.6, h);
      }
    });
  });
}
/** Wide thin roof over the drive in front of the door, with a car or two under it. */
export function porch(s: Site, x: number, z: number, w: number, d: number, h: number, col: number) {
  const { b, id } = s,
    r = s.dice(520);
  s.upto(1, () => {
    b.use(MAT.CONCRETE, col, id);
    b.box(x, z, w, d, h, h + 0.5);
    b.use(MAT.SLAB, 53, id, 2);
    b.ao = 0.7;
    fill(b, rect(w, d, x, z), h, false);
    b.ao = 1;
  });
  s.upto(0, () => {
    b.use(MAT.CONCRETE, col, id);
    for (const k of [-1, 1]) b.box(x + k * (w / 2 - 1.4), z - d / 2 + 1.6, 0.7, 2.2, 0, h, false);
    b.use(MAT.NEON, 60, id, 26);
    b.box(x, z - d / 2 - 0.03, w - 1, 0.06, h + 0.16, h + 0.32, false);
    const n = 1 + r.int(2);
    for (let i = 0; i < n; i++) b.whole(() => smallCar(b, x + (i - 1) * 5.4 + 1, z - d * 0.12, i % 2 === 0, id + i));
  });
}
/** Way into a garage: a dark mouth with a frame and a ramp. */
function mouth(s: Site, x: number, z: number, f: number) {
  const { b, id } = s;
  s.upto(1, () => {
    b.use(MAT.STEEL, 30, id);
    b.quad([x - f * -3.2, 0, z], [x + f * -3.2, 0, z], [x + f * -3.2, 3.6, z], [x - f * -3.2, 3.6, z]);
  });
  s.upto(0, () => {
    b.use(MAT.CONCRETE, 0, id);
    for (const k of [-1, 1]) b.box(x + k * 3.5, z + f * 0.25, 0.6, 0.9, -0.2, 4.2);
    b.box(x, z + f * 0.25, 7.6, 0.9, 3.6, 4.2);
    b.use(MAT.NEON, 25, id, 30);
    b.box(x, z + f * 0.72, 2.2, 0.06, 3.7, 4.1, false);
    b.use(MAT.SLAB, 40, id);
    b.flat(x - 3.1, z + Math.min(0, f * 5), x + 3.1, z + Math.max(0, f * 5), 0.12);
  });
}

/** Furnishes the lot and returns the height the tower rises from. `ox`, `oz`: where its middle will stand. */
export function base(s: Site, t: Tower, o: Room, kind: number, ox: number, oz: number): number {
  const { b, id } = s,
    r = s.dice(500),
    { w: W, d: D } = o,
    foot = t.foot.map(([x, z]) => [x + ox, z + oz]),
    f = bounds(foot),
    white = r.pick([0, 0, 60, 50, 1]);
  if (kind === 0) {
    // the tower itself comes down to a forecourt
    const h = r.range(7.5, 10.5);
    hall(s, foot, h, 2.6, white, r.pick([51, 48, 54]));
    s.block(foot, 0, h);
    const wide = clamp((f.x1 - f.x0) * 0.5, 10, 18);
    if (f.z0 + D / 2 > 9) porch(s, (f.x0 + f.x1) / 2, f.z0 - 2.4, wide, 8.5, 4.9, white);
    if (s.lod > 1) return h;
    const court = (x: number, z: number, w: number, d: number, k: number) => {
      if (w < 7 || d < 7) return;
      const c = r.int(3);
      if (c === 0) basin(s, x, z, w * 0.62, d * 0.5, 0.1, r.int(4), 0.45, 56);
      else
        s.upto(1, () => {
          b.use(MAT.LAWN, 32, id);
          const g = soften(rect(w * 0.7, d * 0.62, x, z), Math.min(w, d) * 0.2, 3);
          fill(b, g, 0.4);
          if (s.lod) return;
          b.use(MAT.CONCRETE, white, id);
          b.prism(g, -0.2, 0.4);
        });
      for (let i = 0; i < 4; i++)
        if (c) tree(s, x + w * 0.24 * (i & 1 ? 1 : -1), 0.3, z + d * 0.2 * (i > 1 ? 1 : -1), r.range(5, 8), k * 4 + i);
        else hedge(s, x + (i & 1 ? 1 : -1) * w * 0.4, z + (i > 1 ? 1 : -1) * d * 0.28, 1.3, 5, 0, 1.2);
    };
    // the largest strips beside it
    court((-W / 2 + f.x0) / 2, (f.z0 + f.z1) / 2, f.x0 + W / 2 - 2, (f.z1 - f.z0) * 0.8, 1);
    court((W / 2 + f.x1) / 2, (f.z0 + f.z1) / 2, W / 2 - f.x1 - 2, (f.z1 - f.z0) * 0.8, 2);
    court(0, (D / 2 + f.z1) / 2, W * 0.6, D / 2 - f.z1 - 2, 3);
    for (let i = 0; i < 6; i++) s.palm((i / 5 - 0.5) * (W - 8), 0, -D / 2 + 3.4, r.range(8, 11), 40 + i);
    return h;
  }
  const c = r.int(3),
    p =
      c === 0
        ? rect(W, D)
        : c === 1
          ? soften(rect(W, D), r.range(4, 9), s.lod > 1 ? 2 : 5)
          : soften(rect(W, D), r.range(4, 8), 1);
  if (kind === 1) {
    // garage behind screens on top of shops and lobby
    const g = 6.2,
      n = 3 + r.int(5),
      y = g + n * 3.1,
      [rx, col] = r.pick([
        [RX.SCREEN, 60],
        [RX.SCREEN, 48],
        [RX.GREEN, 33],
        [RX.LOUVRE, 60],
        [RX.SCREEN, 0],
        [RX.PINSTRIPE, 0],
        [RX.SCREEN, 51],
      ]),
      alt = r.pick([RX.GREEN, RX.CLAD, RX.WALL]);
    hall(s, p, g, 1.6, white, r.pick([51, 54, 48]));
    s.shaft(
      [
        { y: g, p },
        { y, p },
      ],
      {
        rx,
        col,
        side: (_, nx) => (c !== 1 && Math.abs(nx) > 0.7 ? { rx: alt, col: alt === RX.GREEN ? 33 : white } : undefined),
      },
    );
    s.block(p, 0, y + 1);
    s.upto(1, () => {
      b.use(MAT.CONCRETE, white, id);
      b.prism(inset(p, -0.35), y - 0.9, y + 0.05, 0, c === 1);
    });
    s.upto(2, () => {
      // stairs and lifts of the garage stand out as a pale tower
      b.use(MAT.FACADE, white, id, RX.WALL);
      b.box((r.chance(0.5) ? 1 : -1) * (W / 2 - 12), -D / 2 + 1, 6.5, 3.2, 0, y + 2.6);
    });
    mouth(s, W * 0.24, -D / 2 - 0.12, -1);
    porch(s, -W * 0.12, -D / 2 - 0.6, 14, 6.5, 4.7, white);
    resort(s, p, y, [f], 0);
    return y;
  }
  if (kind === 2) {
    // two tall storeys of glass under a floating roof
    const y = 13;
    s.shaft(
      [
        { y: -0.6, p: inset(p, 2.4) },
        { y, p: inset(p, 2.4) },
      ],
      { rx: RX.HALL, col: white },
    );
    s.upto(3, () => {
      b.use(MAT.CONCRETE, white, id);
      b.prism(p, y - 0.9, y, 0, c === 1);
    });
    s.upto(2, () => {
      b.use(MAT.SLAB, 53, id, 1);
      b.ao = 0.65;
      fill(b, p, y - 0.9, false);
      b.ao = 1;
    });
    s.upto(0, () => {
      b.use(MAT.CONCRETE, white, id);
      const n = Math.round((W + D) / 5);
      for (let i = 0; i < n; i++) {
        const [x, z] = along(inset(p, 0.9), (i + 0.5) / n);
        b.prism(rect(0.55, 0.55, x, z), 0, y - 0.9);
      }
    });
    s.block(p, 0, y + 1);
    porch(s, 0, -D / 2 - 0.6, 16, 6, 5.2, white);
    resort(s, p, y, [f], 0);
    return y;
  }
  // terraces that step back from the street, planted along their edges
  const n = 3,
    h = 5.4;
  let y = 0,
    q = p;
  for (let i = 0; i < n; i++) {
    const k = inset(p, i * 4.2);
    if (
      area(k) < area(foot) * 1.15 ||
      bounds(k).x0 > f.x0 - 1 ||
      bounds(k).x1 < f.x1 + 1 ||
      bounds(k).z0 > f.z0 - 1 ||
      bounds(k).z1 < f.z1 + 1
    )
      break;
    if (i) ledgeGarden(s, q, y, [bounds(k)], 30 + i, false);
    s.shaft(
      [
        { y: y - (i ? 0 : 0.6), p: k },
        { y: y + h, p: k },
      ],
      { rx: i ? RX.TALLPANE : RX.LOBBY, col: white, v0: y },
    );
    s.upto(1, () => {
      const o = inset(k, -0.8);
      b.use(MAT.CONCRETE, white, id);
      // a little lower than the terrace behind it
      b.prism(o, y + h - 0.7, y + h - 0.05, 0, c === 1);
      ledge(b, o, k, y + h - 0.05);
      b.use(MAT.SLAB, white, id, 1);
      ledge(b, o, k, y + h - 0.7, false);
    });
    s.block(k, 0, y + h);
    y += h;
    q = k;
  }
  porch(s, 0, -D / 2 - 0.6, 15, 6, 4.6, white);
  resort(s, q, y, [f], 0);
  return y;
}
/** Lot without a building: paving, lawns, water and trees. */
export function park(s: Site, W: number, D: number) {
  const { b, id } = s,
    r = s.dice(560),
    water = r.chance(0.5);
  if (s.lod > 2) return;
  const lawn = (x: number, z: number, w: number, d: number, k: number) =>
    s.upto(2, () => {
      const p = soften(rect(w, d, x, z), Math.min(w, d) * k, s.lod ? 3 : 6);
      b.use(MAT.LAWN, 32, id);
      fill(b, p, 0.42);
      if (s.lod) return;
      b.use(MAT.CONCRETE, 1, id);
      b.prism(p, -0.2, 0.42);
    });
  const k = r.range(0.1, 0.45);
  for (const [x, z] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ]) {
    lawn(x * W * 0.26, z * D * 0.26, W * 0.38, D * 0.36, k);
    for (let i = 0; i < 5; i++)
      tree(
        s,
        x * W * 0.26 + W * 0.3 * (r.next() - 0.5),
        0.3,
        z * D * 0.26 + D * 0.28 * (r.next() - 0.5),
        r.range(6, 10.5),
        i + (x + 2 * z) * 7,
      );
  }
  if (water) basin(s, 0, 0, 12, 12, 0.05, 2, 0.5, 56);
  else {
    s.upto(1, () => {
      // a sculpture of bent steel in the middle
      b.use(MAT.GLOSS, r.pick([51, 0, 24, 48]), id);
      const P = (t: number) => [4 * Math.cos(t * 5), 0.4 + 9 * Math.sin(t * Math.PI), 4 * Math.sin(t * 5) * (0.4 + t)];
      b.whole(() => {
        for (let i = 0; i < 12; i++) b.beam(P(i / 12), P((i + 1) / 12), 0.9);
      });
      b.use(MAT.CONCRETE, 1, id);
      b.cyl(0, 0, 6, 6, 0, 0.4, 16);
    });
  }
  for (let i = 0; i < 8; i++) s.palm(((i % 4) / 3 - 0.5) * W * 0.9, 0, (i < 4 ? -1 : 1) * D * 0.47, r.range(8, 11), i);
}
