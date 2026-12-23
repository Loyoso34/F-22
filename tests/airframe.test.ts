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
beforeAll(async () => {
  geo = await readGlb(new Uint8Array(readFileSync('public/assets/aircraft/f22.glb')));
});

type Tri = Float64Array;
/** Triangles of a mesh group in a given pose, with the part each belongs to. */
function posed(name: string, set: Partial<Record<keyof typeof CH, number>>, sealed = 0) {
  const v = newSnapshot();
  v[CH.qw] = 1;
  for (const [k, x] of Object.entries(set)) v[CH[k as keyof typeof CH]] = x as number;
  const rig = new PartRig(man);
  rig.update(v, { sw: {}, head: { yaw: 0, pitch: 0, roll: 0 }, press: {} }, 0);
  rig.seal(sealed);
  const g = geo.get(name + '_lod0')!,
    P = g.getAttribute('position').array,
    S = g.getAttribute('position').itemSize,
    I = g.getAttribute('ids').array,
    SI = g.getAttribute('ids').itemSize,
    { near, far } = man.groups[name],
    idx = sealed ? g.index!.array.slice(near) : g.index!.array.slice(0, g.index!.array.length - far),
    n = P.length / S,
    W = new Float64Array(n * 3),
    m = rig.m,
    k = man.positionScale / 32767;
  for (let i = 0; i < n; i++) {
    const o = I[i * SI] * 12,
      x = P[i * S] * k,
      y = P[i * S + 1] * k,
      z = P[i * S + 2] * k;
    for (let r = 0; r < 3; r++)
      W[i * 3 + r] = m[o + r * 4] * x + m[o + r * 4 + 1] * y + m[o + r * 4 + 2] * z + m[o + r * 4 + 3];
  }
  return { W, idx, part: (i: number) => I[i * SI], n };
}
const names = Object.fromEntries(Object.entries(man.parts).map(([k, d]) => [d.id, k.startsWith('gap_') ? 'body' : k]));

/** Height of the lowest surface above each cell of a plan grid (seen from below), and which part it is. */
class Below {
  private readonly cells = new Map<number, number[]>();
  private readonly t: Tri[] = [];
  private readonly who: number[] = [];
  constructor(m: ReturnType<typeof posed>, keep: (part: string) => boolean) {
    for (let i = 0; i < m.idx.length; i += 3) {
      const a = m.idx[i],
        b = m.idx[i + 1],
        c = m.idx[i + 2];
      if (!keep(names[m.part(a)])) continue;
      const t = new Float64Array(9);
      [a, b, c].forEach((q, j) => {
        for (let r = 0; r < 3; r++) t[j * 3 + r] = m.W[q * 3 + r];
      });
      const id = this.t.push(t) - 1;
      this.who.push(m.part(a));
      const x0 = Math.floor(Math.min(t[0], t[3], t[6]) * 20),
        x1 = Math.floor(Math.max(t[0], t[3], t[6]) * 20),
        z0 = Math.floor(Math.min(t[2], t[5], t[8]) * 20),
        z1 = Math.floor(Math.max(t[2], t[5], t[8]) * 20);
      for (let x = x0; x <= x1; x++)
        for (let z = z0; z <= z1; z++) {
          const k = x * 4096 + z;
          let l = this.cells.get(k);
          if (!l) this.cells.set(k, (l = []));
          l.push(id);
        }
    }
  }
  at(x: number, z: number): { y: number; part: string } | null {
    let y = 1e9,
      w = -1;
    for (const id of this.cells.get(Math.floor(x * 20) * 4096 + Math.floor(z * 20)) ?? []) {
      const t = this.t[id],
        d = (t[5] - t[8]) * (t[0] - t[6]) + (t[6] - t[3]) * (t[2] - t[8]);
      if (Math.abs(d) < 1e-12) continue;
      const u = ((t[5] - t[8]) * (x - t[6]) + (t[6] - t[3]) * (z - t[8])) / d,
        v = ((t[8] - t[2]) * (x - t[6]) + (t[0] - t[6]) * (z - t[8])) / d;
      if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
      const h = u * t[1] + v * t[4] + (1 - u - v) * t[7];
      if (h < y) {
        y = h;
        w = this.who[id];
      }
    }
    return w < 0 ? null : { y, part: names[w] };
  }
}
const UP = { legN: 0, legL: 0, legR: 0, doorN: 0, doorL: 0, doorR: 0, strutN: 0, strutL: 0, strutR: 0 };

