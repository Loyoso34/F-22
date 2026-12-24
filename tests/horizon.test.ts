/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { Rng } from '../src/core/rng';
import { Horizon, skyline } from '../src/world/horizon';
import { WORLD_FILES, decodeWorld } from '../src/world/protocol';
import { WorldShape } from '../src/world/shape';
import type { V3 } from '../src/core/math';

let S: WorldShape;
beforeAll(async () => {
  const f: Record<string, Uint8Array> = {};
  for (const n of WORLD_FILES)
    f[n] = new Uint8Array(readFileSync(new URL('../public/assets/world/' + n, import.meta.url)));
  S = new WorldShape(await decodeWorld(f));
});
const CURVE = 2 * 6.371e6;

/** Straight walk along the sight line. */
function seen(eye: V3, x: number, z: number): boolean {
  const dx = x - eye[0],
    dz = z - eye[2],
    d = Math.hypot(dx, dz),
    top = S.at(x, z) - (d * d) / CURVE - eye[1];
  for (let r = 60; r < d - 60; r += Math.max(30, r * 0.012)) {
    const f = r / d;
    if (S.at(eye[0] + dx * f, eye[2] + dz * f) - (r * r) / CURVE - eye[1] > top * f) return false;
  }
  return true;
}
describe('terrain occlusion', () => {
  // low in the canyon, in a mountain valley, on the foothills, over the bay
  const spots: [string, number, number, number][] = [
    ['canyon', -94000, 38000, 60],
    ['mountains', -78000, -62000, 120],
    ['foothills', -46000, -30000, 90],
    ['bay', 6000, 3000, 60],
  ];
  it('never hides ground that can be seen, and hides a useful share of the hills', () => {
    const r = new Rng(5),
      share: Record<string, number> = {};
    for (const [name, x, z, agl] of spots) {
      const base: V3 = [x, S.at(x, z) + agl, z],
        h = new Horizon(null);
      h.adopt(skyline(S, ...base), base);
      let hidden = 0,
        all = 0,
        wrong = 0,
        probes = 0;
      for (let k = 0; k < 260; k++) {
        const a = r.next() * Math.PI * 2,
          m = r.next() * 110,
          eye: V3 = [
            base[0] + Math.cos(a) * m,
            Math.max(base[1] + (r.next() - 0.3) * 70, S.at(base[0] + Math.cos(a) * m, base[2] + Math.sin(a) * m) + 4),
            base[2] + Math.sin(a) * m,
          ];
        if (eye[1] - base[1] > 75) continue;
        h.look(eye);
        const s = 512 * 2 ** Math.floor(r.next() * 4),
          D = 1500 * Math.pow(24, r.next()),
          b = r.next() * Math.PI * 2,
          x0 = Math.floor((eye[0] + Math.cos(b) * D) / s) * s,
          z0 = Math.floor((eye[2] + Math.sin(b) * D) / s) * s;
        let hi = -1e9;
        for (let i = 0; i <= 12; i++)
          for (let j = 0; j <= 12; j++) hi = Math.max(hi, S.at(x0 + (i / 12) * s, z0 + (j / 12) * s));
        all++;
        if (!h.hides(x0, z0, s, hi)) continue;
        hidden++;
        for (let q = 0; q < 24; q++) {
          probes++;
          if (seen(eye, x0 + r.next() * s, z0 + r.next() * s)) wrong++;
        }
      }
      share[name] = hidden / all;
      expect(wrong, `${name}: ${wrong} of ${probes} probes visible in ${hidden} hidden squares`).toBeLessThanOrEqual(
        probes * 0.002,
      );
    }
    console.log(share);
    expect(share.canyon + share.mountains).toBeGreaterThan(0.5);
  }, 60000);
  it('stands down when the eye has left the area the sweep was made for', () => {
    const [, x, z] = spots[0],
      base: V3 = [x, S.at(x, z) + 60, z],
      h = new Horizon(null);
    h.adopt(skyline(S, ...base), base);
    let n = 0;
    for (const e of [
      [x + 400, base[1], z],
      [x, base[1] + 200, z],
    ] as V3[]) {
      h.look(e);
      for (let a = 0; a < 60; a++) if (h.hides(x + Math.cos(a) * 20000, z + Math.sin(a) * 20000, 512, 0)) n++;
    }
    expect(n).toBe(0);
  });
  it('one sweep is quick', () => {
    const t = performance.now();
    for (let i = 0; i < 5; i++) skyline(S, -78000 + i * 50, 900, -62000);
    const ms = (performance.now() - t) / 5;
    console.log('sweep', ms.toFixed(1), 'ms');
    expect(ms).toBeLessThan(150);
  });
});
