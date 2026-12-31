/** Builds everything that stands on an airfield. Paved ground needs no mesh, see surface.ts. */
import { BlockMap, gridAt, inStreet, toGrid } from '../city/lattice';
import { MeshBuf, coarse, gather, halve, join } from '../city/mesh';
import { LIGHT_STRIDE, LightList } from '../render/lights';
import { Clutter, bulkhead, perimeter, signs } from './detail';
import { SDF_CELL, SDF_RANGE, fieldFrame, fieldSdf } from './surface';
import { glowMap, lighting } from './lighting';
import { lines } from './markings';
import { base } from './airbase';
import { airport } from './airport';
import { lake } from './drylake';
import { hub } from './hub';
import { guidance } from './hub/guidance';
import { HUB } from '../world/hub';
import { hyp } from '../core/math';
import type { MeshData, Sent } from '../city/mesh';
import type { Parcel } from '../city/parcel';
import type { Airfield } from '../world/design';
import type { WorldShape } from '../world/shape';
import type { Ctx } from './kit';
import type { Solid } from './solid';

/** Finished geometry and lights of one airfield, relative to its main runway. */
export interface FieldBuild {
  sdf: Uint8Array;
  parts: {
    x: number;
    z: number;
    m: MeshData;
    /** drawn within this distance */
    r: number;
    /** and from this distance on */
    r0?: number;
    /** see `MeshBuf.scale`, 1 if missing */
    scale?: number;
    /** see `WorldShape.inlandOnly` */
    dry?: boolean;
    /** number of the group it belongs to */
    group?: number;
    /** It is all of its group but for things with less surface than this, in square metres. */
    least?: number;
  }[];
  /** fence: segments as for makeWires, in clusters */
  wires: { x: number; z: number; w: Float32Array }[];
  /** `r`: how far away they can be seen, 9 km if missing; `scale` as above, 8 if missing */
  decals: { x: number; z: number; m: MeshData; r?: number; scale?: number }[];
  lights: Float32Array;
  /** lights that burn by day as well */
  signals: Float32Array;
  lx: number;
  lz: number;
  solids: Solid[];
  glow: Uint8Array;
}

/** The same as it is kept: what stands on it waits in parcels until somebody comes near. */
export type FieldSent = Omit<Sent<FieldBuild>, 'parts'> & {
  parts: (Omit<FieldBuild['parts'][number], 'm'> & { m: Parcel })[];
};

/** Build all geometry and lights for one airfield. */
export function buildField(a: Airfield, shape: WorldShape): FieldBuild {
  const sdf = fieldSdf(a),
    fr = fieldFrame(a),
    cxz = a.runways[0],
    lx = Math.round(cxz.x * 1000),
    lz = Math.round(cxz.z * 1000),
    big = a.id === HUB.id,
    L = new LightList(),
    P = big ? new LightList() : L,
    S: Solid[] = [],
    M: number[] = [],
    parts: FieldBuild['parts'] = [],
    decals: FieldBuild['decals'] = [],
    y = a.elev;
  const distant: FieldBuild['parts'] = [],
    apart: Apart[] = [];
  const D = (x: number, z: number) => {
    const i = Math.round((x - fr.x0) / SDF_CELL - 0.5),
      j = Math.round((z - fr.z0) / SDF_CELL - 0.5);
    return i < 0 || j < 0 || i >= fr.nx || j >= fr.nz ? -99 : ((sdf[(j * fr.nx + i) * 2] - 127.5) / 127.5) * SDF_RANGE;
  };
  const cluster = (x: number, z: number, f: (c: Ctx) => void) => {
    const b = new MeshBuf(1),
      fb = new MeshBuf(1),
      skip: [number, number][] = [];
    f({ b, far: fb, skip, L, S, M, ox: x, oz: z, y });
    if (b.empty) return;
    if (big) {
      apart.push({ x, z, b });
      return;
    }
    // from afar without the details that would be smaller than a pixel
    const m = b.done(),
      body = fb.empty ? null : fb.done(),
      thin = (area: number) => {
        const q = coarse(m, area, 1, skip);
        return body ? join(q, body) : q;
      },
      mid = thin(24),
      far = thin(150);
    parts.push({ x, z, m, r: 2200 });
    if (mid.tris) parts.push({ x, z, m: mid, r0: 2200, r: 5500 });
    if (far.tris) distant.push({ x, z, m: far, r0: 5500, r: 14000 });
  };
  const cl = new Clutter(big);
  lighting(a, L, D, cl, P, big ? streets(shape) : undefined);
  lines(a, decals, D);
  if (big) guidance(a, cl, L, decals, D);
  else signs(a, cl, D);
  if (a.id !== 'mirage') perimeter(a, cl, shape, D); // no fence across the dry lake
  if (a.id === 'halcyon') {
    base(cluster);
    bulkhead(cl, shape, 'ramp', a.elev);
  } else if (a.id === 'solana') airport(a, cluster, decals);
  else if (a.id === HUB.id) hub(cluster, decals);
  else lake(a, cluster);
  const plain = bundle(apart).map(({ x, z, b }) => {
    // its pieces come and go one by one as they get large enough to be seen; the small ones need not even be there from farther away
    const [m, trim] = halve(b.done('far'), 24);
    if (trim) parts.push({ x, z, m: trim, r: TRIM });
    return { x, z, m, r: 14000 } as FieldBuild['parts'][number];
  });
  parts.push(...plain);
  // from the city those would still be dozens, each with next to nothing left to draw: from there on a few larger ones show the same
  groups(plain).forEach(({ x, z, of }, group) => {
    const all = of.map((p) => ({ ...p, m: halve(p.m, ROUGH)[0] })).filter((p) => p.m.tris);
    if (!all.length) return;
    for (const p of of) p.group = group;
    parts.push({ x, z, m: gather(all, x, z, 2)!, r: 45000, scale: 2, group, least: ROUGH });
  });
  const near = (l: LightList) => {
      const d = l.done();
      for (let i = 0; i < d.length; i += LIGHT_STRIDE) {
        d[i] -= lx;
        d[i + 2] -= lz;
      }
      return d;
    },
    ld = near(L);
  parts.push(...cl.done(big), ...distant);
  // beyond that all buildings of a smaller field are one mesh. It begins early enough for the nearest of them to have been drawn on its own until then.
  const all = gather(distant, lx, lz, 16);
  if (all) {
    const reach = Math.max(...distant.map((p) => hyp(p.x - lx, p.z - lz)));
    parts.push({ x: lx, z: lz, m: all, r0: 14000 - reach, r: 45000, scale: 16 });
  }
  for (const p of parts) {
    const r = p.m.rad;
    p.dry = shape.inlandOnly(p.x - r, p.z - r, p.x + r, p.z + r, p.m.top ?? 1e9);
  }
  return {
    sdf,
    parts,
    decals: laid(decals),
    wires: clusters(cl.wires, a.elev),
    lights: ld,
    signals: big ? near(P) : new Float32Array(0),
    lx,
    lz,
    solids: S,
    glow: glowMap(fr, M),
  };
}
/** So far away, in metres, no picture shows things with a surface of 24 square metres any more, unless it is zoomed. */
const TRIM = 3000,
  /** least surface of what the few large pieces have */
  ROUGH = 150;
