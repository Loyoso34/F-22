/** Runway, approach and taxi lights, and the light that masts and open hangars throw on the ground. */
import { DEG, hyp } from '../core/math';
import { LC, LM, LightList } from '../render/lights';
import { Clutter, fixture, papi } from './detail';
import { SDF_CELL, fieldFrame } from './surface';
import type { Airfield } from '../world/design';

export const GLOW_CELL = 16,
  GLOW_MAX = 64;
/** Illuminance on the ground from flood masts and open hangars, in lux, square-root coded. */
export function glowMap(f: ReturnType<typeof fieldFrame>, M: number[]) {
  const w = Math.ceil((f.nx * SDF_CELL) / GLOW_CELL),
    h = Math.ceil((f.nz * SDF_CELL) / GLOW_CELL),
    a = new Float32Array(w * h),
    o = new Uint8Array(w * h);
  for (let m = 0; m < M.length; m += 4) {
    const H = M[m + 2],
      R = 260,
      i0 = Math.max(0, Math.floor((M[m] - R - f.x0) / GLOW_CELL)),
      i1 = Math.min(w - 1, Math.ceil((M[m] + R - f.x0) / GLOW_CELL)),
      j0 = Math.max(0, Math.floor((M[m + 1] - R - f.z0) / GLOW_CELL)),
      j1 = Math.min(h - 1, Math.ceil((M[m + 1] + R - f.z0) / GLOW_CELL));
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const dx = f.x0 + (i + 0.5) * GLOW_CELL - M[m],
          dz = f.z0 + (j + 0.5) * GLOW_CELL - M[m + 1],
          r2 = dx * dx + dz * dz;
        a[j * w + i] += ((M[m + 3] * 46000 * H) / Math.pow(r2 + H * H, 1.5)) * Math.max(0, 1 - r2 / (R * R));
      }
  }
  for (let i = 0; i < a.length; i++) o[i] = Math.min(255, Math.sqrt(a[i] / GLOW_MAX) * 255);
  return o;
}

export function lighting(a: Airfield, L: LightList, D: (x: number, z: number) => number, c: Clutter) {
  const y = a.elev + 0.35;
  for (const r of a.runways) {
    const t = r.hdg * DEG,
      ux = Math.sin(t),
      uz = -Math.cos(t),
      hl = r.len / 2,
      hw = r.wid / 2 + 1.6,
      cx = r.x * 1000,
      cz = r.z * 1000,
      at = (
        al: number,
        ac: number,
        o: Parameters<LightList['add']>[5] & { h?: number },
        col: readonly [number, number, number],
        cd: number,
      ) => L.add(cx + ux * al - uz * ac, y + (o?.h ?? 0), cz + uz * al + ux * ac, col, cd, o);
    for (let s = -hl; s <= hl + 1; s += 60)
      for (const sd of [-hw, hw]) {
        fixture(c, cx + ux * s - uz * sd, cz + uz * s + ux * sd, 0.36, 'white');
        at(s, sd, { hdg: t, beam: 0.9, elev: 0.05 }, hl - s < 610 ? LC.amber : LC.white, 900);
        at(s, sd, { hdg: t + Math.PI, beam: 0.9, elev: 0.05 }, s + hl < 610 ? LC.amber : LC.white, 900);
      }
    for (const e of [-1, 1]) {
      const h = e < 0 ? t + Math.PI : t; // direction the light shines: outwards from this end
      for (let i = -10; i <= 10; i++) {
        at(e * (hl + 2), (i / 10) * hw, { hdg: h, beam: 0.6, elev: 0.06 }, LC.green, 420);
        at(e * (hl + 2), (i / 10) * hw, { hdg: h + Math.PI, beam: 0.5, elev: 0.04 }, LC.red, 160);
      }
      for (let s = 15; s < 2 * hl; s += 30)
        at(
          e * (hl - s),
          0,
          { hdg: h, beam: 0.3, elev: 0.04, h: -0.3 },
          2 * hl - s < 300 || (2 * hl - s < 900 && Math.floor(s / 30) & 1) ? LC.red : LC.white,
          150,
        );
      for (let s = 30; s <= 900; s += 30)
        for (const sd of [-1, 1])
          for (let q = 0; q < 3; q++)
            at(e * (hl - s), sd * (9 + q * 1.5), { hdg: h, beam: 0.35, elev: 0.05, h: -0.3 }, LC.white, 110);
      if (a.id === 'mirage') continue;
      for (let s = 30; s <= 720; s += 30) {
        const n = s === 300 ? 10 : 2;
        for (let q = -n; q <= n; q++) {
          const ac = q * (s === 300 ? 1.5 : 1.05);
          fixture(c, cx + ux * e * (hl + s) - uz * ac, cz + uz * e * (hl + s) + ux * ac, 0.62 + s * 0.004, 'bar');
          at(
            e * (hl + s + 0.16),
            q * (s === 300 ? 1.5 : 1.05),
            { hdg: h, beam: 0.45, elev: 0.07, h: 0.3 + s * 0.004 },
            LC.white,
            900,
          );
        }
        if (s > 300)
          at(
            e * (hl + s),
            0,
            { hdg: h, beam: 0.6, elev: 0.08, mode: LM.SEQUENCE, phase: 1 - ((s - 300) / 420) * 0.45, h: 1 + s * 0.004 },
            LC.cool,
            9000,
          );
        if (s < 300)
          for (const sd of [-1, 1])
            for (let q = 0; q < 3; q++)
              at(e * (hl + s), sd * (9 + q * 1.5), { hdg: h, beam: 0.45, elev: 0.06 }, LC.red, 420);
      }
      let near = 310;
      for (
        const free = (s: number) =>
          [0, 1, 2, 3].every((q) => {
            const al = e * (hl - s),
              ac = e * (r.wid / 2 + 15 + q * 9);
            return D(cx + ux * al - uz * ac, cz + uz * al + ux * ac) < -4;
          });
        !free(near) && near < 420;
      )
        near += 10; // beside the aiming point, or as close to it as taxiways allow
      for (let q = 0; q < 4; q++) {
        const al = e * (hl - near),
          ac = e * (r.wid / 2 + 15 + q * 9);
        papi(c, cx + ux * al - uz * ac, cz + uz * al + ux * ac, h);
        at(al, ac, { hdg: h, beam: 0.35, elev: (3.5 - q / 3) * DEG, mode: LM.PAPI, h: 0.15 }, LC.white, 5200);
      } // left of the runway as the pilot sees it; the unit nearest to it is set steepest
    }
  }
  const seen = new Set<number>();
  for (const t of a.taxiways)
    for (let i = 1; i < t.pts.length; i++) {
      const p = t.pts[i - 1],
        q = t.pts[i],
        dx = (q[0] - p[0]) * 1000,
        dz = (q[1] - p[1]) * 1000,
        l = hyp(dx, dz),
        ux = dx / l,
        uz = dz / l;
      for (let s = 10; s < l; s += 36)
        for (const sd of [-1, 1]) {
          const w = t.w / 2 + 4.2,
            x = p[0] * 1000 + ux * s - uz * w * sd,
            z = p[1] * 1000 + uz * s + ux * w * sd,
            d = D(x, z),
            k = Math.round(x / 12) * 100003 + Math.round(z / 12);
          if (Math.abs(d) < 4 && !seen.has(k)) {
            seen.add(k);
            fixture(c, x, z, 0.34, 'blue');
            L.add(x, y, z, LC.blue, 26);
          }
        }
    }
}
