import * as THREE from 'three/webgpu';
import { attribute, float, floor, fract, ivec2, length, mix, saturate, textureLoad, vec2, vec3 } from '../render/tsl';
import type { N } from '../render/tsl';
import type { FrameUniforms } from '../render/lighting';
import type { TileStore } from './store';
import { BORDER, HN, QUADS, TN } from './tilegen';
import { STRIDE } from './quadtree';
import type { PatchList } from './quadtree';

/** Quads per patch side. Rugged ground and coasts use four patches per tile instead of one: tiny triangles are what multisampling pays for. */
export const GRID = 16;
/**
 * Triangles for a mirror image, which is drawn small: half as many quads each way and no skirt. Along the rim all vertices stay in use, so
 * that patches of different sizes still meet.
 */
function coarser(I: number[]) {
  const n = GRID + 1,
    m = GRID / 2 - 1,
    at = (i: number, j: number) => j * n + i;
  for (let j = 0; j <= m; j++)
    for (let i = 0; i <= m; i++) {
      const x = i * 2,
        z = j * 2,
        loop = [
          at(x, z),
          i ? -1 : at(x, z + 1),
          at(x, z + 2),
          j < m ? -1 : at(x + 1, z + 2),
          at(x + 2, z + 2),
          i < m ? -1 : at(x + 2, z + 1),
          at(x + 2, z),
          j ? -1 : at(x + 1, z),
        ],
        // a fan around a corner that has no vertex of the rim next to it
        from = ((i + j) & 1 ? [2, 6, 0, 4] : [0, 4, 2, 6]).find((k) => loop[(k + 7) % 8] < 0 && loop[(k + 1) % 8] < 0)!,
        p = [...loop.slice(from), ...loop.slice(0, from)].filter((q) => q >= 0);
      for (let k = 1; k < p.length - 1; k++) I.push(p[0], p[k], p[k + 1]);
    }
}
/** Grid of GRID x GRID quads on 0..1 with an optional skirt (third component 1 marks skirt vertices). */
function gridGeometry(skirt: boolean): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry(),
    n = GRID + 1,
    P: number[] = [],
    I: number[] = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) P.push(i / GRID, 0, j / GRID);
  for (let j = 0; j < GRID; j++)
    for (let i = 0; i < GRID; i++) {
      const a = j * n + i,
        b = a + 1,
        c = a + n,
        d = c + 1;
      if ((i + j) & 1) I.push(a, c, b, b, c, d);
      else I.push(a, c, d, a, d, b);
    }
  if (skirt) {
    const edge = (f: (k: number) => number, flip: boolean) => {
      const s = P.length / 3;
      for (let k = 0; k < n; k++) {
        const v = f(k) * 3;
        P.push(P[v], 1, P[v + 2]);
      }
      for (let k = 0; k < GRID; k++) {
        const a = f(k),
          b = f(k + 1),
          c = s + k,
          d = c + 1;
        if (flip) I.push(a, b, c, b, d, c);
        else I.push(a, c, b, b, c, d);
      }
    };
    edge((k) => k, false);
    edge((k) => (n - 1) * n + k, true);
    edge((k) => k * n, true);
    edge((k) => k * n + n - 1, false);
  }
  const fine = I.length;
  if (skirt) coarser(I);
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
  g.setIndex(new THREE.BufferAttribute(new Uint16Array(I), 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);
  g.setDrawRange(0, fine);
  return g;
}
/** Instanced patches: geometry plus the shader functions that place their vertices. */
export class PatchMesh {
  readonly geometry: THREE.InstancedBufferGeometry;
  private readonly buf: THREE.InstancedInterleavedBuffer;
  private readonly fine: number;
  constructor(
    readonly list: PatchList,
    skirt: boolean,
  ) {
    const g = (this.geometry = gridGeometry(skirt));
    const b = (this.buf = new THREE.InstancedInterleavedBuffer(list.data, STRIDE, 1));
    for (let i = 0; i < 4; i++) g.setAttribute('i' + i, new THREE.InterleavedBufferAttribute(b, 4, i * 4));
    g.instanceCount = 0;
    this.fine = g.drawRange.count;
  }
  /** Takes the triangles for a mirror image from now on, or those for the picture itself. */
  view(mirror: boolean) {
    const { fine, geometry: g } = this;
    if (mirror) g.setDrawRange(fine, g.index!.count - fine);
    else g.setDrawRange(0, fine);
  }
  sync() {
    this.geometry.instanceCount = this.list.count;
    if (this.list.count) {
      this.buf.clearUpdateRanges();
      this.buf.addUpdateRange(0, this.list.count * STRIDE);
      this.buf.needsUpdate = true;
    }
  }
}
export interface PatchVertex {
  p: N;
  k: N;
  own: N;
  par: N;
  parent: N;
  skirt: N;
  size: N;
  spacing: N;
}
/** Texture coordinates of a tile-space position 0..1, inside the two-texel border. */
export const tileUv = (q: N): N => q.mul(QUADS).add(BORDER).div(TN);
/**
 * Morphed vertex position on the water plane (y = 0) and the data needed to sample both detail levels. A quarter patch that belongs to the
 * next level has twice as many vertices as its neighbours: on land the extra ones lie on straight lines between samples of the same tile,
 * but waves bend in between, so for `waves` they collapse onto the grid of that level, which leaves no gaps.
 */
