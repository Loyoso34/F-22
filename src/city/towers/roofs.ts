/** Roofs of the towers, each composed on the space there is: nothing stands in anything else, and no two come out alike. */
import { clamp } from '../../core/math';
import type { Dice } from '../houses';
import { MAT } from '../mesh';
import type { Site } from './kit';
import {
  Deck,
  antennas,
  barrier,
  bed,
  cabana,
  court,
  crane,
  hedge,
  helipad,
  loungers,
  machines,
  parapet,
  parasol,
  pavilion,
  pergola,
  plantRoom,
  pool,
  solar,
  track,
  tree,
} from './kit';
import { RX } from './recipes';
import { area, bounds, fill, inset, ledge, oval, rect, soften } from './shell';
import type { Box2, P2 } from './shell';

/** What a terrace is paved with: MAT.FLAT in its variants, or boards. */
export const PAVE = {
  MEMBRANE: 0,
  STONE: 1,
  GRAVEL: 2,
  SEDUM: 3,
  WOOD: 4,
} as const;
export function surface(s: Site, p: P2[], y: number, kind: number, col: number) {
  const { b, id } = s;
  s.upto(3, () => {
    if (kind === PAVE.WOOD) b.use(MAT.WOOD, 53, id);
    else b.use(MAT.FLAT, col, id, kind || 4);
    fill(b, p, y);
  });
}
const mid = (o: Box2) => [(o.x0 + o.x1) / 2, (o.z0 + o.z1) / 2],
  shift = (p: P2[], x: number, z: number): P2[] => p.map((q) => [q[0] + x, q[1] + z]);
/** Pool of one shape or another inside w x d. */
export function basin(s: Site, x: number, z: number, w: number, d: number, y: number, kind: number, h = 0.5, col = 45) {
  const p =
    kind === 0
      ? rect(w, d)
      : kind === 1
        ? soften(rect(w, d), Math.min(w, d) * 0.48, s.lod ? 3 : 6)
        : kind === 2
          ? oval(w, d, s.seg(24), 3)
          : // freely curved, like a pebble
            Array.from({ length: s.seg(24) }, (_, i, n = s.seg(24)) => {
              const a = (i / n) * Math.PI * 2,
                q = 0.86 + 0.14 * Math.cos(2 * a + 0.7) - 0.1 * Math.cos(3 * a);
              return [Math.cos(a) * w * 0.5 * Math.min(1, q), Math.sin(a) * d * 0.5 * Math.min(1, q)];
            });
  pool(s, shift(p, x, z), y, h, col);
}

type Roof = (s: Site, p: P2[], y: number, salt: number) => number;
/** A row of small things, each with dice of its own: where one finds no room in one level of detail, the others stay as they are. */
const each = (s: Site, n: number, salt: number, make: (i: number, t: Dice) => void) => {
  for (let i = 0; i < n; i++) make(i, s.dice(9000 + salt * 32 + i));
};

