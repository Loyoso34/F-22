import * as THREE from 'three/webgpu';
import type { N } from './tsl';

/** Renderer creation with WebGPU first and WebGL2 as fallback, plus small helpers for full-screen passes. */
export interface GpuInfo { api: 'webgpu' | 'webgl2'; adapter: string; reversed: boolean; maxLayers: number; }

export async function createRenderer(canvas: HTMLCanvasElement, force?: 'webgl2'): Promise<{ renderer: THREE.WebGPURenderer; info: GpuInfo }> {
  // ask for more texture array layers than the default 256 when the adapter offers them
  let layers = 256; const gpu = force === 'webgl2' ? undefined : (navigator as { gpu?: GPU }).gpu;
  try { const a = await gpu?.requestAdapter({ powerPreference: 'high-performance' }); if (a) layers = Math.min(1024, a.limits.maxTextureArrayLayers); } catch { /* falls back below */ }
  const make = (forceWebGL: boolean) =>
    new THREE.WebGPURenderer({ requiredLimits: layers > 256 ? { maxTextureArrayLayers: layers } : {}, canvas, antialias: false, alpha: false, depth: false, stencil: false, reversedDepthBuffer: true, powerPreference: 'high-performance', forceWebGL, trackTimestamp: false } as never);
  let r = make(force === 'webgl2');
  try { await r.init(); } catch (e) {
    if (force === 'webgl2') throw e;
    r = make(true); await r.init();
  }
  const b = (r as N).backend;
  const info: GpuInfo = { api: b.isWebGPUBackend ? 'webgpu' : 'webgl2', adapter: '', reversed: r.reversedDepthBuffer, maxLayers: b.isWebGPUBackend ? layers : b.gl.getParameter(b.gl.MAX_ARRAY_TEXTURE_LAYERS) };
  try {
    const a = b.device?.adapterInfo; info.adapter = a ? [a.vendor, a.architecture, a.description].filter(Boolean).join(' ') : b.gl?.getParameter(b.gl.RENDERER) ?? '';
  } catch { /* adapter details are optional */ }
  r.autoClear = false; r.toneMapping = THREE.NoToneMapping; r.outputColorSpace = THREE.LinearSRGBColorSpace; r.shadowMap.enabled = false; r.sortObjects = true;
  r.info.autoReset = false;
  return { renderer: r, info };
}

export interface RtOptions { type?: THREE.TextureDataType; format?: THREE.PixelFormat; filter?: THREE.MagnificationTextureFilter; count?: number; samples?: number; depth?: THREE.DepthTexture | boolean; mip?: boolean; wrapS?: THREE.Wrapping; wrapT?: THREE.Wrapping; name?: string; }
export function makeTarget(w: number, h: number, o: RtOptions = {}): THREE.RenderTarget {
  const f = o.filter ?? THREE.LinearFilter;
  const rt = new THREE.RenderTarget(w, h, {
    type: o.type ?? THREE.HalfFloatType, format: o.format ?? THREE.RGBAFormat, magFilter: f, minFilter: o.mip ? THREE.LinearMipmapLinearFilter : (f as THREE.MinificationTextureFilter),
    count: o.count ?? 1, samples: o.samples ?? 0, depthBuffer: !!o.depth, stencilBuffer: false, generateMipmaps: !!o.mip, colorSpace: THREE.NoColorSpace,
  });
  if (o.depth && o.depth !== true) rt.depthTexture = o.depth;
  rt.textures.forEach((t, i) => { t.wrapS = o.wrapS ?? THREE.ClampToEdgeWrapping; t.wrapT = o.wrapT ?? THREE.ClampToEdgeWrapping; t.name = (o.name ?? 'rt') + i; });
  return rt;
}
export function dataTexture(data: ArrayBufferView, w: number, h: number, format: THREE.PixelFormat, type: THREE.TextureDataType, o: { filter?: THREE.MagnificationTextureFilter; repeat?: boolean; mip?: boolean; aniso?: number } = {}) {
  const t = new THREE.DataTexture(data as never, w, h, format, type);
  const f = o.filter ?? THREE.LinearFilter;
  t.magFilter = f; t.minFilter = o.mip ? THREE.LinearMipmapLinearFilter : (f as THREE.MinificationTextureFilter);
  t.generateMipmaps = !!o.mip; t.anisotropy = o.aniso ?? 1;
  t.wrapS = t.wrapT = o.repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.needsUpdate = true;
  return t;
}
/** Convert float data to half floats. */
export function toHalf(a: Float32Array): Uint16Array {
  const o = new Uint16Array(a.length);
  for (let i = 0; i < a.length; i++) o[i] = THREE.DataUtils.toHalfFloat(Math.min(65000, a[i]));
  return o;
}

/** A full-screen fragment pass. */
export class Pass {
  readonly mesh: THREE.QuadMesh;
  readonly material: THREE.NodeMaterial;
  constructor(fragment: N, name = 'pass', o: { blending?: THREE.Blending; transparent?: boolean } = {}) {
    const m = new THREE.NodeMaterial();
    m.fragmentNode = fragment; m.depthTest = false; m.depthWrite = false; m.name = name; m.toneMapped = false; m.fog = false; m.lights = false;
    m.blending = o.blending ?? THREE.NoBlending; m.transparent = o.transparent ?? false;
    this.material = m; this.mesh = new THREE.QuadMesh(m); this.mesh.name = name;
  }
  render(r: THREE.WebGPURenderer, target: THREE.RenderTarget | null) {
    r.setRenderTarget(target);
    this.mesh.render(r);
  }
  compile(r: THREE.WebGPURenderer, target: THREE.RenderTarget | null) {
    r.setRenderTarget(target);
    return r.compileAsync(this.mesh, this.mesh.camera);
  }
}
/** Unlit node material whose fragment output is entirely ours. */
export function rawMaterial(name: string, vertex: N | null, fragment: N, o: { side?: THREE.Side; transparent?: boolean; blending?: THREE.Blending; depthWrite?: boolean; depthTest?: boolean; polygonOffset?: [number, number]; alphaToCoverage?: boolean; depthFunc?: THREE.DepthModes } = {}) {
  const m = new THREE.NodeMaterial();
  m.name = name; if (vertex) m.vertexNode = vertex; m.fragmentNode = fragment;
  m.lights = false; m.fog = false; m.toneMapped = false; m.side = o.side ?? THREE.FrontSide;
  m.transparent = o.transparent ?? false; m.blending = o.blending ?? (o.transparent ? THREE.NormalBlending : THREE.NoBlending);
  m.depthWrite = o.depthWrite ?? !o.transparent; m.depthTest = o.depthTest ?? true;
  if (o.depthFunc !== undefined) m.depthFunc = o.depthFunc;
  if (o.polygonOffset) { m.polygonOffset = true; m.polygonOffsetFactor = o.polygonOffset[0]; m.polygonOffsetUnits = o.polygonOffset[1]; }
  if (o.alphaToCoverage) m.alphaToCoverage = true;
  return m;
}
