/** Meshes that wait, maybe for good, until somebody comes near them: packed they take an eighth of the memory. Free of three.js: workers use it. */
import type { Packed } from './mesh';
import { WORDS } from './mesh';

/** Everything about a mesh but what it is made of, and that as a parcel. */
export interface Parcel extends Omit<Packed, 'v' | 'idx'> {
  z: Uint8Array<ArrayBuffer>;
  /** bits of its indices, none if it shares them, see `quads` */
  bits: 0 | 16 | 32;
  /** bytes it takes on the graphics processor */
  bytes: number;
}
type Contents = Pick<Packed, 'v' | 'idx'>;
const through = async (b: BlobPart, s: CompressionStream | DecompressionStream) =>
  new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(s)).arrayBuffer());

/**
 * A corner has most in common with the one before it, so only what differs is written down, and a lamp is written down like every other lamp,
 * wherever it stands. That makes it eight times as small instead of three.
 */
export async function wrap({ v, idx, ...rest }: Packed): Promise<Parcel> {
  const d = new Uint32Array(v.length + (idx ? Math.ceil((idx.length * idx.BYTES_PER_ELEMENT) / 4) : 0));
  for (let i = 0; i < WORDS; i++) d[i] = v[i];
  for (let i = WORDS; i < v.length; i++) d[i] = v[i] - v[i - WORDS];
  if (idx) {
    const e = list(d, v.length, idx.BYTES_PER_ELEMENT === 2 ? 16 : 32, idx.length);
    for (let i = 0; i < idx.length; i++) e[i] = idx[i] - (i ? idx[i - 1] : 0);
  }
  return {
    ...rest,
    z: await through(d, new CompressionStream('deflate')),
    bits: !idx ? 0 : idx.BYTES_PER_ELEMENT === 2 ? 16 : 32,
    bytes: v.byteLength + (idx?.byteLength ?? 0),
  };
}
const list = (d: Uint32Array<ArrayBuffer>, from: number, bits: number, n: number) =>
  bits === 16 ? new Uint16Array(d.buffer, from * 4, n) : new Uint32Array(d.buffer, from * 4, n);
/** What `wrap` was given. */
export async function unwrap(p: Pick<Parcel, 'z' | 'bits' | 'count' | 'total'>): Promise<Contents> {
  const d = new Uint32Array((await through(p.z, new DecompressionStream('deflate'))).buffer),
    n = p.count * WORDS,
    v = d.slice(0, n);
  for (let i = WORDS; i < n; i++) v[i] += v[i - WORDS];
  if (!p.bits) return { v, idx: null };
  const idx = list(d, n, p.bits, p.total).slice();
  for (let i = 1; i < idx.length; i++) idx[i] += idx[i - 1];
  return { v, idx };
}
