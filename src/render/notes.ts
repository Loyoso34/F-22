import type * as THREE from 'three/webgpu';
import { smaller } from './mips';
import type { Placed } from './graph';
import type { N } from './tsl';

/**
 * Between two pictures hardly anything changes about the hundreds of cells, trees and lamps of a view, but three.js finds out anew for each of
 * them which shader, buffers and parameters it is drawn with, and that takes longer than all other scripts of a picture together. So these
 * are written down when it draws something for the first time, and from then on it is drawn from the notes: with the same commands.
 */

/** What has to be brought up to date before a draw. three.js uses the same numbers for the first three. */
const NOTHING = 0,
  SHARED = 1, // the parameters of the pass
  ALL = 2,
  OWN = 4; // the parameters of the object
interface Drawn {
  seen?: { m: Float64Array; at?: number; stamp: number; edits: number; shape?: object };
  object: Placed;
  geometry: object;
  getVertexBuffers(): { version: number }[];
  getNodeBuilderState(): {
    updateNodes: N[];
    bindings: { bindings: { isSampledTexture?: boolean; textureNode?: { value: THREE.Texture } }[] }[];
  };
}
let epoch = 1;
/** Makes every object check its textures again. Needed after render targets have changed size. */
export const recheckTextures = () => {
  epoch++;
};
const byObject = (n: N): boolean => n.getUpdateType() === 'object' && !n.isUniformGroup;
/**
 * three.js compares and uploads all inputs of a custom material for every draw. A city frame has hundreds of draws that differ in nothing but
 * their matrix, so an object is only looked at in full when a texture has changed. Parameters shared by the pass are uploaded once per pass by
 * the first object that uses them.
 */
export class Observer {
  private pass = -1;
  private stamp = 0;
  private epoch = 0;
  private tex: { node: { value: THREE.Texture }; t: THREE.Texture; v: number }[] | null = null;
  /** the objects have parameters that depend on more than their matrix */
  private restless = false;
  /** three.js asks this before it draws something itself. */
  needsRefresh(o: Drawn, frame: { renderId: number }): number {
    const kind = this.look(o, frame),
      s = o.seen!;
    let edits = 0;
    for (const b of o.getVertexBuffers()) edits += b.version;
    if (kind <= SHARED && edits === s.edits && o.geometry === s.shape) return kind;
    s.edits = edits;
    s.shape = o.geometry;
    return ALL;
  }
  look(o: Drawn, frame: { renderId: number }): number {
    let kind = NOTHING;
    if (frame.renderId !== this.pass) {
      this.pass = frame.renderId;
      kind = SHARED;
      if (this.epoch !== epoch) {
        this.epoch = epoch;
        this.stamp++;
      }
      if (!this.tex) {
        const b = o.getNodeBuilderState();
        this.restless = b.updateNodes.some((n) => byObject(n) && n.scope !== 'worldMatrix');
        this.tex = b.bindings
          .flatMap((g) => g.bindings)
          .filter((b) => b.isSampledTexture && b.textureNode)
          .map((b) => ({ node: b.textureNode!, t: b.textureNode!.value, v: -1 }));
      }
      for (const x of this.tex) {
        const t = x.node.value;
        if (t !== x.t || t.version !== x.v) {
          x.t = t;
          x.v = t.version;
          this.stamp++;
        }
      }
    }
    const s = (o.seen ??= { m: new Float64Array(16), at: undefined, stamp: -1, edits: -1 }),
      { at } = o.object;
    if (s.stamp !== this.stamp) {
      s.stamp = this.stamp;
      kind = ALL;
    }
    if (this.restless) return kind | OWN;
    if (at !== undefined && at === s.at) return kind;
    s.at = at;
    const e = o.object.matrixWorld.elements;
    for (let i = 0; i < 16; i++)
      if (e[i] !== s.m[i]) {
        s.m.set(e);
        return kind | OWN;
      }
    return kind;
  }
}

/** Everything one draw of a mesh in one view consists of. Buffers and groups are looked up through the records three.js keeps of them. */
interface Known {
  view: object;
  geometry: THREE.BufferGeometry;
  drawn: N;
  watch: Observer;
  pipeline: { pipeline: GPURenderPipeline };
  groups: { group: GPUBindGroup }[];
  index: THREE.BufferAttribute | null;
  indices: { buffer: GPUBuffer } | null;
  format: GPUIndexFormat;
  arrays: { version: number }[];
  /** which versions of the arrays the graphics processor has */
  versions: number[];
  buffers: { buffer: GPUBuffer }[];
  /** parameters of its own: what works them out, and the blocks they are sent in */
  nodes: N[];
  blocks: N[];
}
/** A material of ours: see `Observer`. A shape drawn with it may change what its arrays hold, but not get other arrays or indices: it is exchanged as a whole. */
export interface Noted {
  noted?: boolean;
}
type Noticed = THREE.Mesh & { known?: Known[] };

