/** Builds everything that stands on an airfield. Paved ground needs no mesh, see surface.ts. */
import { MeshBuf, coarse, gather, join } from '../city/mesh';
import { LightList } from '../render/lights';
import { Clutter, bulkhead, perimeter, signs } from './detail';
import { SDF_CELL, SDF_RANGE, fieldFrame, fieldSdf } from './surface';
import { glowMap, lighting } from './lighting';
import { lines } from './markings';
import { base } from './airbase';
import { airport } from './airport';
import { lake } from './drylake';
import { hyp } from '../core/math';
import type { MeshData } from '../city/mesh';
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
  }[];
  /** fence: segments as for makeWires, in clusters */
  wires: { x: number; z: number; w: Float32Array }[];
  decals: { x: number; z: number; m: MeshData }[];
  lights: Float32Array;
  lx: number;
  lz: number;
  solids: Solid[];
  glow: Uint8Array;
}

/** Build all geometry and lights for one airfield. */
export function buildField(a: Airfield, shape: WorldShape): FieldBuild {
  const sdf = fieldSdf(a),
    fr = fieldFrame(a),
    cxz = a.runways[0],
    lx = Math.round(cxz.x * 1000),
    lz = Math.round(cxz.z * 1000),
    L = new LightList(),
    S: Solid[] = [],
    M: number[] = [],
    parts: FieldBuild['parts'] = [],
    decals: FieldBuild['decals'] = [],
    y = a.elev;
  const distant: FieldBuild['parts'] = [];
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
  const cl = new Clutter();
  lighting(a, L, D, cl);
  lines(a, decals, D);
  signs(a, cl, D);
  if (a.id !== 'mirage') perimeter(a, cl, shape, D); // no fence across the dry lake
  if (a.id === 'halcyon') {
    base(cluster);
    bulkhead(cl, shape, 'ramp', a.elev);
  } else if (a.id === 'solana') airport(a, cluster, decals);
  else lake(a, cluster);
  const ld = L.done();
  for (let i = 0; i < ld.length; i += 12) {
    ld[i] -= lx;
    ld[i + 2] -= lz;
  }
  parts.push(...cl.done(), ...distant);
  // beyond that all buildings are one mesh. It begins early enough for the nearest of them to have been drawn on its own until then.
  const all = gather(distant, lx, lz, 16);
  if (all) {
    const reach = Math.max(...distant.map((p) => hyp(p.x - lx, p.z - lz)));
    parts.push({ x: lx, z: lz, m: all, r0: 14000 - reach, r: 45000, scale: 16 });
  }
  return { sdf, parts, decals, wires: clusters(cl.wires, a.elev), lights: ld, lx, lz, solids: S, glow: glowMap(fr, M) };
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