/** First surface along a ray through a set of posed triangles. */
class Rays {
  private readonly S = 0.06;
  private readonly cells = new Map<number, number[]>();
  private readonly t: { a: number[]; u: number[]; w: number[]; n: number[]; part: string }[] = [];
  private key(i: number, j: number, k: number) {
    return (i + 512) * 1048576 + (j + 512) * 1024 + k + 512;
  }
  constructor(meshes: ReturnType<typeof posed>[], box: { z0: number; z1: number }) {
    for (const m of meshes)
      for (let i = 0; i < m.idx.length; i += 3) {
        const p = [0, 1, 2].map((j) => [0, 1, 2].map((r) => m.W[m.idx[i + j] * 3 + r]));
        if (Math.min(p[0][2], p[1][2], p[2][2]) > box.z1 || Math.max(p[0][2], p[1][2], p[2][2]) < box.z0) continue;
        const u = p[1].map((q, r) => q - p[0][r]),
          w = p[2].map((q, r) => q - p[0][r]),
          n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
        if (Math.hypot(...n) < 1e-9) continue;
        const id = this.t.push({ a: p[0], u, w, n, part: names[m.part(m.idx[i])] }) - 1,
          lo = [0, 1, 2].map((r) => Math.floor(Math.min(p[0][r], p[1][r], p[2][r]) / this.S)),
          hi = [0, 1, 2].map((r) => Math.floor(Math.max(p[0][r], p[1][r], p[2][r]) / this.S));
        for (let x = lo[0]; x <= hi[0]; x++)
          for (let y = lo[1]; y <= hi[1]; y++)
            for (let z = lo[2]; z <= hi[2]; z++) {
              const k = this.key(x, y, z);
              let l = this.cells.get(k);
              if (!l) this.cells.set(k, (l = []));
              l.push(id);
            }
      }
  }
  /** front: the ray meets the visible side */
  cast(o: number[], d: number[], reach = 4): { front: boolean; part: string; at: number[] } | null {
    let best = 1e9,
      id = -1,
      side = 0,
      at = 0;
    const c = o.map((q) => Math.floor(q / this.S)),
      dt = d.map((q) => (q ? this.S / Math.abs(q) : 1e9)),
      tm = d.map((q, i) => (q > 0 ? ((c[i] + 1) * this.S - o[i]) / q : q < 0 ? (c[i] * this.S - o[i]) / q : 1e9));
    while (at < reach) {
      for (const q of this.cells.get(this.key(c[0], c[1], c[2])) ?? []) {
        const { a, u, w, n } = this.t[q],
          det = -(d[0] * n[0] + d[1] * n[1] + d[2] * n[2]);
        if (Math.abs(det) < 1e-14) continue;
        const e = [o[0] - a[0], o[1] - a[1], o[2] - a[2]],
          x = [e[1] * d[2] - e[2] * d[1], e[2] * d[0] - e[0] * d[2], e[0] * d[1] - e[1] * d[0]],
          U = (w[0] * x[0] + w[1] * x[1] + w[2] * x[2]) / det,
          V = -(u[0] * x[0] + u[1] * x[1] + u[2] * x[2]) / det,
          D = (e[0] * n[0] + e[1] * n[1] + e[2] * n[2]) / det;
        if (U >= 0 && V >= 0 && U + V <= 1 && D > 1e-4 && D < best) {
          best = D;
          id = q;
          side = det;
        }
      }
      const k = tm[0] < tm[1] ? (tm[0] < tm[2] ? 0 : 2) : tm[1] < tm[2] ? 1 : 2;
      at = tm[k];
      if (best < at) break;
      c[k] += Math.sign(d[k]);
      tm[k] += dt[k];
    }
    return id < 0 ? null : { front: side > 0, part: this.t[id].part, at: o.map((q, r) => q + d[r] * best) };
  }
}

