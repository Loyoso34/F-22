import * as THREE from 'three/webgpu';
import { array, float, vec4, vertexIndex } from './tsl';
import type { N } from './tsl';
import type { Placed } from './graph';
import { Observer, redraw } from './notes';
import type { Cover, Noted } from './notes';
import { beThrifty } from './thrift';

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
  beThrifty(r);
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

/** Copy a whole target to a place in a larger one; x and y count from its upper left corner. */
export function copyInto(
  r: THREE.WebGPURenderer,
  from: THREE.RenderTarget,
  to: THREE.RenderTarget,
  x: number,
  y: number,
) {
  // WebGL counts rows from below, and three.js hides that everywhere but here
  if (!(r as N).backend.isWebGPUBackend) y = to.height - from.height - y;
  if (!copied.has(to)) {
    copied.add(to);
    r.initRenderTarget(to);
  }
  r.copyTextureToTexture(from.texture, to.texture, null, _at.set(x, y));
}
const _at = new THREE.Vector2(),
  copied = new WeakSet<THREE.RenderTarget>();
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
  private readonly mesh: Cover = Object.assign(new THREE.QuadMesh(this.material), { sheets: [] });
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
  render(r: THREE.WebGPURenderer, target = this.to) {
    if (!target || !redraw(r, this.mesh, target)) draw(r, target, this.mesh, this.mesh.camera);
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
/** Puts something in its place where it stays until this is called again, so that nothing has to look in every picture whether it has moved. */
export function put(o: THREE.Object3D, x: number, y: number, z: number) {
  o.position.set(x, y, z);
  o.matrixAutoUpdate = false;
  o.updateMatrix();
  if (o.parent) (o.parent as Placed).stale = true;
}
/**
 * Takes something that was streamed in out of the scene and gives back all it occupies. three.js keeps a record for every mesh
 * it has drawn in every view; it hangs on the material, which goes on living, and is only let go when the mesh itself says so.
 * The last record of a kind takes the shaders with it, see `RenderEngine.keep`.
 */
export function discard(o: THREE.Object3D) {
  const seen = (o.parent as Placed | null)?.shown,
    i = seen ? seen.indexOf(o) : -1;
  if (i >= 0) seen!.splice(i, 1);
  o.removeFromParent();
  o.traverse((m) => {
    m.dispatchEvent({ type: 'dispose' } as never);
    (m as THREE.Mesh).geometry?.dispose();
  });
}

/** Unlit node material whose fragment output is entirely ours. `twoPass`: far sides first, then near sides. */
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
    twoPass?: boolean;
  } = {},
) {
  const m = new THREE.NodeMaterial();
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
  Object.assign<object, Noted & { setupObserver: () => Observer }>(m, {
    noted: !o.twoPass,
    setupObserver: () => new Observer(),
  });
  return m;
}
