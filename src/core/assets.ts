import * as THREE from 'three/webgpu';
import { MeshoptDecoder } from 'meshoptimizer/decoder';

/** Fetches files with byte-accurate progress. All paths are relative to the page, so any Pages sub-path works. */
export class AssetLoader {
  private total = 0; private done = 0; private readonly sizes = new Map<string, number>();
  onProgress?: (fraction: number, file: string) => void;
  constructor(private readonly base = new URL('assets/', document.baseURI).href) {}
  /** Declare expected sizes up front so progress is genuine from the first byte. */
  expect(files: Record<string, number>) { for (const [k, v] of Object.entries(files)) { this.sizes.set(k, v); this.total += v; } }

  async bytes(path: string): Promise<Uint8Array> {
    let last: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try { return await this.fetchOnce(path); } catch (e) { last = e; await new Promise((r) => setTimeout(r, 400 * (attempt + 1))); }
    }
    throw new Error(`Could not load ${path}: ${last instanceof Error ? last.message : last}`);
  }
  private async fetchOnce(path: string): Promise<Uint8Array> {
    const res = await fetch(this.base + path);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const size = this.sizes.get(path) ?? 0;
    let got = 0;
    const count = (n: number) => { const d = Math.min(n, Math.max(0, size - got)); got += n; this.done += d; if (this.total) this.onProgress?.(Math.min(1, this.done / this.total), path); };
    if (!res.body) { const b = new Uint8Array(await res.arrayBuffer()); count(size); return b; }
    const parts: Uint8Array[] = []; let len = 0; const rd = res.body.getReader();
    for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); len += value.length; count(value.length); }
    if (got < size) count(size - got);
    const out = new Uint8Array(len); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }
  async json<T>(path: string): Promise<T> { return JSON.parse(new TextDecoder().decode(await this.bytes(path))) as T; }
  async rdt(path: string): Promise<Rdt> { return decodeRdt(await this.bytes(path)); }
}

export interface Rdt { w: number; h: number; c: number; data: Uint8Array | Uint16Array; }
/** Decode the lossless texture container written by tools/lib/rdt.py. */
export async function decodeRdt(b: Uint8Array): Promise<Rdt> {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (v.getUint32(0, true) !== 0x31544452) throw new Error('bad texture header');
  const w = v.getUint16(4, true), h = v.getUint16(6, true), c = b[8], bps = b[9], filt = b[10];
  const ds = new DecompressionStream('deflate');
  const raw = new Uint8Array(await new Response(new Blob([b.subarray(12) as never]).stream().pipeThrough(ds)).arrayBuffer());
  const n = w * h, out = bps === 1 ? new Uint8Array(n * c) : new Uint16Array(n * c);
  let p = 0;
  for (let k = 0; k < c; k++) {
    const hi = p, lo = p + n; p += n * bps;
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const i = row + x;
        let s = bps === 1 ? raw[hi + i] : (raw[hi + i] << 8) | raw[lo + i];
        if (filt) {
          const L = x ? out[(i - 1) * c + k] : 0, U = y ? out[(i - w) * c + k] : 0, D = x && y ? out[(i - w - 1) * c + k] : 0;
          s += L + U - D;
        }
        out[i * c + k] = s;               // typed array wraps to the sample size
      }
    }
  }
  return { w, h, c, data: out };
}

export interface GlbMesh { name: string; geometry: THREE.BufferGeometry; }
/** Minimal reader for the project's own Meshopt-compressed GLB files. */
export async function readGlb(b: Uint8Array): Promise<Map<string, THREE.BufferGeometry>> {
  await MeshoptDecoder.ready;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const jl = v.getUint32(12, true), g = JSON.parse(new TextDecoder().decode(b.subarray(20, 20 + jl)));
  const bin = b.subarray(20 + jl + 8);
  const views = g.bufferViews.map((bv: { extensions: { EXT_meshopt_compression: { byteOffset: number; byteLength: number; byteStride: number; count: number; mode: string } } }) => {
    const e = bv.extensions.EXT_meshopt_compression, out = new Uint8Array(e.count * e.byteStride);
    MeshoptDecoder.decodeGltfBuffer(out, e.count, e.byteStride, bin.subarray(e.byteOffset, e.byteOffset + e.byteLength), e.mode as 'ATTRIBUTES');
    return { data: out, stride: e.byteStride };
  });
  const TYPES: Record<number, new (b: ArrayBuffer) => Int16Array> = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array } as never;
  const NAMES: Record<string, string> = { POSITION: 'position', NORMAL: 'normal', TEXCOORD_0: 'uv', TEXCOORD_1: 'uv1', _IDS: 'ids', COLOR_0: 'color' };
  const cache = new Map<number, THREE.BufferAttribute>();
  const attr = (i: number) => {
    let a = cache.get(i);
    if (!a) {
      const ac = g.accessors[i], bv = views[ac.bufferView], T = TYPES[ac.componentType], arr = new T(bv.data.buffer);
      a = new THREE.BufferAttribute(arr, bv.stride / arr.BYTES_PER_ELEMENT, ac.normalized ?? false);
      if (!ac.normalized) a.gpuType = THREE.IntType as never;
      cache.set(i, a);
    }
    return a;
  };
  const out = new Map<string, THREE.BufferGeometry>();
  for (const m of g.meshes) {
    const p = m.primitives[0], geo = new THREE.BufferGeometry();
    for (const [k, i] of Object.entries(p.attributes as Record<string, number>)) geo.setAttribute(NAMES[k] ?? k.toLowerCase(), attr(i));
    const ix = views[g.accessors[p.indices].bufferView].data;
    const idx = new Uint32Array(ix.buffer), max = geo.getAttribute('position').count;
    geo.setIndex(new THREE.BufferAttribute(max < 65536 ? new Uint16Array(idx) : idx, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 14);
    geo.name = m.name;
    out.set(m.name, geo);
  }
  return out;
}
