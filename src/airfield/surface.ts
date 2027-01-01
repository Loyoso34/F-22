import * as THREE from 'three/webgpu';
import { DEG } from '../core/math';
import { LINE, SPOTS, SUPPORT } from '../world/design';
import { HUB } from '../world/hub';
import { APRON_FILLET, merge, pavings, reach, within } from '../world/pavement';
import { Poly } from '../world/shape';
import type { Airfield, Runway } from '../world/design';
import type { SurfaceDeps } from '../world/terrain';
import { groundLight } from '../world/terrain';
import {
  Discard,
  Fn,
  If,
  abs,
  attribute,
  cos,
  dot,
  exp,
  exp2,
  float,
  floor,
  fract,
  fwidth,
  length,
  log2,
  max,
  mix,
  modelWorldMatrix,
  normalize,
  reflect,
  saturate,
  screenUV,
  select,
  sign,
  sin,
  smoothstep,
  step,
  texture,
  uniform,
  varyingProperty,
  vec2,
  vec3,
  vec4,
} from '../render/tsl';
import type { N } from '../render/tsl';
import { dataTexture, rawMaterial } from '../render/gpu';
import { makeCurve, toClipNear } from '../render/space';
import { LAYER } from '../render/shadows';
import { NIT, bandAA, basin, hash21, puddle, stripe } from '../city/material';
import { GH, GLYPHS, GPAD, GW, makeDigits } from './digits';

export const SDF_CELL = 4,
  SDF_RANGE = 16;
export interface FieldFrame {
  id: string;
  x0: number;
  z0: number;
  nx: number;
  nz: number;
  elev: number;
}
export function fieldFrame(a: Airfield): FieldFrame {
  const xs = a.ground.map((p) => p[0] * 1000),
    zs = a.ground.map((p) => p[1] * 1000),
    x0 = Math.min(...xs) - 60,
    z0 = Math.min(...zs) - 60;
  return {
    id: a.id,
    x0,
    z0,
    nx: Math.ceil((Math.max(...xs) + 60 - x0) / SDF_CELL),
    nz: Math.ceil((Math.max(...zs) + 60 - z0) / SDF_CELL),
    elev: a.elev,
  };
}
/** Signed distance to paved ground (r) and to concrete (g), positive inside, clamped to +-16 m. */
export function fieldSdf(a: Airfield): Uint8Array {
  const f = fieldFrame(a),
    { nx, nz } = f,
    D = new Float32Array(nx * nz).fill(-99),
    C = new Float32Array(nx * nz).fill(-99),
    o = new Uint8Array(nx * nz * 2);
  const each = (x0: number, z0: number, x1: number, z1: number, fn: (k: number, x: number, z: number) => void) => {
    for (
      let j = Math.max(0, Math.floor((z0 - f.z0) / SDF_CELL));
      j <= Math.min(nz - 1, Math.ceil((z1 - f.z0) / SDF_CELL));
      j++
    )
      for (
        let i = Math.max(0, Math.floor((x0 - f.x0) / SDF_CELL));
        i <= Math.min(nx - 1, Math.ceil((x1 - f.x0) / SDF_CELL));
        i++
      )
        fn(j * nx + i, f.x0 + (i + 0.5) * SDF_CELL, f.z0 + (j + 0.5) * SDF_CELL);
  };
  for (const p of pavings(a)) {
    const r = reach(p);
    each(p.x - r, p.z - r, p.x + r, p.z + r, (k, x, z) => {
      D[k] = merge(D[k], within(p, x, z), p.soft);
    });
  }
  const lawns = (a.lawns ?? []).map((p) => new Poly(p)),
    /** how deep a point lies in the grass, below zero beside it */
    lawn = (x: number, z: number) => lawns.reduce((d, p) => (p.near(x, z, 30) ? Math.max(d, p.sd(x, z)) : d), -99),
    at = [0, 0];
  for (const p of a.aprons) {
    const pts = p.pts.map((q) => [q[0] * 1000, q[1] * 1000]),
      xs = pts.map((q) => q[0]),
      zs = pts.map((q) => q[1]);
    each(Math.min(...xs) - 30, Math.min(...zs) - 30, Math.max(...xs) + 30, Math.max(...zs) + 30, (k, x, z) => {
      const d = polySd(pts, x, z, at);
      D[k] = merge(D[k], d, APRON_FILLET);
      // where grass has taken the nearest piece of the apron, the rest of it is farther away
      if (p.kind === 'concrete') C[k] = Math.max(C[k], d < 0 && lawns.length ? Math.min(d, -lawn(at[0], at[1])) : d);
    });
  }
  for (const p of lawns)
    each(p.x0 - 30, p.z0 - 30, p.x1 + 30, p.z1 + 30, (k, x, z) => {
      const d = -p.sd(x, z);
      D[k] = Math.min(D[k], d);
      C[k] = Math.min(C[k], d);
    });
  const q = (d: number) => Math.max(0, Math.min(255, Math.round(127.5 + (d / SDF_RANGE) * 127.5)));
  for (let i = 0; i < nx * nz; i++) {
    o[i * 2] = q(D[i]);
    o[i * 2 + 1] = q(C[i]);
  }
  return o;
}
/** Distance to the outline, positive inside. `at` receives the nearest point of it. */
function polySd(p: number[][], x: number, z: number, at: number[]) {
  let d = 1e18,
    w = false;
  for (let i = 0, n = p.length; i < n; i++) {
    const a = p[i],
      b = p[(i + 1) % n],
      ex = b[0] - a[0],
      ez = b[1] - a[1],
      px = x - a[0],
      pz = z - a[1],
      t = Math.max(0, Math.min(1, (px * ex + pz * ez) / (ex * ex + ez * ez))),
      qx = px - ex * t,
      qz = pz - ez * t;
    if (qx * qx + qz * qz < d) {
      d = qx * qx + qz * qz;
      at[0] = x - qx;
      at[1] = z - qz;
    }
    if (a[1] > z !== b[1] > z && x < (ex * (z - a[1])) / ez + a[0]) w = !w;
  }
  return w ? Math.sqrt(d) : -Math.sqrt(d);
}

