// Packs tools/aircraft/out into public/assets/aircraft: Meshopt-compressed GLB with LOD index sets,
// plus the runtime manifest.  usage: node tools/aircraft/pack.mjs [name, default f22] [destination]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { stitch } from './stitch.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const plane = process.argv[2] ?? 'f22';
const src = path.join(here, plane === 'f22' ? 'out' : `out/${plane}`);
const dst = process.argv[3] ?? path.join(here, '../../public/assets/aircraft');
fs.mkdirSync(dst, { recursive: true });
await MeshoptEncoder.ready;
await MeshoptSimplifier.ready;

const man = JSON.parse(fs.readFileSync(path.join(src, 'aircraft.json')));
const bin = fs.readFileSync(path.join(src, 'aircraft.bin'));

// target triangle ratios per group; LOD0 is always the full mesh
const LODS = {
  air: [
    [0.34, 0.0016],
    [0.11, 0.006],
    [0.028, 0.03],
  ],
  gear: [
    [0.3, 0.002],
    [0.08, 0.008],
  ],
  glass: [
    [0.35, 0.002],
    [0.1, 0.008],
  ],
  cockpit: [
    [0.3, 0.004],
    [0.08, 0.02],
  ],
  pilot: [
    [0.32, 0.004],
    [0.08, 0.02],
  ],
  head: [
    [0.34, 0.004],
    [0.08, 0.02],
  ],
  screens: [],
  hudglass: [[0.12, 0.01]],
};
const POS_SCALE = 12; // metres represented by a normalised int16 of 1.0

const gltf = {
  asset: { version: '2.0', generator: 'PROJECT RAPTOR aircraft pipeline' },
  scene: 0,
  scenes: [{ nodes: [] }],
  nodes: [],
  meshes: [],
  accessors: [],
  bufferViews: [],
  buffers: [{ byteLength: 0 }, { byteLength: 0, extensions: { EXT_meshopt_compression: { fallback: true } } }],
  extensionsUsed: ['EXT_meshopt_compression', 'KHR_mesh_quantization'],
  extensionsRequired: ['EXT_meshopt_compression', 'KHR_mesh_quantization'],
};
const out = [];
let outLen = 0,
  fallback = 0;

function view(data, count, stride, mode, target) {
  const enc = MeshoptEncoder.encodeGltfBuffer(data, count, stride, mode);
  const pad = (4 - (enc.length % 4)) % 4;
  const v = {
    buffer: 1,
    byteOffset: fallback,
    byteLength: count * stride,
    target,
    extensions: {
      EXT_meshopt_compression: {
        buffer: 0,
        byteOffset: outLen,
        byteLength: enc.length,
        byteStride: stride,
        count,
        mode,
      },
    },
  };
  if (mode === 'ATTRIBUTES') v.byteStride = stride;
  out.push(Buffer.from(enc), Buffer.alloc(pad));
  outLen += enc.length + pad;
  fallback += count * stride + ((4 - ((count * stride) % 4)) % 4);
  gltf.bufferViews.push(v);
  return gltf.bufferViews.length - 1;
}
function accessor(a) {
  gltf.accessors.push(a);
  return gltf.accessors.length - 1;
}

