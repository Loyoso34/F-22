import { decodeWorld } from '../world/protocol';
import type { InitMsg, Job, ShadeJob } from '../world/protocol';
import { WorldShape } from '../world/shape';
import { skyline } from '../world/horizon';
import { TN, makeTile } from '../world/tilegen';
import { MIPS } from '../world/tilegen';
import { makeDetail } from '../world/detail';
import { makeChart } from '../world/chart';
import { AIRFIELDS } from '../world/design';
import { buildField } from '../airfield/build';
import type { FieldSent } from '../airfield/build';
import { pack, transfer } from '../city/mesh';
import { unwrap, wrap } from '../city/parcel';
import type { Parcel } from '../city/parcel';
import { BlockMap } from '../city/lattice';
import { useRoads } from '../city/corridor';
import { CityPainter } from '../city/paint';
import { buildChunk, buildTown } from '../city/chunk';
import { floor } from '../city/towers/town';
import { makeLeaves } from '../nature/leaves';
import { plantCell } from '../nature/place';
import { buildBridge, buildRoad } from '../city/roadmesh';
import { baseSlices, cloudMap, detailVolume, equalise } from '../weather/cloudnoise';
import { hyp } from '../core/math';

let S: WorldShape, blocks: BlockMap, painter: CityPainter;
const post = (m: unknown, t: Transferable[] = []) => (self as unknown as Worker).postMessage(m, t);
let waiting: Job[] | null = [];

self.onmessage = async (e: MessageEvent<InitMsg | Job>) => {
  const m = e.data;
  if (m.kind === 'init') {
    S = new WorldShape(await decodeWorld(m.files));
    blocks = new BlockMap(S.blocks!);
    useRoads(S.roads);
    painter = new CityPainter(S, blocks);
    const w = waiting!;
    waiting = null;
    post({ kind: 'ready' });
    w.forEach(run);
    return;
  }
  if (waiting) waiting.push(m);
  else run(m);
};
async function run(j: Job) {
  const t0 = performance.now();
  try {
    if (j.kind === 'tile') {
      const t = makeTile(S, j.x0, j.z0, j.size, painter),
        maps = mips(t.maps);
      post(
        {
          id: j.id,
          heights: t.heights,
          maps,
          lo: t.lo,
          hi: t.hi,
          sea: t.sea,
          land: t.land,
          lakes: t.lakes,
          ms: performance.now() - t0,
        },
        [t.heights.buffer, maps.buffer],
      );
    } else if (j.kind === 'shade') {
      const d = shade(j);
      post({ id: j.id, data: d, ms: performance.now() - t0 }, [d.buffer]);
    } else if (j.kind === 'skyline') {
      const t = skyline(S, j.x as number, j.y as number, j.z as number);
      post({ id: j.id, t, ms: performance.now() - t0 }, [t.buffer]);
    } else if (j.kind === 'town') {
      const map = buildTown(S, blocks),
        ground = floor(S, painter);
      post({ id: j.id, map, ground, ms: performance.now() - t0 }, [map.buffer, ground.buffer]);
    } else if (j.kind === 'detail') {
      const d = makeDetail();
      post({ id: j.id, ...d, ms: performance.now() - t0 }, [d.a.buffer, d.b.buffer, d.c.buffer]);
    } else if (j.kind === 'chart') {
      const img = makeChart(S, j.level);
      post({ id: j.id, img }, [img.buffer]);
    } else if (j.kind === 'chunk') {
      const d = buildChunk(S, blocks, j.level as number, j.cx as number, j.cz as number),
        m = d.m && pack(d.m);
      post({ id: j.id, ...d, m, ms: performance.now() - t0 }, [
        d.solids.buffer,
        d.lights.buffer,
        d.cars.buffer,
        d.parked.buffer,
        ...(m ? transfer(m) : []),
      ]);
    } else if (j.kind === 'trees') {
      const d = plantCell(S, blocks, j.cx as number, j.cz as number);
      post({ id: j.id, ...d, ms: performance.now() - t0 }, [d.pos.buffer, d.aux.buffer]);
    } else if (j.kind === 'road' || j.kind === 'bridge') {
      const [path, n, lod] = [j.path, j.n, j.lod] as number[],
        d = j.kind === 'road' ? buildRoad(S, path, n, lod, j.count as number) : buildBridge(S, path, n, lod),
        m = d.m && pack(d.m);
      post({ id: j.id, ...d, m, ms: performance.now() - t0 }, [
        d.lights.buffer,
        d.wires.buffer,
        d.solids.buffer,
        ...(m ? transfer(m) : []),
      ]);
    } else if (j.kind === 'cloud') {
      const d =
        j.part === 'base'
          ? baseSlices(j.z0 as number, j.z1 as number)
          : j.part === 'detail'
            ? equalise(detailVolume())
            : cloudMap();
      post({ id: j.id, d, ms: performance.now() - t0 }, [d.buffer]);
    } else if (j.kind === 'leaves') {
      const d = makeLeaves();
      post({ id: j.id, d, ms: performance.now() - t0 }, [d.buffer]);
    } else if (j.kind === 'field') {
      const d = buildField(
          AIRFIELDS.find((a) => a.id === j.field)!,
          S,
        ),
        decals = d.decals.map((p) => ({ ...p, m: pack(p.m) })),
        parts: FieldSent['parts'] = [];
      // one after the other: each is let go before the next one takes its room
      for (const p of d.parts.splice(0)) parts.push({ ...p, m: await wrap(pack(p.m)) });
      post({ id: j.id, ...d, parts, decals, ms: performance.now() - t0 }, [
        d.sdf.buffer,
        d.glow.buffer,
        d.lights.buffer,
        d.signals.buffer,
        ...d.wires.map((w) => w.w.buffer),
        ...parts.map((p) => p.m.z.buffer),
        ...decals.flatMap((p) => transfer(p.m)),
      ]);
    } else if (j.kind === 'open') {
      const m = await unwrap(j.m as Parcel);
      post(
        { id: j.id, ...m, ms: performance.now() - t0 },
        [m.v, m.idx].flatMap((a) => (a ? [a.buffer] : [])),
      );
    }
  } catch (x) {
    post({ id: j.id, error: String((x as Error)?.stack ?? x) });
  }
}

