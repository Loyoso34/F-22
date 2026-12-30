/**
 * A graphics processor that draws nothing, but knows what it was told to draw with: every draw of a submitted list is written down together
 * with what its buffers hold at that moment. Two ways of drawing the same picture have to leave the same record.
 */
const text = (a: ArrayBuffer) => Buffer.from(a).toString('base64');
let made = 0;
class FakeBuffer {
  readonly data: ArrayBuffer;
  constructor(readonly d: GPUBufferDescriptor) {
    this.data = new ArrayBuffer(d.size);
  }
  getMappedRange() {
    return this.data;
  }
  unmap() {}
  destroy() {}
}
class FakeTexture {
  readonly name: string;
  readonly mipLevelCount: number;
  readonly format: string;
  readonly depthOrArrayLayers = 1;
  constructor(d: GPUTextureDescriptor) {
    this.name = d.label ?? '?';
    this.mipLevelCount = d.mipLevelCount ?? 1;
    this.format = d.format;
  }
  createView(v?: GPUTextureViewDescriptor) {
    return { view: `${this.name} ${v?.baseMipLevel ?? 0} ${v?.baseArrayLayer ?? 0}` };
  }
  destroy() {}
}
type Entry = { binding: number; resource: { buffer?: FakeBuffer; view?: string; sampler?: string } };
/** what it is made of, and how many groups and arrays it reads */
interface Pipeline {
  name: string;
  groups: number;
  arrays: number;
}
interface Draw {
  how: string;
  pipeline: Pipeline | null;
  groups: Entry[][];
  arrays: FakeBuffer[];
  index: FakeBuffer | null;
}
const constants = (names: string[]) => Object.fromEntries(names.map((n, i) => [n, 1 << i]));

/** Puts the device where the renderer looks for it. `record`: one text for each draw since it was last emptied. */
export function fakeGpu() {
  const record: string[] = [];
  const show = (d: Draw) =>
    [
      d.pipeline!.name,
      d.how,
      ...d.groups.slice(0, d.pipeline!.groups).map((g, i) =>
        g.map((e) => {
          const { buffer, view, sampler } = e.resource;
          return `${i}.${e.binding} ${buffer ? text(buffer.data) : (view ?? sampler)}`;
        }),
      ),
      ...d.arrays.slice(0, d.pipeline!.arrays).map((b) => text(b.data)),
      ...(d.how.includes('Indexed') ? [text(d.index!.data)] : []),
    ]
      .flat()
      .join('\n');
  const pass = (list: Draw[], to: string) => {
    const now: Draw = { how: '', pipeline: null, groups: [], arrays: [], index: null },
      // three.js also draws things without any corner
      put = (kind: string, n: number, times: number, first: number) => {
        const how = `${to} ${kind} ${n} x ${times} from ${first}`;
        if (n && times) list.push({ ...now, how, groups: [...now.groups], arrays: [...now.arrays] });
      };
    return {
      setPipeline: (p: Pipeline) => (now.pipeline = p),
      setBindGroup: (i: number, g: Entry[]) => (now.groups[i] = g),
      setVertexBuffer: (i: number, b: FakeBuffer) => (now.arrays[i] = b),
      setIndexBuffer: (b: FakeBuffer) => (now.index = b),
      setViewport: () => {},
      draw: (n: number, times = 1, first = 0) => put('draw', n, times, first),
      drawIndexed: (n: number, times = 1, first = 0) => put('drawIndexed', n, times, first),
      executeBundles: () => {},
      end: () => {},
      finish: () => ({}),
    };
  };
  class Encoder {
    list: Draw[] = [];
    beginRenderPass(d: GPURenderPassDescriptor) {
      return pass(this.list, [...d.colorAttachments].map((c) => (c!.view as unknown as { view: string }).view).join());
    }
    copyTextureToTexture() {}
    finish() {
      return this;
    }
  }
  const write = (b: FakeBuffer, at: number, d: ArrayBuffer | ArrayBufferView, from = 0, n?: number) => {
    const view = ArrayBuffer.isView(d),
      unit = view ? ((d as Uint8Array).BYTES_PER_ELEMENT ?? 1) : 1,
      bytes = view ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength) : new Uint8Array(d);
    new Uint8Array(b.data).set(bytes.subarray(from * unit, n === undefined ? undefined : (from + n) * unit), at);
  };
  const pipeline = (d: GPURenderPipelineDescriptor): Pipeline & { getBindGroupLayout(): object } => ({
      getBindGroupLayout: () => ({}),
      name: `${d.vertex.module.label} ${d.fragment?.module.label} ${JSON.stringify([d.primitive, d.depthStencil, d.vertex.buffers])}`,
      groups: (d.layout as unknown as { groups: number }).groups,
      arrays: [...(d.vertex.buffers ?? [])].length,
    }),
    device = {
      features: new Set(['core-features-and-limits']),
      limits: { maxTextureArrayLayers: 256, minUniformBufferOffsetAlignment: 256 },
      lost: new Promise(() => {}),
      queue: {
        submit: (l: Encoder[]) => {
          for (const e of l) for (const d of e.list.splice(0)) record.push(show(d));
        },
        writeBuffer: write,
        writeTexture: () => {},
        onSubmittedWorkDone: () => Promise.resolve(),
      },
      createBuffer: (d: GPUBufferDescriptor) => new FakeBuffer(d),
      createTexture: (d: GPUTextureDescriptor) => new FakeTexture(d),
      createSampler: (d: object) => ({ sampler: JSON.stringify(d) }),
      createBindGroupLayout: () => ({}),
      createPipelineLayout: (d: GPUPipelineLayoutDescriptor) => ({ groups: [...d.bindGroupLayouts].length }),
      createBindGroup: (d: { entries: Entry[] }) => d.entries.map((e) => ({ ...e, resource: { ...e.resource } })),
      createShaderModule: (d: { label: string }) => ({ label: d.label, id: made++ }),
      createRenderPipeline: pipeline,
      createRenderPipelineAsync: (d: GPURenderPipelineDescriptor) => Promise.resolve(pipeline(d)),
      createRenderBundleEncoder: () => pass([], ''),
      createCommandEncoder: () => new Encoder(),
      pushErrorScope: () => {},
      popErrorScope: () => Promise.resolve(null),
    };
  Object.assign(globalThis, {
    self: globalThis,
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => {},
    GPUCommandEncoder: Encoder,
    GPURenderBundleEncoder: class {},
    GPUShaderStage: constants(['VERTEX', 'FRAGMENT', 'COMPUTE']),
    GPUBufferUsage: constants(
      'MAP_READ MAP_WRITE COPY_SRC COPY_DST INDEX VERTEX UNIFORM STORAGE INDIRECT QUERY_RESOLVE'.split(' '),
    ),
    GPUTextureUsage: constants('COPY_SRC COPY_DST TEXTURE_BINDING STORAGE_BINDING RENDER_ATTACHMENT'.split(' ')),
    GPUMapMode: constants(['READ', 'WRITE']),
  });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      gpu: {
        getPreferredCanvasFormat: () => 'bgra8unorm',
        requestAdapter: () =>
          Promise.resolve({
            features: device.features,
            limits: device.limits,
            requestDevice: () => Promise.resolve(device),
          }),
      },
    },
  });
  const canvas = {
    width: 64,
    height: 32,
    style: {},
    addEventListener() {},
    removeEventListener() {},
    getContext: () => ({ configure() {}, getCurrentTexture: () => new FakeTexture({ label: 'screen' } as never) }),
  };
  return { record, canvas: canvas as unknown as HTMLCanvasElement };
}
