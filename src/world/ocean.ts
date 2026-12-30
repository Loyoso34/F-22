import * as THREE from 'three/webgpu';
import {
  Discard,
  Fn,
  If,
  cos,
  dFdx,
  dFdy,
  dot,
  sin,
  exp,
  float,
  floor,
  length,
  log2,
  max,
  min,
  mix,
  normalize,
  pow,
  reflect,
  saturate,
  screenUV,
  sign,
  smoothstep,
  sqrt,
  step,
  texture,
  uniform,
  varyingProperty,
  vec2,
  vec3,
  vec4,
  fract,
} from '../render/tsl';
import type { N } from '../render/tsl';
import { rawMaterial } from '../render/gpu';
import { LAYER } from '../render/shadows';
import { makeCurve, toClip, toned } from '../render/space';
import { PatchMesh, morphed, patchVertex, tileHeight, tileUv } from './patch';
import type { PatchList } from './quadtree';
import type { SurfaceDeps } from './terrain';
import { SURF, TN } from './tilegen';
import { groundLight } from './terrain';
import { PATCH } from './waves';
import type { Waves } from './waves';
import { hyp } from '../core/math';

/** Turned copies of the two larger wave patches as whole periods per 4096 m along x and z: about 7.3 at 16 degrees and 43.1 at -22 degrees. */
const TURNED = [
  [7, 2],
  [40, -16],
] as const;
/** Points of a picture wider than 1.6 times this many metres show nothing of the smallest waves. */
const RIPPLE = 0.5;
/** Can they be made out anywhere from a height of `h` metres in a picture whose points are `pixel` radians wide? */
export const ripples = (h: number, pixel: number) => h * pixel < RIPPLE * 1.6;
/** The sea: displaced near the camera, statistically correct far away, with depth-dependent colour and surf along the coast. */
export class Ocean {
  readonly mesh: THREE.Mesh;
  readonly patches: PatchMesh;
  /** 0 glassy .. 1 full strength, for sheltered presets */
  readonly strength = uniform(1);
  constructor(
    readonly d: SurfaceDeps,
    readonly waves: Waves,
    list: PatchList,
    readonly foamTex: THREE.Texture,
  ) {
    this.patches = new PatchMesh(list, false);
    this.mesh = new THREE.Mesh(this.patches.geometry);
    this.mesh.frustumCulled = false;
    this.mesh.layers.set(LAYER.MAIN);
    this.mesh.renderOrder = 8;
    /* before the terrain: the sea floor below it is then never shaded */
    this.mesh.matrixAutoUpdate = false;
    this.mesh.name = 'ocean';
  }
  build() {
    this.mesh.material = this.material();
  }
  /**
   * Waves of one patch: the plain tile and a turned copy, mixed so that the variance stays the same. Which of the two leads
   * changes over kilometres, so no repeat shows from high up. `f` picks what to read; vectors of the copy are turned back.
   */
  private waves2(t: THREE.Texture, W: N, i: 0 | 1, k: N, f: (n: N) => N): { a: N; b: N; turn: (v: N) => N } {
    const [p, q] = TURNED[i],
      r = hyp(p, q),
      c = p / r,
      s = q / r;
    return {
      a: f(texture(t, this.waveUv(W, i))).mul(k.x),
      b: f(
        texture(
          t,
          vec2(W.x.mul(p).sub(W.y.mul(q)), W.x.mul(q).add(W.y.mul(p)))
            .div(4096)
            .add(vec2(0.37, 0.61)),
        ),
      ).mul(k.y),
      turn: (v) => vec2(v.x.mul(c).add(v.y.mul(s)), v.y.mul(c).sub(v.x.mul(s))),
    };
  }
  private material() {
    const { light, atm, noise, store } = this.d,
      F = light.frame,
      curve = makeCurve(F),
      wv = this.waves;
    const vP = varyingProperty('vec3', 'oP'),
      vA = varyingProperty('vec3', 'oA'),
      vB = varyingProperty('vec4', 'oB'),
      vH = varyingProperty('vec3', 'oH');
    /** wave amplitude per cascade for an exposure (0 sheltered .. 1 open sea) and depth in metres */
    const gain = (ex: N, dep: N) => {
      const s = smoothstep(0.05, 2.2, dep),
        e = this.strength;
      return vec3(
        mix(float(0.05), float(1), ex.mul(ex)).mul(smoothstep(0.4, 9, dep)),
        mix(float(0.22), float(1), ex).mul(s),
        mix(float(0.6), float(1), ex).mul(s.mul(0.7).add(0.3)),
      ).mul(e);
    };
    /** slow patches of ruffled and slick water, and the share of the two wave layers there */
    const sea = (P: N, lod?: number) => {
      const km = P.xz.div(1000).add(F.originKm),
        at = (x: number, y: number) => {
          const t = texture(noise, km.div(vec2(x, y)));
          return lod === undefined ? t : t.level(lod);
        },
        slow = at(19, 17).r.sub(0.5),
        mid = at(5.3, 4.7).g.sub(0.5),
        big = slow.mul(1.3).add(mid).toVar(),
        phi = smoothstep(-0.28, 0.28, mid.sub(slow)).mul(Math.PI / 2);
      return { gust: saturate(big.mul(0.9).add(1)).mul(0.55).add(0.55), share: vec2(cos(phi), sin(phi)) };
    };
    const vertex = Fn(() => {
      const v = patchVertex(F, true),
        uvo = tileUv(v.own.xy),
        m = mix(
          texture(store.t0, uvo).depth(v.own.z.toInt()).level(0),
          texture(store.t0, tileUv(v.par.xy)).depth(v.par.z.toInt()).level(0),
          v.k.mul(v.parent),
        ).toVar(),
        code = m.z.sub(0.5),
        dep = code.mul(code).mul(sign(code)).mul(-160).toVar();
      const w = v.p.toVar(),
        W = w.xz.add(F.originMod),
        dist = length(w.sub(F.camPos)),
        g = gain(m.w, dep).toVar(),
        off = vec3(0).toVar(),
        share = sea(w, 0).share.toVar();
      for (const i of [0, 1] as const) {
        const L = PATCH[i],
          lod = log2(max(v.spacing.mul(256 / L), 1)),
          fade = smoothstep(L * 14, L * 5, dist),
          d = this.waves2(wv.out[i].textures[0], W, i, share, (t) => t.level(lod).xyz),
          b = d.b.toVar(),
          h = d.turn(b.xz);
        off.addAssign(
          d.a
            .add(vec3(h.x, b.y, h.y))
            .mul(g[(['x', 'y'] as const)[i]])
            .mul(fade),
        );
      }
      const p = w.add(off).toVar();
      vP.assign(p);
      vH.assign(vec3(off.y, m.w, morphed(tileHeight(store, v.own), v).negate()));
      vA.assign(vec3(uvo, v.own.z));
      vB.assign(vec4(tileUv(v.par.xy), v.par.z, v.k));
      return toClip(curve(p));
    })();
    const fragment = Fn(() => {
      const P = vP,
        V = F.camPos.sub(P).toVar(),
        dist = length(V).toVar();
      V.divAssign(dist);
      const s = (t: THREE.Texture, o: N = vec2(0)) =>
        mix(texture(t, vA.xy.add(o)).depth(vA.z.round().toInt()), texture(t, vB.xy).depth(vB.z.round().toInt()), vB.w);
      const a = s(store.t0).toVar(),
        code = a.z.sub(0.5).toVar(),
        dep = code.mul(code).mul(sign(code)).mul(-160).toVar();
      // the channel with the exposure to the open sea means something else on land, so it is read a little further out, down the slope of the bottom
      const down = a.xy.sub(0.5).toVar(),
        ex = min(a.w, s(store.t0, down.div(max(length(down), 0.004)).mul(2 / TN)).w).toVar();
      const W = P.xz.add(F.originMod).toVar(),
        g = gain(ex, dep).toVar();
      // --- waves: slopes from three cascades; what the pixel cannot resolve becomes roughness
      const { gust: g0, share: sh0 } = sea(P),
        gust = g0.toVar(),
        share = sh0.toVar(),
        layer = (i: 0 | 1) => {
          const d = this.waves2(wv.out[i].textures[1], W, i, share, (t) => t.xyz),
            a = d.a.toVar(),
            b = d.b.toVar();
          return vec3(
            a.xy.add(d.turn(b.xy)),
            a.z.add(b.z).sub(wv.breaking[(['z', 'w'] as const)[i]].mul(share.x.add(share.y))),
          ).toVar();
        }; // z: how much the water was squeezed together lately
      const n0 = layer(0),
        n1 = layer(1),
        n2 = vec2(0).toVar(),
        dx = dFdx(P.xz).toVar(),
        dy = dFdy(P.xz).toVar();
      const px = dist
          .mul(F.pixel)
          .div(max(sqrt(max(V.y, 0.02)), 0.14))
          .toVar(),
        res = (l: number) => smoothstep(l * 1.6, l * 0.22, px).toVar(),
        r0 = res(30),
        r1 = res(4.6),
        r2 = res(RIPPLE);
      // textures that only show close by, near the beach or in foam are read nowhere else
      If(r2.greaterThan(0), () => {
        n2.assign(texture(wv.out[2].textures[1], this.waveUv(W, 2)).grad(dx.div(PATCH[2]), dy.div(PATCH[2])).xy);
      });
      const sl = n0.xy
        .mul(g.x.mul(r0))
        .add(n1.xy.mul(g.y.mul(r1).mul(gust)))
        .add(n2.mul(g.z.mul(r2).mul(gust)))
        .toVar();
      const m = wv.mss,
        var2 = m
          .element(0)
          .mul(g.x.mul(g.x))
          .mul(r0.mul(r0).oneMinus())
          .add(m.element(1).mul(g.y.mul(g.y)).mul(gust.mul(gust)).mul(r1.mul(r1).oneMinus()))
          .add(m.element(2).mul(g.z.mul(g.z)).mul(gust.mul(gust)).mul(r2.mul(r2).oneMinus()))
          .add(0.00035)
          .toVar();
      const n = normalize(vec3(sl.x.negate(), 1, sl.y.negate())).toVar();
      n.assign(normalize(n.add(V.mul(max(dot(n, V).negate().add(0.02), 0)))));
      // --- the bottom, seen through moving water; its fourth channel holds the distance to the waterline
      const wob = sl
          .mul(min(dep, 6))
          .mul(smoothstep(260, 40, dist))
          .mul(-0.22 / (512 * 1.03)),
        cc = s(store.t1, wob).toVar(),
        alb = cc.rgb.mul(cc.rgb).toVar();
      // --- surf: waves roll in parallel to the beach where the sea is open, and break where it gets shallow
      const LW = 21,
        bed = vH.z.toVar(),
        surf = smoothstep(0.1, 0.42, ex).toVar(),
        edge = float(1).toVar(),
        foamy = float(0).toVar(),
        W2 = W.yx,
        look = (q: N, k: number, x = dx, y = dy) => texture(this.foamTex, q).grad(x.mul(k), y.mul(k));
      If(bed.lessThan(1.45), () => {
        const off = cc.a.mul(cc.a).mul(SURF).toVar(),
          sets = texture(noise, W.mul(19 / 4096))
            .level(4.6)
            .r.sub(0.5)
            .toVar(),
          beat = F.time.mul(0.135).add(sets.mul(2.2)).toVar(),
          torn = look(W.mul(211 / 4096), 211 / 4096)
            .a.sub(0.45)
            .toVar(),
          wave = off.add(torn.mul(2.2)).div(LW).add(beat).toVar(),
          id = floor(wave).toVar(),
          back = wave.sub(id).mul(LW).toVar();
        const due = fract(beat).toVar(),
          run = smoothstep(0, 0.22, due)
            .mul(smoothstep(1, 0.3, due))
            .mul(0.15)
            .mul(surf)
            .add(0.02)
            .toVar();
        edge.assign(smoothstep(0, 0.09, bed.add(run)));
        // every wave has its own height and breaks along part of the beach: a bright front, then foam that tears into lace behind it
        const own = fract(id.mul(0.6180339)).toVar(),
          seg = smoothstep(
            -0.16,
            0.1,
            texture(noise, W.mul(13 / 4096).add(id.mul(0.173)))
              .level(3)
              .g.sub(0.5),
          ).toVar(),
          hb = own.mul(0.7).add(0.75),
          // on banks far from any shore the way to the waterline is not known, and nothing breaks there
          zone = smoothstep(hb, hb.mul(0.72), bed)
            .mul(smoothstep(-0.02, 0.1, bed))
            .mul(smoothstep(0.985, 0.88, cc.a)),
          wf = bed.mul(1.1).add(1);
        const front = smoothstep(0, 0.5, back)
            .mul(smoothstep(wf.add(2.8), wf.mul(0.6), back))
            .mul(0.88),
          tail = exp(back.mul(-0.075))
            .mul(0.8)
            .mul(smoothstep(0, 1, back));
        const brk = mix(max(front, tail), float(0.24), smoothstep(LW * 0.12, LW * 0.45, px))
            .mul(zone)
            .mul(surf)
            .mul(seg),
          lace = smoothstep(0.16, 0.015, bed.add(run).sub(0.02).max(0)).mul(surf.mul(0.62).add(0.03));
        foamy.assign(brk.add(lace));
      });
      Discard(edge.lessThan(0.01));
      // --- whitecaps where the crests of all lengths together squeeze the water most; shelter lowers the waves more than the share that breaks
      const caps = saturate(
          n0.z
            .mul(g.x)
            .add(n1.z.mul(g.y))
            .div(g.y.mul(0.7).add(0.3))
            .sub(wv.breaking.x)
            .div(wv.breaking.y.sub(wv.breaking.x))
            .mul(0.74),
        ),
        amount = saturate(foamy.add(caps)).toVar(),
        foam = float(0).toVar(),
        froth = float(0.4).toVar();
      If(amount.greaterThan(0.01), () => {
        const web = float(0).toVar();
        If(px.lessThan(3.5), () => {
          froth.assign(look(W.mul(341 / 4096).add(sl.mul(0.05)), 341 / 4096).a);
          web.assign(froth.mul(0.74).add(look(W2.mul(83 / 4096), 83 / 4096, dx.yx, dy.yx).a.mul(0.28)));
        });
        const th = amount.oneMinus();
        foam.assign(
          mix(smoothstep(th.sub(0.04), th.add(0.34), web).mul(0.94), amount.mul(0.55), smoothstep(0.5, 3.5, px)).mul(
            smoothstep(0.01, 0.1, amount),
          ),
        );
      });
      foam.addAssign(wv.white.mul(r1.oneMinus()).mul(g.y)); // whitecaps too small to see still whiten the distant sea
      // --- light from below the surface; near the camera the bottom shimmers with refraction
      const N0 = vec3(0, 1, 0),
        sh = groundLight(this.d, P, N0).toVar(),
        Lc = vec3(light.sea).toVar(),
        sunUp = max(light.dir.y, 0);
      If(dist.lessThan(300).and(dep.lessThan(7)), () => {
        const caus = look(
          W.mul(521 / 4096)
            .add(vec2(F.time.mul(0.02), F.time.mul(-0.013)))
            .add(sl.mul(0.03)),
          521 / 4096,
        )
          .r.mul(look(W2.mul(433 / 4096).add(F.time.mul(0.017)), 433 / 4096, dx.yx, dy.yx).r)
          .mul(3.2)
          .sub(0.8);
        alb.mulAssign(
          caus
            .mul(smoothstep(300, 60, dist))
            .mul(smoothstep(7, 1.0, dep))
            .mul(smoothstep(0.05, 0.5, dep))
            .mul(0.42)
            .add(1),
        );
      });
      const nv = saturate(dot(n, V)).toVar(),
        sig = sqrt(var2).toVar(),
        fr = pow(nv.oneMinus(), exp(sig.mul(-2.69)).mul(5))
          .div(pow(sig, 1.5).mul(22.7).add(1))
          .mul(0.98)
          .add(0.02)
          .toVar();
      const crest = max(vH.x, 0).mul(smoothstep(900, 100, dist)),
        thru = pow(saturate(dot(V, light.dir.mul(vec3(-1, 0, -1)))), 3)
          .mul(crest)
          .mul(0.09);
      const under = alb
        .div(Math.PI)
        .mul(Lc.mul(sh).mul(sunUp.mul(0.94)))
        .add(alb.mul(light.skyOn(N0, float(0))).mul(0.94))
        .add(vec3(0.02, 0.11, 0.1).mul(Lc).mul(sh).mul(thru));
      // --- mirror image of sky and clouds, blurred by unresolved waves
      const R = reflect(V.negate(), n).toVar();
      R.y.assign(max(R.y, 0.004).add(sig.mul(0.35).mul(nv.oneMinus())));
      R.assign(normalize(R));
      const rough = sqrt(saturate(sig.mul(1.9)))
          .mul(0.75)
          .toVar(),
        sky = light.envOn(R, rough).toVar();
      if (this.d.mirror) sky.assign(this.d.mirror.reflect(P, R, sig, sky, screenUV, dist));
      // --- glitter: probability that a facet mirrors the sun towards the eye
      const H = normalize(V.add(light.dir)),
        hn = max(dot(H, n), 0.05),
        tx = H.div(hn).sub(n),
        z2 = dot(tx, tx),
        vs = max(var2, 0.0009),
        pdf = exp(z2.div(vs).mul(-0.5)).div(vs.mul(2 * Math.PI)),
        hv = saturate(dot(H, V));
      const Fh = pow(hv.oneMinus(), 5).mul(0.98).add(0.02),
        glit = min(pdf.mul(Fh).div(max(nv, 0.05).mul(hn.pow(4)).mul(4)), 240).mul(step(0, light.dir.y));
      const out = mix(under, sky, fr).add(Lc.mul(sh).mul(glit)).toVar();
      const white = vec3(0.78, 0.8, 0.8).mul(froth.mul(0.35).add(0.72)),
        lit = white.mul(
          Lc.mul(sh)
            .mul(saturate(dot(n, light.dir)).mul(0.6).add(sunUp.mul(0.4)))
            .div(Math.PI)
            .add(light.skyOn(N0, float(0))),
        );
      out.assign(mix(out, lit, foam));
      // the last centimetres fade to wet sand as the terrain draws it, so the water's edge needs no blending and the sea can be drawn
      // first; far away the mesh is too coarse to end at the true waterline, and where the map still shows deep water nothing fades
      out.assign(mix(under.mul(0.6).add(sky.mul(0.02)), out, max(edge, smoothstep(0.12, 0.5, dep))));
      return toned(atm.aerial(out, dist, screenUV));
    })();
    return rawMaterial('ocean', vertex, fragment);
  }
  private waveUv(w: N, i: number): N {
    return w.div(PATCH[i]);
  }
  sync() {
    this.patches.sync();
  }
}