/** Everything a full-screen pass consists of when it is drawn to one of its targets. */
interface Sheet {
  target: THREE.RenderTarget;
  /** the pictures behind it, which are others after a change of size */
  made: GPUTexture[];
  to: GPURenderPassDescriptor;
  drawn: N;
  pipeline: { pipeline: GPURenderPipeline };
  groups: { group: GPUBindGroup }[];
  buffers: { buffer: GPUBuffer }[];
}
/** Something that covers the whole target, together with the notes of how it is drawn. */
export type Cover = THREE.QuadMesh & { sheets: Sheet[] };
function sheet(R: N, drawn: N): Sheet | null {
  const b = R.backend,
    target: THREE.RenderTarget | null = R.getRenderTarget(),
    { updateBeforeNodes, updateAfterNodes } = drawn.getNodeBuilderState();
  if (!target || target.depthBuffer || target.samples > 1 || target.scissorTest) return null;
  if (updateBeforeNodes.length || updateAfterNodes.length) return null;
  const made = target.textures.map((t) => b.get(t).texture as GPUTexture);
  return {
    target,
    made,
    to: {
      label: drawn.material.name,
      colorAttachments: made.map((t) => ({
        view: t.createView({ baseMipLevel: 0, mipLevelCount: 1 }),
        loadOp: 'clear', // clearing is free on a phone, loading what gets overwritten anyway is not
        storeOp: 'store',
      })),
    },
    drawn,
    pipeline: b.get(drawn.pipeline),
    groups: drawn.getBindings().map((x: object) => b.get(x)),
    buffers: drawn.getVertexBuffers().map((x: object) => b.get(x)),
  };
}
/**
 * Draws a full-screen pass to where it has been drawn before; false if three.js has to do it. Only its parameters can have changed since, but
 * three.js takes every pass for a scene: it is searched for things to draw, they are sorted, their shaders and buffers looked up, and that forty
 * times per picture.
 */
export function redraw(r: THREE.WebGPURenderer, o: Cover, target: THREE.RenderTarget): boolean {
  const R = r as N,
    b = R.backend,
    { info } = R,
    frame = R._nodes.nodeFrame,
    device: GPUDevice = b.device,
    v = target.viewport;
  let s: Sheet | undefined;
  for (const x of o.sheets) if (x.target === target) s = x;
  if (!s) return false;
  for (let i = 0; i < s.made.length; i++) if (b.get(target.textures[i]).texture !== s.made[i]) return false;
  r.setRenderTarget(target);
  const was = frame.renderId;
  frame.renderId = ++info.calls;
  info.render.calls++;
  info.render.frameCalls++;
  R._nodes.updateForRender(s.drawn);
  R._bindings.updateForRender(s.drawn);
  frame.renderId = was;
  const list = device.createCommandEncoder(),
    pass = list.beginRenderPass(s.to);
  if (v.x || v.y || v.z !== target.width || v.w !== target.height) pass.setViewport(v.x, v.y, v.z, v.w, 0, 1);
  pass.setPipeline(s.pipeline.pipeline);
  for (let i = 0; i < s.groups.length; i++) pass.setBindGroup(i, s.groups[i].group);
  for (let i = 0; i < s.buffers.length; i++) pass.setVertexBuffer(i, s.buffers[i].buffer);
  pass.draw(3);
  pass.end();
  const { generateMipmaps, mipmapsAutoUpdate } = target.texture;
  if (generateMipmaps && mipmapsAutoUpdate) smaller(r, target.textures, list);
  device.queue.submit([list.finish()]);
  info.update(o, 3, 1);
  return true;
}