/** Machine roof of an office tower: screened yards on both sides of the lift room, crane on its rails around them. */
export const plant: Roof = (s, p, y, salt) => {
  const { b, id } = s,
    r = s.dice(100 + salt),
    D = new Deck(inset(p, 3.4), y),
    [cx, cz] = mid(D.box),
    long = D.w >= D.d,
    L = long ? D.w : D.d,
    W = long ? D.d : D.w,
    at = (a: number, c: number) => (long ? [cx + a, cz + c] : [cx + c, cz + a]);
  surface(s, p, y, r.pick([0, 0, 2, 0]), r.pick([43, 1, 42, 60]));
  parapet(s, p, y, 1.25, 1);
  track(s, p, y);
  const off = r.range(-0.14, 0.14) * L,
    cw = clamp(L * r.range(0.22, 0.32), 5, 15),
    cd = clamp(W * r.range(0.62, 0.8), 5, 17),
    h = r.range(5, 7.5),
    tone = r.pick([29, 61, 31, 54, 2]),
    [x, z] = at(off, 0);
  let top = y + 1.2;
  if (D.free(x, z, long ? cw : cd, long ? cd : cw, 0)) {
    D.take(x, z, long ? cw : cd, long ? cd : cw);
    top = plantRoom(s, x, z, long ? cw : cd, long ? cd : cw, y, h, tone);
    antennas(s, x, z + (long ? cd * 0.2 : 0), top - 0.4, salt);
  }
  for (const e of [-1, 1]) {
    const a0 = off + (e * cw) / 2 + e * 1.2,
      a1 = (e * L) / 2;
    let len = Math.abs(a1 - a0),
      dep = W;
    // the yard shrinks until it fits a rounded roof
    let q: P2 | null = null;
    while (len > 4.5 && dep > 4 && !q) {
      const [X, Z] = at(a0 + (e * len) / 2, 0);
      if (D.free(X, Z, long ? len : dep, long ? dep : len, 0)) q = [X, Z];
      else {
        len *= 0.92;
        dep *= 0.93;
      }
    }
    if (!q) continue;
    const w = long ? len : dep,
      d = long ? dep : len,
      hs = r.range(3.2, 4.4),
      o = rect(w, d, q[0], q[1]);
    D.take(q[0], q[1], w, d);
    s.upto(2, () => {
      b.use(MAT.FACADE, tone, id, RX.LOUVRE);
      b.prism(o, y, y + hs);
      if (s.lod > 1) {
        b.use(MAT.FLAT, 3, id);
        fill(b, o, y + hs - 0.8);
        return;
      }
      b.ao = 0.55;
      b.prism(inset(o, 0.2).reverse(), y, y + hs);
      b.ao = 1;
      b.use(MAT.STEEL, tone, id);
      ledge(b, o, inset(o, 0.2), y + hs);
    });
    machines(s, q[0], q[1], w - 0.8, d - 0.8, y, salt * 4 + e + 1);
  }
  const o = bounds(inset(p, 2.4));
  crane(s, r.chance(0.5) ? o.x0 + 1.4 : o.x1 - 1.4, r.chance(0.5) ? o.z0 + 1.4 : o.z1 - 1.4, y, r.range(0, 6.28), 9);
  return top;
};

/** Landing pad over a lift room, machines beside it. */
export const heli: Roof = (s, p, y, salt) => {
  const D = new Deck(inset(p, 1.6), y),
    [cx, cz] = mid(D.box),
    r = s.dice(130 + salt);
  if (Math.min(D.w, D.d) < 24) return plant(s, p, y, salt);
  surface(s, p, y, 0, r.pick([1, 43, 2]));
  parapet(s, p, y, 1.25, 1);
  const long = D.w >= D.d,
    e = r.chance(0.5) ? 1 : -1,
    off = Math.max(0, (long ? D.w : D.d) / 2 - 13.5) * e,
    x = cx + (long ? off : 0),
    z = cz + (long ? 0 : off),
    h = r.range(3.6, 5.2);
  D.take(x, z, 11, 11);
  plantRoom(s, x, z, 10, 10, y, h, r.pick([29, 54, 61]));
  helipad(s, x, z, y, h + 1.6);
  const rest = (long ? D.w : D.d) - 30;
  if (rest > 5) {
    const X = cx - (long ? (e * (D.w - rest)) / 2 : 0),
      Z = cz - (long ? 0 : (e * (D.d - rest)) / 2);
    machines(s, X, Z, long ? rest : D.w * 0.7, long ? D.d * 0.7 : rest, y, salt * 4 + 40);
  }
  for (const k of [-1, 1]) {
    const q = D.put(cx + k * D.w * 0.45, cz + D.d * 0.45, 3.4, 2.6, 0.4, 4);
    if (q) plantRoom(s, q[0], q[1], 3.2, 2.4, y, 2.6, 1);
  }
  return y + h + 1.6;
};