const info = {};
for (const [name, g] of Object.entries(man.groups)) {
  let o = g.offset;
  const take = (T, n) => {
    const b = bin.buffer.slice(bin.byteOffset + o, bin.byteOffset + o + n * T.BYTES_PER_ELEMENT);
    o += Math.ceil((n * T.BYTES_PER_ELEMENT) / 4) * 4;
    return new T(b);
  };
  const raw = {
    pos: take(Float32Array, g.verts * 3),
    nor: take(Float32Array, g.verts * 3),
    uv: take(Float32Array, g.verts * 2),
    uv2: take(Float32Array, g.verts * 2),
    ids: take(Uint8Array, g.verts * 4),
    idx: take(Uint32Array, g.tris * 3),
  };
  const { pos, nor, uv, uv2, ids, idx, stats } = stitch(raw, { step: POS_SCALE / 32767, inherit: plane !== 'f22' }),
    n = pos.length / 3;
  console.log(name, JSON.stringify(stats));
  // --- LODs share the vertex buffer. Views from afar have flat webs in place of the noses and coves of the control surfaces
  const kind = new Uint8Array(man.materials.map((m) => (plane === 'f22' && (m === 'nose' || m === 'cove') ? 0 : m === 'web' ? 2 : 1))),
    only = (T, of, ks) => {
      const r = [];
      for (const k of ks)
        for (let i = 0; i < T.length; i += 3) if (kind[of[T[i] * 4 + 1]] === k) r.push(T[i], T[i + 1], T[i + 2]);
      return new Uint32Array(r);
    };
  const sets = [idx];
  const attr = new Float32Array(n * 5);
  for (let i = 0; i < n; i++) {
    attr[i * 5] = nor[i * 3];
    attr[i * 5 + 1] = nor[i * 3 + 1];
    attr[i * 5 + 2] = nor[i * 3 + 2];
    attr[i * 5 + 3] = uv[i * 2] * 8;
    attr[i * 5 + 4] = uv[i * 2 + 1] * 8;
  }
  let prev = only(idx, ids, [1, 2]);
  for (const [ratio, err] of LODS[name] ?? []) {
    const target = Math.max(12, Math.floor((idx.length / 3) * ratio) * 3);
    let [res, e] = MeshoptSimplifier.simplifyWithAttributes(
      prev,
      pos,
      3,
      attr,
      5,
      [0.25, 0.25, 0.25, 0.1, 0.1],
      null,
      target,
      err,
      ['ErrorAbsolute' in {} ? 'ErrorAbsolute' : 'Prune'].filter(Boolean),
    );
    if (res.length > target * 1.6) [res, e] = MeshoptSimplifier.simplify(prev, pos, 3, target, err * 2, ['Prune']);
    sets.push(new Uint32Array(res));
    prev = new Uint32Array(res);
  }
  // --- reorder for cache and fetch, using LOD0
  const [remap, unique] = MeshoptEncoder.reorderMesh(sets[0], true, true);
  for (let k = 1; k < sets.length; k++) for (let i = 0; i < sets[k].length; i++) sets[k][i] = remap[sets[k][i]];
  const P = new Int16Array(unique * 4),
    N = new Int8Array(unique * 4),
    U = new Uint16Array(unique * 2),
    W = new Uint16Array(unique * 2),
    I = new Uint8Array(unique * 4);
  const lo = [1e9, 1e9, 1e9],
    hi = [-1e9, -1e9, -1e9];
  for (let i = 0; i < n; i++) {
    const j = remap[i];
    if (j === 0xffffffff) continue;
    for (let k = 0; k < 3; k++) {
      const q = Math.round((pos[i * 3 + k] / POS_SCALE) * 32767);
      P[j * 4 + k] = q;
      lo[k] = Math.min(lo[k], q);
      hi[k] = Math.max(hi[k], q);
      N[j * 4 + k] = Math.round(Math.max(-1, Math.min(1, nor[i * 3 + k])) * 127);
    }
    for (let k = 0; k < 2; k++) {
      U[j * 2 + k] = Math.round(Math.max(0, Math.min(1, uv[i * 2 + k])) * 65535);
      W[j * 2 + k] = Math.round(Math.max(0, Math.min(1, uv2[i * 2 + k])) * 65535);
    }
    for (let k = 0; k < 4; k++) I[j * 4 + k] = ids[i * 4 + k];
  }
  // the full mesh keeps its noses and coves first and the webs last, so that either set can be left out by drawing a range
  const near = only(sets[0], I, [0]).length,
    far = only(sets[0], I, [2]).length;
  sets[0] = only(sets[0], I, [0, 1, 2]);
  const u8 = (a) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  const attributes = {
    POSITION: accessor({
      bufferView: view(u8(P), unique, 8, 'ATTRIBUTES', 34962),
      componentType: 5122,
      normalized: true,
      count: unique,
      type: 'VEC3',
      min: lo.map((v) => v / 32767),
      max: hi.map((v) => v / 32767),
    }),
    NORMAL: accessor({
      bufferView: view(u8(N), unique, 4, 'ATTRIBUTES', 34962),
      componentType: 5120,
      normalized: true,
      count: unique,
      type: 'VEC3',
    }),
    TEXCOORD_0: accessor({
      bufferView: view(u8(U), unique, 4, 'ATTRIBUTES', 34962),
      componentType: 5123,
      normalized: true,
      count: unique,
      type: 'VEC2',
    }),
    TEXCOORD_1: accessor({
      bufferView: view(u8(W), unique, 4, 'ATTRIBUTES', 34962),
      componentType: 5123,
      normalized: true,
      count: unique,
      type: 'VEC2',
    }),
    _IDS: accessor({
      bufferView: view(u8(I), unique, 4, 'ATTRIBUTES', 34962),
      componentType: 5121,
      count: unique,
      type: 'VEC4',
    }),
  };
  const lods = sets.map((s, k) => {
    const re = MeshoptEncoder.reorderMesh(new Uint32Array(s), true, false) && s;
    const mesh = {
      name: `${name}_lod${k}`,
      primitives: [
        {
          attributes,
          indices: accessor({
            bufferView: view(u8(new Uint32Array(re)), s.length, 4, 'TRIANGLES', 34963),
            componentType: 5125,
            count: s.length,
            type: 'SCALAR',
          }),
        },
      ],
    };
    gltf.meshes.push(mesh);
    gltf.nodes.push({ name: mesh.name, mesh: gltf.meshes.length - 1, scale: [POS_SCALE, POS_SCALE, POS_SCALE] });
    gltf.scenes[0].nodes.push(gltf.nodes.length - 1);
    return s.length / 3;
  });
  info[name] = { verts: unique, lods, near, far };
}
gltf.buffers[0].byteLength = outLen;
gltf.buffers[1].byteLength = fallback;
let json = Buffer.from(JSON.stringify(gltf));
json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
const body = Buffer.concat(out);
const head = Buffer.alloc(12);
head.write('glTF', 0);
head.writeUInt32LE(2, 4);
head.writeUInt32LE(12 + 8 + json.length + 8 + body.length, 8);
const ch = (len, type) => {
  const b = Buffer.alloc(8);
  b.writeUInt32LE(len, 0);
  b.writeUInt32LE(type, 4);
  return b;
};
fs.writeFileSync(
  path.join(dst, `${plane}.glb`),
  Buffer.concat([head, ch(json.length, 0x4e4f534a), json, ch(body.length, 0x004e4942), body]),
);
man.groups = info;
man.positionScale = POS_SCALE;
fs.writeFileSync(path.join(dst, `${plane}.json`), JSON.stringify(man));
console.log(info, 'glb', (fs.statSync(path.join(dst, `${plane}.glb`)).size / 1024).toFixed(0) + ' KB');
