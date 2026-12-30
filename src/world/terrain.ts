import * as THREE from 'three/webgpu';
import {
  Fn,
  If,
  abs,
  clamp,
  dFdx,
  dFdy,
  dot,
  float,
  floor,
  fract,
  fwidth,
  length,
  max,
  min,
  mix,
  mod,
  normalize,
  pow,
  reflect,
  saturate,
  select,
  sign,
  smoothstep,
  sqrt,
  step,
  texture,
  varyingProperty,
  vec2,
  vec3,
  vec4,
  screenUV,
} from '../render/tsl';
import type { N } from '../render/tsl';
import { dataTexture, rawMaterial } from '../render/gpu';
import type { Placed } from '../render/graph';
import type { Mirror } from '../render/mirror';
import { foliage, retro } from '../render/lighting';
import type { Lighting } from '../render/lighting';
import type { Shadows } from '../render/shadows';
import type { Atmosphere } from '../render/atmosphere/sky';
import { LAYER } from '../render/shadows';
import { lattice, makeCurve, mirrored, toClip, toned } from '../render/space';
import { PatchMesh, morphed, patchVertex, tileHeight, tileUv } from './patch';
import type { PatchList } from './quadtree';
import type { TileStore } from './store';
import { CLAY, TN } from './tilegen';
import { DETAIL_N } from './detail';
import { PLAYA } from './design';
import type { UrbanGround } from '../city/ground';
import { hyp } from '../core/math';

export interface SurfaceDeps {
  light: Lighting;
  shadows: Shadows;
  atm: Atmosphere;
  noise: THREE.Texture;
  sharp: THREE.Texture;
  store: TileStore;
  mirror?: Mirror;
}
/** Circle around the dry lake, in km. */
const LAKE = (() => {
  const P = PLAYA.shore,
    at = [0, 1].map((k) => P.reduce((s, p) => s + p[k], 0) / P.length);
  return { at, r: 1.2 + Math.max(...P.map((p) => hyp(p[0] - at[0], p[1] - at[1]))) };
})();
/**
 * A mosaic of irregular plates, one per unit of `p`, whose lots repeat after `n` plates. x: how much nearer the middle of this plate is
 * than the next one, which makes gaps that widen where three plates meet; y: distance from the border.
 */
const mosaic = (noise: THREE.Texture, p: N, n: number): N => {
  const c = floor(p).toVar(),
    f = fract(p).toVar(),
    a = vec3(0, 0, 9).toVar(),
    b = vec3(0, 0, 9).toVar();
  for (let j = -1; j < 2; j++)
    for (let i = -1; i < 2; i++) {
      const lot = mod(c.add(vec2(i, j)), n),
        h = texture(noise, lot.add(0.5).div(256)).level(0).a.toVar(),
        o = vec2(fract(h.mul(57.3)), fract(h.mul(23.9)))
          .mul(0.84)
          .add(vec2(i + 0.08, j + 0.08))
          .sub(f)
          .toVar(),
        q = vec3(o, dot(o, o)).toVar(),
        first = step(q.z, a.z).toVar();
      b.assign(mix(mix(b, q, step(q.z, b.z)), a, first));
      a.assign(mix(a, q, first));
    }
  return vec2(
    sqrt(b.z).sub(sqrt(a.z)),
    dot(a.xy.add(b.xy), b.xy.sub(a.xy))
      .div(max(length(b.xy.sub(a.xy)), 1e-4))
      .mul(0.5),
  );
};

/** Light reaching the ground: soft regional shadow from terrain, cloud shadows, cascades and the aircraft's own shadow. */
export function groundLight(d: SurfaceDeps, p: N, n: N): N {
  return d.shadows.world(p, n).mul(d.shadows.fromAircraft(p)).mul(d.light.occlusion(p));
}

