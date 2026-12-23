import * as THREE from 'three/webgpu';
import { Fn, If, abs, dFdx, dFdy, dot, float, length, max, min, mix, normalize, pow, reflect, saturate, sign, smoothstep, sqrt, step, texture, varyingProperty, vec2, vec3, vec4, screenUV } from '../render/tsl';
import type { N } from '../render/tsl';
import { dataTexture, rawMaterial } from '../render/gpu';
import type { Mirror } from '../render/mirror';
import { foliage, retro } from '../render/lighting';
import type { Lighting } from '../render/lighting';
import type { Shadows } from '../render/shadows';
import type { Atmosphere } from '../render/atmosphere/sky';
import { LAYER } from '../render/shadows';
import { makeCurve, toClip, toned } from '../render/space';
import { PatchMesh, morphed, patchVertex, tileHeight, tileUv } from './patch';
import type { PatchList } from './quadtree';
import type { TileStore } from './store';
import { DETAIL_N } from './detail';
import type { UrbanGround } from '../city/ground';

export interface SurfaceDeps { light: Lighting; shadows: Shadows; atm: Atmosphere; noise: THREE.Texture; store: TileStore; mirror?: Mirror; }
/** Light reaching the ground: soft regional shadow from terrain, cloud shadows, cascades and the aircraft's own shadow. */
export function groundLight(d: SurfaceDeps, p: N, n: N): N { return d.shadows.world(p, n).mul(d.shadows.fromAircraft(p)).mul(d.light.occlusion(p)); }