/** A flat sheet over the whole field, with holes where no pavement is near: there every pixel would be worked out for nothing. */
function sheet(sdf: Uint8Array, f: FieldFrame): THREE.BufferGeometry {
  const C = 16,
    w = Math.ceil(f.nx / C),
    h = Math.ceil(f.nz / C),
    at: number[] = [],
    idx: number[] = [];
  for (let j = 0; j <= h; j++)
    for (let i = 0; i <= w; i++) at.push(Math.min(1, (i * C) / f.nx), 0, Math.min(1, (j * C) / f.nz));
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      let any = false;
      for (let b = Math.max(0, j * C - 1); b <= Math.min(f.nz - 1, (j + 1) * C) && !any; b++)
        for (let a = Math.max(0, i * C - 1); a <= Math.min(f.nx - 1, (i + 1) * C) && !any; a++)
          any = sdf[(b * f.nx + a) * 2] > 0;
      if (!any) continue;
      const k = j * (w + 1) + i;
      idx.push(k, k + w + 1, k + 1, k + 1, k + w + 1, k + w + 2);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(at), 3));
  g.setIndex(idx);
  return g;
}
let digits: THREE.DataTexture | null = null;
/** Repaired places in asphalt, `q` in metres: rectangles of newer, darker mix with a sealed seam. `f`: size of a pixel. */
const repairs = (q: N, f: N): N => {
  const size = vec2(41, 13),
    c = floor(q.div(size)).toVar(),
    h = hash21(c.add(311)).toVar(),
    k = fract(vec2(h.mul(917.3), h.mul(413.7))).toVar(),
    d = abs(q.sub(c.add(k.mul(0.4).add(0.3)).mul(size))).sub(mix(vec2(2.5, 1.6), vec2(9, 3.7), fract(k.mul(7.7)))),
    e = max(d.x, d.y).toVar(),
    seam = saturate(float(0.07).sub(abs(e)).div(f).add(0.5)).mul(saturate(float(0.14).div(f)));
  return saturate(e.negate().div(f).add(0.5))
    .mul(fract(h.mul(57.1)).mul(0.16).add(0.1))
    .max(seam.mul(0.45))
    .mul(step(h, 0.15))
    .oneMinus();
};
/**
 * Cracks in some of the slabs: one slightly crooked line from joint to joint, or a broken corner. A part of them is filled with bitumen.
 * q counts slabs of the given size in metres, f is the width of a pixel along both axes, bend a noise value.
 */
