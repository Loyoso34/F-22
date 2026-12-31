import * as THREE from 'three/webgpu';
import {
  Fn,
  If,
  abs,
  attribute,
  clamp,
  cos,
  dFdx,
  dFdy,
  dot,
  exp,
  float,
  floor,
  fract,
  fwidth,
  length,
  log2,
  max,
  min,
  mix,
  mod,
  modelWorldMatrix,
  normalize,
  pow,
  reflect,
  saturate,
  screenUV,
  sign,
  sin,
  smoothstep,
  step,
  texture,
  uint,
  uniform,
  uniformArray,
  unpackSnorm2x16,
  unpackSnorm4x8,
  unpackUnorm2x16,
  uvec4,
  varying,
  varyingProperty,
  vec2,
  vec3,
  vec4,
  cross,
  select,
} from '../render/tsl';
import type { N } from '../render/tsl';
import type { Rdt } from '../core/rdt';
import { dataTexture, put, rawMaterial } from '../render/gpu';
import { giveAway } from '../render/thrift';
import { makeCurve, repeats, toClip, toClipNear, toned } from '../render/space';
import { groundLight } from '../world/terrain';
import type { SurfaceDeps } from '../world/terrain';
import { MAT, PALETTE, QUADS, UV_K, WORDS, pack } from './mesh';
import type { MeshData, Packed } from './mesh';
import { LAYER } from '../render/shadows';
import { NIT } from '../render/units';
import { DARK, Facades } from './facade';
import { Town } from './town';
import { bandAA, hash21, stripe } from './patterns';

export { NIT, bandAA, hash21, stripe };

/** Shader side of `carHash` in slots.ts: same integers, same result. */
export const carHashNode = (id: N, lane: N): N => {
  const h = uint(id)
    .mul(uint(1597334677))
    .bitXor(uint(lane).mul(uint(3812015801)))
    .toVar();
  h.assign(h.bitXor(h.shiftRight(uint(15))).mul(uint(2246822519)));
  h.assign(h.bitXor(h.shiftRight(uint(13))));
  h.assign(h.mul(uint(3266489917)));
  h.assign(h.bitXor(h.shiftRight(uint(16))));
  return h;
};

/** Lettering of shop and company signs (tools/city/signs.py): a distance field of 4 x 16 names. */
let signs: THREE.Texture | null = null;
export function setSigns(r: Rdt) {
  signs = dataTexture(r.data, r.w, r.h, THREE.RedFormat, THREE.UnsignedByteType, { mip: true, once: true });
}
/** Coverage of name `i` at x, y, both 0..1 inside its cell; `f` is the pixel footprint in cell heights. */
const lettering = (i: N, x: N, y: N, f: N): N => {
  if (!signs) return float(0);
  const px = f.mul(32),
    w = clamp(px.mul(0.0625), 0.02, 0.5),
    at = vec2(
      mod(i, 4)
        .add(clamp(x, 0.004, 0.996))
        .div(4),
      floor(i.div(4))
        .add(clamp(y, 0.03, 0.97).oneMinus())
        .div(16),
    );
  return smoothstep(float(0.5).sub(w), w.add(0.5), texture(signs, at).level(clamp(log2(max(px, 1)), 0, 3)).r);
};

/** One low in the pavement where water gathers first: centre in the coordinates of the noise, 1/radius², depth. */
export const basin = uniform(new THREE.Vector4(0, 0, 0, 0));
/** Standing water on pavement at W, 0..1, from noise with periods of 53, 17 and 6.3 m; `j` is 1 in joints, which drain. In steady rain the edges blur: a film of water covers everything. */
export const puddle = (W: N, a: N, b: N, c: N, wet: N, j: N): N => {
  const q = W.sub(basin.xy);
  return smoothstep(
    float(0.6),
    smoothstep(0.45, 1, wet).mul(0.075).add(0.645),
    a
      .mul(0.55)
      .add(b.mul(0.45))
      .add(c.sub(0.5).mul(0.1))
      .sub(j.mul(0.05))
      .add(exp(dot(q, q).mul(basin.z).negate()).mul(basin.w))
      .add(min(wet.mul(0.16), wet.mul(0.05).add(0.041))),
  ).mul(smoothstep(0.02, 0.3, wet));
};

/** Two triangles between each four corners: the indices of all large meshes, see `quads`. */
let PAIRS: THREE.BufferAttribute | undefined;
function pairs() {
  const i = new Uint32Array(QUADS * 6);
  for (let q = 0, o = 0; q < QUADS * 4; q += 4) for (const c of [0, 1, 2, 0, 2, 3]) i[o++] = q + c;
  return new THREE.BufferAttribute(i, 1);
}
/** The parts of a vertex in the vertex shader; see `pack`. */
const vert = {
  /** -1..1 */
  get position(): N {
    const v = attribute('vert', 'uvec4');
    return vec3(unpackSnorm2x16(v.x), unpackSnorm2x16(v.y).x);
  },
  /** direction, and light that reaches the corner */
  get normal(): N {
    const v = attribute('vert', 'uvec4'),
      q = unpackSnorm4x8(v.y).zw.toVar(),
      y = float(1).sub(abs(q.x)).sub(abs(q.y)).toVar(),
      t = max(y.negate(), 0);
    return vec4(
      normalize(
        vec3(q.x.sub(select(q.x.lessThan(0), t.negate(), t)), y, q.y.sub(select(q.y.lessThan(0), t.negate(), t))),
      ),
      float(v.w.shiftRight(uint(28))).div(15),
    ).toVar();
  },
  /** metres */
  get uv(): N {
    return unpackUnorm2x16(attribute('vert', 'uvec4').z).mul(65535 / UV_K);
  },
  /** kind of surface, colour, and two that mean something else on every kind */
  get ids(): N {
    const d = attribute('vert', 'uvec4').w;
    return uvec4(
      d.bitAnd(uint(63)),
      d.shiftRight(uint(6)).bitAnd(uint(63)),
      d.shiftRight(uint(12)).bitAnd(uint(255)),
      d.shiftRight(uint(20)).bitAnd(uint(255)),
    );
  },
};

