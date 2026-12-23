import * as THREE from 'three/webgpu';
import type { N } from '../render/tsl';
import { HN, MIPS, TN } from './tilegen';
import type { TileResult } from './protocol';

/** GPU arrays holding all resident tiles. Layers are written directly through the native queue: no CPU mirror, no whole-array uploads. */
export class TileStore {
  readonly heights: THREE.DataArrayTexture;
  readonly t0: THREE.DataArrayTexture;
  readonly t1: THREE.DataArrayTexture;
  private readonly free: number[] = [];
  uploads = 0;
  constructor(
    private readonly r: THREE.WebGPURenderer,
    readonly layers: number,
    aniso: number,
  ) {
    const make = (n: number, format: THREE.PixelFormat, type: THREE.TextureDataType, mips: number, name: string) => {
      const t = new THREE.DataArrayTexture(null, n, n, layers);
      t.format = format;
      t.type = type;
      t.name = name;
      t.colorSpace = THREE.NoColorSpace;
      if (mips > 1) {
        t.minFilter = THREE.LinearMipmapLinearFilter;
        t.magFilter = THREE.LinearFilter;
        t.mipmaps = Array.from({ length: mips }, () => ({ data: null, width: 0, height: 0 })) as never;
        t.anisotropy = aniso;
      } else t.minFilter = t.magFilter = THREE.NearestFilter;
      t.generateMipmaps = false;
      t.source.dataReady = false;
      t.needsUpdate = true;
      r.initTexture(t);
      return t;
    };
    this.heights = make(HN, THREE.RGFormat, THREE.FloatType, 1, 'tileHeights');
    this.t0 = make(TN, THREE.RGBAFormat, THREE.UnsignedByteType, MIPS, 'tileShape');
    this.t1 = make(TN, THREE.RGBAFormat, THREE.UnsignedByteType, MIPS, 'tileColour');
    for (let i = layers - 1; i >= 0; i--) this.free.push(i);
  }
  take(): number {
    return this.free.pop() ?? -1;
  }
  give(slot: number) {
    this.free.push(slot);
  }
  get available() {
    return this.free.length;
  }
  upload(slot: number, t: TileResult) {
    this.uploads++;
    write(this.r, this.heights, slot, 0, HN, t.heights, 8);
    let o = 0;
    for (const tex of [this.t0, this.t1])
      for (let l = 0; l < MIPS; l++) {
        const n = TN >> l;
        write(this.r, tex, slot, l, n, t.maps.subarray(o, o + n * n * 4), 4);
        o += n * n * 4;
      }
  }
  dispose() {
    this.heights.dispose();
    this.t0.dispose();
    this.t1.dispose();
  }
}
/** Copy one square mip level of one array layer to the GPU on either backend. */
function write(
  r: THREE.WebGPURenderer,
  t: THREE.Texture,
  layer: number,
  level: number,
  n: number,
  data: Float32Array | Uint8Array,
  bpp: number,
) {
  const b = (r as N).backend,
    d = b.get(t);
  if (b.isWebGPUBackend) {
    b.device.queue.writeTexture(
      { texture: d.texture, mipLevel: level, origin: [0, 0, layer] },
      data,
      { bytesPerRow: n * bpp, rowsPerImage: n },
      [n, n, 1],
    );
    return;
  }
  const gl = b.gl as WebGL2RenderingContext;
  b.state.bindTexture(gl.TEXTURE_2D_ARRAY, d.textureGPU);
  // through three's record of these settings: changed behind its back, its own next upload would use the wrong ones
  for (const [k, v] of [
    [gl.UNPACK_ALIGNMENT, 4],
    [gl.UNPACK_FLIP_Y_WEBGL, false],
    [gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false],
    [gl.UNPACK_ROW_LENGTH, 0],
  ])
    b.state.pixelStorei(k, v);
  if (bpp === 8) gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, level, 0, 0, layer, n, n, 1, gl.RG, gl.FLOAT, data);
  else gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, level, 0, 0, layer, n, n, 1, gl.RGBA, gl.UNSIGNED_BYTE, data);
  b.state.unbindTexture();
}