const cracks = (q: N, size: [number, number], f: N, bend: N, share: number, filled: number): N => {
  const h = hash21(floor(q).add(23)).toVar(),
    k = fract(h.mul(61.73)).mul(4).toVar(),
    i = floor(k).toVar(),
    corner = fract(i.div(2)).mul(2),
    off = fract(h.mul(391.7)).sub(0.5).toVar(),
    w = mix(float(0.016), float(0.085), step(fract(h.mul(913.1)), filled)).toVar();
  const th = i
      .mul(Math.PI / 4)
      .add(fract(k).sub(0.5).mul(0.45))
      .toVar(),
    n = vec2(cos(th), sin(th)).toVar(),
    d = dot(
      fract(q)
        .sub(0.5)
        .mul(vec2(...size)),
      n,
    )
      .sub(mix(off.mul(0.55), sign(off).mul(0.46), corner).mul(Math.min(...size)))
      .add(bend.sub(0.5).mul(0.9));
  return bandAA(d, w.mul(-0.5), w.mul(0.5), dot(abs(n), f)).mul(step(h, share));
};
const FT = 0.3048;
/** Everything paved on one airfield: runways with complete markings and wear, taxiways and aprons. One draw. */
export class AirfieldSurface {
  readonly mesh: THREE.Mesh;
  readonly frame: FieldFrame;
  private readonly lights = uniform(0);
  /** runway centres relative to the floating origin; created up front because shaders are built lazily */
  private readonly centers: [N, Runway][];
  /** first stand of the flight line */
  private readonly line: N = uniform(new THREE.Vector2());
  /** the point `from` in shader coordinates: joints and stains stay put when the origin moves */
  readonly corner: N = uniform(new THREE.Vector2());
  /** where slabs, stains and puddles are counted from, in metres */
  private readonly from: readonly [number, number];
  constructor(
    readonly d: SurfaceDeps,
    readonly field: Airfield,
    sdf: Uint8Array,
    glow: Uint8Array,
  ) {
    this.centers = field.runways.map((r) => [uniform(new THREE.Vector2()), r]);
    digits ??= dataTexture(makeDigits(), GW * GLYPHS.length, GH, THREE.RedFormat, THREE.UnsignedByteType, {
      once: true,
      mip: true,
      aniso: 8,
    });
    const f = (this.frame = fieldFrame(field)),
      j = field.joints,
      tex = dataTexture(sdf, f.nx, f.nz, THREE.RGFormat, THREE.UnsignedByteType, { aniso: 8, once: true });
    this.from = j ? [j[0] * 1000, j[1] * 1000] : [f.x0, f.z0];
    (tex as THREE.Texture).unpackAlignment = 1;
    const gw = Math.ceil((f.nx * SDF_CELL) / 16),
      gt = dataTexture(glow, gw, glow.length / gw, THREE.RedFormat, THREE.UnsignedByteType, { once: true });
    (gt as THREE.Texture).unpackAlignment = 1;
    const g = sheet(sdf, f);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0.5, 0, 0.5), 1);
    this.mesh = new THREE.Mesh(g, this.material(tex, gt));
    this.mesh.scale.set(f.nx * SDF_CELL, 1, f.nz * SDF_CELL);
    this.mesh.layers.set(LAYER.MAIN);
    this.mesh.renderOrder = 5;
    this.mesh.name = 'airfield ' + field.id;
  }
  place(o: readonly number[]) {
    this.mesh.position.set(this.frame.x0 - o[0], this.frame.elev, this.frame.z0 - o[2]);
    this.corner.value.set(this.from[0] - o[0], this.from[1] - o[2]);
    const m = (v: number) => (((v % 4096) + 4096) % 4096) - v,
      b = SPOTS.basin;
    basin.value.set(b.x * 1000 + m(o[0]), b.z * 1000 + m(o[2]), 1 / (b.r * b.r), b.depth);
  }
  set lightsOn(v: number) {
    this.lights.value = v;
  }

  /** One runway in its own frame: a along (metres from the centre), b across. Returns [inside weight] and writes albedo and wear. */
  private runway(r: Runway, P: N, alb: N, rough: N, pave: N, noise: THREE.Texture, glow: N, grit: N) {
    const t = r.hdg * DEG,
      ux = Math.sin(t),
      uz = -Math.cos(t),
      hl = r.len / 2,
      hw = r.wid / 2,
      c = this.centers.find((q) => q[1] === r)![0];
    const q = P.xz.sub(c).toVar(),
      a = q.x.mul(ux).add(q.y.mul(uz)).toVar(),
      b = q.x.mul(-uz).add(q.y.mul(ux)).toVar(),
      fa = fwidth(a).add(1e-4).toVar(),
      fb = fwidth(b).add(1e-4).toVar();
    If(
      abs(a)
        .lessThan(hl + 62)
        .and(abs(b).lessThan(hw + 8.5)),
      () => {
        const end = step(0, a),
          brink = float(hl).sub(abs(a)).toVar(), // from the end of the runway
          s = (r.shift ? brink.sub(mix(float(r.shift[0]), float(r.shift[1]), end)).toVar() : brink) as N,
          x = b.mul(end.mul(2).sub(1)).toVar(); // s from the nearest threshold, x to the right as seen while landing there
        const X = abs(x).toVar(),
          g1 = texture(noise, vec2(a, b).mul(1 / 47)).toVar(),
          g2 = texture(noise, vec2(a, b).mul(1 / 5.1)).toVar(),
          conc = r.surface === 'concrete';
        const base = conc ? vec3(0.262, 0.252, 0.232) : vec3(0.098, 0.099, 0.099),
          body = saturate(
            float(hw + 0.6)
              .sub(X)
              .div(fb)
              .add(0.5),
          )
            .mul(saturate(brink.add(0.5).div(fa).add(0.5)))
            .toVar();
        // traffic and rain draw dirt out along the runway; patches without direction stay faint
        const drawn = texture(noise, vec2(b.div(3.3), a.div(260)))
            .g.sub(0.5)
            .mul(0.34)
            .add(
              texture(noise, vec2(b.div(1.15), a.div(74)).add(0.21))
                .r.sub(0.5)
                .mul(0.16),
            ),
          surf = base
            .mul(g1.r.sub(0.5).mul(0.18).add(g2.g.sub(0.5).mul(0.2)).add(drawn).add(1))
            .mul(grit.mul(conc ? 0.75 : 1.15).add(1))
            .toVar();
        // grooves across the runway drain the rain: 6 mm wide, every 38 mm; they blend into the concrete before pixels get too coarse for them and draw false patterns
        surf.mulAssign(
          mix(stripe(a.div(0.038), float(0.17), fa.div(0.038)), float(0.17), smoothstep(0.28, 0.5, fa.div(0.038)))
            .mul(conc ? -0.42 : -0.3)
            .add(1),
        );
        if (conc) {
          const jl = stripe(b.div(7.62).add(0.5), float(0.006), fb.div(7.62)),
            jt = stripe(a.div(6.1), float(0.006), fa.div(6.1));
          surf.mulAssign(max(jl, jt).mul(-0.55).add(1));
          surf.mulAssign(
            hash21(vec2(floor(a.div(6.1)), floor(b.div(7.62).add(0.5))))
              .sub(0.5)
              .mul(0.19)
              .add(1),
          );
        } else
          surf.mulAssign(
            stripe(b.div(7.6).add(0.5), float(0.008), fb.div(7.6))
              .mul(-0.35)
              .add(1)
              .mul(
                hash21(vec2(floor(b.div(7.6).add(0.5)), floor(a.div(700))))
                  .sub(0.5)
                  .mul(0.14)
                  .add(1),
              ),
          );
        if (!conc && this.field.id === HUB.id) surf.mulAssign(repairs(vec2(a, b), max(fa, fb)));
        surf.mulAssign(
          cracks(
            conc ? vec2(b.div(7.62).add(0.5), a.div(6.1)) : vec2(b.div(7.6).add(0.5), a.div(17)),
            conc ? [7.62, 6.1] : [7.6, 17],
            vec2(fb, fa),
            g2.r,
            conc ? 0.09 : 0.3,
            conc ? 0.4 : 0.8,
          )
            .mul(-0.55)
            .add(1),
        );
        // --- paint
        const box = (x0: number, x1: number, s0: number, s1: number) =>
            bandAA(X, float(x0), float(x1), fb).mul(bandAA(s, float(s0), float(s1), fa)),
          n = r.wid > 50 ? 16 : 12,
          sw = 5.75 * FT,
          half = (n / 2) * 2 * sw;
        const keys = stripe(X.div(2 * sw).sub(0.0), float(0.5), fb.div(2 * sw))
          .mul(bandAA(s, float(6.1), float(6.1 + 45.7), fa))
          .mul(step(X, half + 0.5))
          .toVar();
        const glyph = (ch: string, cx: number, s0: number) => {
          const gx = x
              .sub(cx)
              .div(FT)
              .add(10 + GPAD),
            gy = s.sub(s0).div(FT).add(10),
            k = GLYPHS.indexOf(ch),
            ins = step(0.5, gx)
              .mul(step(gx, GW - 0.5))
              .mul(step(0.5, gy))
              .mul(step(gy, GH - 0.5));
          return saturate(
            texture(
              digits!,
              vec2(
                gx
                  .clamp(0.5, GW - 0.5)
                  .add(k * GW)
                  .div(GW * GLYPHS.length),
                gy.div(GH).oneMinus(),
              ),
            )
              .level(smoothstep(0.3, 3, fa).mul(2))
              .r.sub(0.5)
              .mul(16 / 2)
              .div(max(fa.mul(fb).sqrt().div(FT), 1))
              .add(0.5),
          ).mul(ins);
        };
        const num = (name: string) => {
          const L = name.length > 2 ? name[2] : '',
            s1 = 6.1 + 45.7 + 12.2 + (L ? 18.3 + 6.1 : 0);
          let m: N = max(glyph(name[0], -4.6, s1), glyph(name[1], 4.6, s1));
          if (L) m = max(m, glyph(L, 0, 6.1 + 45.7 + 12.2));
          return m;
        };
        const paint = max(keys, select(end.greaterThan(0.5), num(r.names[1]), num(r.names[0]))).toVar(),
          cl0 = r.names[0].length > 2 ? 112 : 94;
        paint.assign(
          max(
            paint,
            bandAA(X, float(-1), float(0.455), fb)
              .mul(stripe(s.sub(cl0).div(61), float(0.6), fa.div(61)))
              .mul(step(cl0, s)),
          ),
        );
        paint.assign(max(paint, box(11, 20.1, 311, 356.7)));
        for (const [at, k] of [
          [152.4, 3],
          [457.2, 2],
          [609.6, 2],
          [762, 1],
          [914.4, 1],
        ])
          paint.assign(
            max(
              paint,
              stripe(X.sub(11).div(3.35), float(0.546), fb.div(3.35))
                .mul(step(10.9, X))
                .mul(step(X, 11 + k * 3.35))
                .mul(bandAA(s, float(at), float(at + 22.9), fa)),
            ),
          );
        paint.assign(
          max(paint, r.shift ? bandAA(X, float(hw - 1.4), float(hw - 0.49), fb) : box(hw - 1.4, hw - 0.49, 0, hl)),
        );
        if (r.shift) {
          // the part in front of a displaced threshold: arrows along the middle point to it, and four heads stand side by side before the bar
          const S0 = mix(float(r.shift[0]), float(r.shift[1]), end),
            d = s.negate(),
            on = step(0.5, S0).mul(step(0, d)).toVar(),
            q = fract(d.sub(24).div(61)).mul(61).toVar(),
            fq = fa.add(fb),
            head = (y: N, half: N) =>
              bandAA(half, float(-1), y.mul(0.17).add(0.02), fq).mul(bandAA(y, float(0.02), float(13.7), fa));
          paint.assign(mix(paint, bandAA(X, float(hw - 1.4), float(hw - 0.49), fb), on));
          paint.assign(
            max(
              paint,
              max(
                max(bandAA(X, float(-1), float(0.455), fb).mul(bandAA(q, float(9), float(36.6), fa)), head(q, X))
                  .mul(step(24, d))
                  .mul(step(d, S0.sub(8))),
                head(d.sub(2.5), abs(fract(X.div(12).add(0.5)).sub(0.5)).mul(12)).mul(step(X, hw - 4)),
              ).mul(on),
            ),
          );
        }
        // paint goes from the grains that stand out first, so worn places look speckled from close by and grey from afar
        const held = smoothstep(0.3, 0.62, g2.r.mul(0.6).add(g1.g.mul(0.5)))
            .mul(0.55)
            .add(0.42)
            .toVar(),
          wear = saturate(held.sub(grit.mul(held.oneMinus().mul(held).mul(9)))).toVar();
        surf.assign(mix(surf, vec3(0.6, 0.6, 0.575), paint.mul(wear)));
        // --- rubber laid down by thousands of touchdowns: two main-gear lanes, long streaks
        const tdz = exp(s.sub(430).div(250).pow(2).negate()).add(exp(s.sub(760).div(420).pow(2).negate()).mul(0.35)),
          lane = exp(X.sub(4.6).div(2.3).pow(2).negate()).add(exp(x.div(1.3).pow(2).negate()).mul(0.4)),
          streak = texture(noise, vec2(b.div(4.3), a.div(620)))
            .r.mul(0.9)
            .add(texture(noise, vec2(b.div(1.7), a.div(210)).add(0.37)).g.mul(0.7))
            .sub(0.35);
        const rub = saturate(tdz.mul(lane).mul(streak).mul(1.45)).mul(0.86).toVar();
        surf.assign(mix(surf, vec3(0.03, 0.029, 0.028), rub));
        surf.mulAssign(exp(X.sub(2.6).div(3.4).pow(2).negate()).mul(-0.1).add(1));
        // --- blast pad with yellow chevrons beyond the threshold, dark shoulders beside the edge line
        const pad = vec3(0.085, 0.086, 0.086).mul(g1.r.mul(0.6).add(0.7)).toVar(),
          chev = stripe(brink.add(X).div(15.2), float(0.06), fa.add(fb).div(15.2))
            .mul(step(brink, -1))
            .mul(step(X, hw - 1));
        pad.assign(mix(pad, vec3(0.5, 0.3, 0.035), chev.mul(wear)));
        const bar = bandAA(s, float(0), float(r.shift ? 3 : 1.2), fa).mul(step(X, hw));
        surf.assign(mix(surf, vec3(0.6), bar.mul(wear)));
        alb.assign(mix(pad, surf, body));
        rough.assign(mix(float(0.86), float(0.62), max(rub, paint.mul(0.4))));
        pave.assign(1);
        // --- pools of light at the edge lamps, which stand every 60 m from one end on. As the lamps do, the pools turn amber towards the last
        // 610 m of the runway, and red towards somebody who comes in over a displaced threshold.
        const from = a.add(hl).toVar(),
          la = from
            .sub(
              floor(from.div(60).add(0.5))
                .clamp(0, Math.floor((2 * hl + 1) / 60))
                .mul(60),
            )
            .toVar(),
          lb = X.sub(hw + 1.6),
          r2 = la.mul(la).add(lb.mul(lb)),
          out = smoothstep(-1.5, 1.5, la.mul(end.mul(2).sub(1))).toVar(), // 1 on the side of a lamp that faces away from the runway
          warm = mix(vec3(1, 0.86, 0.62), vec3(1, 0.5, 0.1), step(brink, 610).mul(out.oneMinus()));
        const [near, far] = r.shift ?? [0, 0],
          red = mix(float(near ? 1 : 0), float(far ? 1 : 0), end)
            .mul(step(s, -1))
            .mul(out);
        glow.addAssign(
          (r.shift ? mix(warm, vec3(0.8, 0.07, 0.04), red) : warm).mul(float(26).div(r2.mul(0.9).add(3)).mul(0.055)),
        );
      },
    );
  }
  setOrigin(o: readonly number[]) {
    this.place(o);
    for (const [u, r] of this.centers) u.value.set(r.x * 1000 - o[0], r.z * 1000 - o[2]);
    this.line.value.set(LINE.x - o[0], LINE.z - o[2]);
  }

  private material(sdf: THREE.Texture, glowMap: THREE.Texture) {
    const { light, atm, sharp: noise } = this.d,
      F = light.frame,
      curve = makeCurve(F),
      vP = varyingProperty('vec3', 'aP'),
      vU = varyingProperty('vec2', 'aU');
    const vertex = Fn(() => {
      const q = attribute('position', 'vec3'),
        p = modelWorldMatrix.mul(vec4(q, 1)).xyz.toVar();
      p.y.addAssign(0.02);
      vP.assign(p);
      vU.assign(q.xz);
      return toClipNear(curve(p), 0.0006);
    })();
    const fragment = Fn(() => {
      const P = vP,
        V = F.camPos.sub(P).toVar(),
        dist = length(V).toVar();
      V.divAssign(dist);
      const W = P.xz.sub(this.corner).toVar(),
        s = texture(sdf, vU)
          .rg.sub(0.5)
          .mul(2 * SDF_RANGE)
          .toVar(),
        g1 = texture(noise, W.mul(1 / 53)).toVar(),
        g2 = texture(noise, W.mul(1 / 6.3)).toVar(),
        px = fwidth(W.x).add(fwidth(W.y)).mul(0.6).add(1e-4).toVar();
      // grain that shows when standing on it. Its tile grows with the distance and always covers at least a hundred pixels, so it never looks woven
      const zoom = max(log2(px.mul(100 / 0.23)), 0).toVar(),
        step2 = floor(zoom).toVar(),
        tile = exp2(step2).mul(0.23).toVar(),
        lod = log2(px.mul(256).div(tile)).toVar(),
        far = float(1).div(px.div(0.012).add(1)).toVar(),
        fine = texture(noise, W.div(tile).add(step2.mul(0.37)))
          .level(lod)
          .sub(0.5)
          .toVar(),
        coarse = texture(noise, W.div(tile.mul(2)).add(step2.add(1).mul(0.37)))
          .level(lod.sub(1))
          .sub(0.5)
          .toVar(),
        grain = mix(fine, coarse, zoom.sub(step2)).mul(far).toVar();
      const speck = mix(fine.a.mul(exp2(max(lod, 0))), coarse.a.mul(exp2(max(lod.sub(1), 0))), zoom.sub(step2)).mul(
          far,
        ),
        grit = grain.r.mul(0.5).add(speck.mul(0.8)).toVar(),
        relief = grain.rg.mul(far.mul(far)).mul(0.34).toVar();
      const alb = vec3(0.108, 0.109, 0.108)
          .mul(g1.r.sub(0.5).mul(0.55).add(g2.g.sub(0.5).mul(0.3)).add(1))
          .mul(grit.mul(1.2).add(1))
          .toVar(),
        rough = float(0.88).toVar(),
        pave = float(0).toVar(),
        glow = vec3(0).toVar();
      // concrete aprons: 6 m slabs poured in lanes, sealed joints, replaced slabs, oil and hydraulic stains
      const cz = this.field.runways[0].hdg * DEG,
        R = vec2(
          W.x.mul(Math.sin(cz)).sub(W.y.mul(Math.cos(cz))),
          W.x.mul(Math.cos(cz)).add(W.y.mul(Math.sin(cz))),
        ).toVar(),
        cell = floor(R.div(6.1)).toVar(),
        h = hash21(cell).toVar();
      const j = max(stripe(R.x.div(6.1), float(0.0075), px.div(6.1)), stripe(R.y.div(6.1), float(0.0075), px.div(6.1))),
        lane = hash21(vec2(cell.y, floor(cell.x.div(9))).add(71)),
        slab = vec3(0.3, 0.288, 0.262)
          .mul(
            h
              .sub(0.5)
              .mul(0.07)
              .add(lane.sub(0.5).mul(0.08))
              .add(1)
              .add(step(0.985, h).mul(0.1))
              .sub(step(h, 0.012).mul(0.11)),
          )
          .mul(g1.r.sub(0.5).mul(0.16).add(g2.g.sub(0.5).mul(0.14)).add(1))
          .mul(j.mul(-0.62).add(1))
          .toVar();
      if (this.field.id === HUB.id) alb.mulAssign(repairs(R, px));
      slab.mulAssign(
        smoothstep(0.56, 0.86, texture(noise, W.mul(1 / 27)).g)
          .mul(smoothstep(0.52, 0.78, g1.g))
          .mul(-0.24)
          .add(1),
      );
      slab.mulAssign(cracks(R.div(6.1), [6.1, 6.1], vec2(px), g2.r, 0.075, 0.4).mul(-0.5).add(1));
      slab.mulAssign(grit.mul(0.75).add(1));
      if (this.field.id === 'halcyon') {
        // parking places: drips of oil and hydraulic fluid under the engines, soot behind the nozzles, grey tyre tracks along the lead-in line
        const q = P.xz.sub(this.line).toVar(),
          i = floor(q.x.div(LINE.pitch).add(0.5)).clamp(0, LINE.n - 1),
          sx = q.x.sub(i.mul(LINE.pitch)).toVar(),
          sz = q.y.add(step(LINE.shade - 0.5, i).mul(4)).toVar(),
          on = step(abs(sx), 9).mul(step(abs(sz.add(6)), 24));
        const soot = exp(abs(sx).sub(0.67).div(1.1).pow(2).negate())
            .mul(smoothstep(-5.5, -9, sz))
            .mul(smoothstep(-25, -11, sz))
            .mul(g2.r.mul(0.7).add(0.35)),
          tyres = exp(abs(abs(sx).sub(1.615)).div(0.16).pow(2).negate())
            .mul(smoothstep(-2.5, 0, sz))
            .mul(g1.g.mul(0.6).add(0.2));
        const drip = float(0).toVar(),
          warp = grain.rg.mul(0.22);
        If(on.greaterThan(0.5), () => {
          // round drops of three sizes with a soaked rim, denser towards the engines
          const under = (x: N, z: N) => exp(x.div(1.25).pow(2).negate()).mul(exp(z.add(2.2).div(3.3).pow(2).negate()));
          for (const [size, least, most, dark, many] of [
            [0.31, 0.008, 0.032, 0.62, 0.42],
            [0.83, 0.02, 0.1, 0.5, 0.5],
            [1.9, 0.1, 0.36, 0.3, 0.55],
          ]) {
            const u = vec2(sx, sz.add(i.mul(7.3)))
                .div(size)
                .add(warp.mul(0.06 / size))
                .toVar(),
              c = floor(u).toVar(),
              a = hash21(c.add(size * 100)).toVar(),
              at = c.add(0.5).mul(size),
              r = mix(float(least), float(most), fract(a.mul(913.3)).pow(2))
                .div(size)
                .toVar();
            const d = length(
                fract(u)
                  .sub(0.5)
                  .sub(
                    vec2(fract(a.mul(71.7)), fract(a.mul(331.9)))
                      .sub(0.5)
                      .mul(0.5),
                  ),
              )
                .div(r)
                .toVar(),
              seen = saturate(r.mul(size * 2).div(px));
            drip.assign(
              max(
                drip,
                smoothstep(1.0, 0.45, d)
                  .mul(0.65)
                  .add(smoothstep(1.7, 0.6, d).mul(0.35))
                  .mul(step(a, under(at.x, at.y.sub(i.mul(7.3))).mul(many)))
                  .mul(dark)
                  .mul(seen),
              ),
            );
          }
          drip.addAssign(under(sx, sz).mul(g2.g.mul(0.2).add(0.05)));
        });
        slab.mulAssign(drip.add(soot.mul(0.42)).add(tyres.mul(0.3)).mul(on).clamp(0, 0.8).oneMinus());
      }
      alb.assign(mix(alb, slab, saturate(s.g.div(px).add(0.5))));
      // taxiway edge line pair, following the pavement outline
      const e = s.r,
        el = max(bandAA(e, float(2.6), float(2.76), px), bandAA(e, float(2.92), float(3.08), px))
          .mul(step(s.g, 1))
          .toVar();
      // none where an apron begins on the other side: the pavement goes on there, and a line of the apron marks the limit
      if (this.field.id === HUB.id) el.mulAssign(step(s.g, -13));
      if (this.field.id === 'halcyon') {
        const f = this.from;
        el.mulAssign(
          step(SUPPORT.x - f[0], W.x)
            .mul(step(SUPPORT.z - f[1], W.y))
            .oneMinus(),
        );
      } // not on roads
      if (this.field.plain) {
        const f = this.from,
          w = W.add(vec2(...f)).toVar();
        for (const [x0, z0, x1, z1] of this.field.plain)
          el.mulAssign(step(x0, w.x).mul(step(w.x, x1)).mul(step(z0, w.y)).mul(step(w.y, z1)).oneMinus());
      }
      alb.assign(mix(alb, vec3(0.5, 0.3, 0.035), el.mul(g2.r.mul(0.7).add(0.35))));
      for (const r of this.field.runways) this.runway(r, P, alb, rough, pave, noise, glow, grit);
      const rag = g2.r.sub(0.5).mul(1.6).add(g1.g.sub(0.5).mul(1.2)),
        cov = max(saturate(e.add(rag.mul(0.7)).div(max(px, 0.12)).add(0.5)), pave).toVar();
      Discard(cov.lessThan(0.02));
      alb.mulAssign(
        smoothstep(-0.5, 2.2, e.add(pave.mul(9)))
          .mul(0.4)
          .add(0.6),
      );
      const N0 = vec3(0, 1, 0),
        n = normalize(vec3(g2.r.sub(0.5).mul(0.05).add(relief.x), 1, g2.g.sub(0.5).mul(0.05).add(relief.y))),
        pud = puddle(
          P.xz.add(F.originMod),
          g1.r,
          texture(noise, W.mul(1 / 17)).g,
          g2.r,
          F.wet,
          j.add(pave.mul(1.3)),
        ).toVar(),
        film = smoothstep(0.45, 1, F.wet).toVar();
      alb.mulAssign(F.wet.mul(-0.5).add(1));
      rough.assign(mix(mix(rough, mix(float(0.34), float(0.15), film), F.wet), float(0.045), pud));
      // standing water shows aircraft, hangars and lamps upside down
      const q = normalize(mix(n, N0, pud)).toVar(),
        R2 = reflect(V.negate(), q).toVar(),
        env = light.envOn(R2, rough).toVar();
      if (this.d.mirror)
        If(F.wet.greaterThan(0.02), () => {
          env.assign(
            mix(
              env,
              this.d.mirror!.reflect(
                P,
                R2,
                mix(mix(float(0.055), float(0.03), film), float(0.0025), pud),
                env,
                screenUV,
                dist,
              ),
              smoothstep(0.02, 0.2, F.wet),
            ),
          );
        });
      const out = light
        .shade({
          albedo: alb,
          N: q,
          V,
          rough,
          shadow: groundLight(this.d, P, N0),
          light: light.lightAt(P.y),
          alt: P.y,
          env,
        })
        .toVar();
      out.addAssign(alb.mul(light.local(P, N0)));
      const flood = texture(glowMap, vU).r,
        lit = alb.div(Math.PI).mul(glow.mul(160 * Math.PI).add(vec3(1, 0.9, 0.74).mul(flood.mul(flood).mul(64))));
      out.addAssign(lit.mul(F.pre.mul(NIT)).mul(this.lights));
      return vec4(atm.aerial(out, dist, screenUV).mul(cov), cov);
    })();
    return rawMaterial('airfield', vertex, fragment, { alphaToCoverage: true });
  }
}
