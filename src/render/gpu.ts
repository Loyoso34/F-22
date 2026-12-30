import * as THREE from 'three/webgpu';
import { array, float, vec4, vertexIndex } from './tsl';
import type { N } from './tsl';

/** Renderer creation with WebGPU first and WebGL2 as fallback, plus small helpers for full-screen passes. */
export interface GpuInfo {
  api: 'webgpu' | 'webgl2';
  adapter: string;
  reversed: boolean;
  maxLayers: number;
}

/**
 * three r188 takes 32-bit float depth maps for unfilterable where the optional feature `float32-filterable` is missing (many
 * phones) and then leaves out the sampler that its own shader code refers to. Comparing depth works with any filter everywhere.
 */
function keepDepthSamplers(backend: N) {
  const make = backend.createNodeBuilder;
  if (!backend.isWebGPUBackend || !make) return;
  backend.createNodeBuilder = (object: unknown, renderer: unknown) => {
    const b = make.call(backend, object, renderer),
      was = b.isUnfilterableFormat;
    if (was) b.isUnfilterableFormat = (t: N) => !(t.isDepthTexture && t.compareFunction !== null) && was.call(b, t);
    return b;
  };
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
  if (!backend.isWebGPUBackend) return;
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

export async function createRenderer(
  canvas: HTMLCanvasElement,
  force?: 'webgl2',
): Promise<{ renderer: THREE.WebGPURenderer; info: GpuInfo }> {
  // ask for more texture array layers than the default 256 when the adapter offers them
  let layers = 256;
  const gpu = force === 'webgl2' ? undefined : (navigator as { gpu?: GPU }).gpu;
  try {
    const a = await gpu?.requestAdapter({ powerPreference: 'high-performance' });
    if (a) layers = Math.min(1024, a.limits.maxTextureArrayLayers);
  } catch {
    /* falls back below */
  }
  const make = (forceWebGL: boolean) =>
    new THREE.WebGPURenderer({
      requiredLimits: layers > 256 ? { maxTextureArrayLayers: layers } : {},
      canvas,
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      reversedDepthBuffer: true,
      powerPreference: 'high-performance',
      forceWebGL,
      trackTimestamp: false,
    } as never);
  let r = make(force === 'webgl2');
  try {
    await r.init();
  } catch (e) {
    if (force === 'webgl2') throw e;
    r = make(true);
    await r.init();
  }
  const b = (r as N).backend;
  keepDepthSamplers(b);
  letGo(r.info);
  lendModules(b);
  const info: GpuInfo = {
    api: b.isWebGPUBackend ? 'webgpu' : 'webgl2',
    adapter: '',
    reversed: r.reversedDepthBuffer,
    maxLayers: b.isWebGPUBackend ? layers : b.gl.getParameter(b.gl.MAX_ARRAY_TEXTURE_LAYERS),
  };
  try {
    const a = b.device?.adapterInfo;
    info.adapter = a
      ? [a.vendor, a.architecture, a.description].filter(Boolean).join(' ')
      : (b.gl?.getParameter(b.gl.RENDERER) ?? '');
  } catch {
    /* adapter details are optional */
  }
  r.autoClear = false;
  r.toneMapping = THREE.NoToneMapping;
  r.outputColorSpace = THREE.LinearSRGBColorSpace;
  r.shadowMap.enabled = false;
  r.lighting.enabled = false;
  r.sortObjects = true;
  r.info.autoReset = false;
  return { renderer: r, info };
}

/** `mip`: true for all levels or how many to keep; every level is a render pass of its own. */
export interface RtOptions {
  type?: THREE.TextureDataType;
  format?: THREE.PixelFormat;
  filter?: THREE.MagnificationTextureFilter;
  count?: number;
  samples?: number;
  depth?: THREE.DepthTexture | boolean;
  mip?: boolean | number;
  wrapS?: THREE.Wrapping;
  wrapT?: THREE.Wrapping;
  name?: string;
}
export function makeTarget(w: number, h: number, o: RtOptions = {}): THREE.RenderTarget {
  const f = o.filter ?? THREE.LinearFilter;
  const rt = new THREE.RenderTarget(w, h, {
    type: o.type ?? THREE.HalfFloatType,
    format: o.format ?? THREE.RGBAFormat,
    magFilter: f,
    minFilter: o.mip ? THREE.LinearMipmapLinearFilter : (f as THREE.MinificationTextureFilter),
    count: o.count ?? 1,
    samples: o.samples ?? 0,
    depthBuffer: !!o.depth,
    stencilBuffer: false,
    generateMipmaps: !!o.mip,
    colorSpace: THREE.NoColorSpace,
  });
  if (o.depth && o.depth !== true) rt.depthTexture = o.depth;
  rt.textures.forEach((t, i) => {
    t.wrapS = o.wrapS ?? THREE.ClampToEdgeWrapping;
    t.wrapT = o.wrapT ?? THREE.ClampToEdgeWrapping;
    t.name = (o.name ?? 'rt') + i;
    if (typeof o.mip === 'number')
      t.mipmaps = Array.from({ length: o.mip }, () => ({ data: null, width: 0, height: 0 })) as never;
  });
  return rt;
}
/** `once`: nothing here reads or changes the data later, so our copy goes as soon as the graphics processor has its own. */
export function dataTexture(
  data: ArrayBufferView,
  w: number,
  h: number,
  format: THREE.PixelFormat,
  type: THREE.TextureDataType,
  o: {
    filter?: THREE.MagnificationTextureFilter;
    repeat?: boolean;
    mip?: boolean;
    aniso?: number;
    once?: boolean;
  } = {},
) {
  const t = new THREE.DataTexture(data as never, w, h, format, type);
  const f = o.filter ?? THREE.LinearFilter;
  t.magFilter = f;
  t.minFilter = o.mip ? THREE.LinearMipmapLinearFilter : (f as THREE.MinificationTextureFilter);
  t.generateMipmaps = !!o.mip;
  t.anisotropy = o.aniso ?? 1;
  t.wrapS = t.wrapT = o.repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.needsUpdate = true;
  if (o.once)
    t.onUpdate = () => {
      (t.image as { data: unknown }).data = null;
      t.onUpdate = null;
    };
  return t;
}
/** Convert float data to half floats. */
export function toHalf(a: Float32Array): Uint16Array {
  const o = new Uint16Array(a.length);
  for (let i = 0; i < a.length; i++) o[i] = THREE.DataUtils.toHalfFloat(Math.min(65000, a[i]));
  return o;
}

/** Clear a target and draw a scene into it, as one pass. */
export function draw(
  r: THREE.WebGPURenderer,
  target: THREE.RenderTarget | null,
  scene: THREE.Object3D,
  camera: THREE.Camera,
) {
  r.setRenderTarget(target);
  r.autoClear = true;
  r.render(scene, camera);
  r.autoClear = false;
}

/**
 * three.js hands every pass to the GPU on its own. Between `hold` and `release` the passes are collected and travel together. Buffers are
 * written at once, though, so whoever draws again with a material that is already waiting, but with other values, calls `send` first.
 */
export class Submission {
  private readonly waiting: GPUCommandBuffer[] = [];
  private on = false;
  private submit: ((l: GPUCommandBuffer[]) => void) | null = null;
  constructor(r: THREE.WebGPURenderer) {
    const q = (r as N).backend.device?.queue as GPUQueue | undefined;
    if (!q) return;
    const submit = (this.submit = q.submit.bind(q));
    q.submit = (l) => {
      if (this.on) for (const b of l) this.waiting.push(b);
      else submit([...l]);
    };
  }
  hold() {
    this.on = true;
  }
  send() {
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

/**
 * Build the shaders for drawing `scene` into `target` without drawing it; reports the share that is done after each of them.
 * The compiler takes the depth format from the renderer's own setting, while drawing takes it from the target.
 */
export function compile(
  r: THREE.WebGPURenderer,
  target: THREE.RenderTarget | null,
  scene: THREE.Object3D,
  camera: THREE.Camera,
  done: (f: number) => void,
): Promise<void> {
  const was = r.getRenderTarget(),
    depth = r.depth;
  r.setRenderTarget(target);
  r.depth = target ? target.depthBuffer : depth;
  const job = r.compileAsync(scene, camera, null, (x) => done(x.loaded / x.total));
  r.depth = depth;
  r.setRenderTarget(was);
  return job;
}

/** Corners of one triangle that covers the whole target. */
const cover = vec4(
  array([float(-1), float(-1), float(3)]).element(vertexIndex),
  array([float(3), float(-1), float(-1)]).element(vertexIndex),
  0,
  1,
);
/** A full-screen fragment pass. */
export class Pass {
  /** The passes of a frame: all that know from the start what they draw to. Their shaders are built while the game loads. */
  static readonly regular: Pass[] = [];
  readonly material = new THREE.NodeMaterial();
  private readonly mesh = new THREE.QuadMesh(this.material);
  /** `to`: the usual target, or one of the same kind where targets take turns. */
  constructor(
    fragment: N,
    name: string,
    private readonly to: THREE.RenderTarget | null = null,
  ) {
    if (to) Pass.regular.push(this);
    const m = this.material;
    // `QuadMesh.render` would slip its own triangle in for drawing only, and the shaders built ahead would be others than those used
    m.vertexNode = cover;
    m.fragmentNode = fragment;
    m.depthTest = false;
    m.depthWrite = false;
    m.name = name;
    m.toneMapped = false;
    m.fog = false;
    m.lights = false;
    m.blending = THREE.NoBlending;
    this.mesh.name = name;
  }
  /** `keep`: the pass covers only a part of the target and the rest has to stay. */
  render(r: THREE.WebGPURenderer, target = this.to, keep = false) {
    r.setRenderTarget(target);
    r.autoClear = !keep; // clearing is free on a phone, loading what gets overwritten anyway is not
    r.render(this.mesh, this.mesh.camera);
    r.autoClear = false;
  }
  compile(r: THREE.WebGPURenderer, done: (f: number) => void) {
    return compile(r, this.to, this.mesh, this.mesh.camera, done);
  }
}
const CORNERS = new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]),
  ORDER = new Uint16Array([0, 1, 2, 0, 2, 3]);
/**
 * A square for every instance, corners at -1 and 1. Each geometry gets buffers of its own: three.js destroys them together
 * with the first geometry that goes, and WebGPU throws away a frame that still draws with them.
 */
export function squares(): THREE.InstancedBufferGeometry {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(CORNERS, 3));
  g.setIndex(new THREE.BufferAttribute(ORDER, 1));
  return g;
}
/**
 * Takes something that was streamed in out of the scene and gives back all it occupies. three.js keeps a record for every mesh
 * it has drawn in every view; it hangs on the material, which goes on living, and is only let go when the mesh itself says so.
 * The last record of a kind takes the shaders with it, see `RenderEngine.keep`.
 */
