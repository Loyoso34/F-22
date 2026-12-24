/**
 * Runs the application on an adapter reduced to what phones offer as well, and lists every GPU error.
 * The software adapter of the build machine has optional features (32-bit float filtering, for example) that hide mistakes.
 * With --gl the same for WebGL2: extensions missing on phones are hidden, and every program is held against the limits that
 * Safari's translation layer (ANGLE on Metal) sets on an iPhone.
 * Usage: node tools/dev/app.mjs <outDir> tools/dev/strict.mjs [--gl] [--base url]      (P=landing,night selects the flights)
 */
const KEEP = [
  'core-features-and-limits',
  'depth-clip-control',
  'depth32float-stencil8',
  'indirect-first-instance',
  'rg11b10ufloat-renderable',
  'texture-compression-etc2',
  'texture-compression-astc',
  'bgra8unorm-storage',
];
const HIDE = ['OES_texture_float_linear', 'EXT_float_blend', 'EXT_texture_norm16', 'EXT_color_buffer_float'],
  LIMITS = {
    fragmentSamplers: 16,
    vertexSamplers: 16,
    vertexBlocks: 12,
    fragmentBlocks: 12,
    blockBytes: 16384,
    varyings: 15,
    attributes: 16,
  };
/** Greatest use of every limited resource over all programs that have been linked. */
const audit = () => {
  const gl = raptor.s.e.renderer.getContext(),
    error = gl.getError(),
    top = {};
  let failed = 0;
  for (const p of window.__programs) {
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      failed++;
      continue;
    }
    const src = gl.getAttachedShaders(p)?.map((x) => gl.getShaderSource(x)) ?? [],
      vert = src.find((x) => x.includes('gl_Position')) ?? '',
      frag = src.find((x) => x !== vert) ?? '',
      samplers = (x) => (x.match(/^\s*uniform\s+(?:\w+\s+)?\w*sampler\w+\s/gm) ?? []).length,
      is = (k, v) => (top[k] = Math.max(top[k] ?? 0, v));
    let vb = 0,
      fb = 0;
    for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORM_BLOCKS) - 1; i >= 0; i--) {
      const q = (k) => gl.getActiveUniformBlockParameter(p, i, k);
      vb += +q(gl.UNIFORM_BLOCK_REFERENCED_BY_VERTEX_SHADER);
      fb += +q(gl.UNIFORM_BLOCK_REFERENCED_BY_FRAGMENT_SHADER);
      is('blockBytes', q(gl.UNIFORM_BLOCK_DATA_SIZE));
    }
    is('fragmentSamplers', samplers(frag));
    is('vertexSamplers', samplers(vert));
    is('vertexBlocks', vb);
    is('fragmentBlocks', fb);
    is('varyings', (vert.match(/^\s*(?:flat\s+|smooth\s+)?out\s+/gm) ?? []).length);
    is('attributes', gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES));
  }
  return { programs: window.__programs.length, failed, top, error };
};
export default async ({ page, shot, tap, wait, log, open, H }) => {
  const gl = process.argv.includes('--gl');
  if (gl)
    await page.addInitScript((hide) => {
      window.__gpu = [];
      window.__programs = [];
      const P = WebGL2RenderingContext.prototype,
        ext = P.getExtension,
        list = P.getSupportedExtensions,
        make = P.createProgram;
      P.getExtension = function (n) {
        return hide.includes(n) ? null : ext.call(this, n);
      };
      P.getSupportedExtensions = function () {
        return list.call(this).filter((n) => !hide.includes(n));
      };
      P.createProgram = function () {
        const p = make.call(this);
        window.__programs.push(p);
        return p;
      };
      // kept for the audit
      P.deleteProgram = () => {};
    }, HIDE);
  else
    await page.addInitScript((keep) => {
      window.__gpu = [];
      const d = Object.getOwnPropertyDescriptor(GPUAdapter.prototype, 'features'),
        make = GPUAdapter.prototype.requestDevice;
      Object.defineProperty(GPUAdapter.prototype, 'features', {
        get() {
          return new Set([...d.get.call(this)].filter((f) => keep.includes(f)));
        },
      });
      GPUAdapter.prototype.requestDevice = async function (o) {
        const v = await make.call(this, o);
        window.__req = [...(o?.requiredFeatures ?? [])];
        v.addEventListener('uncapturederror', (e) => window.__gpu.push(e.error.message.slice(0, 300)));
        return v;
      };
    }, KEEP);
  await open('dev');
  await page.waitForFunction(() => document.getElementById('boot')?.className.match(/ready|failed/), null, {
    timeout: 170000,
  });
  if (!gl) log('features', await page.evaluate(() => window.__req.join(' ')));
  await tap(200, H / 2);
  await wait(400);
  let bad = 0;
  for (const id of (process.env.P ?? 'landing,night').split(',')) {
    await page.evaluate((id) => {
      raptor.g.manual = true;
      void raptor.start(id);
    }, id);
    await page.waitForFunction(() => raptor.g.state === 'flight', null, { timeout: 170000 });
    await page.evaluate(async () => {
      raptor.fly(1);
      await raptor.settle(2, 12000);
      for (let i = 0; i < 2; i++) {
        raptor.g.step(0.0001, true);
        await new Promise((r) => requestAnimationFrame(r));
      }
    });
    await wait(500);
    await shot(id);
    const e = await page.evaluate(() => [...new Set(window.__gpu)]);
    bad = e.length;
    log(id, e.length ? e.slice(0, 5).join('\n') : 'no GPU errors');
  }
  if (gl) {
    const a = await page.evaluate(`(${audit})()`);
    log(`${a.programs} programs, ${a.failed} failed to link`);
    bad += a.failed;
    for (const [k, v] of Object.entries(a.top)) {
      if (v > LIMITS[k]) bad++;
      log(v > LIMITS[k] ? 'FAIL' : 'ok  ', `${k}: at most ${v} of ${LIMITS[k]}`);
    }
    if (a.error) bad++;
    log('GL error state', a.error);
  }
  if (bad) throw new Error(bad + ' different GPU errors');
};
