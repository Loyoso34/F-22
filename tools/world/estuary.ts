/** Leads rivers that end behind a bar of sand or a last rise of the ground on into the open sea.
 *  usage: node tools/dev/run.mjs tools/world/estuary.ts <repo>   after meander.ts; rewrites public/assets/world/rivers.bin */
import { readFileSync, writeFileSync } from 'node:fs';
import { hyp, lerp } from '../../src/core/math';
import { WORLD_FILES, decodeWorld } from '../../src/world/protocol';
import { WorldShape } from '../../src/world/shape';
import { read, write } from './riverfile';
import type { River } from './riverfile';

const root = process.argv[2],
  files: Record<string, Uint8Array> = {};
for (const f of WORLD_FILES) files[f] = new Uint8Array(readFileSync(`${root}/public/assets/world/${f}`));
const R = read(files['rivers.bin']),
  S = new WorldShape(await decodeWorld(files)),
  C = 20,
  REACH = 900;
/** Water of the sea that no river has dug. */
const sea = (x: number, z: number) => S.at(x, z) < -0.4 && !S.inland && S.bank > 20;
/** Can a boat get far away from here, other than up a river? Small ponds behind the beach do not count. `own`: bed around the start that belongs to the way. */
function open(x: number, z: number, own = 0): boolean {
  const seen = new Set<number>([0]),
    q = [[0, 0]];
  while (q.length) {
    const [i, j] = q.pop()!;
    if (hyp(i, j) * C > 1200 || seen.size > 1500) return true;
    for (const [a, b] of [
      [i + 1, j],
      [i - 1, j],
      [i, j + 1],
      [i, j - 1],
    ]) {
      const k = b * 4096 + a;
      if (seen.has(k) || S.at(x + a * C, z + b * C) > -0.5 || (S.bank < 0 && hyp(a, b) * C > own)) continue;
      seen.add(k);
      q.push([a, b]);
    }
  }
  return false;
}
/** Does this point lie in the bed of another river? */
const joined = (r: River, x: number, z: number) =>
  R.some(
    (o) =>
      o !== r &&
      o.some((p, i) => {
        const q = o[i + 1];
        if (!q || Math.abs(p[0] - x) > 1500 || Math.abs(p[1] - z) > 1500) return false;
        const ex = q[0] - p[0],
          ez = q[1] - p[1],
          t = Math.min(1, Math.max(0, ((x - p[0]) * ex + (z - p[1]) * ez) / (ex * ex + ez * ez)));
        return hyp(x - p[0] - ex * t, z - p[1] - ez * t) < lerp(p[2], q[2], t) / 2;
      }),
  );
let done = 0;
for (const r of R) {
  const [x, z, width, level] = r[r.length - 1],
    [px, pz] = r[r.length - 2],
    w = width / 2;
  if (level > 0.35 || joined(r, x, z) || open(x, z, w + 60)) continue;
  const l = hyp(x - px, z - pz) || 1,
    ux = (x - px) / l,
    uz = (z - pz) / l;
  let best = 1e9,
    to: number[] | null = null;
  for (let k = 0; k < 72; k++) {
    const a = (k / 72) * 2 * Math.PI,
      c = Math.cos(a),
      s = Math.sin(a),
      ahead = c * ux + s * uz;
    if (ahead < -0.2) continue;
    for (let d = w + 10; d < w + REACH; d += 10) {
      const cost = d * (1.6 - 0.6 * ahead);
      if (cost >= best) break;
      if (!sea(x + c * d, z + s * d) || !open(x + c * d, z + s * d)) continue;
      best = cost;
      to = [x + c * (d + w + 40), z + s * (d + w + 40), d];
      break;
    }
  }
  if (!to) {
    console.log('no sea near', x.toFixed(0), z.toFixed(0));
    continue;
  }
  const n = Math.max(1, Math.round(hyp(to[0] - x, to[1] - z) / 60));
  for (let i = 1; i <= n; i++)
    r.push([lerp(x, to[0], i / n), lerp(z, to[1], i / n), width * (1 + (0.25 * i) / n), Math.min(level, 0)]);
  console.log(`river at ${x.toFixed(0)} ${z.toFixed(0)}: ${(to[2] - w).toFixed(0)} m to the sea`);
  done++;
}
writeFileSync(`${root}/public/assets/world/rivers.bin`, write(R));
console.log(done, 'rivers led on');
