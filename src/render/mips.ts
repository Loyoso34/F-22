import type * as THREE from 'three/webgpu';
import type { N } from './tsl';

/** As many targets one pass can fill: 32 bytes per point is all that WebGPU promises, and 8 of them are a colour in half precision. */
const AT_ONCE = 4;
/** One level of up to four pictures. */
interface Level {
  pipeline: GPURenderPipeline;
  to: GPURenderPassDescriptor;
  from: GPUBindGroup;
}
interface Made {
  /** the pictures the levels were set up for: others after a change of size */
  of: GPUTexture[];
  levels: Level[];
}
interface Tools {
  sampler: GPUSampler;
  pipelines: Map<string, GPURenderPipeline>;
}
const tools = new WeakMap<GPUDevice, Tools>(),
  sets = new WeakMap<readonly THREE.Texture[], Made>();

/** Every point is the mean of the four it stands for. */
const code = (n: number) => {
  const all = (f: (i: number) => string) => Array.from({ length: n }, (_, i) => f(i)).join('\n');
  return `
@group(0) @binding(0) var s: sampler;
${all((i) => `@group(0) @binding(${i + 1}) var t${i}: texture_2d<f32>;`)}
struct Out {
${all((i) => `  @location(${i}) c${i}: vec4f,`)}
}
@vertex fn corner(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(select(-1.0, 3.0, i == 1u), select(-1.0, 3.0, i == 2u), 0.0, 1.0);
}
@fragment fn mean(@builtin(position) p: vec4f) -> Out {
  let at = p.xy / vec2f(max(textureDimensions(t0) / 2u, vec2u(1u)));
  var o: Out;
${all((i) => `  o.c${i} = textureSampleLevel(t${i}, s, at, 0.0);`)}
  return o;
}`;
};

function setUp(device: GPUDevice, of: GPUTexture[]): Made {
  let t = tools.get(device);
  if (!t) {
    t = { sampler: device.createSampler({ minFilter: 'linear', magFilter: 'linear' }), pipelines: new Map() };
    tools.set(device, t);
  }
  const levels: Level[] = [];
  for (let k = 0; k < of.length; k += AT_ONCE) {
    const some = of.slice(k, k + AT_ONCE),
      kind = some.map((x) => x.format).join();
    let pipeline = t.pipelines.get(kind);
    if (!pipeline) {
      const module = device.createShaderModule({ label: 'smaller', code: code(some.length) });
      pipeline = device.createRenderPipeline({
        label: `smaller ${kind}`,
        layout: 'auto',
        vertex: { module },
        fragment: { module, targets: some.map((x) => ({ format: x.format })) },
      });
      t.pipelines.set(kind, pipeline);
    }
    for (let l = 1; l < some[0].mipLevelCount; l++) {
      const view = (x: GPUTexture, baseMipLevel: number) => x.createView({ baseMipLevel, mipLevelCount: 1 });
      levels.push({
        pipeline,
        to: {
          label: 'smaller',
          colorAttachments: some.map((x) => ({ view: view(x, l), loadOp: 'clear', storeOp: 'store' })),
        },
        from: device.createBindGroup({
          layout: pipeline.getBindGroupLayout(0),
          entries: [
            { binding: 0, resource: t.sampler },
            ...some.map((x, i) => ({ binding: i + 1, resource: view(x, l - 1) })),
          ],
        }),
      });
    }
  }
  return { of, levels };
}

/**
 * Works out the smaller levels of pictures of the same size, after something new has been drawn into them. three.js takes every level of every
 * picture for a pass of its own, and what a pass costs on a phone hardly depends on how small it is: four pictures go through one here.
 * `textures` has to be the same list every time.
 */
export function smaller(r: THREE.WebGPURenderer, textures: readonly THREE.Texture[], list?: GPUCommandEncoder) {
  const b = (r as N).backend;
  if (!b.isWebGPUBackend) {
    for (const t of textures) b.generateMipmaps(t);
    return;
  }
  const device: GPUDevice = b.device;
  let m = sets.get(textures);
  for (let i = 0; m && i < textures.length; i++) if (m.of[i] !== b.get(textures[i]).texture) m = undefined;
  if (!m) {
    m = setUp(
      device,
      textures.map((t) => b.get(t).texture),
    );
    sets.set(textures, m);
  }
  const own = list ? null : device.createCommandEncoder({ label: 'smaller' });
  for (const l of m.levels) {
    const pass = (list ?? own!).beginRenderPass(l.to);
    pass.setPipeline(l.pipeline);
    pass.setBindGroup(0, l.from);
    pass.draw(3);
    pass.end();
  }
  if (own) device.queue.submit([own.finish()]);
}
