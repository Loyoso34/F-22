import * as THREE from 'three/webgpu';
import { attribute, floor, fract, ivec2, length, mix, saturate, textureLoad, vec2, vec3 } from '../render/tsl';
import type { N } from '../render/tsl';
import type { FrameUniforms } from '../render/lighting';
import type { TileStore } from './store';
import { BORDER, HN, QUADS, TN } from './tilegen';
import { STRIDE } from './quadtree';
import type { PatchList } from './quadtree';

/** Quads per patch side. Rugged ground and coasts use four patches per tile instead of one: tiny triangles are what multisampling pays for. */
export const GRID = 16;
/** Grid of GRID x GRID quads on 0..1 with an optional skirt (third component 1 marks skirt vertices). */
function gridGeometry(skirt: boolean): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry(), n = GRID + 1, P: number[] = [], I: number[] = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) P.push(i / GRID, 0, j / GRID);
  for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) { const a = j * n + i, b = a + 1, c = a + n, d = c + 1; if ((i + j) & 1) I.push(a, c, b, b, c, d); else I.push(a, c, d, a, d, b); }
  if (skirt) {
    const edge = (f: (k: number) => number, flip: boolean) => { const s = P.length / 3; for (let k = 0; k < n; k++) { const v = f(k) * 3; P.push(P[v], 1, P[v + 2]); } for (let k = 0; k < GRID; k++) { const a = f(k), b = f(k + 1), c = s + k, d = c + 1; if (flip) I.push(a, b, c, b, d, c); else I.push(a, c, b, b, c, d); } };
    edge((k) => k, false); edge((k) => (n - 1) * n + k, true); edge((k) => k * n, true); edge((k) => k * n + n - 1, false);
  }
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3)); g.setIndex(new THREE.BufferAttribute(new Uint16Array(I), 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity); return g;
}
/** Instanced patches: geometry plus the shader functions that place their vertices. */
export class PatchMesh {
  readonly geometry: THREE.InstancedBufferGeometry; private readonly buf: THREE.InstancedInterleavedBuffer;
  constructor(readonly list: PatchList, skirt: boolean) {
    const g = (this.geometry = gridGeometry(skirt)); const b = (this.buf = new THREE.InstancedInterleavedBuffer(list.data, STRIDE, 1)); b.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < 4; i++) g.setAttribute('i' + i, new THREE.InterleavedBufferAttribute(b, 4, i * 4));
    g.instanceCount = 0;
  }
  sync() { this.geometry.instanceCount = this.list.count; if (this.list.count) { this.buf.clearUpdateRanges(); this.buf.addUpdateRange(0, this.list.count * STRIDE); this.buf.needsUpdate = true; } }
}
export interface PatchVertex { p: N; k: N; own: N; par: N; parent: N; skirt: N; size: N; spacing: N; }
/** Texture coordinates of a tile-space position 0..1, inside the two-texel border. */
export const tileUv = (q: N): N => q.mul(QUADS).add(BORDER).div(TN);
/** Morphed vertex position on the water plane (y = 0) and the data needed to sample both detail levels. */
export function patchVertex(f: FrameUniforms): PatchVertex {
  const a = attribute('position', 'vec3'), i0 = attribute('i0', 'vec4'), i1 = attribute('i1', 'vec4'), i2 = attribute('i2', 'vec4'), i3 = attribute('i3', 'vec4');
  // distance decides how far this vertex has moved towards the coarser grid (R is where the parent patch takes over)
  const raw = i0.xy.add(a.xz.mul(i0.z)), mid = i3.z.add(i3.w).mul(0.5), dv = vec3(raw.x, mid, raw.y).sub(f.camPos), hy = i3.w.sub(i3.z).mul(0.5);
  const d = length(vec3(dv.x, dv.y.abs().sub(hy).max(0), dv.z)), k = saturate(d.div(i0.w).sub(0.62).div(0.34)).toVar();
  const g = a.xz.mul(GRID), odd = fract(g.mul(0.5)).mul(2), q = g.sub(odd.mul(k)).div(GRID).toVar();
  const w = i0.xy.add(q.mul(i0.z));
  return { p: vec3(w.x, 0, w.y), k, own: vec3(i1.xy.add(q.mul(i1.z)), i1.w), par: vec3(i2.xy.add(q.mul(i2.z)), i2.w), parent: i3.x, skirt: a.y, size: i0.z, spacing: i0.z.div(GRID) };
}
/** Bilinear height from the tile array: x own detail, y parent's detail. */
export function tileHeight(s: TileStore, uvl: N): N {
  const t = uvl.xy.mul(HN - 1).clamp(0, HN - 1.0001), b = floor(t).toVar(), f = t.sub(b).toVar(), l = uvl.z.toInt();
  const at = (x: number, y: number) => textureLoad(s.heights, ivec2(b.add(vec2(x, y))).min(ivec2(HN - 1)), 0).depth(l).xy;
  return mix(mix(at(0, 0), at(1, 0), f.x), mix(at(0, 1), at(1, 1), f.x), f.y);
}
export const morphed = (h: N, v: PatchVertex): N => mix(h.x, h.y, v.k.mul(v.parent)).toVar();