export function patchVertex(f: FrameUniforms, waves = false): PatchVertex {
  const a = attribute('position', 'vec3'),
    i0 = attribute('i0', 'vec4'),
    i1 = attribute('i1', 'vec4'),
    i2 = attribute('i2', 'vec4'),
    i3 = attribute('i3', 'vec4');
  // distance decides how far this vertex has moved towards the coarser grid, by the same measure as the quadtree (i0.w is where the parent patch takes over)
  const step = waves ? i3.w : float(1),
    all = a.xz.mul(GRID),
    g = (waves ? all.sub(fract(all.div(step)).mul(step)) : all).toVar();
  const raw = i0.xy.add(g.mul(i0.z.div(GRID))).sub(f.camPos.xz),
    k = saturate(
      length(vec3(raw.x, i3.z, raw.y))
        .div(i0.w)
        .sub(i3.y)
        .div(float(0.98).sub(i3.y)),
    ).toVar();
  const odd = fract(g.div(step.mul(2))).mul(step.mul(2)),
    q = g.sub(odd.mul(k)).div(GRID).toVar();
  const w = i0.xy.add(q.mul(i0.z));
  return {
    p: vec3(w.x, 0, w.y),
    k,
    own: vec3(i1.xy.add(q.mul(i1.z)), i1.w),
    par: vec3(i2.xy.add(q.mul(i2.z)), i2.w),
    parent: i3.x,
    skirt: a.y.mul(i0.z.mul(0.018).add(i3.w.mul(0.3)).min(i0.z.mul(0.2))),
    size: i0.z,
    spacing: waves ? i0.z.div(GRID).mul(step).mul(k.add(1)) : i0.z.div(GRID),
  };
}
/** Bilinear height from the tile array: x own detail, y parent's detail. */
export function tileHeight(s: TileStore, uvl: N): N {
  const t = uvl.xy.mul(HN - 1).clamp(0, HN - 1.0001),
    b = floor(t).toVar(),
    f = t.sub(b).toVar(),
    l = uvl.z.toInt();
  const at = (x: number, y: number) =>
    textureLoad(s.heights, ivec2(b.add(vec2(x, y))).min(ivec2(HN - 1)), 0).depth(l).xy;
  return mix(mix(at(0, 0), at(1, 0), f.x), mix(at(0, 1), at(1, 1), f.x), f.y);
}
export const morphed = (h: N, v: PatchVertex): N => mix(h.x, h.y, v.k.mul(v.parent)).toVar();