/** Pieces that fit into a circle of a kilometre: the largest comes first, and each goes where the circle grows least. */
function groups(all: FieldBuild['parts']) {
  const out: { x: number; z: number; r: number; of: typeof all }[] = [];
  for (const p of [...all].sort((a, b) => b.m.tris - a.m.tris)) {
    let best = { x: p.x, z: p.z, r: p.m.rad, of: [p] },
      at = out.length,
      least = Infinity;
    out.forEach((o, i) => {
      const of = [...o.of, p],
        mid = (k: 'x' | 'z') =>
          Math.round((Math.min(...of.map((q) => q[k] - q.m.rad)) + Math.max(...of.map((q) => q[k] + q.m.rad))) / 2),
        x = mid('x'),
        z = mid('z'),
        r = Math.max(...of.map((q) => hyp(q.x - x, q.z - z) + q.m.rad));
      if (r > 1000 || r - o.r >= least) return;
      least = r - o.r;
      best = { x, z, r, of };
      at = i;
    });
    out[at] = best;
  }
  return out;
}
interface Apart {
  x: number;
  z: number;
  b: MeshBuf;
}
/** Every mesh costs a call to draw it, however small it is: what stands close together shares one, as long as it stays small enough to be left out of view. */
function bundle(all: Apart[]): Apart[] {
  const out: (Apart & { r: number })[] = [];
  for (const a of all.sort((p, q) => q.b.tris - p.b.tris)) {
    const { tris: n, reach: r } = a.b;
    let best: (typeof out)[number] | null = null,
      least = 340;
    for (const o of out) {
      const d = hyp(a.x - o.x, a.z - o.z) + r;
      if (o.r > 340 || d >= least || (n > 1000 && o.b.tris + n > 16000)) continue;
      best = o;
      least = d;
    }
    if (best) {
      best.b.take(a.b, a.x - best.x, a.z - best.z);
      best.r = Math.max(best.r, least);
    } else out.push({ ...a, r });
  }
  return out;
}
/** Lines that were painted square by square, but for different purposes, in one mesh for each square. */
function laid(all: FieldBuild['decals']): FieldBuild['decals'] {
  const at = new Map<string, FieldBuild['decals'][number]>();
  for (const d of all) {
    const k = [d.x, d.z, d.scale].join(),
      o = at.get(k);
    at.set(k, o ? { ...o, m: join(o.m, d.m), r: Math.max(o.r ?? 9000, d.r ?? 9000) } : d);
  }
  return [...at.values()];
}
/** Is a place in one of the streets of the city? */
function streets(S: WorldShape) {
  const map = S.blocks && new BlockMap(S.blocks),
    o = [0, 0];
  return (x: number, z: number) => {
    const g = gridAt(x, z);
    if (!g || !map) return false;
    toGrid(g, x, z, o);
    const i = Math.floor(o[0] / g.cu),
      j = Math.floor(o[1] / g.cv),
      q = map.index(g, i, j);
    return q >= 0 && inStreet(g, i, j, o[0] - i * g.cu, o[1] - j * g.cv, map.d[q + 1], 1.5);
  };
}

/** Sort fence segments into 1 km squares, relative to their centres. */
function clusters(w: number[], y: number) {
  const m = new Map<string, { x: number; z: number; w: number[] }>();
  for (let i = 0; i < w.length; i += 8) {
    const x = Math.round(w[i] / 1000) * 1000,
      z = Math.round(w[i + 2] / 1000) * 1000,
      k = x + ' ' + z;
    let c = m.get(k);
    if (!c) m.set(k, (c = { x, z, w: [] }));
    c.w.push(w[i] - x, w[i + 1] - y, w[i + 2] - z, w[i + 3] - x, w[i + 4] - y, w[i + 5] - z, w[i + 6], w[i + 7]);
  }
  return [...m.values()].map((c) => ({ x: c.x, z: c.z, w: new Float32Array(c.w) }));
}