describe('airframe', () => {
  it('surrounds the pilot with surfaces that show their front', () => {
    const rays = new Rays(
        ['cockpit', 'screens', 'pilot', 'air', 'gear'].map((g) => posed(g, UP)),
        { z0: -9, z1: -3.5 },
      ),
      inside: string[] = [];
    let n = 0,
      down = 0,
      open = 0;
    // the eye itself and where the head moves to: every direction from straight down to just above the horizon, over both shoulders
    for (const e of [
      [0, 0, 0],
      [0.1, -0.015, -0.03],
      [-0.1, -0.015, -0.03],
      [0, -0.08, -0.07],
    ])
      for (let i = 0; i < 60; i++)
        for (let j = 0; j < 90; j++) {
          const yaw = (i / 59 - 0.5) * 5.2,
            pitch = -1.5 + (j / 89) * 1.55,
            h = rays.cast(
              man.cockpit.eye.map((q, r) => q + e[r]),
              [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)],
            );
          n++;
          if (pitch < -0.75) {
            down++;
            if (!h) open++;
          }
          if (h && !h.front) inside.push(`${h.part} ${h.at.map((q) => q.toFixed(2))}`);
        }
    expect(inside.length / n, inside.slice(0, 12).join(' | ')).toBeLessThan(0.0005);
    expect(open / down).toBe(0);
  });
  it('has a closed belly with the gear up', () => {
    const skin = new Below(posed('air', UP), (p) => p === 'body' || /door/.test(p)),
      holes: string[] = [];
    // rows of points across the nose bay and both main bays, 15 mm apart: seen from below the skin runs on without a step
    // (the boundary-layer slots beside the nose bay start at x = 0.17 and z = -5.2)
    for (const [x0, x1, z0, z1] of [
      [-0.3, 0.3, -6.4, -5.25],
      [-0.17, 0.17, -5.3, -4.1],
      [0.5, 1.75, 0.5, 2.4],
      [-1.75, -0.5, 0.5, 2.4],
    ])
      for (let x = x0; x < x1; x += 0.0151)
        for (let z = z0, last = NaN; z < z1; z += 0.0149) {
          const h = skin.at(x, z);
          if (!h || Math.abs(h.y - last) > 0.03)
            holes.push(
              `${x.toFixed(2)},${z.toFixed(2)}: ${last.toFixed(2)} to ${h ? h.y.toFixed(2) + ' ' + h.part : 'nothing'}`,
            );
          last = h?.y ?? NaN;
        }
    expect(holes).toEqual([]);
  });
  it('stows the gear inside the skin', () => {
    const skin = new Below(posed('air', UP), (p) => p === 'body' || /door/.test(p)),
      g = posed('gear', UP),
      out: Record<string, number> = {};
    for (let i = 0; i < g.n; i++) {
      const h = skin.at(g.W[i * 3], g.W[i * 3 + 2]),
        d = h ? h.y - g.W[i * 3 + 1] : 9,
        p = names[g.part(i)];
      if (d > 0.003) out[p] = Math.max(out[p] ?? 0, d);
    }
    expect(out).toEqual({});
  });
  it('closes the gaps along the hinges for views from afar', () => {
    // looking straight at the upper wing and at both faces of the right fin, along the gaps behind the leading edge flap and ahead of the rudder: does the fixed skin come first?
    const [flap, , fin] = man.gap.hinges,
      up = fin[1].map((q, i) => q - fin[0][i]),
      L = Math.hypot(up[0], up[1]),
      face = [up[1] / L, -up[0] / L, 0];
    const skin = (sealed: number) => {
      const rays = new Rays([posed('air', {}, sealed)], { z0: -4, z1: 7 });
      let covered = 0,
        n = 0;
      const look = (h: number[][], t: number, off: number, d: number[]) => {
        const o = [0, 1, 2].map((r) => h[0][r] + (h[1][r] - h[0][r]) * t + (r === 2 ? off : 0) - d[r] * 0.4),
          hit = rays.cast(o, d, 0.8);
        n++;
        if (hit?.front && hit.part === 'body') covered++;
      };
      for (let i = 1; i < 500; i++)
        for (const off of [0.0055, 0.0035]) {
          look(flap, i / 500, off, [0, -1, 0]);
          for (const k of [-1, 1])
            look(
              fin,
              i / 500,
              -off,
              face.map((q) => q * k),
            );
        }
      return covered / n;
    };
    expect(skin(0)).toBeLessThan(0.02);
    expect(skin(1)).toBeGreaterThan(0.998);
  });
  it('stands on its wheels at the static strut lengths', () => {
    const g = posed('gear', {
        legN: 1,
        legL: 1,
        legR: 1,
        doorN: 1,
        doorL: 1,
        doorR: 1,
        strutN: GEAR.nose.statX,
        strutL: GEAR.main.statX,
        strutR: GEAR.main.statX,
      }),
      low: Record<string, number> = {};
    for (let i = 0; i < g.n; i++) {
      const p = names[g.part(i)];
      low[p] = Math.min(low[p] ?? 9, g.W[i * 3 + 1]);
    }
    for (const p of ['ng_wheel', 'mg_wheel_L', 'mg_wheel_R']) expect(low[p], p).toBeCloseTo(-1.81, 1);
  });
});
