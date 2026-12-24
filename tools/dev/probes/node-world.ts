import fs from 'node:fs';
import zlib from 'node:zlib';
import { decodeRdt } from '../../../src/core/rdt';
import { WorldShape } from '../../../src/world/shape';

const D = 'public/assets/world/';
/** Load the world data in Node, as the browser workers do. */
export async function loadWorld() {
  const r = (f: string) => decodeRdt(new Uint8Array(fs.readFileSync(D + f)));
  const [macro, metro, canyon, biome] = await Promise.all(['macro.rdt', 'metro.rdt', 'canyon.rdt', 'biome.rdt'].map(r));
  return {
    macro,
    metro,
    canyon,
    biome,
    rivers: new Uint8Array(fs.readFileSync(D + 'rivers.bin')),
    meta: JSON.parse(fs.readFileSync(D + 'terrain.json', 'utf8')),
  };
}
export const loadShape = async () => new WorldShape(await loadWorld());
/** Minimal PNG writer (RGB). */
export function png(file: string, w: number, h: number, rgb: Uint8Array | Uint8ClampedArray) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) Buffer.from(rgb.buffer, rgb.byteOffset + y * w * 3, w * 3).copy(raw, y * (w * 3 + 1) + 1);
  const T = new Uint32Array(256).map((_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n;
  });
  const crc = (b: Buffer) => {
    let c = ~0;
    for (const x of b) c = T[(c ^ x) & 255] ^ (c >>> 8);
    return ~c >>> 0;
  };
  const chunk = (t: string, d: Buffer) => {
    const o = Buffer.alloc(12 + d.length);
    o.writeUInt32BE(d.length, 0);
    o.write(t, 4);
    d.copy(o, 8);
    o.writeUInt32BE(crc(o.subarray(4, 8 + d.length)), 8 + d.length);
    return o;
  };
  const hd = Buffer.alloc(13);
  hd.writeUInt32BE(w, 0);
  hd.writeUInt32BE(h, 4);
  hd.set([8, 2, 0, 0, 0], 8);
  fs.writeFileSync(
    file,
    Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk('IHDR', hd),
      chunk('IDAT', zlib.deflateSync(raw)),
      chunk('IEND', Buffer.alloc(0)),
    ]),
  );
}
