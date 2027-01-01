/**
 * Classifies every block of the street grids against the terrain, districts and road corridors, and writes the
 * block map used at run time. Usage: node tools/dev/run.mjs tools/world/blocks.ts <repo root>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { BlockMap, FLAG, GRIDS, K, MAP_H, MAP_W, gridAt, isArt, toWorld } from '../../src/city/lattice';
import { corridor, useRoads } from '../../src/city/corridor';
import type { Grid } from '../../src/city/lattice';
import { AIRFIELDS, DISTRICTS, TOWNS, obstacleLimit } from '../../src/world/design';
import { HUB } from '../../src/world/hub';
import { fbm2, hash01 } from '../../src/world/noise';
import { WORLD_FILES, decodeWorld } from '../../src/world/protocol';
import { Poly, WorldShape } from '../../src/world/shape';

const root = process.argv[2],
  f: Record<string, Uint8Array> = {};
for (const n of WORLD_FILES)
  if (n !== 'blocks.rdt') f[n] = new Uint8Array(readFileSync(root + '/public/assets/world/' + n));
const S = new WorldShape(await decodeWorld(f));
useRoads(S.roads);
const districts = DISTRICTS.map((d) => ({ d, p: new Poly(d.pts) })),
  fields = AIRFIELDS.map((a) => ({ p: new Poly(a.ground), hub: a.id === HUB.id })),
  map = new Uint8Array(MAP_W * MAP_H * 4),
  o = [0, 0];
const port = districts.find((q) => q.d.kind === 'port')!.p;
/** share of a block taken up by main roads and ramps */
function taken(g: Grid, i: number, j: number) {
  let n = 0;
  for (let a = 0; a < 5; a++)
    for (let b = 0; b < 5; b++) {
      toWorld(g, (i + 0.1 + a * 0.2) * g.cu, (j + 0.1 + b * 0.2) * g.cv, o);
      if (corridor(o[0], o[1]) < 14) n++;
    }
  return n / 25;
}
/** land share and centre of a block */
function land(g: Grid, i: number, j: number) {
  let n = 0,
    c = false;
  for (let a = 0; a < 5; a++)
    for (let b = 0; b < 5; b++) {
      toWorld(g, (i + 0.04 + a * 0.23) * g.cu, (j + 0.04 + b * 0.23) * g.cv, o);
      const h = S.at(o[0], o[1]),
        ok = !S.inland && h > 1.0;
      if (ok) n++;
      if (a === 2 && b === 2) c = ok;
    }
  return c ? n / 25 : n / 40;
}
const DK: Record<string, number> = {
  core: K.CORE,
  finance: K.FINANCE,
  midtown: K.MIDTOWN,
  mixed: K.MIXED,
  industrial: K.INDUSTRIAL,
  park: K.PARK,
  golf: K.GOLF,
  campus: K.CAMPUS,
  village: K.VILLAGE,
  resort: K.RESORT,
  beach: K.BAYSIDE,
  port: K.PORT,
  villa: K.NONE,
  estate: K.NONE,
  marsh: K.NONE,
};
const TK: Record<string, [number, number]> = {
  'beach-town': [K.SUBURB, K.MIXED],
  'desert-town': [K.DESERT, K.STRIP],
  'mountain-town': [K.SUBURB, K.STRIP],
  'farm-town': [K.FARM, K.STRIP],
  resort: [K.RESORT, K.MIXED],
};