export class Terrain {
  readonly mesh: THREE.Mesh; readonly patches: PatchMesh;
  readonly detailA: THREE.DataTexture; readonly detailB: THREE.DataTexture;
  /** streets and lots drawn over built-up land */
  urban?: UrbanGround;
  constructor(readonly d: SurfaceDeps, list: PatchList, detail: { a: Uint8Array; b: Uint8Array }) {
    this.patches = new PatchMesh(list, true);
    this.detailA = dataTexture(detail.a, DETAIL_N, DETAIL_N, THREE.RGBAFormat, THREE.UnsignedByteType, { repeat: true, mip: true, aniso: 8 }); this.detailB = dataTexture(detail.b, DETAIL_N, DETAIL_N, THREE.RGBAFormat, THREE.UnsignedByteType, { repeat: true, mip: true, aniso: 4 });
    this.mesh = new THREE.Mesh(this.patches.geometry); this.mesh.frustumCulled = false; this.mesh.layers.set(LAYER.MAIN); this.mesh.layers.enable(LAYER.MIRROR); this.mesh.renderOrder = 10; this.mesh.matrixAutoUpdate = false; this.mesh.name = 'terrain';
  }
  build() { this.mesh.material = this.material(); }
  private material() {
    const { light, atm, noise, store } = this.d, F = light.frame, curve = makeCurve(F);
    const vP = varyingProperty('vec3', 'tP'), vA = varyingProperty('vec3', 'tA'), vB = varyingProperty('vec4', 'tB');
    const vertex = Fn(() => {
      const v = patchVertex(F), h = morphed(tileHeight(store, v.own), v);
      // just below the waterline the ground dips a little, so the shoreline is decided per pixel by the depth map
      const y = h.sub(smoothstep(1.0, -0.4, h).mul(v.spacing.mul(0.03).add(0.15))).sub(v.skirt.mul(v.size.mul(0.018)));
      const p = vec3(v.p.x, y, v.p.z).toVar(); vP.assign(p); vA.assign(vec3(tileUv(v.own.xy), v.own.z)); vB.assign(vec4(tileUv(v.par.xy), v.par.z, v.k)); return toClip(curve(p));
    })();
    const fragment = Fn(() => {
      const P = vP, V = F.camPos.sub(P).toVar(), dist = length(V).toVar(); V.divAssign(dist);
      const s = (t: THREE.Texture) => mix(texture(t, vA.xy).depth(vA.z.round().toInt()), texture(t, vB.xy).depth(vB.z.round().toInt()), vB.w);
      const a = s(store.t0).toVar(), c = s(store.t1).toVar(), code = a.z.sub(0.5).toVar(), dep = code.mul(code).mul(sign(code)).mul(160).toVar();
      const alb = c.rgb.mul(c.rgb).toVar(), m = c.a.mul(step(0, dep)).toVar(), nx = a.x.mul(2).sub(1.0039), nz = a.y.mul(2).sub(1.0039), n = vec3(nx, sqrt(max(float(1).sub(nx.mul(nx)).sub(nz.mul(nz)), 0.01)), nz).toVar();
      const N0 = normalize(n).toVar(), steep = N0.y.oneMinus().toVar();
      // --- close-range detail: two scales, projected along the dominant axis, brightness only so the mapped colour stays true
      const W = vec3(P.x.add(F.originMod.x), P.y, P.z.add(F.originMod.y)).toVar(), side = step(0.42, steep), xm = step(abs(N0.z), abs(N0.x));
      const pr = (v: N) => mix(v.xz, mix(v.xy, v.zy, xm), side), q = pr(W).toVar(), gx = pr(dFdx(W)).toVar(), gy = pr(dFdy(W)).toVar();
      const T = 4096, s1 = 683 / T, near = smoothstep(420, 60, dist).toVar(), mid = smoothstep(2600, 250, dist).toVar(), vary = texture(noise, W.xz.mul(17 / T)).r.mul(1.5).add(0.25).toVar();
      const rot = (v: N) => vec2(v.x.mul(55).add(v.y.mul(26)), v.y.mul(55).sub(v.x.mul(26))).div(T);
      const d1 = texture(this.detailA, q.mul(s1)).grad(gx.mul(s1), gy.mul(s1)), d2 = texture(this.detailA, rot(q)).grad(rot(gx), rot(gy)), b1 = texture(this.detailB, q.mul(s1)).grad(gx.mul(s1), gy.mul(s1)), b2 = texture(this.detailB, rot(q)).grad(rot(gx), rot(gy));
      const rock = smoothstep(0.16, 0.34, steep.add(d2.g.sub(0.5).mul(0.12))).mul(smoothstep(0.98, 0.9, m)).toVar(), wood = smoothstep(0.62, 0.78, m).mul(smoothstep(0.95, 0.85, m)).toVar(), sand = smoothstep(0.30, 0.10, m).toVar();
      const pick = (t: N) => mix(mix(mix(t.r, t.b, sand), t.a, wood), t.g, rock);
      const L = pick(d1).sub(0.5).mul(near).mul(1.15).add(pick(d2).sub(0.5).mul(mid).mul(vary).mul(mix(float(0.8), float(1.7), rock))).mul(sand.mul(-0.55).add(1)).toVar();
      const tile = vec3(alb).toVar(), cityE = vec3(0).toVar(), cityR = float(0.9).toVar(), town = float(0).toVar(), dPx = dFdx(P.xz).toVar(), dPy = dFdy(P.xz).toVar(); alb.mulAssign(max(L.mul(1.35).add(1), 0.2));
      if (this.urban) { const tm = smoothstep(0.88, 0.97, m).mul(step(0.6, dep)).toVar(); If(tm.greaterThan(0.004), () => { const g = this.urban!.surface(P, dPx, dPy, dist, tile, tm); alb.assign(mix(alb, g.alb, g.mask)); cityE.assign(g.emit.mul(tm)); cityR.assign(g.rough); town.assign(g.mask); }); }
      // strata: fine horizontal bands on bare steep rock
      const band = texture(noise, vec2(W.y.mul(1 / 37), q.x.mul(3 / T))).r.sub(0.5).mul(0.55).add(texture(noise, vec2(W.y.mul(1 / 7.3), q.x.mul(5 / T))).g.sub(0.5).mul(0.35));
      alb.mulAssign(band.mul(rock).mul(mid).mul(smoothstep(0.02, 0.10, alb.r.sub(alb.b))).add(1));
      const nd = mix(b1.zw, b1.xy, rock).mul(2).sub(1.0039).mul(near).mul(0.75).add(mix(b2.zw, b2.xy, rock).mul(2).sub(1.0039).mul(mid).mul(0.8));
      const tilt = mix(vec3(nd.x, 0, nd.y), mix(vec3(nd.x, nd.y, 0), vec3(0, nd.y, nd.x), xm), side); n.assign(normalize(N0.add(tilt.mul(0.75).mul(town.oneMinus()))));
      const sh = groundLight(this.d, P, N0).toVar(), Lc = light.lightAt(P.y).toVar(), ao = mix(a.w, float(1), step(dep, 0)).toVar(), out = vec3(0).toVar();
      If(dep.lessThan(0), () => {
        // rivers, lakes and distant sea: calm water using the same colour data as the ocean surface
        const w1 = texture(noise, W.xz.mul(173 / T).add(vec2(F.time.mul(0.013), F.time.mul(0.009)))).rg.sub(0.5), w2 = texture(noise, W.zx.mul(411 / T).sub(vec2(F.time.mul(0.021), F.time.mul(0.017)))).rg.sub(0.5);
        const wn = normalize(vec3(w1.x.add(w2.x).mul(near.mul(0.05).add(0.03)), 1, w1.y.add(w2.y).mul(near.mul(0.05).add(0.03)))), nv = saturate(dot(wn, V)), R = reflect(V.negate(), wn).toVar(); R.y.assign(max(R.y, 0.01));
        const fr = pow(nv.oneMinus(), 5).mul(0.86).add(0.02), H = normalize(V.add(light.dir)), g = max(dot(wn, H), 0), a2 = 0.0032, dd = g.mul(g).mul(a2 - 1).add(1), spec = min(float(a2 / Math.PI).div(dd.mul(dd)), 220).mul(0.25);
        const up = alb.div(Math.PI).mul(Lc.mul(sh).mul(max(light.dir.y, 0))).add(alb.mul(light.skyDiffuse(vec3(0, 1, 0))));
        const sky = light.env(normalize(R), float(0.12)); out.assign(mix(up, this.d.mirror ? this.d.mirror.reflect(P, normalize(R), float(0.03), sky, screenUV, dist) : sky, fr).add(Lc.mul(sh).mul(spec).mul(fr.add(0.02))));
      }).Else(() => {
        const wet = smoothstep(0.35, 0.02, dep).mul(sand).add(F.wet.mul(0.6)).add(smoothstep(0.3, 0.1, cityR).mul(town)).toVar(); alb.mulAssign(mix(float(1), float(0.55), wet.min(1).mul(step(0.3, cityR))));
        const nl = saturate(dot(n, light.dir)), nl0 = saturate(dot(N0, light.dir)).toVar(), nv0 = saturate(dot(N0, V)), lv = dot(light.dir, V).toVar(), micro = saturate(nl0.mul(3)), amb = light.skyDiffuse(n);
        // vegetation and soil scatter light back towards its source; leaves also let a little through
        const lawn = smoothstep(0.25, 0.5, alb.g.sub(alb.b).div(alb.g.add(1e-3))).mul(smoothstep(0.8, 0.95, alb.g.div(alb.r.add(1e-3)))), green = mix(sand.oneMinus().mul(rock.oneMinus()), lawn, town).toVar(), back = pow(saturate(lv), 6).mul(0.35).mul(sand.oneMinus()), low = mix(retro(lv, nl0, nv0), foliage(lv, nl0, nv0).mul(0.36), green);
        const L0 = L.mul(0.35).add(0.93), E = Lc.mul(sh);
        out.assign(alb.mul(E.mul(nl.mul(micro).mul(back.add(1)).mul(green.mul(-0.17).add(0.87)).add(low)).div(Math.PI).add(amb.mul(ao).mul(L0)).add(light.ground.mul(0.35).mul(N0.y.oneMinus()).mul(ao))));
        out.addAssign(alb.mul(light.local(P, n))); const rR = reflect(V.negate(), n), gl = pow(saturate(dot(n, V)).oneMinus(), 5); out.addAssign(light.env(normalize(vec3(rR.x, max(rR.y, 0.02), rR.z)), float(0.45)).mul(gl.mul(0.5).add(0.025)).mul(wet.mul(0.8).add(gl.mul(0.04))).mul(ao)); out.addAssign(cityE);
      });
      return toned(atm.aerial(out, dist, screenUV));
    })();
    return rawMaterial('terrain', vertex, fragment);
  }
  sync() { this.patches.sync(); }
  dispose() { this.detailA.dispose(); this.detailB.dispose(); this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}