export function discard(o: THREE.Object3D) {
  o.removeFromParent();
  o.traverse((m) => {
    m.dispatchEvent({ type: 'dispose' } as never);
    (m as THREE.Mesh).geometry?.dispose();
  });
}

/** What three.js should look at again before a draw. */
const NOTHING = 0,
  SHARED = 1,
  ALL = 2;
interface Drawn {
  still?: { m: Float64Array; stamp: number };
  object: THREE.Object3D;
  getNodeBuilderState(): {
    bindings: { bindings: { isSampledTexture?: boolean; textureNode?: { value: THREE.Texture } }[] }[];
  };
}
let epoch = 1;
/** Makes every object check its textures again. Needed after render targets have changed size. */
export const recheckTextures = () => {
  epoch++;
};
/**
 * three.js compares and uploads all inputs of a custom material for every draw. A city frame has hundreds of draws that differ in nothing but
 * their matrix, so for materials marked `still` this only happens when the matrix or a texture has changed. Parameters shared by the pass are
 * uploaded once per pass by the first object that uses them.
 */
class StillObserver {
  private pass = -1;
  private stamp = 0;
  private epoch = 0;
  private tex: { node: { value: THREE.Texture }; t: THREE.Texture; v: number }[] | null = null;
  needsRefresh(o: Drawn, frame: { renderId: number }): number {
    let kind = NOTHING;
    if (frame.renderId !== this.pass) {
      this.pass = frame.renderId;
      kind = SHARED;
      if (this.epoch !== epoch) {
        this.epoch = epoch;
        this.stamp++;
      }
      this.tex ??= o
        .getNodeBuilderState()
        .bindings.flatMap((g) => g.bindings)
        .filter((b) => b.isSampledTexture && b.textureNode)
        .map((b) => ({ node: b.textureNode!, t: b.textureNode!.value, v: -1 }));
      for (const x of this.tex) {
        const t = x.node.value;
        if (t !== x.t || t.version !== x.v) {
          x.t = t;
          x.v = t.version;
          this.stamp++;
        }
      }
    }
    const e = o.object.matrixWorld.elements,
      s = (o.still ??= { m: new Float64Array(16).fill(NaN), stamp: -1 });
    let same = s.stamp === this.stamp;
    for (let i = 0; same && i < 16; i++) same = e[i] === s.m[i];
    if (same) return kind;
    s.m.set(e);
    s.stamp = this.stamp;
    return ALL;
  }
}
/** Unlit node material whose fragment output is entirely ours. `still`: its objects have fixed geometry and at most move as a whole. `twoPass`: far sides first, then near sides. */
export function rawMaterial(
  name: string,
  vertex: N | null,
  fragment: N,
  o: {
    side?: THREE.Side;
    transparent?: boolean;
    blending?: THREE.Blending;
    depthWrite?: boolean;
    depthTest?: boolean;
    polygonOffset?: [number, number];
    alphaToCoverage?: boolean;
    depthFunc?: THREE.DepthModes;
    still?: boolean;
    twoPass?: boolean;
  } = {},
) {
  const m = new THREE.NodeMaterial();
  if (o.still) (m as unknown as { setupObserver: () => StillObserver }).setupObserver = () => new StillObserver();
  m.name = name;
  if (vertex) m.vertexNode = vertex;
  m.fragmentNode = fragment;
  m.lights = false;
  m.fog = false;
  m.toneMapped = false;
  m.side = o.side ?? THREE.FrontSide;
  m.transparent = o.transparent ?? false;
  m.blending = o.blending ?? (o.transparent ? THREE.NormalBlending : THREE.NoBlending);
  m.depthWrite = o.depthWrite ?? !o.transparent;
  m.depthTest = o.depthTest ?? true;
  if (o.depthFunc !== undefined) m.depthFunc = o.depthFunc;
  if (o.polygonOffset) {
    m.polygonOffset = true;
    m.polygonOffsetFactor = o.polygonOffset[0];
    m.polygonOffsetUnits = o.polygonOffset[1];
  }
  if (o.alphaToCoverage) m.alphaToCoverage = true;
  m.forceSinglePass = !o.twoPass;
  return m;
}