/** The stadium stands on six joined blocks (closed streets, like a park) in the middle of its car parks. */
function site(g: Grid, i: number, j: number): number {
  if (g.id !== 0 || i < -23 || i > -20 || j < -45 || j > -41) return -1;
  return (i === -22 || i === -21) && j >= -44 && j <= -42 ? K.PARK : K.LOT;
}
/** Does any part of a block lie inside an area? */
function touches(g: Grid, i: number, j: number, p: Poly) {
  for (const a of [0.05, 0.35, 0.65, 0.95])
    for (const b of [0.05, 0.5, 0.95]) {
      toWorld(g, (i + a) * g.cu, (j + b) * g.cv, o);
      if (p.near(o[0], o[1], 0) && p.sd(o[0], o[1]) > 0) return true;
    }
  return false;
}
function classify(g: Grid, i: number, j: number): number {
  const s = site(g, i, j);
  if (s >= 0) return s;
  toWorld(g, (i + 0.5) * g.cu, (j + 0.5) * g.cv, o);
  const [x, z] = o;
  if (gridAt(x, z) !== g) return K.NONE;
  const h1 = hash01(i, j, 900 + g.id),
    h2 = hash01(i, j, 950 + g.id);
  // the city keeps away from airfields, except from the one in its midst: there it begins across the street
  if (fields.some(({ p, hub }) => p.near(x, z, 200) && (hub ? touches(g, i, j, p) : p.sd(x, z) > -130))) return K.NONE;
  if (g.id >= 2) {
    const t = TOWNS[g.id - 2],
      r = Math.hypot(x - g.ox, z - g.oz) / (t.r * 1000),
      [a, b] = TK[t.kind];
    if (r + fbm2(x / 420, z / 420, 2, 131) * 0.35 > 0.92) return K.NONE;
    if (r < 0.26 || (isArt(j, g.av) && Math.abs(i) < 5 && h1 < 0.5)) return h2 < 0.12 ? K.PARK : b;
    return h2 < 0.05 ? K.PARK : a;
  }
  let k = -1;
  for (const { d, p } of districts)
    if (p.near(x, z, 0) && p.sd(x, z) > 0) {
      k = g.id === 1 && d.kind === 'beach' ? -2 : (DK[d.kind] ?? -2);
      if (k >= 0) break;
    }
  if (g.id === 1) {
    // barrier island: hotels on the ocean, older low buildings behind, apartment towers and houses on the bay
    if (k === K.GOLF) return k;
    toWorld(g, (i - 1.2) * g.cu, (j + 0.5) * g.cv, o);
    const w = S.at(o[0], o[1]) < 0.9,
      south = z > -700;
    if (i === 0) return h1 < 0.07 ? K.PARK : K.BEACH;
    if (i > 0) return K.NONE;
    if (h2 < 0.035) return K.PARK;
    if (w) return K.BAYSIDE;
    if (i === -1) return south ? K.DECO : h1 < 0.4 ? K.DECO : K.BAYSIDE;
    if (i === -2 || i === -3) return south ? K.DECO : K.MIXED;
    return south ? (h1 < 0.7 ? K.MIXED : K.DECO) : h1 < 0.32 ? K.MIXED : K.SUBURB;
  }
  if (k >= 0) {
    if ((k === K.CORE || k === K.FINANCE || k === K.MIDTOWN) && h2 < 0.05) return K.PARK;
    // industrial estates also have offices, car parks, shops along the main roads and a few green blocks
    if (k === K.INDUSTRIAL) {
      if (h2 < 0.04) return K.PARK;
      if (h2 < 0.09) return K.LOT;
      if (h2 < 0.16) return K.CAMPUS;
      if (h1 < 0.3 && (isArt(i, g.au) || isArt(i + 1, g.au) || isArt(j, g.av) || isArt(j + 1, g.av)))
        return h2 < 0.6 ? K.STRIP : K.MIXED;
    }
    if (k === K.VILLAGE || k === K.RESORT) {
      if (h2 < 0.04) return K.PARK;
      if (h2 < 0.055) return K.CAMPUS;
      if (k === K.RESORT && fbm2(x / 700, z / 700, 2, 144) > 0.16) return K.VILLAGE;
    }
    return k;
  }
  if (x > 1900 && z > -9000 && z < 14000) return K.NONE; // islets and causeway embankments in the bay
  // --- the open city: density falls off towards its edges with a ragged outline
  const nx = fbm2(x / 5200, z / 5200, 3, 141) * 2600,
    edge = Math.min(x + 23200, z + 25600, 22300 - z) + nx;
  if (edge < 0 || z < -23500 + nx) return K.NONE;
  const thin = Math.min(1, edge / 3200);
  if (h1 > thin * 1.6 + 0.12 && fbm2(x / 900, z / 900, 2, 142) > -0.1) return K.NONE;
  const near = Math.hypot(x * 0.8, z * 0.55),
    art = isArt(i, g.au) || isArt(i + 1, g.au) || isArt(j, g.av) || isArt(j + 1, g.av),
    pop = fbm2(x / 2300, z / 2300, 3, 143);
  if (near < 2600 && x < 0.2e3) return h2 < 0.05 ? K.PARK : h1 < 0.75 ? K.MIXED : K.MIDTOWN;
  if (h2 < 0.03) return K.PARK;
  if (h2 < 0.042) return K.CAMPUS;
  if (art && h1 < 0.3 + 0.3 * Math.max(0, pop) + (near < 7000 ? 0.12 : 0)) return h2 < 0.62 ? K.STRIP : K.MIXED;
  if (pop > 0.42 && h1 < 0.35) return K.MIXED;
  if (pop < -0.5 && h1 < 0.25 && x < -4000) return K.INDUSTRIAL;
  return K.SUBURB;
}
/** tallest building of a kind; everything else stays below 12 m */
const TALL: Record<number, number> = {
  [K.MIXED]: 45,
  [K.STRIP]: 34,
  [K.INDUSTRIAL]: 22,
  [K.CAMPUS]: 22,
  [K.DECO]: 20,
  [K.PORT]: 52,
  [K.BAYSIDE]: 116,
  [K.BEACH]: 146,
  [K.MIDTOWN]: 190,
  [K.FINANCE]: 210,
  [K.CORE]: 350,
};
/** Keeps approaches free: nothing in the clear zone, low buildings under the approach surface. */
function approach(g: Grid, i: number, j: number, k: number): number {
  let lim = Infinity,
    top = -Infinity;
  for (const [a, b] of [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
    [0.5, 0.5],
  ]) {
    toWorld(g, (i + a) * g.cu, (j + b) * g.cv, o);
    lim = Math.min(lim, obstacleLimit(o[0], o[1]));
    top = Math.max(top, S.at(o[0], o[1]));
  }
  if (lim === Infinity) return k;
  if (lim < top + 12) return K.NONE;
  if (top + (TALL[k] ?? 12) <= lim) return k;
  // where towers would be too high there may still be room for the lower houses of the inner city
  if (TALL[k] > 100 && top + TALL[K.MIXED] <= lim) return K.MIXED;
  return k === K.INDUSTRIAL ? K.LOT : K.SUBURB;
}
const t0 = performance.now();
const count: Record<number, number> = {};
const bm = new BlockMap(map);
for (const g of GRIDS)
  for (let j = g.j0; j < g.j0 + g.nj; j++)
    for (let i = g.i0; i < g.i0 + g.ni; i++) {
      toWorld(g, (i + 0.5) * g.cu, (j + 0.5) * g.cv, o);
      if (g.id === 0 && port.near(o[0], o[1], 200) && port.sd(o[0], o[1]) > -115) {
        const q = bm.index(g, i, j);
        map[q] = K.PORT;
        map[q + 2] = 128;
        map[q + 3] = 255;
        count[K.PORT] = (count[K.PORT] ?? 0) + 1;
        continue;
      }
      const l = land(g, i, j);
      if (l < 0.3) continue;
      const k = approach(g, i, j, classify(g, i, j));
      if (k === K.NONE) continue;
      toWorld(g, (i + 0.5) * g.cu, (j + 0.5) * g.cv, o);
      if (
        g.id < 2 &&
        ((corridor(o[0], o[1]) < 26 && (k === K.SUBURB || k === K.VILLAGE)) ||
          (k !== K.PARK && k !== K.GOLF && taken(g, i, j) > 0.38))
      ) {
        map[bm.index(g, i, j)] = K.VERGE;
      } else map[bm.index(g, i, j)] = k;
      const q = bm.index(g, i, j);
      map[q + 1] = l < 0.999 ? FLAG.WATER : 0;
      map[q + 2] = Math.floor(hash01(i, j, 77 + g.id) * 256);
      map[q + 3] = 255;
      count[map[q]] = (count[map[q]] ?? 0) + 1;
    }
