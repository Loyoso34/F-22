/** Reads and writes public/assets/world/rivers.bin: number of rivers and points, first point of every river, then the points. */

export type River = [x: number, z: number, width: number, level: number][]; // metres
/** The courses in rivers.bin. */
export function read(d: Uint8Array): River[] {
  const v = new DataView(d.buffer, d.byteOffset),
    n = v.getUint32(0, true),
    b = 12 + n * 4;
  return Array.from({ length: n }, (_, r) => {
    const i0 = v.getUint32(8 + r * 4, true),
      i1 = v.getUint32(12 + r * 4, true);
    return Array.from({ length: i1 - i0 }, (_, i) => {
      const o = b + (i0 + i) * 16;
      return [0, 4, 8, 12].map((k) => v.getFloat32(o + k, true)) as River[number];
    });
  });
}
export function write(R: River[]): Uint8Array {
  const total = R.reduce((s, r) => s + r.length, 0),
    b = 12 + R.length * 4,
    d = new Uint8Array(b + total * 16),
    v = new DataView(d.buffer);
  v.setUint32(0, R.length, true);
  v.setUint32(4, total, true);
  let i = 0;
  R.forEach((r, k) => {
    v.setUint32(8 + k * 4, i, true);
    for (const p of r) (p.forEach((q, j) => v.setFloat32(b + i * 16 + j * 4, q, true)), i++);
  });
  v.setUint32(8 + R.length * 4, i, true);
  return d;
}