export class Terrain {
  readonly mesh: THREE.Mesh;
  readonly patches: PatchMesh;
  readonly detailA: THREE.DataTexture;
  readonly detailB: THREE.DataTexture;
  /** streets and lots drawn over built-up land */
  urban?: UrbanGround;
  constructor(
    readonly d: SurfaceDeps,
    list: PatchList,
    detail: { a: Uint8Array; b: Uint8Array },
  ) {
    this.patches = new PatchMesh(list, true);
    this.detailA = dataTexture(detail.a, DETAIL_N, DETAIL_N, THREE.RGBAFormat, THREE.UnsignedByteType, {
      once: true,
      repeat: true,
      mip: true,
      aniso: 8,
    });
    this.detailB = dataTexture(detail.b, DETAIL_N, DETAIL_N, THREE.RGBAFormat, THREE.UnsignedByteType, {
      once: true,
      repeat: true,
      mip: true,
      aniso: 4,
    });
    this.mesh = new THREE.Mesh(this.patches.geometry);
    this.mesh.frustumCulled = false;
    this.mesh.layers.set(LAYER.MAIN);
    this.mesh.layers.enable(LAYER.MIRROR);
    this.mesh.renderOrder = 10;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.name = 'terrain';
    (this.mesh as Placed).fit = ({ stretch }) => {
      this.patches.view(stretch > 1);
      return true;
    };
  }
  build() {
    this.mesh.material = this.material();
  }
  private material() {
    const { light, atm, noise, store } = this.d,
      F = light.frame,
      curve = makeCurve(F);
    const vP = varyingProperty('vec3', 'tP'),
      vA = varyingProperty('vec3', 'tA'),
      vB = varyingProperty('vec4', 'tB');
    const vertex = Fn(() => {
      const v = patchVertex(F),
        h = morphed(tileHeight(store, v.own), v);
      // just below the waterline the ground dips a little, so the shoreline is decided per pixel by the depth map
      const y = h
        .sub(smoothstep(1.0, -0.4, h).mul(v.spacing.mul(0.03).add(0.15)))
        .sub(v.skirt.mul(mirrored.oneMinus())); // seen from below, in the water, the skirts would hang in front of everything
      const p = vec3(v.p.x, y, v.p.z).toVar();
      vP.assign(p);
      vA.assign(vec3(tileUv(v.own.xy), v.own.z));
      vB.assign(vec4(tileUv(v.par.xy), v.par.z, v.k));
      return toClip(curve(p));
    })();
    const fragment = Fn(() => {
      const P = vP,
        V = F.camPos.sub(P).toVar(),
        dist = length(V).toVar();
      V.divAssign(dist);
      const s = (t: THREE.Texture) =>
        mix(texture(t, vA.xy).depth(vA.z.round().toInt()), texture(t, vB.xy).depth(vB.z.round().toInt()), vB.w);
      const a = s(store.t0).toVar(),
        c = s(store.t1).toVar(),
        code = a.z.sub(0.5).toVar(),
        dep = code.mul(code).mul(sign(code)).mul(160).toVar(),
        rim = smoothstep(0, clamp(fwidth(dep), 0.06, 0.7), dep.negate()).toVar();
      const alb = c.rgb.mul(c.rgb).toVar(),
        m = c.a.mul(step(0, dep)).toVar(),
        nx = a.x.mul(2).sub(1.0039),
        nz = a.y.mul(2).sub(1.0039),
        n = vec3(nx, sqrt(max(float(1).sub(nx.mul(nx)).sub(nz.mul(nz)), 0.01)), nz).toVar();
      const N0 = normalize(n).toVar(),
        steep = N0.y.oneMinus().toVar();
      // --- close-range detail: two scales, projected along the dominant axis, brightness only so the mapped colour stays true
      const W = vec3(P.x.add(F.originMod.x), P.y, P.z.add(F.originMod.y)).toVar(),
        side = step(0.42, steep),
        xm = step(abs(N0.z), abs(N0.x));
      const pr = (v: N) => mix(v.xz, mix(v.xy, v.zy, xm), side),
        q = pr(W).toVar(),
        gx = pr(dFdx(W)).toVar(),
        gy = pr(dFdy(W)).toVar();
      const T = 4096,
        s1 = 683 / T,
        near = smoothstep(420, 60, dist).toVar(),
        mid = smoothstep(2600, 250, dist).toVar(),
        vary = float(1).toVar(),
        uvX = dFdx(vA.xy).toVar(),
        uvY = dFdy(vA.xy).toVar(),
        dPx = dFdx(P.xz).toVar(),
        dPy = dFdy(P.xz).toVar();
      const rot = (v: N) => vec2(v.x.mul(55).add(v.y.mul(26)), v.y.mul(55).sub(v.x.mul(26))).div(T);
      // (their mean values stand in where the distance has flattened them anyway)
      const d1 = vec4(0.52, 0.55, 0.5, 0.54).toVar(),
        d2 = vec4(d1).toVar(),
        b1 = vec4(0.502).toVar(),
        b2 = vec4(b1).toVar();
      If(near.greaterThan(0), () => {
        d1.assign(texture(this.detailA, q.mul(s1)).grad(gx.mul(s1), gy.mul(s1)));
        b1.assign(texture(this.detailB, q.mul(s1)).grad(gx.mul(s1), gy.mul(s1)));
      });
      If(mid.greaterThan(0), () => {
        d2.assign(texture(this.detailA, rot(q)).grad(rot(gx), rot(gy)));
        b2.assign(texture(this.detailB, rot(q)).grad(rot(gx), rot(gy)));
        vary.assign(
          texture(noise, W.xz.mul(17 / T))
            .grad(dPx.mul(17 / T), dPy.mul(17 / T))
            .r.mul(1.5)
            .add(0.25),
        );
      });
      const rock = smoothstep(0.16, 0.34, steep.add(d2.g.sub(0.5).mul(0.12)))
          .mul(smoothstep(0.98, 0.9, m))
          .toVar(),
        wood = smoothstep(0.62, 0.78, m)
          .mul(smoothstep(0.95, 0.85, m))
          .toVar(),
        sand = smoothstep(0.3, 0.1, m).toVar();
      // desert: bright mineral ground between beach sand and grassland
      const dry = smoothstep(0.11, 0.17, m)
        .mul(smoothstep(0.44, 0.3, m))
        .mul(smoothstep(0.13, 0.22, alb.r))
        .mul(rock.oneMinus())
        .mul(step(0.3, dep))
        .toVar();
      // the ground of a wood: crowns from afar, a floor of grass and leaf litter where the trees themselves are drawn
      const under = smoothstep(900, 250, dist).mul(wood).toVar(),
        pick = (t: N) => mix(mix(mix(t.r, t.b, max(sand, dry)), t.a, wood.sub(under)), t.g, rock);
      // the dry lake has clay, not sand: smooth, and nothing grows there
      const basin = step(
          length(
            P.xz
              .div(1000)
              .add(F.originKm)
              .sub(vec2(...LAKE.at)),
          ),
          LAKE.r,
        )
          .mul(smoothstep(CLAY - 0.03, CLAY - 0.012, m))
          .toVar(),
        clay = basin.mul(smoothstep(CLAY + 0.03, CLAY + 0.012, m)).toVar();
      const L = pick(d1)
        .sub(0.5)
        .mul(near)
        .mul(1.15)
        .add(
          pick(d2)
            .sub(0.5)
            .mul(mid)
            .mul(vary)
            .mul(mix(float(0.8), float(1.7), rock)),
        )
        .mul(sand.mul(-0.55).add(1))
        .mul(clay.mul(-0.6).add(1))
        .mul(step(0, dep))
        .toVar();
      const tile = vec3(alb).toVar(),
        cityE = vec3(0).toVar(),
        cityR = float(0.9).toVar(),
        town = float(0).toVar();
      alb.mulAssign(max(L.mul(1.35).add(1), 0.2));
      If(under.greaterThan(0.01), () => {
        const k = 97 / T,
          litter = smoothstep(
            0.36,
            0.6,
            texture(noise, W.xz.mul(k)).grad(dPx.mul(k), dPy.mul(k)).r.mul(0.65).add(d2.r.mul(0.35)),
          ).mul(rock.oneMinus());
        alb.assign(
          mix(
            alb,
            vec3(0.08, 0.058, 0.035).mul(
              d1.b.sub(0.5).mul(1.9).add(d1.r.sub(0.5).mul(0.9)).mul(near).add(d2.b.sub(0.5).mul(1.2)).add(1).max(0.25),
            ),
            litter.mul(under).mul(0.8),
          ),
        );
      });
      // Woods seen from afar. Single crowns, lit on one side: white noise with a texel per crown, which fades by itself through the mip
      // levels once a crown gets smaller than a pixel. Over that groups of trees, laid out at two of four sizes by the ground one pixel
      // covers, so that no repeat ever gets small enough to form a weave, and stands of different age.
      If(wood.greaterThan(0.01).and(dist.greaterThan(300)), () => {
        // turned lattices with whole numbers: they close where positions start again
        const turned = (x: N, y: N) => (v: N) => vec2(v.x.mul(x).add(v.y.mul(y)), v.y.mul(x).sub(v.x.mul(y))).div(T),
          at = (r: (v: N) => N, off = vec2(0)) => texture(noise, r(W.xz.add(off))).grad(r(dPx), r(dPy));
        const one = turned(float(2), float(1)),
          g1 = at(one).a.sub(0.5).toVar(),
          g2 = at(one, light.dir.xz.mul(7.5)).a.sub(0.5),
          stand = at(turned(float(3), float(2)))
            .g.sub(0.5)
            .toVar();
        const lv = max(length(dPx), length(dPy)).div(0.6).max(1).log2().mul(0.5).min(2.999).toVar(),
          i = floor(lv).toVar(),
          size = (k: N) =>
            select(
              k.lessThan(0.5),
              vec2(39, -18),
              select(k.lessThan(1.5), vec2(10, 5), select(k.lessThan(2.5), vec2(3, -1), vec2(1, 1))),
            ).toVar(),
          s0 = size(i),
          s1b = size(i.add(1).min(3));
        const group = mix(at(turned(s0.x, s0.y)).r, at(turned(s1b.x, s1b.y)).r, smoothstep(0.15, 0.85, fract(lv))).sub(
          0.5,
        );
        const tone = max(g1.mul(0.75).add(g1.sub(g2).mul(0.8)).add(group.mul(0.9)).add(stand.mul(0.75)).add(1), 0.25);
        alb.mulAssign(
          mix(vec3(1), vec3(1.35, 1, 0.8), stand.mul(1.5).add(g1.mul(0.5)))
            .mul(tone)
            .sub(1)
            .mul(wood)
            .mul(smoothstep(300, 1400, dist))
            .add(1),
        );
      });
      // desert floor: creosote bushes with their shadows, stones, and washes of paler sand
      If(dry.greaterThan(0.01), () => {
        const fp = max(length(dPx), length(dPy)).toVar(),
          big = texture(noise, W.xz.mul(9 / T))
            .grad(dPx.mul(9 / T), dPy.mul(9 / T))
            .rg.toVar(),
          wash = smoothstep(0.055, 0.012, abs(big.r.sub(0.5)))
            .mul(0.8)
            .toVar(),
          lean = light.dir.xz.div(max(light.dir.y, 0.35)).mul(-0.75).toVar(),
          grit = pick(d1).mul(0.6).add(pick(d2).mul(0.4)).sub(0.5);
        alb.mulAssign(vec3(1.16, 1.15, 1.12).sub(1).mul(wash.mul(dry)).add(1));
        alb.mulAssign(grit.mul(near).mul(1.1).mul(dry).add(1));
        for (const [size, r0, r1, share] of [
          [6.4, 0.38, 1.05, 0.62],
          [2.56, 0.12, 0.42, 0.5],
        ]) {
          const p = W.xz.div(size),
            id = mod(floor(p), lattice(size)),
            h = texture(noise, id.add(0.5).div(256)).level(0).a.toVar(),
            h2 = fract(h.mul(91.7)).toVar(),
            h3 = fract(h.mul(57.3)),
            h4 = fract(h.mul(23.9)),
            r = mix(float(r0), float(r1), h2.mul(h2)).toVar(),
            q = fract(p).sub(0.5).sub(vec2(h3, h4).sub(0.5).mul(0.42)).mul(size).toVar();
          const on = step(h, big.g.sub(0.5).mul(1.5).add(share).mul(wash.mul(-0.7).add(1))),
            rag = d1.r.sub(0.5).mul(near).mul(r).mul(1.6),
            edge = max(fp.mul(0.7), r.mul(0.16)),
            disc = (v: N) => saturate(r.sub(length(v).add(rag)).div(edge).add(0.5)),
            tiny = smoothstep(0.7, 2.2, fp.div(r)).oneMinus();
          const bush = disc(q).mul(on).mul(tiny).toVar(),
            shade = disc(q.sub(lean.mul(r).mul(0.9)))
              .mul(on)
              .mul(tiny)
              .mul(bush.oneMinus()),
            stone = step(0.62, h4).mul(size < 3 ? 1 : 0),
            side2 = dot(q, light.dir.xz).div(r).mul(0.42).add(0.95).max(0.3);
          alb.mulAssign(shade.mul(dry).mul(-0.62).add(1));
          alb.assign(
            mix(
              alb,
              mix(mix(vec3(0.06, 0.062, 0.034), vec3(0.118, 0.106, 0.062), h3), alb.mul(0.72).add(0.03), stone)
                .mul(side2)
                .mul(d1.r.sub(0.5).mul(near).mul(1.4).add(1)),
              bush.mul(dry).mul(0.92),
            ),
          );
          alb.mulAssign(
            tiny
              .oneMinus()
              .mul(share * Math.PI * ((r0 + (r1 - r0) / 3) / size) ** 2 * 0.9)
              .mul(dry)
              .oneMinus(),
          ); // too small to see one by one: their share of the colour
        }
      });
      // clay shrinks as it dries: a mosaic of plates a hand or two wide, and in places long fissures some forty metres apart, whose
      // damp, darker margins show from the air
      If(clay.greaterThan(0.01), () => {
        const fp = max(length(dPx), length(dPy)).toVar();
        const gap = (e: N, w: number) =>
          saturate(e.sub(w).div(max(fp, w)))
            .oneMinus()
            .mul(min(float(1), float(w).div(fp)));
        If(fp.lessThan(9), () => {
          const bend = texture(noise, W.xz.mul(23 / T))
              .level(3)
              .rg.sub(0.5),
            e = mosaic(noise, W.xz.div(40).add(bend.mul(1.1)), lattice(40))
              .y.mul(40)
              .toVar();
          alb.mulAssign(
            gap(e, 0.06)
              .mul(0.5)
              .add(
                smoothstep(0.7, 0.05, e)
                  .mul(smoothstep(1.2, 0.3, fp))
                  .mul(0.13),
              )
              .add(
                smoothstep(4.5, 0, e)
                  .mul(smoothstep(9, 3, fp))
                  .mul(0.1),
              )
              .mul(
                smoothstep(
                  -0.06,
                  0.1,
                  texture(noise, W.xz.mul(5 / T))
                    .level(1)
                    .g.sub(0.5),
                ),
              )
              .mul(clay)
              .oneMinus(),
          );
        });
        If(fp.lessThan(0.12), () => {
          alb.mulAssign(
            gap(mosaic(noise, W.xz.div(0.32).add(d2.rg.sub(0.5).mul(0.5)), lattice(0.32)).x.mul(0.32), 0.009)
              .mul(smoothstep(0.12, 0.03, fp))
              .mul(clay)
              .mul(-0.55)
              .add(1),
          );
        });
      });
      const stand = float(0).toVar(),
        lit = float(0).toVar(); // walls and crowns of a distant town
      if (this.urban) {
        const tm = smoothstep(0.88, 0.97, m).mul(step(0.6, dep)).toVar();
        If(dep.greaterThan(0.6).and(tm.greaterThan(0.004).or(this.urban.near(P))), () => {
          const g = this.urban!.surface(P, dPx, dPy, dist, tile, tm, dep, smoothstep(0.945, 0.985, m), light.dir);
          alb.assign(mix(alb, g.alb, g.mask));
          stand.assign(g.stand.mul(g.mask));
          lit.assign(g.lit);
          cityE.assign(g.emit);
          cityR.assign(mix(cityR, g.rough, g.mask));
          town.assign(g.mask);
          rock.mulAssign(town.oneMinus());
          sand.mulAssign(town.oneMinus());
        });
      }
      // strata: fine horizontal bands on bare steep rock
      const Wy = vec2(dFdx(W.y), dFdy(W.y)).toVar(),
        layered = rock
          .mul(mid)
          .mul(smoothstep(0.02, 0.1, alb.r.sub(alb.b)))
          .toVar();
      If(layered.greaterThan(0.004), () => {
        const at = (m: number, k: number) =>
          texture(noise, vec2(W.y.div(m), q.x.mul(k / T))).grad(
            vec2(Wy.x.div(m), gx.x.mul(k / T)),
            vec2(Wy.y.div(m), gy.x.mul(k / T)),
          );
        alb.mulAssign(at(37, 3).r.sub(0.5).mul(0.55).add(at(7.3, 5).g.sub(0.5).mul(0.35)).mul(layered).add(1));
      });
      const nd = mix(b1.zw, b1.xy, rock)
        .mul(2)
        .sub(1.0039)
        .mul(near)
        .mul(0.75)
        .add(mix(b2.zw, b2.xy, rock).mul(2).sub(1.0039).mul(mid).mul(0.8))
        .mul(clay.mul(-0.8).add(1));
      const tilt = mix(vec3(nd.x, 0, nd.y), mix(vec3(nd.x, nd.y, 0), vec3(0, nd.y, nd.x), xm), side);
      n.assign(normalize(N0.add(tilt.mul(0.75).mul(town.oneMinus()))));
      const sh = groundLight(this.d, P, N0).toVar(),
        Lc = light.lightAt(P.y).toVar(),
        // open sky; near the sea the same channel holds the swell for water, and that reaches into the first metres of the shore
        ao = mix(a.w, float(1), smoothstep(0.9, 0, dep).mul(smoothstep(6, 3, P.y))).toVar(),
        out = vec3(0).toVar();
      If(dep.lessThan(0), () => {
        // rivers, lakes and distant sea: calm water using the same colour data as the ocean surface
        // two crossing wave trains, livelier where a gust touches the water, smoothed with distance before the pattern could show
        const tm = F.time,
          w1 = texture(noise, W.xz.mul(173 / T).add(vec2(tm.mul(0.013), tm.mul(0.009)))).rg.sub(0.5),
          w2 = texture(
            noise,
            vec2(W.x.mul(290).add(W.z.mul(173)), W.z.mul(290).sub(W.x.mul(173)))
              .div(T)
              .sub(vec2(tm.mul(0.021), tm.mul(0.017))),
          ).rg.sub(0.5);
        const gust = texture(noise, W.xz.mul(19 / T).add(vec2(tm.mul(0.0011), tm.mul(0.0007))))
            .g.mul(2.2)
            .sub(0.35)
            .clamp(0.2, 1.6),
          calm = smoothstep(2600, 260, dist).toVar(),
          amp = near.mul(0.05).add(0.03).mul(gust).mul(calm);
        const wn = normalize(vec3(w1.x.add(w2.x).mul(amp), 1, w1.y.add(w2.y).mul(amp))),
          nv = saturate(dot(wn, V)),
          R = reflect(V.negate(), wn).toVar();
        R.y.assign(max(R.y, 0.01));
        const fr = pow(nv.oneMinus(), 5).mul(0.86).add(0.02),
          H = normalize(V.add(light.dir)),
          g = max(dot(wn, H), 0),
          a2 = 0.0032,
          dd = g
            .mul(g)
            .mul(a2 - 1)
            .add(1),
          spec = min(float(a2 / Math.PI).div(dd.mul(dd)), 220).mul(0.25);
        const up = alb
          .div(Math.PI)
          .mul(Lc.mul(sh).mul(max(light.dir.y, 0)))
          .add(alb.mul(light.skyOn(vec3(0, 1, 0), P.y)));
        const sky = light.envOn(normalize(R), mix(float(0.24), float(0.12), calm));
        out.assign(
          mix(
            up,
            this.d.mirror ? this.d.mirror.reflect(P, normalize(R), float(0.03), sky, screenUV, dist) : sky,
            fr,
          ).add(Lc.mul(sh).mul(spec).mul(fr.add(0.02))),
        );
        // rapids and falls: where its surface slopes, water breaks up into foam that runs downhill. Two alternating phases keep the
        // pattern from drifting apart; seen from above it is drawn out along the fall by itself
        const fall = length(N0.xz).div(N0.y.max(0.05)).toVar(),
          down = N0.xz.div(length(N0.xz).max(1e-3)).toVar();
        // along the bank the slope of the land reaches into the water: the slope that counts is the one a little further down
        If(fall.greaterThan(0.012), () => {
          const b = texture(store.t0, vA.xy.add(down.mul(2 / TN)))
            .depth(vA.z.round().toInt())
            .grad(uvX, uvY)
            .xy.mul(2)
            .sub(1.0039)
            .toVar();
          fall.assign(min(fall, length(b).div(sqrt(max(dot(b, b).oneMinus(), 0.0025)))));
        });
        If(fall.greaterThan(0.012), () => {
          const run = mix(float(5), float(16), saturate(fall)).toVar(),
            k = 211 / T,
            ph = fract(tm.mul(0.45)).toVar();
          const lay = (p: N, o: number) => {
            const t = texture(
              noise,
              W.xz
                .sub(down.mul(p.sub(0.5)).mul(run))
                .mul(k)
                .add(o),
            ).grad(dPx.mul(k), dPy.mul(k));
            return t.r.mul(0.55).add(t.b.mul(0.45));
          };
          const pat = mix(lay(ph, 0), lay(fract(ph.add(0.5)), 0.37), abs(ph.mul(2).sub(1))).toVar(),
            amount = smoothstep(0.015, 0.34, fall)
              .mul(smoothstep(0.1, 0.8, P.y))
              .toVar(), // none at the level of the sea
            th = amount.oneMinus().mul(0.62).add(0.16),
            fp = max(length(dPx), length(dPy));
          const foam = mix(smoothstep(th, th.add(0.24), pat), amount.mul(0.8), smoothstep(2, 9, fp))
            .mul(smoothstep(0, 0.1, amount))
            .mul(smoothstep(0, 0.8, dep.negate().add(pat.sub(0.55).mul(1.1))))
            .toVar();
          const lit = vec3(0.66, 0.69, 0.7)
            .mul(pat.sub(0.45).mul(1.2).add(0.9))
            .mul(
              Lc.mul(sh)
                .mul(saturate(dot(N0, light.dir)).mul(0.65).add(max(light.dir.y, 0).mul(0.2)).add(0.08))
                .div(Math.PI)
                .add(light.skyOn(N0, P.y).mul(0.92)),
            );
          out.assign(mix(out, lit, foam));
        });
        out.assign(mix(up, out, rim)); // the edge fades in over one pixel: multisampling cannot smooth a line drawn inside a triangle
      }).Else(() => {
        const wet = smoothstep(0.35, 0.02, dep)
          .mul(sand)
          .add(F.wet.mul(0.6))
          .add(smoothstep(0.3, 0.1, cityR).mul(town))
          .toVar();
        alb.mulAssign(mix(float(1), float(0.55), wet.min(1).mul(step(0.3, cityR))));
        const nl = saturate(dot(n, light.dir)),
          nl0 = saturate(dot(N0, light.dir)).toVar(),
          nv0 = saturate(dot(N0, V)),
          lv = dot(light.dir, V).toVar(),
          micro = saturate(nl0.mul(3)),
          amb = light.skyOn(normalize(mix(n, vec3(V.x, 0.3, V.z), stand)), P.y);
        // vegetation and soil scatter light back towards its source; leaves also let a little through
        const lawn = smoothstep(0.25, 0.5, alb.g.sub(alb.b).div(alb.g.add(1e-3))).mul(
            smoothstep(0.8, 0.95, alb.g.div(alb.r.add(1e-3))),
          ),
          // (the desert floor lies halfway between sand and plants, and its fine clay with it)
          green = mix(max(sand.oneMinus(), basin.mul(0.5)).mul(rock.oneMinus()), lawn, town).toVar(),
          back = pow(saturate(lv), 6).mul(0.35).mul(sand.oneMinus()),
          low = mix(retro(lv, nl0, nv0), foliage(lv, nl0, nv0).mul(0.36), green);
        // against the light one looks at the shaded sides of the crowns, with it only at lit ones
        const L0 = L.mul(0.35).add(0.93),
          E = Lc.mul(sh).mul(
            mix(
              float(1),
              smoothstep(-0.7, 0.8, lv)
                .mul(0.58)
                .add(0.42)
                .add(pow(saturate(lv), 10).mul(0.4)),
              wood.mul(rock.oneMinus()),
            ),
          );
        out.assign(
          alb.mul(
            E.mul(mix(nl.mul(micro), lit, stand).mul(back.add(1)).mul(green.mul(-0.17).add(0.87)).add(low))
              .div(Math.PI)
              .add(amb.mul(ao).mul(L0))
              .add(mix(light.floor, light.wall, town).mul(ao.oneMinus()))
              .add(light.floor.mul(0.35).mul(N0.y.oneMinus()).mul(ao)),
          ),
        );
        out.addAssign(alb.mul(light.local(P, n)));
        const rR = reflect(V.negate(), n),
          gl = pow(saturate(dot(n, V)).oneMinus(), 5);
        out.addAssign(
          light
            .envOn(normalize(vec3(rR.x, max(rR.y, 0.02), rR.z)), float(0.45))
            .mul(gl.mul(0.5).add(0.025))
            // (blades of grass throw the sky about; only bare wet ground mirrors it)
            .mul(wet.mul(green.mul(-0.65).add(0.8)).add(gl.mul(0.04)))
            .mul(ao),
        );
        out.addAssign(cityE);
      });
      return toned(atm.aerial(out, dist, screenUV));
    })();
    return rawMaterial('terrain', vertex, fragment);
  }
  sync() {
    this.patches.sync();
  }
  dispose() {
    this.detailA.dispose();
    this.detailB.dispose();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
