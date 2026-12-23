/**
 * Collects every WGSL module the game builds and holds it against the limits of the WGSL specification. Safari enforces them,
 * Chrome does not. With WGSLC, WebKit's own command line compiler, every module is translated for Metal as well, which is as
 * close as one gets to Safari without a device: `ninja wgslc` in a build of WebKit with ENABLE_WEBGPU, see docs/ARCHITECTURE.md.
 * Usage: node tools/dev/app.mjs <outDir> tools/dev/wgsl.mjs --size 320x148 [--base url]      (WGSLC=/path/to/wgslc)
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { availableParallelism } from 'node:os';
const LIMITS = { private: 8192, function: 8192, braces: 127, parentheses: 128, parameters: 255, array: 2047 };
const BASE = { f32: 4, i32: 4, u32: 4, bool: 4, f16: 2 };
/** Size of a type in bytes, NaN for something unknown. */
function sizeOf(type, structs) {
  const t = type.replace(/\s+/g, '');
  let m;
  if (BASE[t]) return BASE[t];
  if ((m = t.match(/^vec(\d)<(\w+)>$/))) return +m[1] * BASE[m[2]];
  if ((m = t.match(/^vec(\d)[fiu]$/))) return +m[1] * 4;
  if ((m = t.match(/^mat(\d)x(\d)(?:<f32>|f)$/))) return +m[1] * (m[2] === '2' ? 8 : 16);
  if ((m = t.match(/^array<(.*),(\d+)u?>$/))) return sizeOf(m[1], structs) * +m[2];
  const s = structs.get(t);
  if (s === undefined) return NaN;
  const members = s.replace(/@\w+(\([^)]*\))?/g, '').matchAll(/\w+\s*:\s*((?:[^,<]|<[^>]*>)+)/g);
  return [...members].reduce((a, k) => a + sizeOf(k[1], structs), 0);
}
function measure(raw) {
  const code = raw.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, ''),
    structs = new Map([...code.matchAll(/struct\s+(\w+)\s*\{([^}]*)\}/g)].map((m) => [m[1], m[2]])),
    sum = (it) => [...it].reduce((a, m) => a + sizeOf(m[1], structs), 0),
    r = { private: sum(code.matchAll(/var<private>\s+\w+\s*:\s*([^;=]+)/g)), function: 0, braces: 0, parentheses: 0 };
  r.parameters = r.array = 0;
  for (const m of code.matchAll(/array<[^;=(]*?,\s*(\d+)u?\s*>\s*\(/g)) r.array = Math.max(r.array, +m[1]);
  for (const m of code.matchAll(/\bfn\s+\w+\s*\(([^{]*?)\)\s*(?:->\s*[^{]*)?\{/g)) {
    const from = m.index + m[0].length;
    let i = from,
      b = 1,
      p = 0;
    for (; b && i < code.length; i++) {
      const c = code[i];
      if (c === '{') r.braces = Math.max(r.braces, ++b);
      else if (c === '}') b--;
      else if (c === '(') r.parentheses = Math.max(r.parentheses, ++p);
      else if (c === ')') p--;
    }
    r.parameters = Math.max(r.parameters, m[1].split(',').length);
    r.function = Math.max(r.function, sum(code.slice(from, i).matchAll(/\bvar\s+\w+\s*:\s*([^;=]+)/g)));
  }
  return r;
}
export default async ({ page, log, open }) => {
  await page.addInitScript(() => {
    window.__wgsl = [];
    const make = GPUDevice.prototype.createShaderModule;
    GPUDevice.prototype.createShaderModule = function (d) {
      window.__wgsl.push([d.label ?? '', d.code]);
      return make.call(this, d);
    };
  });
  await open('dev');
  await page.waitForFunction(() => document.getElementById('boot')?.className.match(/ready|failed/), null, {
    timeout: 170000,
  });
  const all = new Map((await page.evaluate(() => window.__wgsl)).map(([label, code]) => [code, label])),
    dir = process.argv[2] + '/wgsl',
    top = {},
    files = [];
  mkdirSync(dir, { recursive: true });
  let bad = 0;
  for (const [code, label] of all) {
    const f = `${dir}/${String(files.length).padStart(3, '0')}-${label.replace(/\W+/g, '_')}.wgsl`;
    writeFileSync(f, code);
    files.push(f);
    for (const [k, v] of Object.entries(measure(code))) if (!(v <= (top[k]?.v ?? -1))) top[k] = { v, label };
  }
  log(files.length, 'modules');
  for (const [k, { v, label }] of Object.entries(top)) {
    if (!(v <= LIMITS[k])) bad++;
    log(v <= LIMITS[k] ? 'ok  ' : 'FAIL', `${k}: at most ${v} of ${LIMITS[k]} (${label})`);
  }
  const { WGSLC } = process.env;
  if (WGSLC) {
    let n = 0,
      sound = 0;
    const work = async () => {
      while (n < files.length) {
        const f = files[n++],
          said = await new Promise((r) =>
            execFile(WGSLC, [f], (e, out, err) => r(e ? (err || out || e.message).trim() : null)),
          );
        if (said === null) sound++;
        else log('FAIL', f.split('/').pop(), said.slice(0, 600));
      }
    };
    await Promise.all(Array.from({ length: availableParallelism() }, work));
    log(sound === files.length ? 'ok  ' : 'FAIL', `WebKit's compiler takes ${sound} of ${files.length}`);
    bad += files.length - sound;
  }
  if (bad) throw new Error(bad + ' problems');
};