export class StructureKit {
  readonly palette = uniformArray(
    PALETTE.map((c) => new THREE.Vector3(...c)),
    'vec3',
  );
  /** fraction of windows lit after dark, changes with the hour */
  readonly litShare = uniform(0.4);
  readonly streetGlow = uniform(1);
  readonly facades = new Facades();
  readonly town = new Town();
  readonly material: THREE.NodeMaterial;
  readonly shadow: THREE.NodeMaterial;
  readonly paint: THREE.NodeMaterial;
  /** where slabs and puddles of the airfield near the camera are counted from: its painted lines go under in the same puddles as the pavement they lie on */
  readonly paved = uniform(new THREE.Vector2());
  constructor(readonly d: SurfaceDeps) {
    this.material = this.build();
    this.shadow = this.buildShadow();
    this.paint = this.buildPaint();
  }
  /** Whoever draws only a part of it must not ask for more than `Packed.total` indices: the list may be longer. */
  static geometry(m: MeshData | Packed): THREE.BufferGeometry {
    const { v, idx, total } = 'v' in m ? m : pack(m),
      g = new THREE.BufferGeometry(),
      b = new THREE.InterleavedBuffer(v, WORDS);
    g.setAttribute('vert', new THREE.InterleavedBufferAttribute(b, 4, 0));
    if (idx) g.setIndex(new THREE.BufferAttribute(idx, 1));
    else {
      g.setIndex((PAIRS ??= pairs()));
      g.setDrawRange(0, total);
      // three.js would let go of the indices together with the first shape that goes
      g.addEventListener('dispose', () => g.setIndex(null));
    }
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);
    giveAway(g);
    return g;
  }
  /** Wrap mesh data in scene objects: one visible mesh and one shadow caster. `scale` must match the MeshBuf. */
  make(m: MeshData | Packed, scale: number, name: string, cast = true): THREE.Group {
    const g = StructureKit.geometry(m),
      o = new THREE.Group(),
      k = (32767 / 64) * scale;
    g.boundingSphere!.radius = m.rad / k;
    o.name = name;
    put(o, 0, 0, 0);
    const a = new THREE.Mesh(g, this.material);
    a.layers.set(LAYER.MAIN);
    a.layers.enable(LAYER.MIRROR);
    a.renderOrder = 0;
    a.scale.setScalar(k);
    a.name = name;
    put(a, 0, 0, 0);
    o.add(a);
    if (cast) {
      const s = new THREE.Mesh(g, this.shadow);
      s.layers.set(LAYER.SHADOW_NEAR);
      s.layers.enable(LAYER.SHADOW_MID);
      s.layers.enable(LAYER.SHADOW_FAR);
      s.scale.setScalar(k);
      put(s, 0, 0, 0);
      o.add(s);
    }
    return o;
  }
  /** Smallest piece there is, see `RenderEngine.keep`. */
  specimen(): THREE.Group {
    const m: MeshData = {
      pos: new Int16Array(12),
      nrm: new Int8Array(12),
      uv: new Uint16Array(6),
      ids: new Uint8Array(12),
      idx: new Uint16Array(3),
      count: 3,
      tris: 1,
      y: 0,
      rad: 1,
    };
    return this.make(m, 1, 'specimen');
  }
  /** Painted lines laid over pavement. */
  makePaint(m: MeshData | Packed, scale: number, name: string): THREE.Mesh {
    const g = StructureKit.geometry(m),
      k = (32767 / 64) * scale,
      o = new THREE.Mesh(g, this.paint);
    g.boundingSphere!.radius = m.rad / k;
    o.scale.setScalar(k);
    o.renderOrder = 12;
    o.layers.set(LAYER.MAIN);
    o.name = name;
    return o;
  }
  private buildPaint() {
    const { light, atm, noise } = this.d,
      F = light.frame,
      curve = makeCurve(F),
      vP = varyingProperty('vec3', 'dP'),
      vS = varyingProperty('vec3', 'dS'),
      id = varying(vec4(vert.ids), 'dI');
    id.setInterpolation?.('flat', 'either');
    const vertex = Fn(() => {
      const p = modelWorldMatrix.mul(vec4(vert.position, 1)).xyz.toVar(),
        n = normalize(vert.normal.xyz),
        t = vert.uv,
        hw = t.x.mul(0.05),
        w = hw.add(max(length(p.sub(F.camPos)).mul(F.pixel).mul(1.2), 0.03)).toVar();
      p.addAssign(n.mul(w));
      p.y.addAssign(0.04);
      vP.assign(p);
      vS.assign(vec3(select(n.x.add(n.z.mul(0.37)).greaterThan(0), w, w.negate()), hw, t.y));
      return toClipNear(curve(p), 0.001);
    })();
    const fragment = Fn(() => {
      const P = vP,
        V = F.camPos.sub(P).toVar(),
        dist = length(V),
        W = P.xz.sub(this.paved).toVar(),
        // 252: a round stain; 253: dark traces along a way; 254: the lines between parking bays 2.7 m wide, drawn by one line as wide as the
        // bays are long; 255: a field without wear
        code = float(id.w).toVar(),
        solid = step(254.5, code),
        bays = step(253.5, code).sub(solid),
        per = mix(code.div(10), float(2.7), bays).mul(solid.oneMinus()),
        dash = select(
          per.greaterThan(0.05),
          stripe(vS.z.div(max(per, 0.05)), mix(float(0.5), float(0.044), bays), fwidth(vS.z).div(max(per, 0.05))),
          float(1),
        ),
        rubbed = texture(noise, W.mul(1 / 5.7))
          .r.mul(0.6)
          .add(texture(noise, W.mul(1 / 41)).g.mul(0.5))
          .toVar(),
        wear = smoothstep(0.26, 0.55, rubbed).mul(0.5).add(0.45).max(solid),
        painted = bandAA(vS.x, vS.y.negate(), vS.y, fwidth(vS.x)).mul(dash).mul(wear).toVar();
      If(abs(code.sub(252.5)).lessThan(1), () => {
        const round = step(code, 252.5),
          across = vS.x.div(max(vS.y, 0.01)),
          along = vS.z.div(max(vS.y, 0.01)).sub(1).mul(round),
          bell = saturate(float(1).sub(across.mul(across)).sub(along.mul(along))).toVar(),
          streaks = texture(noise, vec2(vS.x.mul(1 / 7.7), vS.z.mul(1 / 90)))
            .level(
              log2(
                dist
                  .mul(F.pixel)
                  .mul(256 / 7.7)
                  .add(1),
              ),
            )
            .toVar();
        painted.assign(
          bell.mul(
            mix(
              bell
                .mul(smoothstep(0.4, 0.64, streaks.g).mul(0.26).add(0.12))
                .add(smoothstep(0.48, 0.74, streaks.r).mul(0.14)),
              smoothstep(0.3, 0.75, rubbed.add(bell.mul(0.25))).mul(0.55),
              round,
            ),
          ),
        );
      });
      const pud = puddle(
          P.xz.add(F.originMod),
          texture(noise, W.mul(1 / 53)).r,
          texture(noise, W.mul(1 / 17)).g,
          texture(noise, W.mul(1 / 6.3)).r,
          F.wet,
          float(0),
        ),
        cov = painted.mul(pud.mul(-0.88).add(1)),
        N0 = vec3(0, 1, 0),
        alb = this.palette.element(id.y.toInt()).mul(F.wet.mul(-0.4).add(1));
      const out = alb.mul(
        light
          .lightAt(P.y)
          .mul(groundLight(this.d, P, N0))
          .mul(max(light.dir.y, 0))
          .div(Math.PI)
          .add(light.skyOn(N0, P.y)),
      );
      return vec4(atm.aerial(out, dist, screenUV), cov);
    })();
    return rawMaterial('paint', vertex, fragment, { transparent: true, side: THREE.DoubleSide });
  }
  private buildShadow() {
    // roads that lie on the ground have nothing to shade but themselves
    const curve = makeCurve(this.d.light.frame),
      v = Fn(() => {
        const id = vert.ids,
          p = modelWorldMatrix.mul(vec4(vert.position, 1)).xyz.toVar();
        const n = vert.normal;
        p.subAssign(normalize(vec3(n.x, 1e-5, n.z)).mul(this.facades.deep(id)));
        const c = toClip(curve(p)).toVar();
        return vec4(
          c.xyz,
          select(
            id.x
              .equal(MAT.ROAD)
              .and(id.w.greaterThanEqual(64))
              .or(id.x.greaterThanEqual(uint(MAT.RAIL)).and(id.x.lessThanEqual(uint(MAT.NOOK)))),
            float(-1),
            c.w,
          ),
        );
      })();
    return rawMaterial('structureShadow', v, vec4(1), { side: THREE.DoubleSide });
  }
  /** Structure material for things that move: `pose` places a local position, `paint` colours palette index 63. */
  mover(
    name: string,
    pose: (p: N, n: N) => { p: N; n: N; keep: N; pull: N; /** 0 with the lamps off */ lit?: N },
    paint: () => N,
  ) {
    return this.build(name, { pose, paint });
  }
  moverShadow(name: string, pose: (p: N) => { p: N; keep: N }) {
    const curve = makeCurve(this.d.light.frame),
      v = Fn(() => {
        const s = pose(vert.position.mul(32767 / 64)),
          c = toClip(curve(s.p)).toVar();
        return vec4(c.xyz, select(s.keep.lessThan(0.5), float(-1), c.w));
      })();
    return rawMaterial(name, v, vec4(1), { side: THREE.DoubleSide });
  }
  private build(
    name = 'structure',
    mv?: {
      pose: (p: N, n: N) => { p: N; n: N; keep: N; pull: N; /** 0 with the lamps off */ lit?: N };
      paint: () => N;
    },
  ) {
    const { light, atm, noise } = this.d,
      F = light.frame,
      curve = makeCurve(F),
      vT = varyingProperty('vec4', 'sT');
    const vP = varyingProperty('vec3', 'sP'),
      vN = varyingProperty('vec4', 'sN'),
      // the third is how far the wall of a tower has moved back, see `Facades`
      vU = varyingProperty('vec3', 'sU');
    const id = varying(vec4(vert.ids), 'sI');
    id.setInterpolation?.('flat', 'either');
    const vertex = Fn(() => {
      const p = modelWorldMatrix.mul(vec4(vert.position, 1)).xyz.toVar(),
        n = vert.normal;
      if (mv) {
        vU.assign(vec3(vert.uv, 0));
        const s = mv.pose(vert.position.mul(32767 / 64), n.xyz);
        p.assign(s.p);
        vP.assign(p);
        vN.assign(vec4(s.n, n.w));
        vT.assign(vec4(mv.paint(), s.lit ?? float(1)));
        const c = toClipNear(curve(p), s.pull).toVar();
        return vec4(c.xyz, select(s.keep.lessThan(0.5), float(-1), c.w));
      }
      // roads lying on the ground must win against coarser terrain far away
      const ids = vert.ids,
        low = ids.x.equal(uint(MAT.ROAD)).and(ids.w.greaterThan(uint(63))),
        face = normalize(modelWorldMatrix.mul(vec4(n.xyz, 0)).xyz).toVar(),
        gone = this.facades.moved(ids, p, F.camPos).toVar();
      p.subAssign(normalize(vec3(face.x, 1e-5, face.z)).mul(gone));
      vU.assign(vec3(vert.uv, gone));
      vP.assign(p);
      vN.assign(vec4(face, n.w));
      return toClipNear(curve(p), select(low, float(0.002), float(0)));
    })();
    const fragment = Fn(() => {
      const P = vP,
        V = F.camPos.sub(P).toVar(),
        dist = length(V).toVar();
      V.divAssign(dist);
      const n = normalize(vN.xyz).toVar(),
        M = id.x.round().toVar(),
        seed = id.z.div(255).toVar(),
        ext = id.w.round().toVar(),
        is = (...k: number[]) => k.slice(1).reduce((a: N, m) => a.or(M.equal(m)), M.equal(k[0]));
      const u = vU.x.toVar(),
        v = vU.y.toVar(),
        fu = fwidth(vU.x).add(1e-4).toVar(),
        fv = fwidth(vU.y).add(1e-4).toVar(),
        W = vec3(P.x.add(F.originMod.x), P.y, P.z.add(F.originMod.y)).toVar();
      const col = (
        mv
          ? select(id.y.greaterThan(62.5), vT.xyz, this.palette.element(min(id.y, PALETTE.length - 1).toInt()))
          : this.palette.element(id.y.toInt())
      ).toVar();
      const wallA = select(abs(n.x).greaterThan(abs(n.z)), W.z, W.x).toVar(),
        grime = select(
          n.y.abs().greaterThan(0.6),
          texture(noise, W.xz.mul(repeats(31))).r,
          texture(noise, vec2(wallA.mul(repeats(23)), W.y.div(41))).r,
        ).toVar(),
        fineN = select(
          n.y.abs().greaterThan(0.6),
          texture(noise, W.xz.mul(repeats(3.1))).g,
          texture(noise, vec2(wallA.mul(repeats(2.3)), W.y.div(2.3))).g,
        ).toVar();
      const alb = col.toVar(),
        rough = float(0.85).toVar(),
        metal = float(0).toVar(),
        f0 = float(0.04).toVar(),
        glass = float(0).toVar(),
        emit = vec3(0).toVar(),
        indoor = vec3(0).toVar(),
        ao = vN.w.toVar(),
        tint = vec3(0.03, 0.035, 0.04).toVar();
      const night = F.night,
        dark = night.greaterThan(DARK),
        /** light of the sky on this surface */
        skyN = light.skyOn(n, P.y).toVar(),
        up = step(0.6, n.y),
        along = vec3(vN.z, 0, vN.x.negate()),
        Px = dFdx(P).toVar(),
        Py = dFdy(P).toVar(),
        // never 0, also where u stays the same, as on the partitions of balconies
        uDir = select(
          dFdx(vU.x)
            .mul(dot(Px, along))
            .add(dFdy(vU.x).mul(dot(Py, along)))
            .lessThan(0),
          float(-1),
          float(1),
        ).toVar();
      /** lit window: which cell, how likely */
      const window = (cell: N, share: N, cover: N, wide: N, high: N, q: N, kind: number | N = 0) => {
        const lamps = vec3(0).toVar(),
          work = float(kind as N).toVar();
        If(dark, () => {
          // too small to resolve: the average of a group of rooms, so distant towers glow unevenly instead of flickering
          const far = smoothstep(0.35, 1.1, max(fu.div(wide), fv.div(high))).toVar(),
            glow = vec3(0).toVar(),
            tone = (r: number, g: number, b: number) => vec3(r, g, b);
          If(far.lessThan(0.998), () => {
            const h2 = hash21(cell.yx.add(seed.mul(97)).add(17)).toVar(),
              on = step(hash21(cell.add(seed.mul(631))), share).toVar(),
              h3 = fract(h2.mul(37.7)).toVar(),
              // homes from candle to daylight, offices mostly white
              warm = select(
                work.greaterThan(0.5),
                select(
                  h3.lessThan(0.18),
                  tone(1.0, 0.76, 0.48),
                  select(h3.lessThan(0.74), tone(1.0, 0.94, 0.84), tone(0.8, 0.92, 1.0)),
                ),
                select(
                  h3.lessThan(0.34),
                  tone(1.0, 0.6, 0.27),
                  select(
                    h3.lessThan(0.68),
                    tone(1.0, 0.76, 0.47),
                    select(h3.lessThan(0.92), tone(1.0, 0.92, 0.79), tone(0.8, 0.92, 1.0)),
                  ),
                ),
              );
            // the room behind the pane, found by following the view to its ceiling, floor and walls; blinds hang down to different heights
            const inside = float(1).toVar(),
              blind = max(fract(h2.mul(91.3)).mul(2.1).sub(1.05), 0).toVar();
            If(night.mul(on).greaterThan(0.01).and(far.lessThan(0.98)).and(q.y.oneMinus().greaterThan(blind)), () => {
              const d = vec3(dot(V, along).mul(uDir).negate(), V.y.negate(), max(dot(V, vN.xyz), 0.08)).toVar(),
                size = vec2(wide, high).toVar(),
                s = max(abs(d.xy), 1e-3).toVar(),
                e = select(d.xy.greaterThan(0), q.oneMinus(), q).mul(size).div(s).toVar(),
                deep = size.y.mul(1.7).div(d.z).toVar(),
                t = min(min(e.x, e.y), deep).toVar(),
                hit = vec3(q.mul(size), 0).add(d.mul(t)).toVar();
              const lamp = mix(
                  smoothstep(1.1, 0.2, length(hit.xz.sub(vec2(size.x.mul(0.5), size.y.mul(0.8))))).mul(1.6),
                  step(fract(hit.z.div(1.9)), 0.42)
                    .mul(step(abs(fract(hit.x.div(size.x).mul(2)).sub(0.5)), 0.36))
                    .mul(2.6),
                  work,
                ),
                tall = hash21(vec2(floor(hit.x.div(0.7)), h2.mul(311)))
                  .mul(0.34)
                  .add(0.12);
              const wall = mix(float(0.42), float(1.15), step(tall, hit.y.div(size.y))).mul(
                hit.y.div(size.y).mul(0.35).add(0.75),
              );
              inside.assign(
                select(
                  t.equal(e.y),
                  select(d.y.greaterThan(0), lamp.add(0.8), float(0.34)),
                  select(t.equal(deep), wall, float(0.74)),
                ),
              );
            });
            lamps.assign(warm.mul(on.mul(h2.mul(h2).mul(h2).mul(60).add(4.8))));
            glow.assign(lamps.mul(inside));
          });
          If(far.greaterThan(0.002), () => {
            const group = hash21(floor(cell.div(vec2(3, 2))).add(seed.mul(419))).toVar(),
              many = mix(
                select(work.greaterThan(0.5), tone(1.0, 0.88, 0.72), tone(1.0, 0.68, 0.37)),
                select(work.greaterThan(0.5), tone(0.9, 0.96, 1.0), tone(1.0, 0.86, 0.66)),
                group,
              )
                .mul(share.mul(19.8).mul(group.mul(group).mul(2.1).add(0.3)))
                .toVar();
            glow.assign(mix(glow, many, far));
            // light of the lamps alone, for what stands in front of the window
            lamps.assign(mix(lamps, many, far));
          });
          emit.addAssign(glow.mul(cover));
        });
        return lamps;
      };
      const /** a wall that looks away from the sun is in its own shade, whatever else throws one */
        faces = dot(n, light.dir).greaterThan(-0.08).toVar(),
        /** clouds and mountains between here and the sun */
        clear = float(0).toVar(),
        Lc = vec3(0).toVar(),
        sh = float(0).toVar(),
        sunlight = () => {
          clear.assign(light.occlusion(P));
          Lc.assign(light.lightAt(P.y));
        };
      If(faces, () => {
        sunlight();
        sh.assign(this.d.shadows.world(P, n).mul(this.d.shadows.fromAircraft(P)).mul(clear));
      });
      const /** what only towers have: see `FacadeOut` */
        tw = mv
          ? null
          : {
              here: is(MAT.FACADE, MAT.RAIL, MAT.NOOK).toVar(),
              gn: vec3(n).toVar(),
              f1: float(0).toVar(),
              inner: vec3(0).toVar(),
              nook: float(0).toVar(),
              nookL: vec3(0).toVar(),
              free: float(1).toVar(),
              lid: vec3(0).toVar(),
              rail: float(0).toVar(),
            };
      const curtain = () => {
        // curtain wall: glass panels, opaque band at each floor slab, fine mullions
        const fh = 3.9,
          mw = 1.5,
          y = v.div(fh).toVar(),
          x = u.div(mw).toVar(),
          span = stripe(y, float(0.22), fv.div(fh)).toVar(),
          mul = max(stripe(x, float(0.055), fu.div(mw)), stripe(y.sub(0.22), float(0.02), fv.div(fh))).toVar();
        const cell = vec2(floor(x), floor(y)).toVar(),
          near = smoothstep(0.9, 0.35, max(fu.div(mw), fv.div(fh))),
          j = hash21(cell.add(seed.mul(377))).toVar();
        glass.assign(mul.oneMinus().mul(mix(float(1), float(0.82), span)));
        tint.assign(col.mul(mix(float(0.55), float(1.0), span)).mul(j.sub(0.5).mul(0.5).mul(near).add(1)));
        const tang = normalize(cross(vec3(0, 1, 0), n));
        n.assign(normalize(n.add(tang.mul(j.sub(0.5).mul(0.02))).add(vec3(0, hash21(cell.yx).sub(0.5).mul(0.016), 0))));
        skyN.assign(light.skyOn(n, P.y));
        alb.assign(mix(vec3(0.34, 0.35, 0.36), vec3(0.08), step(0.5, seed)));
        rough.assign(0.35);
        metal.assign(0.6);
        const share = select(
          ext.greaterThan(0.5),
          ext.div(255),
          this.litShare.mul(
            hash21(vec2(floor(y), seed.mul(91)))
              .mul(1.7)
              .add(0.15),
          ),
        );
        window(
          vec2(floor(x.div(2)), floor(y)),
          share,
          mul.oneMinus().mul(span.oneMinus()).mul(0.8),
          float(mw * 2),
          float(fh),
          fract(vec2(x.div(2), y)),
          1,
        );
      };
      (tw
        ? If(tw.here, () => {
            const c = {
              u,
              v,
              fu,
              fv,
              V,
              n: vec3(n),
              uDir,
              gone: vU.z,
              way: () => {
                const w = normalize(cross(Px, Py)).toVar();
                return w.mul(sign(dot(w, V))).toVar();
              },
              inn: vN.w.mul(this.facades.thick(ext)),
              recipe: ext,
              col,
              seed,
              grime,
              fine: fineN,
              alt: P.y,
              sky: skyN,
              sun: Lc.mul(sh),
              light,
              F,
              litShare: this.litShare,
              window,
              out: { ...tw, alb, rough, metal, glass, emit },
            };
            If(M.equal(MAT.NOOK), () => this.facades.nook(c)).Else(() => this.facades.paint(c));
          }).ElseIf(is(MAT.CURTAIN), curtain)
        : If(is(MAT.CURTAIN), curtain)
      )
        .ElseIf(is(MAT.BALCONY), () => {
          // apartment tower: white slab edges, glass balustrades, recessed glazing
          const fh = 3.2,
            bay = 7.2,
            y = v.div(fh).toVar(),
            x = u.div(bay).toVar(),
            slab = stripe(y, float(0.09), fv.div(fh)).toVar(),
            rail = stripe(y.sub(0.09), float(0.3), fv.div(fh)).toVar(),
            wall = stripe(x, float(0.07), fu.div(bay)).toVar(),
            pier = stripe(x.sub(0.42), float(0.16), fu.div(bay)).toVar();
          const open = slab.oneMinus().mul(wall.oneMinus()).toVar();
          glass.assign(open.mul(mix(pier.oneMinus(), float(0.75), rail)));
          tint.assign(mix(vec3(0.045, 0.055, 0.06), col.mul(0.25).add(vec3(0.05, 0.075, 0.08)), rail));
          alb.assign(mix(col, col.mul(0.62), open.mul(pier)));
          ao.mulAssign(mix(float(1), float(0.62), open.mul(rail.oneMinus())));
          rough.assign(0.8);
          window(
            vec2(floor(x), floor(y)),
            this.litShare.mul(1.25),
            open.mul(pier.oneMinus()).mul(0.75),
            float(bay),
            float(fh),
            fract(vec2(x, y)),
          );
        })
        .ElseIf(is(MAT.OFFICE, MAT.STUCCO), () => {
          const st = step(MAT.STUCCO - 0.5, M),
            fh = mix(float(3.7), float(3.15), st),
            bay = mix(float(3.0), float(3.4), st),
            y = v.div(fh).toVar(),
            x = u.div(bay).toVar(),
            a = fu.div(bay),
            b = fv.div(fh);
          const win = stripe(x.sub(0.2), mix(float(0.62), float(0.46), st), a)
              .mul(stripe(y.sub(0.27), mix(float(0.55), float(0.44), st), b))
              .toVar(),
            frame = stripe(x.sub(0.17), mix(float(0.68), float(0.52), st), a)
              .mul(stripe(y.sub(0.235), mix(float(0.62), float(0.51), st), b))
              .sub(win)
              .toVar();
          glass.assign(win.mul(stripe(x.sub(0.505), float(0.02), a).oneMinus()));
          alb.assign(mix(col, col.mul(0.55), frame.mul(0.8)));
          alb.mulAssign(stripe(y, float(0.05), b).mul(st).mul(-0.22).add(1));
          tint.assign(vec3(0.035, 0.042, 0.048));
          window(
            vec2(floor(x), floor(y)),
            this.litShare.mul(mix(float(0.8), float(1.2), st)),
            win.mul(0.8),
            bay,
            fh,
            fract(vec2(x, y)),
            st.oneMinus(),
          );
        })
        .ElseIf(is(MAT.HOUSE), () => {
          // walls of houses: a few windows per facade, a door, darker base
          const fh = 3.1,
            bay = 4.2,
            y = v.div(fh).toVar(),
            x = u.div(bay).toVar(),
            a = fu.div(bay),
            b = fv.div(fh),
            cell = vec2(floor(x), floor(y)),
            h = hash21(cell.add(seed.mul(53))).toVar();
          const big = step(0.62, h),
            has = step(0.22, h),
            win = stripe(x.sub(0.28), mix(float(0.34), float(0.6), big), a)
              .mul(stripe(y.sub(mix(float(0.32), float(0.06), big)), mix(float(0.42), float(0.68), big), b))
              .mul(has)
              .toVar(),
            fr = stripe(x.sub(0.255), mix(float(0.39), float(0.65), big), a)
              .mul(stripe(y.sub(mix(float(0.29), float(0.03), big)), mix(float(0.48), float(0.74), big), b))
              .mul(has)
              .sub(win);
          glass.assign(win);
          alb.assign(mix(col, vec3(0.62, 0.61, 0.58), fr.mul(0.9)));
          tint.assign(vec3(0.035, 0.04, 0.045));
          window(cell, this.litShare.mul(1.3), win.mul(0.6), float(bay), float(fh), fract(vec2(x, y)));
        })
        .ElseIf(is(MAT.PARKING), () => {
          const fh = 3.1,
            y = v.div(fh),
            x = u.div(8.4),
            gap = stripe(y.sub(0.36), float(0.56), fv.div(fh))
              .mul(stripe(x, float(0.09), fu.div(8.4)).oneMinus())
              .toVar();
          // behind the parapet: parked cars seen against a lit ceiling
          const t = fract(y.sub(0.36)).div(0.56).toVar(),
            c = u.div(2.8).toVar(),
            h = hash21(vec2(floor(c), floor(y.sub(0.36)).add(seed.mul(311)))).toVar(),
            near = smoothstep(1.0, 0.3, fu.div(2.8)),
            car = bandAA(fract(c), float(0.16), float(0.84), fu.div(2.8))
              .mul(bandAA(t, float(-1), h.mul(0.3).add(0.1), fv.div(1.74)))
              .mul(step(0.32, fract(h.mul(7.7))))
              .mul(near)
              .toVar();
          alb.assign(mix(col, mix(vec3(0.035), vec3(0.09).mul(fract(h.mul(31.1)).mul(1.4).add(0.3)), car), gap));
          emit.addAssign(
            vec3(1, 0.9, 0.74).mul(
              gap
                .mul(t.mul(3.6).add(2.6))
                .mul(
                  cos(u.mul((2 * Math.PI) / 4.2))
                    .mul(near)
                    .mul(0.28)
                    .add(1),
                )
                .mul(car.mul(-0.88).add(1)),
            ),
          );
        })
        .ElseIf(is(MAT.SHOP), () => {
          // shop fronts: piers, plinth, mullions, doors, a sign band (ext 0) with lettering; at night some are closed and the others lit differently
          const uw = 7.2,
            y = v.sub(0.5).toVar(),
            x = u.div(uw).toVar(),
            k = floor(x).add(seed.mul(255)).toVar(),
            t = fract(x).toVar(),
            h = hash21(vec2(k, 7)).toVar(),
            g = hash21(vec2(k, 31)).toVar(),
            q = fract(h.mul(57.3)).toVar(),
            a = fu.div(uw).toVar();
          const pier = stripe(x, float(0.07), a).toVar(),
            door = bandAA(t, float(0.45), float(0.61), a),
            open = bandAA(y, mix(float(0.5), float(-0.55), door), float(3.0), fv)
              .mul(pier.oneMinus())
              .toVar();
          const win = open
              .mul(stripe(u.div(1.42), float(0.05), fu.div(1.42)).oneMinus())
              .mul(bandAA(y, float(2.36), float(2.45), fv).oneMinus())
              .toVar(),
            band = bandAA(y, float(3.1), float(3.95), fv).mul(pier.oneMinus()).mul(step(ext, 0.5)).toVar();
          const hue = cos(
              vec3(0, 0.33, 0.67)
                .add(q)
                .mul(2 * Math.PI),
            )
              .mul(0.5)
              .add(0.5)
              .toVar(),
            pale = step(0.7, g),
            signC = mix(
              mix(vec3(0.045), hue.mul(hue).mul(0.42).add(0.03), step(0.35, g)),
              vec3(0.6, 0.59, 0.56),
              pale,
            ).toVar();
          const ink = (
            mv
              ? float(0)
              : lettering(
                  floor(h.mul(39.99)),
                  t
                    .oneMinus()
                    .sub(0.5)
                    .mul(uw / 4.72)
                    .add(0.5),
                  y.sub(3.23).div(0.59),
                  max(fu, fv).div(0.59),
                ).mul(band)
          ).toVar();
          const goods = hash21(vec2(floor(u.div(0.62)), floor(y.div(0.5)).add(k.mul(3)))).toVar(),
            stock = mix(
              float(0.62),
              goods.mul(goods).mul(1.5).add(0.14),
              smoothstep(0.55, 0.12, max(fu.div(0.62), fv.div(0.5))),
            ).toVar(),
            lit = step(0.3, fract(h.mul(17.9))).toVar();
          glass.assign(win);
          tint.assign(vec3(0.058, 0.055, 0.05).mul(stock.mul(0.55).add(0.35)));
          alb.assign(mix(mix(mix(col, vec3(0.05), open.sub(win)), signC, band), mix(vec3(0.7), vec3(0.05), pale), ink));
          rough.assign(mix(float(0.8), float(0.4), band));
          emit.addAssign(
            mix(vec3(1, 0.77, 0.5), vec3(0.94, 0.97, 1), step(0.55, q)).mul(
              win
                .mul(mix(float(0.5), g.mul(g).mul(30).add(7), lit))
                .mul(stock)
                .mul(y.mul(0.22).add(0.55)),
            ),
          );
          emit.addAssign(
            mix(vec3(1), hue.mul(0.9).add(0.1), step(0.45, fract(g.mul(13.7)))).mul(
              ink.mul(pale.oneMinus()).mul(lit.mul(70).add(3)),
            ),
          );
          emit.addAssign(signC.mul(band.mul(lit).mul(pale.mul(22).add(10))));
        })
        .ElseIf(is(MAT.SIGN), () => {
          // a name on a board: seed is the height of its cell in decimetres, ext the name + 64 x style; u is 128 m in the middle, v 0 at the lower edge
          const hc = id.z.div(10).toVar(),
            style = floor(ext.div(64)).toVar(),
            ink = (
              mv
                ? float(0)
                : lettering(mod(ext, 64), u.sub(128).div(hc.mul(8)).add(0.5), v.div(hc), max(fu, fv).div(hc))
            ).toVar(),
            box = step(1.5, style).toVar(),
            glow = col.div(max(col.r, max(col.g, col.b)).max(0.05)).toVar();
          // 0 white and 1 coloured letters on a dark board, 2 white letters and 3 dark letters on a lit coloured box
          alb.assign(
            mix(
              mix(vec3(0.045), col, box),
              mix(select(style.equal(1), col, vec3(0.78)), vec3(0.04), step(2.5, style)),
              ink,
            ),
          );
          rough.assign(0.45);
          emit.addAssign(
            mix(
              select(style.equal(1), glow, vec3(1, 0.97, 0.92))
                .mul(ink)
                .mul(select(style.equal(1), float(200), float(90))),
              mix(col.mul(45), vec3(step(style, 2.5).mul(110)), ink),
              box,
            ),
          );
        })
        .ElseIf(is(MAT.TILE), () => {
          const x = u.div(0.33),
            y = v.div(0.42),
            f = fu.div(0.33),
            k = smoothstep(0.9, 0.25, f);
          alb.mulAssign(
            hash21(vec2(floor(x), floor(y)))
              .sub(0.5)
              .mul(0.5)
              .mul(k)
              .add(1)
              .mul(
                cos(x.mul(2 * Math.PI))
                  .mul(0.28)
                  .mul(k)
                  .add(0.92),
              )
              .mul(stripe(y, float(0.16), fv.div(0.42)).mul(-0.35).add(1.04)),
          );
          rough.assign(0.8);
        })
        .ElseIf(is(MAT.SHINGLE), () => {
          alb.mulAssign(
            hash21(vec2(floor(u.div(0.32)), floor(v.div(0.16))))
              .sub(0.5)
              .mul(0.45)
              .mul(smoothstep(0.5, 0.1, fv))
              .add(1),
          );
          rough.assign(0.93);
        })
        .ElseIf(is(MAT.FLAT), () => {
          // ext: 0 roofing felt, 1 stone slabs, 2 gravel, 3 low planting, 4 the felt on towers, where rain water leaves its marks
          const old = step(3.5, ext).toVar(),
            felt = step(ext, 0.5).add(old).toVar(),
            stone = step(abs(ext.sub(1)), 0.5).toVar(),
            grit = step(abs(ext.sub(2)), 0.5).toVar(),
            green = step(abs(ext.sub(3)), 0.5).toVar();
          const slab = vec2(u, v).div(0.6).toVar(),
            fs = max(fu, fv).div(0.6).toVar(),
            // a darker course every six metres orders the whole and is still there when the single slabs have become too small
            course = max(stripe(u.div(6), float(0.1), fu.div(6)), stripe(v.div(6), float(0.1), fv.div(6))),
            tone = hash21(floor(slab).add(seed.mul(77)))
              .sub(0.5)
              .mul(smoothstep(0.8, 0.25, fs)),
            joint = max(stripe(slab.x, float(0.02), fu.div(0.6)), stripe(slab.y, float(0.02), fv.div(0.6))),
            seam = max(stripe(u.div(3.6), float(0.012), fu.div(3.6)), stripe(v.div(12), float(0.004), fv.div(12))),
            // where it stands for a while before it finds the drains
            pond = smoothstep(0.6, 0.72, grime)
              .mul(smoothstep(0.2, 0.7, fineN).mul(0.4).add(0.6))
              .mul(old)
              .toVar();
          alb.mulAssign(
            grime
              .sub(0.5)
              .mul(felt.mul(0.55).add(0.22))
              .add(1)
              .sub(felt.mul(seam.mul(0.3)).add(pond.mul(0.2)))
              .add(stone.mul(tone.mul(0.16).add(fineN.sub(0.5).mul(0.1)).sub(joint.mul(0.4)).sub(course.mul(0.2))))
              .add(grit.mul(fineN.sub(0.5).mul(0.55))),
          );
          alb.assign(
            mix(
              alb,
              mix(
                vec3(0.07, 0.1, 0.03),
                mix(vec3(0.17, 0.15, 0.065), vec3(0.16, 0.085, 0.055), step(0.55, fineN)),
                grime,
              ).mul(fineN.mul(0.7).add(0.65)),
              green,
            ),
          );
          rough.assign(mix(float(0.9), float(0.62), stone.add(pond.mul(0.6))));
        })
        .ElseIf(is(MAT.METAL), () => {
          const x = u.div(0.42),
            k = smoothstep(0.8, 0.2, fu.div(0.42));
          alb.mulAssign(
            cos(x.mul(2 * Math.PI))
              .mul(0.13)
              .mul(k)
              .add(1)
              .mul(stripe(v.div(7.3), float(0.006), fv.div(7.3)).mul(-0.35).add(1))
              .mul(grime.sub(0.5).mul(0.13).add(1)),
          );
          rough.assign(0.5);
          metal.assign(0.25);
          indoor.addAssign(alb.mul(vec3(1, 0.8, 0.55)).mul(ext.mul(1.9)));
        })
        .ElseIf(is(MAT.CONTAINER), () => {
          const x = u.div(0.28),
            k = smoothstep(0.7, 0.2, fu.div(0.28)).mul(up.oneMinus());
          alb.mulAssign(
            sin(x.mul(2 * Math.PI))
              .mul(0.22)
              .mul(k)
              .add(1)
              .mul(grime.sub(0.5).mul(0.5).add(0.95)),
          );
          rough.assign(0.55);
        })
        .ElseIf(is(MAT.ROAD), () => {
          // ext: lanes (low 4 bits), 16 two-way with yellow centre line, 32 without markings. u across from the left edge, v along.
          const lanes = mod(ext, 16).toVar(),
            two = step(0.5, mod(floor(ext.div(16)), 2)),
            bare = step(0.5, mod(floor(ext.div(32)), 2)),
            lw = float(3.5),
            sh = fract(id.y.mul(0)).add(1.0),
            wid = lanes.mul(lw),
            c = u.sub(sh).toVar();
          const tr = cos(
            fract(c.div(lw))
              .sub(0.5)
              .mul(4 * Math.PI),
          )
            .mul(smoothstep(-0.2, 0.2, c))
            .mul(smoothstep(0.2, -0.2, c.sub(wid)));
          alb.mulAssign(
            texture(noise, vec2(u.div(9), v.div(140)))
              .r.sub(0.5)
              .mul(0.42)
              .add(fineN.sub(0.5).mul(0.17))
              .add(tr.mul(-0.07))
              .add(1),
          );
          rough.assign(0.88);
          const line = (x: N, w: N) => bandAA(c, x.sub(w.mul(0.5)), x.add(w.mul(0.5)), fu),
            w0 = float(0.13),
            edges = line(float(0), w0).add(line(wid, w0)),
            k = floor(c.div(lw).add(0.5)),
            inside = step(0.5, k).mul(step(k, lanes.sub(0.5))),
            mid = k.mul(2).equal(lanes).select(two, float(0));
          const dash = stripe(v.div(12), float(0.27), fv.div(12)),
            sep = line(k.mul(lw), w0).mul(inside),
            wear = smoothstep(0.32, 0.55, fineN.add(grime.mul(0.4)))
              .mul(0.45)
              .add(0.5);
          const white = edges.add(sep.mul(mid.oneMinus()).mul(dash)),
            yel = bandAA(abs(c.sub(k.mul(lw))), float(0.07), float(0.2), fu)
              .mul(inside)
              .mul(mid);
          alb.assign(mix(alb, vec3(0.62, 0.62, 0.6), saturate(white).mul(wear).mul(bare.oneMinus())));
          alb.assign(mix(alb, vec3(0.55, 0.33, 0.035), saturate(yel).mul(wear).mul(bare.oneMinus())));
        })
        .ElseIf(is(MAT.SLAB), () => {
          indoor.addAssign(alb.mul(vec3(1, 0.8, 0.55)).mul(ext.mul(1.9)));
          alb.mulAssign(
            grime
              .sub(0.5)
              .mul(0.3)
              .add(fineN.sub(0.5).mul(0.22))
              .add(1)
              .mul(
                max(stripe(u.div(2.4), float(0.012), fu.div(2.4)), stripe(v.div(2.4), float(0.012), fv.div(2.4)))
                  .mul(-0.4)
                  .add(1),
              ),
          );
        })
        .ElseIf(is(MAT.LAWN, MAT.HEDGE, MAT.LEAF), () => {
          alb.mulAssign(fineN.sub(0.5).mul(0.9).add(grime.sub(0.5).mul(0.5)).add(1));
          alb.assign(mix(alb, vec3(0.13, 0.115, 0.05), smoothstep(0.55, 0.8, grime).mul(0.5).mul(up)));
          rough.assign(0.95);
        })
        .ElseIf(is(MAT.POOL), () => {
          // ripples of three sizes, across each other; each is gone before one can see that it repeats
          const t = F.time,
            px = max(fu, fv),
            w1 = texture(noise, W.xz.mul(repeats(5.3)).add(vec2(t.mul(0.03), t.mul(0.021))))
              .rg.sub(0.5)
              .mul(smoothstep(0.3, 0.1, px))
              .toVar(),
            w2 = texture(
              noise,
              vec2(W.z, W.x.negate())
                .mul(repeats(19.7))
                .add(vec2(t.mul(0.011), t.mul(-0.017))),
            )
              .gb.sub(0.5)
              .mul(smoothstep(1.1, 0.36, px))
              .mul(0.5),
            w3 = texture(noise, vec2(W.x.add(W.z), W.z.sub(W.x)).mul(repeats(113)).add(t.mul(0.003))).rgb.sub(0.5),
            ca = texture(noise, W.xz.mul(repeats(2.9)).add(vec2(t.mul(-0.03), t.mul(0.04))))
              .b.sub(0.5)
              .mul(smoothstep(0.17, 0.05, px))
              .add(w3.z.mul(0.4))
              .add(0.5),
            slope = w1.add(w2).add(w3.xy.mul(0.25)).mul(0.07);
          n.assign(normalize(vec3(slope.x, 1, slope.y)));
          skyN.assign(light.skyOn(n, P.y));
          // ext 1, pools of towers: tiles shimmer through the water near by
          const water = select(id.y.greaterThan(45.5), col, vec3(0.1, 0.4, 0.46)),
            tile = W.xz.div(0.3).add(w1.mul(1.4)).toVar(),
            ft = max(fu, fv).div(0.3);
          alb.assign(
            water.mul(
              ca
                .mul(0.5)
                .add(0.75)
                .add(
                  hash21(floor(tile))
                    .sub(0.5)
                    .mul(0.3)
                    .sub(max(stripe(tile.x, float(0.08), ft), stripe(tile.y, float(0.08), ft)).mul(0.22))
                    .mul(smoothstep(0.9, 0.3, ft))
                    .mul(step(0.5, ext)),
                ),
            ),
          );
          rough.assign(0.06);
          f0.assign(0.02);
          emit.addAssign(vec3(0.05, 0.55, 0.75).mul(70).mul(step(0.35, seed)));
        })
        .ElseIf(is(MAT.STEEL), () => {
          alb.mulAssign(grime.sub(0.5).mul(0.35).add(1));
          rough.assign(0.5);
          metal.assign(0.0);
        })
        .ElseIf(is(MAT.GLOSS), () => {
          alb.mulAssign(grime.sub(0.5).mul(0.1).add(1));
          rough.assign(0.22);
        })
        .ElseIf(is(MAT.GLASS), () => {
          glass.assign(1);
          tint.assign(col.mul(0.6));
          // tall lobbies: frames and rooms of uneven light instead of one glowing sheet
          const tall = step(59.5, ext),
            c = vec2(u.div(2.4), v.div(4)),
            f = vec2(fu.div(2.4), fv.div(4)),
            frame = max(stripe(c.x, float(0.05), f.x), stripe(c.y, float(0.04), f.y))
              .mul(tall)
              .toVar(),
            cell = hash21(floor(c).add(seed.mul(173)));
          glass.assign(frame.oneMinus());
          alb.assign(mix(col, vec3(0.1), frame));
          emit.addAssign(
            vec3(1, 0.84, 0.6)
              .mul(
                ext
                  .div(255)
                  .mul(
                    mix(
                      float(160),
                      mix(cell.mul(cell).mul(90).add(12), float(42), smoothstep(0.4, 1.2, max(f.x, f.y))),
                      tall,
                    ),
                  ),
              )
              .mul(frame.oneMinus()),
          );
        })
        .ElseIf(is(MAT.WOOD), () => {
          alb.mulAssign(
            texture(noise, vec2(u.div(0.7), v.div(9)))
              .r.mul(0.7)
              .add(0.65)
              .mul(stripe(u.div(0.15), float(0.07), fu.div(0.15)).mul(-0.5).add(1)),
          );
        })
        .ElseIf(is(MAT.NEON), () => {
          emit.addAssign(col.mul(col).mul(ext.mul(9)).mul(1.4));
          alb.mulAssign(0.5);
          rough.assign(0.4);
        })
        .ElseIf(is(MAT.LAMP), () => {
          const e = col.mul(ext.mul(mv ? vT.w.mul(40) : 40)),
            on = step(79.5, ext);
          if (mv) {
            alb.mulAssign(vT.w.mul(0.6).add(0.4));
            rough.assign(0.15);
          }
          emit.addAssign(e.mul(on.oneMinus()));
          indoor.addAssign(e.mul(on));
        })
        .ElseIf(is(MAT.HELIPAD), () => {
          // centred at uv (12, 12): ring and H
          const q = vec2(u.sub(12), v.sub(12)),
            r = length(q),
            f = max(fu, fv),
            ring = bandAA(r, float(9.2), float(9.8), f),
            H = max(
              bandAA(abs(q.x), float(1.9), float(2.6), f).mul(bandAA(abs(q.y), float(-1), float(3.6), f)),
              bandAA(abs(q.y), float(-1), float(0.35), f).mul(bandAA(abs(q.x), float(-1), float(2.4), f)),
            );
          alb.mulAssign(grime.mul(0.4).add(0.8));
          alb.assign(mix(alb, vec3(0.7, 0.7, 0.68), max(ring, H).mul(0.85)));
        })
        .ElseIf(is(MAT.FENCE), () => {
          alb.mulAssign(1);
          rough.assign(0.5);
          metal.assign(0.5);
        })
        .Else(() => {
          alb.mulAssign(grime.sub(0.5).mul(0.34).add(fineN.sub(0.5).mul(0.12)).add(1));
        });
      // rain streaks and dust towards the ground on all walls
      const wall = up.oneMinus().mul(step(n.y.abs(), 0.6)),
        /** walls of buildings, in contrast to parts and vehicles */
        house = tw ? select(tw.here, float(1), step(M, 9.5)).toVar() : step(M, 9.5);
      alb.mulAssign(
        mix(
          float(1),
          tw ? select(tw.here, grime.mul(0.18).add(0.9), grime.mul(0.35).add(0.8)) : grime.mul(0.35).add(0.8),
          wall.mul(glass.oneMinus()),
        ),
      );
      ao.mulAssign(mix(float(1), smoothstep(-1.5, 5, v).mul(0.45).add(0.55), wall.mul(house)));
      const wet = F.wet.mul(up).mul(glass.oneMinus()).toVar();
      alb.mulAssign(wet.mul(-0.45).add(1));
      rough.assign(mix(rough, float(0.18), wet.mul(0.8)));
      const upness = n.y.mul(0.5).add(0.5),
        bounce = light.floor.mul(upness.oneMinus()).mul(0.55);
      // the lower floors look at the houses across the street instead of the sky
      const across = wall
        .mul(house)
        .mul(exp(v.max(0).mul(-1 / 38)))
        .mul(0.36)
        .toVar();
      const /** share of the pixel that is neither glass nor lit by a rule of its own */
        plainly = (tw ? saturate(glass.add(tw.nook).oneMinus()) : glass.oneMinus()).toVar(),
        smooth = light.filterRough(rough, n).toVar(),
        base = vec3(0).toVar();
      If(plainly.greaterThan(0.002), () => {
        base.assign(
          light.shade({
            albedo: alb,
            N: n,
            V,
            rough: smooth,
            metal,
            ao: ao.mul(across.oneMinus()),
            shadow: sh,
            light: Lc,
            alt: P.y,
            sky: skyN,
            f0,
            bounce: bounce.add(light.wall.mul(across.div(across.oneMinus()))),
          }),
        );
      });
      if (tw)
        If(tw.here, () => {
          base.assign(base.mul(plainly).add(tw.nookL));
        });
      const mirrored = vec3(0).toVar();
      if (tw)
        If(tw.here.and(max(glass, tw.rail).greaterThan(0.004)), () => {
          // the houses it mirrors may be lit where it is not itself
          If(faces.not(), sunlight);
          mirrored.assign(
            this.town.along(P, reflect(V.negate(), tw.gn), (d) => light.envOn(d, float(0.1)), fv, Lc.mul(clear), light),
          );
        });
      If(glass.greaterThan(0.01), () => {
        // coated glass: mirror of sky and surroundings over a dark interior
        const g = tw ? select(tw.here, tw.gn, n).toVar() : n,
          nv = saturate(dot(g, V)),
          curt = select(M.equal(MAT.CURTAIN), float(0.27), float(0.11)),
          f1 = tw ? select(tw.here, tw.f1, curt) : curt,
          fr = pow(nv.oneMinus(), 5).mul(f1.oneMinus()).add(f1).toVar(),
          horizon = () => {
            const R = reflect(V.negate(), g).toVar();
            return light
              .envOn(normalize(vec3(R.x, max(R.y, -0.25), R.z)), float(0.1))
              .mul(mix(float(0.5), float(1), smoothstep(-0.3, 0.1, R.y)));
          },
          env = vec3(0).toVar();
        if (tw)
          If(tw.here, () => {
            env.assign(mix(tw.lid, mirrored, tw.free));
          }).Else(() => {
            env.assign(horizon());
          });
        else env.assign(horizon());
        const H = normalize(V.add(light.dir)),
          nh = saturate(dot(g, H)),
          a2 = float(0.0022),
          dd = nh.mul(nh).mul(a2.sub(1)).add(1),
          sp = min(a2.div(dd.mul(dd).mul(Math.PI)), 400)
            .mul(0.25)
            .mul(fr)
            .mul(saturate(dot(g, light.dir).mul(8)));
        const plain = tint.mul(
          skyN.mul(ao).add(
            Lc.mul(sh)
              .mul(saturate(dot(n, light.dir)))
              .mul(0.22),
          ),
        );
        const seen = (coat: N, inside: N) =>
          mix(inside, env.mul(coat), fr).add(Lc.mul(sh).mul(tw ? sp.mul(tw.free) : sp));
        const pane = seen(mix(vec3(1), tint.mul(5).clamp(0, 1.4), 0.45), plain);
        if (!tw) base.assign(mix(base, pane, glass));
        else
          If(tw.here, () => {
            base.addAssign(seen(vec3(1), tw.inner).mul(glass));
          }).Else(() => {
            base.assign(mix(base, pane, glass));
          });
      });
      if (tw)
        If(tw.rail.greaterThan(0.004), () => {
          // frameless glass balustrades: hardly there when looked at square on, a mirror at a flat angle
          const fr = pow(saturate(dot(n, V)).oneMinus(), 5)
            .mul(0.9)
            .add(0.1);
          base.assign(
            mix(base.mul(vec3(0.86, 0.9, 0.89)), mirrored, fr)
              .sub(base)
              .mul(tw.rail)
              .add(base),
          );
        });
      // street-level lighting: strong near the ground, fading up the walls
      If(dark, () => {
        const lux = select(
          M.equal(MAT.SLAB),
          select(ext.greaterThan(0.5), float(0.5), hash21(vec2(seed, 3.7)).mul(7).add(2)),
          mix(mix(exp(v.max(0).mul(-0.11)).mul(11), float(0.8), up), float(14), house.oneMinus()).mul(
            select(M.equal(MAT.ROAD), float(1.2), float(1)),
          ),
        );
        emit.addAssign(
          alb
            .mul(vec3(1.0, 0.72, 0.44))
            .mul(lux)
            .mul(this.streetGlow)
            .mul(glass.oneMinus())
            .div(Math.PI),
        );
      });
      base.addAssign(alb.mul(light.local(P, n)).mul(glass.oneMinus()));
      base.addAssign(emit.mul(night).add(indoor).mul(F.pre.mul(NIT)));
      return toned(atm.aerial(base, dist, screenUV));
    })();
    return rawMaterial(name, vertex, fragment);
  }
}