/** Append box-filtered mip levels: [map0 mip0..n, map1 mip0..n]. */
function mips(src: Uint8Array): Uint8Array {
  let tot = 0;
  for (let l = 0; l < MIPS; l++) tot += (TN >> l) ** 2 * 4;
  const o = new Uint8Array(tot * 2);
  for (let k = 0; k < 2; k++) {
    let at = k * tot,
      n = TN;
    o.set(src.subarray(k * TN * TN * 4, (k + 1) * TN * TN * 4), at);
    for (let l = 1; l < MIPS; l++) {
      const m = TN >> l,
        p = at;
      at += n * n * 4;
      for (let y = 0; y < m; y++)
        for (let x = 0; x < m; x++)
          for (let c = 0; c < 4; c++) {
            const a = p + (2 * y * n + 2 * x) * 4 + c;
            o[at + (y * m + x) * 4 + c] = (o[a] + o[a + 4] + o[a + n * 4] + o[a + n * 4 + 4] + 2) >> 2;
          }
      n = m;
    }
  }
  return o;
}

/** For each texel, the height below which the light is hidden by terrain further along its direction. */
function shade(j: ShadeJob): Float32Array {
  const n = 512,
    out = new Float32Array(n * n * 2),
    h = new Float32Array(n * n),
    a = new Float32Array(n * n);
  j.sizes.forEach((size, lv) => {
    const c = size / n,
      x0 = j.cx - size / 2 + c / 2,
      z0 = j.cz - size / 2 + c / 2,
      H = out.subarray(lv * n * n, (lv + 1) * n * n);
    S.macro.grid(x0, z0, c, n, n, h);
    for (const r of [S.metro, S.canyon]) {
      if (x0 + size < r.x0 || z0 + size < r.z0 || x0 > r.x0 + r.size || z0 > r.z0 + r.size) continue;
      r.grid(x0, z0, c, n, n, a);
      for (let v = 0, k = 0; v < n; v++)
        for (let u = 0; u < n; u++, k++) {
          const q = r.inside(x0 + u * c, z0 + v * c);
          if (q > 300) h[k] = a[k];
        }
    }
    const major = Math.abs(j.dx) >= Math.abs(j.dz),
      s = major ? Math.sign(j.dx) : Math.sign(j.dz),
      sl = major ? j.dz / Math.abs(j.dx) : j.dx / Math.abs(j.dz),
      step = c * hyp(1, sl) * j.tan;
    const at = (p: number, q: number) => (major ? q * n + p : p * n + q);
    for (let i = 0; i < n; i++) {
      const p = s > 0 ? n - 1 - i : i,
        pp = p + s; // walk away from the light
      for (let q = 0; q < n; q++) {
        if (i === 0) {
          H[at(p, q)] = -1000;
          continue;
        }
        const f = q + sl,
          q0 = Math.floor(f),
          t = f - q0,
          A = Math.min(n - 1, Math.max(0, q0)),
          B = Math.min(n - 1, Math.max(0, q0 + 1)),
          ka = at(pp, A),
          kb = at(pp, B);
        H[at(p, q)] = Math.max(h[ka], H[ka]) * (1 - t) + Math.max(h[kb], H[kb]) * t - step;
      }
    }
  });
  return out;
}