export function takeNotes(r: THREE.WebGPURenderer) {
  const R = r as N,
    b = R.backend,
    gpu: boolean = !!b.isWebGPUBackend;
  /** What three.js does before a draw, as far as there is something new. */
  const refresh = (k: Known, kind: number) => {
      const { drawn: d, arrays, versions } = k;
      if (kind & ALL) {
        R._nodes.updateBefore(d);
        R._geometries.updateForRender(d);
        R._nodes.updateForRender(d);
        R._bindings.updateForRender(d);
        return;
      }
      for (let i = 0; i < arrays.length; i++)
        if (arrays[i].version !== versions[i]) {
          R._geometries.updateAttributes(d);
          for (i = 0; i < arrays.length; i++) versions[i] = arrays[i].version;
        }
      if (kind & SHARED) {
        R._nodes.updateBefore(d);
        R._nodes.updateForRender(d);
        R._bindings.updateSharedForRender(d);
      } else if (kind & OWN) {
        const f = R._nodes.getNodeFrameForRender(d);
        for (const n of k.nodes) f.updateNode(n);
      }
      if (kind & OWN)
        for (const q of k.blocks) {
          if (q.update()) b.updateBinding(q);
          if (q.updateRanges.length) q.clearUpdateRanges();
        }
    },
    again = (k: Known, o: Noticed) => {
      const g = o.geometry as THREE.InstancedBufferGeometry,
        { index } = k,
        first = g.drawRange.start;
      if (!gpu || !index) {
        k.drawn.drawRange = g.drawRange;
        b.draw(k.drawn, R.info);
        return;
      }
      const n = Math.min(first + g.drawRange.count, index.count) - first,
        times = g.isInstancedBufferGeometry ? g.instanceCount : (o.count ?? 1);
      if (n <= 0 || !times) return;
      const { currentPass: pass, currentSets: now } = b.get(k.view);
      if (now.pipeline !== k.pipeline.pipeline) pass.setPipeline((now.pipeline = k.pipeline.pipeline));
      for (let i = 0; i < k.groups.length; i++) {
        const q = k.groups[i].group;
        if (now.bindingGroups[i] !== q) pass.setBindGroup(i, (now.bindingGroups[i] = q));
      }
      if (now.index !== index) {
        pass.setIndexBuffer(k.indices!.buffer, k.format);
        now.index = index;
      }
      for (let i = 0; i < k.arrays.length; i++)
        if (now.attributes[i] !== k.arrays[i]) {
          pass.setVertexBuffer(i, k.buffers[i].buffer);
          now.attributes[i] = k.arrays[i];
        }
      pass.drawIndexed(n, times, first, 0, 0);
      R.info.update(o, n, times);
    };
  R.setRenderObjectFunction(
    (
      o: Noticed & Partial<Cover>,
      scene: N,
      camera: N,
      geometry: N,
      material: THREE.Material & Noted,
      group: N,
      lights: N,
      clip: N,
      id: N,
    ) => {
      const view = R._currentRenderContext,
        all = material.noted ? (o.known ??= []) : null;
      let k: Known | undefined;
      if (all) for (const x of all) if (x.view === view) k = x;
      if (k && k.geometry === geometry && k.drawn.material === material && k.drawn.version === material.version) {
        const kind = k.watch.look(k.drawn, R._nodes.nodeFrame);
        k.drawn.camera = camera;
        refresh(k, kind);
        again(k, o);
        if (kind) R._nodes.updateAfter(k.drawn);
        return;
      }
      R.renderObject(o, scene, camera, geometry, material, group, lights, clip, id);
      if (!all && !(gpu && o.sheets)) return;
      const drawn = R._objects.get(o, material, scene, camera, lights, view, clip, id);
      if (!R._pipelines.isReady(drawn)) return;
      if (!all) {
        const s = sheet(R, drawn);
        if (s) o.sheets = [...o.sheets!.filter((x) => x.target !== s.target), s];
        return;
      }
      if (k) all.splice(all.indexOf(k), 1);
      const index = drawn.getIndex() as THREE.BufferAttribute | null,
        arrays = drawn.getVertexBuffers() as { version: number }[],
        blocks = drawn.getBindings().flatMap((g: N) => g.bindings);
      const n: Known = {
        view,
        geometry,
        drawn,
        watch: drawn.getMonitor(),
        pipeline: b.get(drawn.pipeline),
        groups: drawn.getBindings().map((x: object) => b.get(x)),
        index,
        indices: index && b.get(index),
        format: index?.array instanceof Uint16Array ? 'uint16' : 'uint32',
        arrays,
        versions: arrays.map((x) => x.version),
        buffers: arrays.map((x) => b.get(x)),
        nodes: drawn.getNodeBuilderState().updateNodes.filter(byObject),
        blocks: blocks.filter((q: N) => q.isUniformBuffer && !q.groupNode.shared),
      };
      all.push(n);
      if (drawn.told) return;
      drawn.told = true;
      // three.js gives up what it holds of the object when its shape or material goes
      const end = drawn.onDispose;
      drawn.onDispose = () => {
        const i = all.findIndex((x) => x.drawn === drawn);
        if (i >= 0) all.splice(i, 1);
        end();
      };
    },
  );
}