// a street exists on every side of a developed block that is on land; parks and golf courses close the streets inside them and need none towards open land
for (const g of GRIDS)
  for (let j = g.j0; j < g.j0 + g.nj; j++)
    for (let i = g.i0; i < g.i0 + g.ni; i++) {
      const q = bm.index(g, i, j),
        k = map[q];
      if (!k || k === K.PORT) continue;
      const green = (a: number) => a === K.PARK || a === K.GOLF,
        big = (a: number, b: number) => green(a) && (!b || green(b)),
        dry = (u: number, v: number, du: number, dv: number) => {
          for (let n = -2; n <= 2; n++) {
            toWorld(g, (u + (du * n) / 5) * g.cu, (v + (dv * n) / 5) * g.cv, o);
            if (S.at(o[0], o[1]) < 0.9 || S.inland) return false;
          }
          return true;
        };
      if (!big(k, bm.kind(g, i, j - 1)) && dry(i + 0.5, j, 1, 0)) map[q + 1] |= FLAG.N;
      if (!big(k, bm.kind(g, i, j + 1)) && dry(i + 0.5, j + 1, 1, 0)) map[q + 1] |= FLAG.S;
      if (!big(k, bm.kind(g, i - 1, j)) && dry(i, j + 0.5, 0, 1)) map[q + 1] |= FLAG.W;
      if (!big(k, bm.kind(g, i + 1, j)) && dry(i + 1, j + 0.5, 0, 1)) map[q + 1] |= FLAG.E;
    }
// the far half of a street that borders open land belongs to the empty block beyond it
for (const g of GRIDS)
  for (let j = g.j0; j < g.j0 + g.nj; j++)
    for (let i = g.i0; i < g.i0 + g.ni; i++) {
      const q = bm.index(g, i, j);
      if (map[q]) continue;
      const f = (a: number, b: number, fl: number) => {
        const k = bm.index(g, a, b);
        return k >= 0 && map[k] && map[k + 1] & fl ? 1 : 0;
      };
      map[q + 1] =
        (f(i, j - 1, FLAG.S) * FLAG.N) |
        (f(i, j + 1, FLAG.N) * FLAG.S) |
        (f(i - 1, j, FLAG.E) * FLAG.W) |
        (f(i + 1, j, FLAG.W) * FLAG.E);
      map[q + 3] = 255;
    }
console.log('ms', Math.round(performance.now() - t0), count);
writeFileSync(root + '/tools/world/out/blocks.raw', map);
