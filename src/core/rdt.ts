/** Decoder for the project's lossless texture container (tools/lib/rdt.py). Free of DOM and renderer imports: workers use it. */
export interface Rdt {
  w: number;
  h: number;
  c: number;
  data: Uint8Array | Uint16Array;
}
/** Decode the lossless texture container written by tools/lib/rdt.py. */
export async function decodeRdt(b: Uint8Array): Promise<Rdt> {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (v.getUint32(0, true) !== 0x31544452) throw new Error('bad texture header');
  const w = v.getUint16(4, true),
    h = v.getUint16(6, true),
    c = b[8],
    bps = b[9],
    filt = b[10];
  const ds = new DecompressionStream('deflate');
  const raw = new Uint8Array(
    await new Response(new Blob([b.subarray(12) as never]).stream().pipeThrough(ds)).arrayBuffer(),
  );
  const n = w * h,
    out = bps === 1 ? new Uint8Array(n * c) : new Uint16Array(n * c);
  let p = 0;
  for (let k = 0; k < c; k++) {
    const hi = p,
      lo = p + n;
    p += n * bps;
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const i = row + x;
        let s = bps === 1 ? raw[hi + i] : (raw[hi + i] << 8) | raw[lo + i];
        if (filt === 2) s = s & 1 ? -((s + 1) >> 1) : s >> 1;
        if (filt) {
          const L = x ? out[(i - 1) * c + k] : 0,
            U = y ? out[(i - w) * c + k] : 0,
            D = x && y ? out[(i - w - 1) * c + k] : 0;
          s += L + U - D;
        }
        out[i * c + k] = s; // typed array wraps to the sample size
      }
    }
  }
  return { w, h, c, data: out };
}
