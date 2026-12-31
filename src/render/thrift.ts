import type * as THREE from 'three/webgpu';
import { takeNotes } from './notes';
import type { N } from './tsl';

/**
 * three.js is made for scenes in which anything may change at any time. Here hundreds of things are streamed in, stay as they are and go
 * again, and every picture is put together by the same passes. This is about what three.js would keep, look up or send too often for that.
 */
export function beThrifty(r: THREE.WebGPURenderer) {
  const R = r as N;
  letGo(R.info);
  shareTextures(R._bindings);
  if (R.backend.isWebGPUBackend) {
    lendModules(R.backend);
    inOnePiece(R.backend);
  }
  tablesOnce(R.backend);
  takeNotes(r);
}

/** Vertex data that only the graphics processor needs. */
const given = new WeakSet<object>();
/**
 * The shape of `g` will not change and nothing here reads it again: our copy goes as soon as the graphics processor has its own.
 * three.js would keep both for as long as the shape exists, and a city is hundreds of megabytes of shapes.
 */
export function giveAway(g: THREE.BufferGeometry) {
  for (const a of [...Object.values(g.attributes), g.index] as N[])
    if (a) given.add(a.isInterleavedBufferAttribute ? a.data : a);
}
/** three.js notes the size of new vertex data right after it has handed the data over. Its kind of array is asked for later, its contents are not. */
function letGo(info: N) {
  for (const k of ['createAttribute', 'createIndexAttribute']) {
    const note = info[k];
    info[k] = (a: N) => {
      note.call(info, a);
      if (given.delete(a)) a.array = new a.array.constructor(0);
    };
  }
}

/** Seconds after which a shader's compiled text is let go; by then its pipelines are being built. */
const SOURCE_KEPT = 5;
/**
 * three.js keeps the module of every shader for good, though it is only needed to build pipelines. A hundred and more of them take part of
 * the memory a phone grants a page on the graphics processor, so they go when the pipelines are under way, and come back if one more is needed.
 */
function lendModules(backend: N) {
  backend.createProgram = (p: { stage: string; name: string; code: string }) => {
    let m: GPUShaderModule | null = null;
    backend.get(p).module = {
      entryPoint: 'main',
      get module() {
        if (!m) {
          m = (backend.device as GPUDevice).createShaderModule({ label: `${p.stage}_${p.name}`, code: p.code });
          setTimeout(() => (m = null), SOURCE_KEPT * 1000);
        }
        return m;
      },
    };
  };
}

/**
 * three.js sends every changed parameter of a block on its own, twelve bytes at a time, and arrays of parameters again for every pass, though
 * most are tables that never change. That came to several hundred uploads per picture, each of them a message to another process and often a
 * copy of its own on the graphics processor. So everything from the first change in a block to the last one goes in one piece, and arrays only
 * when there is something new in them.
 */
function inOnePiece(backend: N) {
  backend.updateBinding = (b: {
    buffer: Float32Array<ArrayBuffer>;
    updateRanges: { start: number; count: number }[];
  }) => {
    const data = b.buffer,
      record: { buffer: GPUBuffer; sent?: Float32Array<ArrayBuffer> } = backend.get(b),
      r = b.updateRanges,
      last = r[r.length - 1];
    let from = 0,
      to = data.length;
    if (last) {
      from = r[0].start;
      to = last.start + last.count;
    } else if (!record.sent) record.sent = data.slice();
    else {
      while (from < to && data[from] === record.sent[from]) from++;
      if (from === to) return;
      from = 0;
      record.sent.set(data);
    }
    const n = data.BYTES_PER_ELEMENT;
    (backend.device as GPUDevice).queue.writeBuffer(record.buffer, from * n, data, from, to - from);
  };
}

/** Lists of values that never change (see `table`) are sent once and never looked at again. */
function tablesOnce(backend: N) {
  const send = backend.updateBinding;
  backend.updateBinding = (b: N) => {
    if (b.nodeUniform?.updateType === 'none') {
      const record = backend.get(b);
      if (record.once) return;
      record.once = true;
    }
    send.call(backend, b);
  };
}

/**
 * three.js expects nothing but parameters in what objects share, and asks each of them which node it belongs to in order to tell one set from
 * another. Textures have no answer to that, and the same one may be read by other parts of the shader in another material.
 */
function shareTextures(bindings: N) {
  const share = bindings.getSharedBindGroup;
  bindings.getSharedBindGroup = (group: { bindings: N[] }, context: unknown) => {
    for (const b of group.bindings)
      if (b.textureNode) b.nodeUniform ??= { id: `${b.textureNode.id} ${b.name} ${b.visibility}` };
    return share.call(bindings, group, context);
  };
}

/** What three.js gets in place of commands that are still being collected. */
const LATER = {} as GPUCommandBuffer;
/**
 * three.js hands every pass to the graphics processor on its own, and a picture has eighty of them. Between `hold` and `release` they are
 * written into one list of commands that travels as a whole. Buffers are written at once, though, so whoever draws again with a material that
 * is already waiting, but with other values, calls `send` first.
 */
export class Submission {
  private readonly waiting: GPUCommandBuffer[] = [];
  private on = false;
  /** the list, and whether somebody is writing into it: textures that are uploaded in the middle of a pass need one of their own */
  private list: GPUCommandEncoder | null = null;
  private busy = false;
  private submit: ((l: GPUCommandBuffer[]) => void) | null = null;
  constructor(r: THREE.WebGPURenderer) {
    const device = (r as N).backend.device as GPUDevice | undefined;
    if (!device) return;
    const q = device.queue,
      submit = (this.submit = q.submit.bind(q)),
      make = device.createCommandEncoder.bind(device);
    device.createCommandEncoder = (d) => {
      if (!this.on || this.busy) return make(d);
      this.busy = true;
      if (!this.list) {
        this.list = make({ label: 'picture' });
        this.list.finish = () => {
          this.busy = false;
          return LATER;
        };
      }
      return this.list;
    };
    q.submit = (l) => {
      if (!this.on) submit([...l]);
      else for (const b of l) if (b !== LATER) this.waiting.push(b);
    };
  }
  hold() {
    this.on = true;
  }
  send() {
    if (this.list) {
      this.waiting.push(GPUCommandEncoder.prototype.finish.call(this.list));
      this.list = null;
      this.busy = false;
    }
    if (this.waiting.length) {
      this.submit!(this.waiting);
      this.waiting.length = 0;
    }
  }
  release() {
    this.send();
    this.on = false;
  }
}
