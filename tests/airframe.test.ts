/// <reference types="node" />
/** The built aircraft: closed gear doors complete the skin, and the stowed gear fits behind them. */
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import type { BufferGeometry } from 'three/webgpu';
import { PartRig } from '../src/aircraft/parts';
import type { Manifest } from '../src/aircraft/parts';
import { readGlb } from '../src/core/assets';
import { GEAR } from '../src/sim/config';
import { CH, newSnapshot } from '../src/sim/snapshot';

const man = JSON.parse(readFileSync('public/assets/aircraft/f22.json', 'utf8')) as Manifest;
let geo: Map<string, BufferGeometry>;
beforeAll(async () => { geo = await readGlb(new Uint8Array(readFileSync('public/assets/aircraft/f22.glb'))); });

type Tri = Float64Array;
/** Triangles of a mesh group in a given pose, with the part each belongs to. */
function posed(name: string, set: Partial<Record<keyof typeof CH, number>>) {
  const v = newSnapshot(); v[CH.qw] = 1; for (const [k, x] of Object.entries(set)) v[CH[k as keyof typeof CH]] = x as number;
  const rig = new PartRig(man); rig.update(v, { sw: {}, head: { yaw: 0, pitch: 0, roll: 0 }, press: {} }, 0);
  const g = geo.get(name + '_lod0')!, P = g.getAttribute('position').array, S = g.getAttribute('position').itemSize, I = g.getAttribute('ids').array, SI = g.getAttribute('ids').itemSize, idx = g.index!.array, n = P.length / S, W = new Float64Array(n * 3), m = rig.m, k = man.positionScale / 32767;
  for (let i = 0; i < n; i++) { const o = I[i * SI] * 12, x = P[i * S] * k, y = P[i * S + 1] * k, z = P[i * S + 2] * k; for (let r = 0; r < 3; r++) W[i * 3 + r] = m[o + r * 4] * x + m[o + r * 4 + 1] * y + m[o + r * 4 + 2] * z + m[o + r * 4 + 3]; }
  return { W, idx, part: (i: number) => I[i * SI], n };
}
const names = Object.fromEntries(Object.entries(man.parts).map(([k, d]) => [d.id, k]));

/** Height of the lowest surface above each cell of a plan grid (seen from below), and which part it is. */
class Below {
  private readonly cells = new Map<number, number[]>(); private readonly t: Tri[] = []; private readonly who: number[] = [];
  constructor(m: ReturnType<typeof posed>, keep: (part: string) => boolean) {
    for (let i = 0; i < m.idx.length; i += 3) {
      const a = m.idx[i], b = m.idx[i + 1], c = m.idx[i + 2]; if (!keep(names[m.part(a)])) continue;
      const t = new Float64Array(9); [a, b, c].forEach((q, j) => { for (let r = 0; r < 3; r++) t[j * 3 + r] = m.W[q * 3 + r]; });
      const id = this.t.push(t) - 1; this.who.push(m.part(a)); const x0 = Math.floor(Math.min(t[0], t[3], t[6]) * 20), x1 = Math.floor(Math.max(t[0], t[3], t[6]) * 20), z0 = Math.floor(Math.min(t[2], t[5], t[8]) * 20), z1 = Math.floor(Math.max(t[2], t[5], t[8]) * 20);
      for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) { const k = x * 4096 + z; let l = this.cells.get(k); if (!l) this.cells.set(k, (l = [])); l.push(id); }
    }
  }
  at(x: number, z: number): { y: number; part: string } | null {
    let y = 1e9, w = -1; for (const id of this.cells.get(Math.floor(x * 20) * 4096 + Math.floor(z * 20)) ?? []) {
      const t = this.t[id], d = (t[5] - t[8]) * (t[0] - t[6]) + (t[6] - t[3]) * (t[2] - t[8]); if (Math.abs(d) < 1e-12) continue;
      const u = ((t[5] - t[8]) * (x - t[6]) + (t[6] - t[3]) * (z - t[8])) / d, v = ((t[8] - t[2]) * (x - t[6]) + (t[0] - t[6]) * (z - t[8])) / d; if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
      const h = u * t[1] + v * t[4] + (1 - u - v) * t[7]; if (h < y) { y = h; w = this.who[id]; }
    }
    return w < 0 ? null : { y, part: names[w] };
  }
}
const UP = { legN: 0, legL: 0, legR: 0, doorN: 0, doorL: 0, doorR: 0, strutN: 0, strutL: 0, strutR: 0 };

describe('airframe', () => {
  it('has a closed belly with the gear up', () => {
    const skin = new Below(posed('air', UP), (p) => p === 'body' || /door/.test(p)), holes: string[] = [];
    // rows of points across the nose bay and both main bays, 15 mm apart: seen from below the skin runs on without a step
    // (the boundary-layer slots beside the nose bay start at x = 0.17 and z = -5.2)
    for (const [x0, x1, z0, z1] of [[-0.3, 0.3, -6.4, -5.25], [-0.17, 0.17, -5.3, -4.1], [0.5, 1.75, 0.5, 2.4], [-1.75, -0.5, 0.5, 2.4]]) for (let x = x0; x < x1; x += 0.0151) for (let z = z0, last = NaN; z < z1; z += 0.0149) {
      const h = skin.at(x, z); if (!h || Math.abs(h.y - last) > 0.03) holes.push(`${x.toFixed(2)},${z.toFixed(2)}: ${last.toFixed(2)} to ${h ? h.y.toFixed(2) + ' ' + h.part : 'nothing'}`); last = h?.y ?? NaN;
    }
    expect(holes).toEqual([]);
  });
  it('stows the gear inside the skin', () => {
    const skin = new Below(posed('air', UP), (p) => p === 'body' || /door/.test(p)), g = posed('gear', UP), out: Record<string, number> = {};
    for (let i = 0; i < g.n; i++) { const h = skin.at(g.W[i * 3], g.W[i * 3 + 2]), d = h ? h.y - g.W[i * 3 + 1] : 9, p = names[g.part(i)]; if (d > 0.003) out[p] = Math.max(out[p] ?? 0, d); }
    expect(out).toEqual({});
  });
  it('stands on its wheels at the static strut lengths', () => {
    const g = posed('gear', { legN: 1, legL: 1, legR: 1, doorN: 1, doorL: 1, doorR: 1, strutN: GEAR.nose.statX, strutL: GEAR.main.statX, strutR: GEAR.main.statX }), low: Record<string, number> = {};
    for (let i = 0; i < g.n; i++) { const p = names[g.part(i)]; low[p] = Math.min(low[p] ?? 9, g.W[i * 3 + 1]); }
    for (const p of ['ng_wheel', 'mg_wheel_L', 'mg_wheel_R']) expect(low[p], p).toBeCloseTo(-1.81, 1);
  });
});