/** Lift and stairs of a roof terrace, with the tanks above them. */
function core(s: Site, D: Deck, x: number, z: number, y: number, salt: number, rx: number = RX.LOUVRE, col = 60) {
  const r = s.dice(160 + salt),
    long = D.w >= D.d,
    a = clamp((long ? D.w : D.d) * 0.24, 5, 10),
    c = clamp((long ? D.d : D.w) * 0.42, 4, 9),
    w = long ? a : c,
    d = long ? c : a,
    q = D.put(x, z, w, d, 0.4, 7);
  return q ? plantRoom(s, q[0], q[1], w, d, y, r.range(4, 5.6), col, rx) : y + 2;
}
/** Terrace with an infinity pool along the edge, a bar, cabanas and planting. */
export const club: Roof = (s, p, y, salt) => {
  const r = s.dice(200 + salt),
    D = new Deck(inset(p, 0.8), y),
    [cx, cz] = mid(D.box),
    long = D.w >= D.d,
    L = long ? D.w : D.d,
    W = long ? D.d : D.w,
    e = r.chance(0.5) ? 1 : -1,
    side = r.chance(0.5) ? 1 : -1,
    at = (a: number, c: number) => (long ? [cx + a, cz + c] : [cx + c, cz + a]),
    put = (a: number, c: number, l: number, w: number, m = 0.6, far = 8) => {
      const [X, Z] = at(a, c);
      return D.put(X, Z, long ? l : w, long ? w : l, m, far);
    };
  surface(s, p, y, r.pick([PAVE.WOOD, PAVE.STONE, PAVE.STONE]), r.pick([60, 50, 0, 1]));
  parapet(s, p, y, 0.6, 0);
  barrier(s, inset(p, 0.3), y, 1.9);
  const top = core(
      s,
      D,
      ...(at(e * L * 0.3, 0) as [number, number]),
      y,
      salt,
      r.pick([RX.LOUVRE, RX.GREEN]),
      r.pick([60, 53, 0, 29]),
    ),
    pl = clamp(L * r.range(0.4, 0.52), 8, 26),
    pw = clamp(W * r.range(0.2, 0.3), 3.6, 7),
    kind = r.int(4),
    q = put(-e * L * 0.16, side * W * 0.5, pl, pw, 0.4, 9);
  const blue = r.pick([45, 45, 56]),
    roof = r.pick([0, 60, 53]),
    slats = r.pick([53, 0, 54]);
  if (q) basin(s, q[0], q[1], long ? pl : pw, long ? pw : pl, y, kind, 0.9, blue);
  const bar = put(-e * L * 0.32, -side * W * 0.2, clamp(L * 0.2, 5, 10), clamp(W * 0.26, 3.6, 7), 1.8);
  if (bar) {
    const w = clamp(L * 0.2, 5, 10),
      d = clamp(W * 0.26, 3.6, 7);
    pavilion(s, bar[0], bar[1], long ? w : d, long ? d : w, y, 3.2, 1.2, roof);
  }
  if (s.lod < 2) {
    const g = put(e * L * 0.06, -side * W * 0.26, 7, 4, 0.6);
    if (g) pergola(s, g[0], g[1], long ? 7 : 4, long ? 4 : 7, y, slats);
    for (let i = 0; i < 3; i++) {
      const c = put(L * (i / 2 - 0.5), -side * W * 0.42, 3, 3, 0.3, 5);
      if (c) cabana(s, c[0], y, c[1], -side);
    }
    each(s, 6, 1 + salt * 12, (i, t) => {
      const c = put(L * (t.next() - 0.5), (i & 1 ? 1 : -1) * W * 0.5, t.range(3, 7), 1.1, 0.15, 5);
      if (c) hedge(s, c[0], c[1], long ? 3 : 1.1, long ? 1.1 : 3, y, t.range(0.9, 1.5));
    });
    if (q) {
      const n = Math.floor(pl / 2.6);
      for (let i = 0; i < n; i++) {
        const [X, Z] = at(-e * L * 0.16 + (i - (n - 1) / 2) * 2.6, side * (W * 0.5 - pw - 2.4)),
          c = D.put(X, Z, 2, 2, 0.1, 1);
        if (c) loungers(s, c[0], y, c[1], long ? (side > 0 ? 2 : 0) : side > 0 ? 3 : 1);
      }
    }
    each(s, 5, 2 + salt * 12, (i, t) => {
      const c = put(L * (t.next() - 0.5), W * (t.next() - 0.5), 1.4, 1.4, 0.2, 5);
      if (!c) return;
      if (t.chance(0.6)) s.palm(c[0], y, c[1], t.range(5, 7.5), i);
      else tree(s, c[0], y, c[1], t.range(3, 4.5), i);
    });
  }
  return top;
};
/** Garden: lawns, trees, a pergola and gravel paths. */
export const garden: Roof = (s, p, y, salt) => {
  const r = s.dice(260 + salt),
    { b, id } = s,
    D = new Deck(inset(p, 1), y),
    [cx, cz] = mid(D.box);
  surface(s, p, y, r.pick([PAVE.STONE, PAVE.GRAVEL]), r.pick([60, 50, 44]));
  parapet(s, p, y, 1.2, r.pick([0, 60, 50]));
  const top = core(s, D, cx + (r.chance(0.5) ? 1 : -1) * D.w * 0.3, cz, y, salt, RX.GREEN, 33),
    n = 3 + r.int(3);
  each(s, n, 3 + salt * 12, (i, t) => {
    const w = clamp(D.w * t.range(0.2, 0.42), 3.5, 14),
      d = clamp(D.d * t.range(0.24, 0.44), 3.5, 12),
      q = D.put(cx + D.w * (t.next() - 0.5) * 0.9, cz + D.d * (t.next() - 0.5) * 0.9, w, d, 0.8, 7);
    if (!q) return;
    const o = shift(soften(rect(w, d), Math.min(w, d) * t.range(0.1, 0.48), s.lod ? 2 : 5), q[0], q[1]);
    bed(s, o, y, 0.45, t.chance(0.72) ? MAT.LAWN : MAT.HEDGE, 2);
    const k = 1 + t.int(3);
    for (let j = 0; j < k; j++) {
      const X = q[0] + w * 0.32 * (t.next() * 2 - 1),
        Z = q[1] + d * 0.32 * (t.next() * 2 - 1);
      tree(s, X, y + 0.4, Z, t.range(3.2, 5.6), i * 5 + j);
    }
  });
  if (s.lod < 2) {
    const g = D.put(cx, cz + D.d * 0.35, 7, 3.4, 0.4);
    if (g) pergola(s, g[0], g[1], 7, 3.4, y, 53);
    for (let i = 0; i < 4; i++) {
      const c = D.put(cx + D.w * (r.next() - 0.5), cz + D.d * (r.next() - 0.5), 2.2, 0.8, 0.3, 4);
      if (c)
        s.upto(0, () => {
          b.use(MAT.WOOD, 53, id);
          b.box(c[0], c[1], 2, 0.55, y + 0.38, y + 0.46, true, true);
        });
    }
  }
  return top;
};
/** Restaurant under a wide roof, tables outside, planted edges. */
export const dining: Roof = (s, p, y, salt) => {
  const r = s.dice(300 + salt),
    D = new Deck(inset(p, 0.8), y),
    [cx, cz] = mid(D.box),
    e = r.chance(0.5) ? 1 : -1,
    long = D.w >= D.d;
  surface(s, p, y, r.pick([PAVE.WOOD, PAVE.STONE]), r.pick([44, 60, 50]));
  parapet(s, p, y, 0.6, 0);
  barrier(s, inset(p, 0.3), y, 1.9);
  const w = clamp(D.w * (long ? 0.4 : 0.66), 7, 20),
    d = clamp(D.d * (long ? 0.62 : 0.4), 6, 16),
    q = D.put(cx + (long ? e * D.w * 0.2 : 0), cz + (long ? 0 : e * D.d * 0.2), w, d, 1.4),
    h = r.range(4, 5);
  let top = y + 3;
  if (q) {
    pavilion(s, q[0], q[1], w, d, y, h, 1.8, r.pick([0, 60, 54]));
    top = plantRoom(
      s,
      q[0] + (long ? e * w * 0.2 : 0),
      q[1] + (long ? 0 : e * d * 0.2),
      w * 0.42,
      d * 0.5,
      y + h + 0.42,
      2.8,
      r.pick([54, 29, 61]),
    );
  }
  if (s.lod < 2) {
    const wat = D.put(
      cx - (long ? e * D.w * 0.42 : 0),
      cz - (long ? 0 : e * D.d * 0.42),
      long ? 3 : D.w * 0.5,
      long ? D.d * 0.5 : 3,
      0.4,
    );
    if (wat) basin(s, wat[0], wat[1], long ? 3 : D.w * 0.5, long ? D.d * 0.5 : 3, y, 0, 0.45, 56);
    each(s, 14, 5 + salt * 12, (i, t) => {
      const c = D.put(
        cx + D.w * ((((i * 5) % 7) + 0.5) / 7 - 0.5),
        cz + D.d * (((i % 3) + 0.5) / 3 - 0.5),
        3.1,
        3.1,
        0.25,
        3,
      );
      if (c) parasol(s, c[0], y, c[1], t.pick([0, 0, 60, 53]));
    });
    each(s, 6, 4 + salt * 12, (_, t) => {
      const a = t.chance(0.5),
        c = D.put(cx + D.w * (t.next() - 0.5) * 1.1, cz + D.d * (t.next() - 0.5) * 1.1, a ? 3 : 1, a ? 1 : 3, 0.15, 4);
      if (c) hedge(s, c[0], c[1], a ? 3 : 1, a ? 1 : 3, y, t.range(1, 1.7));
    });
  }
  return top;
};
/** Two-storey penthouse of glass, stone and a floating roof, with its own pool in front. */
export const penthouse: Roof = (s, p, y, salt) => {
  const r = s.dice(340 + salt),
    { b, id } = s,
    D = new Deck(inset(p, 1), y),
    [cx, cz] = mid(D.box),
    long = D.w >= D.d,
    L = long ? D.w : D.d,
    W = long ? D.d : D.w,
    e = r.chance(0.5) ? 1 : -1,
    side = r.chance(0.5) ? 1 : -1;
  surface(s, p, y, r.pick([PAVE.WOOD, PAVE.STONE]), r.pick([60, 0, 50]));
  parapet(s, p, y, 0.6, 0);
  barrier(s, inset(p, 0.3), y, 1.8);
  let l = L * 0.62,
    w = W * 0.62,
    q: P2 | null = null;
  for (let i = 0; i < 6 && !q; i++, l *= 0.88, w *= 0.92)
    q = D.put(cx + (long ? e * L * 0.12 : 0), cz + (long ? 0 : e * L * 0.12), long ? l : w, long ? w : l, 0, 6);
  if (!q) return plant(s, p, y, salt);
  const u = D.used[D.used.length - 1],
    [x, z] = q,
    pw = u.x1 - u.x0,
    pd = u.z1 - u.z0,
    stone = r.pick([49, 50, 60, 54]),
    h = 7.2;
  s.upto(3, () => {
    b.use(MAT.FACADE, 54, id, RX.TALLPANE);
    b.walls(x, z, pw - 1.4, pd - 1.4, y, y + h, 0.9);
    b.use(MAT.CONCRETE, stone === 54 ? 0 : stone, id);
    b.box(x, z, pw + 1.2, pd + 1.2, y + h, y + h + 0.5, false, s.lod === 0);
    b.use(MAT.FLAT, 43, id);
    b.flat(x - pw / 2 - 0.6, z - pd / 2 - 0.6, x + pw / 2 + 0.6, z + pd / 2 + 0.6, y + h + 0.5);
  });
  s.upto(1, () => {
    // walls of stone that run through from inside
    b.use(MAT.FLAT, stone, id, 1);
    b.box(
      x + (long ? -e * pw * 0.22 : 0),
      z + (long ? 0 : -e * pd * 0.22),
      long ? 0.7 : pw + 1,
      long ? pd + 1 : 0.7,
      y,
      y + h,
      false,
    );
  });
  const top = plantRoom(
    s,
    x + (long ? e * pw * 0.22 : 0),
    z + (long ? 0 : e * pd * 0.22),
    pw * 0.34,
    pd * 0.4,
    y + h + 0.5,
    2.6,
    r.pick([54, 61]),
  );
  if (s.lod < 2) {
    solar(s, x - (long ? e * pw * 0.2 : 0), z - (long ? 0 : e * pd * 0.2), pw * 0.34, pd * 0.5, y + h + 0.5);
    const pl = clamp(L * 0.3, 5, 13),
      a = D.put(
        cx - (long ? e * L * 0.4 : side * W * 0.3),
        cz - (long ? side * W * 0.3 : e * L * 0.4),
        long ? pl : 3.4,
        long ? 3.4 : pl,
        0.4,
        9,
      );
    if (a) basin(s, a[0], a[1], long ? pl : 3.4, long ? 3.4 : pl, y, r.int(3), 0.6);
    each(s, 6, 6 + salt * 12, (i, t) => {
      const c = D.put(cx + D.w * (t.next() - 0.5) * 1.1, cz + D.d * (t.next() - 0.5) * 1.1, 1.6, 1.6, 0.2, 5);
      if (!c) return;
      if (i < 2) tree(s, c[0], y, c[1], t.range(3, 4.4), i);
      else if (i < 4) hedge(s, c[0], c[1], 1.6, 1.6, y, 1.2);
      else parasol(s, c[0], y, c[1], 60);
    });
  }
  return top;
};
/** Solar roof with a strip of machines. */
export const energy: Roof = (s, p, y, salt) => {
  const r = s.dice(380 + salt),
    D = new Deck(inset(p, 1.8), y),
    [cx, cz] = mid(D.box),
    long = D.w >= D.d;
  surface(s, p, y, r.pick([0, 3]), r.pick([43, 0, 34]));
  parapet(s, p, y, 1.2, 1);
  const top = core(s, D, cx, cz, y, salt, RX.LOUVRE, r.pick([29, 61, 60]));
  for (const e of [-1, 1]) {
    let w = (long ? D.w * 0.36 : D.w) - 1,
      d = (long ? D.d : D.d * 0.36) - 1;
    for (let i = 0; i < 7; i++, w *= 0.9, d *= 0.92) {
      const q = D.put(cx + (long ? e * D.w * 0.32 : 0), cz + (long ? 0 : e * D.d * 0.32), w, d, 0.3, 2);
      if (!q) continue;
      if (e > 0 || r.chance(0.6)) solar(s, q[0], q[1], w, d, y);
      else machines(s, q[0], q[1], w, d, y, salt + 60);
      break;
    }
  }
  return top;
};
export const HOME_ROOFS: readonly Roof[] = [club, garden, penthouse, dining, club, penthouse],
  WORK_ROOFS: readonly Roof[] = [plant, heli, plant, garden, energy, dining];

/** Planted terrace on a lower part of a building; `keep` is what rises from it. */
export function ledgeGarden(s: Site, p: P2[], y: number, keep: readonly Box2[], salt: number, wood = true) {
  const D = new Deck(inset(p, 0.7), y),
    [cx, cz] = mid(D.box);
  surface(s, p, y, wood ? PAVE.WOOD : PAVE.STONE, 60);
  parapet(s, p, y, 1.1, 0, 0.35, keep);
  for (const k of keep) D.used.push(k);
  if (s.lod > 1) return;
  const room = area(p) - keep.reduce((a, k) => a + (k.x1 - k.x0) * (k.z1 - k.z0), 0),
    n = clamp(Math.round(room / 26), 2, 9);
  each(s, n, 7 + salt * 12, (i, t) => {
    const a = t.chance(0.5),
      l = t.range(3, 6.5),
      q = D.put(
        cx + D.w * (t.next() - 0.5) * 1.2,
        cz + D.d * (t.next() - 0.5) * 1.2,
        a ? l : 1.6,
        a ? 1.6 : l,
        0.15,
        6,
      );
    if (!q) return;
    hedge(s, q[0], q[1], a ? l : 1.6, a ? 1.6 : l, y, t.range(0.8, 1.3));
    if (i % 2 === 0) tree(s, q[0], y + 0.4, q[1], t.range(3, 5), i);
  });
  each(s, 3, 8 + salt * 12, (_, t) => {
    const q = D.put(cx + D.w * (t.next() - 0.5), cz + D.d * (t.next() - 0.5), 3, 3, 0.2, 5);
    if (q) parasol(s, q[0], y, q[1], t.pick([0, 60, 53]));
  });
}
/** Leisure deck on a podium, around the foot of the tower: pools, lawns, a court, cabanas, palms. */
export function resort(s: Site, p: P2[], y: number, keep: readonly Box2[], salt: number) {
  const r = s.dice(460 + salt),
    D = new Deck(inset(p, 1.3), y),
    { x0, x1, z0, z1 } = D.box,
    tone = r.pick([50, 44, 1, 42, 60, 43]);
  surface(s, p, y, r.pick([PAVE.STONE, PAVE.STONE, PAVE.WOOD]), tone);
  parapet(s, p, y, 1.15, 0, 0.4);
  for (const k of keep) D.used.push({ x0: k.x0 - 1.5, x1: k.x1 + 1.5, z0: k.z0 - 1.5, z1: k.z1 + 1.5 });
  // the largest free side gets the water
  const k = keep[0] ?? { x0: 0, x1: 0, z0: 0, z1: 0 },
    side = [k.x0 - x0, x1 - k.x1, k.z0 - z0, z1 - k.z1],
    best = side.indexOf(Math.max(...side)),
    room = side[best],
    flat = best > 1,
    ax = best === 0 ? (x0 + k.x0) / 2 : best === 1 ? (x1 + k.x1) / 2 : (x0 + x1) / 2,
    az = best === 2 ? (z0 + k.z0) / 2 : best === 3 ? (z1 + k.z1) / 2 : (z0 + z1) / 2,
    L = clamp((flat ? x1 - x0 : z1 - z0) * r.range(0.36, 0.55), 10, 34),
    W = clamp(room * r.range(0.3, 0.46), 4.5, 13),
    pool = D.put(ax, az, flat ? L : W, flat ? W : L, 1),
    kind = r.pick([0, 1, 3, 3, 2]);
  const blue = r.pick([45, 45, 56]);
  if (pool) {
    basin(s, pool[0], pool[1], flat ? L : W, flat ? W : L, y, kind, 0.4, blue);
    if (s.lod < 2)
      for (let i = 0; i < Math.floor(L / 2.7); i++)
        for (const e of [-1, 1]) {
          const a = (i - (Math.floor(L / 2.7) - 1) / 2) * 2.7,
            c = D.put(pool[0] + (flat ? a : e * (W / 2 + 2)), pool[1] + (flat ? e * (W / 2 + 2) : a), 2, 2, 0.1, 0);
          if (c) loungers(s, c[0], y, c[1], flat ? (e > 0 ? 0 : 2) : e > 0 ? 1 : 3);
        }
  }
  const play = r.int(3),
    turf = r.pick([57, 58, 59]),
    c = play < 2 && D.put(r.chance(0.5) ? x0 : x1, r.chance(0.5) ? z0 : z1, play ? 20 : 10, play ? 10 : 20, 0.6, 12);
  if (c) court(s, c[0], c[1], y, !!play, turf);
  each(s, clamp(Math.round(area(p) / 700), 3, 8), 9 + salt * 12, (i, t) => {
    const w = t.range(8, 19),
      d = t.range(6, 13),
      q = D.put(x0 + (x1 - x0) * t.next(), z0 + (z1 - z0) * t.next(), w, d, 0.8, 9);
    if (!q) return;
    bed(
      s,
      shift(soften(rect(w, d), Math.min(w, d) * t.range(0.15, 0.48), s.lod ? 2 : 5), q[0], q[1]),
      y,
      0.4,
      MAT.LAWN,
      2,
    );
    for (let j = 0; j < 2; j++) {
      const X = q[0] + w * 0.3 * (t.next() * 2 - 1),
        Z = q[1] + d * 0.3 * (t.next() * 2 - 1),
        h = t.range(5, 8.5);
      if (t.chance(0.6)) s.palm(X, y + 0.3, Z, h * 1.15, i * 3 + j);
      else tree(s, X, y + 0.3, Z, h * 0.7, i * 3 + j);
    }
  });
  if (s.lod > 1) return;
  const g = D.put(ax, az, 9, 4.4, 0.6, 9);
  if (g) pergola(s, g[0], g[1], 9, 4.4, y, tone === 60 ? 0 : 53);
  for (let i = 0; i < 4; i++) {
    const q = D.put(ax + (flat ? (i / 3 - 0.5) * L * 1.3 : 0), az + (flat ? 0 : (i / 3 - 0.5) * L * 1.3), 3, 3, 0.3, 7);
    if (q) cabana(s, q[0], y, q[1], i & 1 ? 1 : -1);
  }
  each(s, 9, 10 + salt * 12, (_, t) => {
    const a = t.chance(0.5),
      l = t.range(4, 9),
      e = t.chance(0.5),
      q = D.put(
        a ? x0 + (x1 - x0) * t.next() : e ? x0 : x1,
        a ? (e ? z0 : z1) : z0 + (z1 - z0) * t.next(),
        a ? l : 1.2,
        a ? 1.2 : l,
        0.1,
        5,
      );
    if (q) hedge(s, q[0], q[1], a ? l : 1.2, a ? 1.2 : l, y, t.range(0.9, 1.4));
  });
  each(s, 8, 11 + salt * 12, (i, t) => {
    const q = D.put(x0 + (x1 - x0) * t.next(), z0 + (z1 - z0) * t.next(), 1.6, 1.6, 0.2, 5);
    if (q) s.palm(q[0], y, q[1], t.range(6, 9), 20 + i);
  });
}
