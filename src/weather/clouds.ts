/**
 * Volumetric clouds. A small buffer is ray-marched every frame, jittered, and accumulated over time at higher
 * resolution. It stores the light scattered towards the eye, the transmittance and where along the ray the cloud
 * begins, has its centre and ends. Every surface then applies the part of the cloud that lies in front of it, so
 * edges stay as sharp as the geometry and no depth buffer has to be read back.
 */
import * as THREE from 'three/webgpu';
import { DEG, clamp, sat, smooth } from '../core/math';
import type { V3 } from '../core/math';
import type { RenderEngine } from '../render/engine';
import { Pass, dataTexture, makeTarget } from '../render/gpu';
import { Break, Fn, If, Loop, abs, clamp as clampN, dot, exp, float, floor, fract, int, max, min, mix, normalize, pow, saturate, screenCoordinate, select, smoothstep, sqrt, step, texture, texture3D, twoOutputs, uniform, uv, vec2, vec3, vec4 } from '../render/tsl';
import type { N } from '../render/tsl';
import type { WorkerPool } from '../world/pool';
import { BASE_M, BASE_N, DETAIL_M, DETAIL_N, MAP_M, MAP_N, equalise } from './cloudnoise';
import type { Weather } from './environment';

const EARTH = 6.371e6, SHADOW = 2048, TILES = 8, CIRRUS = 10200, PANELS = 3, SHORT = 0.24, ROUGH = 0.7, BULK = 0.7, EROSION = 1.3, CRISP = 3.4;
export interface CloudData { map: Uint8Array; base: Uint8Array; detail: Uint8Array; }

export class Clouds {
  private readonly cover = uniform(0.3); private readonly base = uniform(1200); private readonly top = uniform(2700); private readonly sigma = uniform(0.045);
  private readonly cirrus = uniform(0.3); private readonly off = uniform(new THREE.Vector2()); private readonly lift = uniform(0); private readonly drift: [number, number] = [0, 0]; private rise = 0;
  private readonly steps = uniform(64, 'int'); private readonly stepMin = uniform(46); private readonly stepK = uniform(0.018); private readonly jit = uniform(new THREE.Vector2()); private readonly phase = uniform(0); private readonly blend = uniform(0.1);
  private readonly pCam = uniform(new THREE.Vector3()); private readonly pR = uniform(new THREE.Vector3()); private readonly pU = uniform(new THREE.Vector3()); private readonly pF = uniform(new THREE.Vector3()); private readonly pCamAbs: V3 = [0, 0, 0];
  private readonly mapT: THREE.DataTexture; private readonly baseT: THREE.Data3DTexture; private readonly detT: THREE.Data3DTexture;
  private readonly trace = makeTarget(4, 4, { count: 2, name: 'cloudTrace' }); private readonly hist = [0, 1].map((k) => makeTarget(4, 4, { count: 2, name: 'cloudHist' + k }));
  /** left half: light and transmittance, right half: distances in km. One texture, so surfaces need a single binding. */
  private readonly out = makeTarget(8, 4, { name: 'cloud' }); private readonly outW = uniform(4);
  private readonly shade = makeTarget(SHADOW, SHADOW, { type: THREE.UnsignedByteType, format: THREE.RedFormat, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, name: 'cloudShade' }); private readonly tile = uniform(new THREE.Vector2()); private tileNo = 0; private full = 1;
  private readonly tracePass: Pass; private readonly outPass: Pass; private readonly packPass: Pass; private readonly shadePass: Pass; private frame = 0; private reset = 3; private quality = 1; private readonly now = { cover: 0.3, base: 1200, top: 2700, density: 1 };
  /** 0 switches cloud shadows off */
  readonly shadowK = uniform(1);

  static async load(pool: WorkerPool): Promise<CloudData> {
    const q = (part: string, z0 = 0, z1 = 0) => pool.request<{ d: Uint8Array & Uint16Array }>({ kind: 'cloud', part, z0, z1 } as never, 1.5e9).then((r) => r.d), S = BASE_N / 4;
    const [map, detail, ...b] = await Promise.all([q('map'), q('detail'), ...[0, 1, 2, 3].map((k) => q('base', k * S, k * S + S))]); const all = new Uint16Array(BASE_N ** 3); b.forEach((s, k) => all.set(s, k * S * BASE_N * BASE_N));
    return { map, detail, base: equalise(all) };
  }
  constructor(private readonly e: RenderEngine, private readonly d: CloudData) {
    this.mapT = dataTexture(d.map, MAP_N, MAP_N, THREE.RGFormat, THREE.UnsignedByteType, { repeat: true }); this.baseT = volume(d.base, BASE_N); this.detT = volume(d.detail, DETAIL_N);
    this.tracePass = new Pass(this.traceNode(), 'cloud-trace'); this.outPass = new Pass(this.resolveNode(), 'cloud-resolve'); this.shadePass = new Pass(this.shadeNode(), 'cloud-shade');
    this.packPass = new Pass(Fn(() => {
      const x = uv().x.mul(PANELS), u = vec2(fract(x), uv().y).toVar(), mi = e.mirror, live = step(0.001, mi.on);
      return select(x.lessThan(1), this.packA.sample(u).level(0), select(x.lessThan(2), vec4(this.packB.sample(u).level(0).rgb, mi.distance(u).mul(live)), texture(mi.target.texture, vec2(u.x, u.y.oneMinus())).level(0).mul(live)));
    })(), 'cloud-pack'); e.mirror.read = (suv, k) => this.read(suv, k);
    e.atm.clouds = (c, dist, suv) => this.apply(c, dist, suv); e.atm.cloudSky = (c, dir, suv) => { const k = this.read(suv, 0).toVar(); return this.thin(dir, c).mul(k.a).add(k.rgb); };
    e.light.envClouds = (dir, c) => this.reflected(dir, c); e.light.occluders.push((p) => this.shadow(p)); e.prePasses.push((r, dt) => this.render(r, dt));
  }

  // ---------------------------------------------------------------- shape: positions are map coordinates (metres), heights above sea level
  /** x: how much cloud forms in this column, y: height of its top as a share of the layer. */
  private column(m: N): N { const w = texture(this.mapT, m.div(MAP_M)).level(0).xy.toVar(), k = saturate(w.x.sub(this.cover.oneMinus()).mul(3.4)).toVar(); return vec2(k, w.y.mul(k.mul(0.62).add(0.38))); }
  private density(m: N, alt: N, col: N, fine: boolean): N {
    const t = alt.sub(this.base).div(this.top.sub(this.base)).toVar(), v = t.div(max(col.y, 0.05)), g = smoothstep(0, 0.07, t).mul(smoothstep(1, 0.42, v)), C = pow(col.x, 0.55).mul(g).toVar();
    const w = vec3(m.x, alt.add(this.lift), m.y).toVar(), n = texture3D(this.baseT, w.div(BASE_M)).level(0).r.sub(0.5).mul(ROUGH).add(BULK), d = saturate(n.sub(C.oneMinus()).div(max(C, 0.08))).toVar(), k = float(0.5).toVar();
    // the fine noise hollows out the underside in wisps and bulges out the rest in billows
    if (fine) { const e = texture3D(this.detT, vec3(dot(w, vec3(1, 2, 2)), dot(w, vec3(2, 1, -2)), dot(w, vec3(2, -2, 1))).div(DETAIL_M)).level(0).r; k.assign(mix(e, e.oneMinus(), saturate(t.mul(5)))); }
    return saturate(d.sub(k.mul(EROSION).mul(d.oneMinus())).mul(CRISP)).mul(saturate(t).mul(0.9).add(0.5)).mul(select(C.greaterThan(0.001), float(1), float(0)));
  }

  /** Integrate along a ray from the camera. Everything returned is a shader variable. */
  private march(dir: N, jitter: N, steps: N | number, lightSteps: number, fine: boolean) {
    const { light, atm } = this.e, F = light.frame, alt0 = F.camAlt, b = dir.y, a = max(b.mul(b).oneMinus().div(2 * EARTH), 1e-12).toVar();
    const roots = (H: N) => { const c = alt0.sub(H), d = b.mul(b).sub(a.mul(c).mul(4)).toVar(), q = b.add(select(b.lessThan(0), float(-1), float(1)).mul(sqrt(max(d, 0)))).mul(-0.5).toVar(), r1 = q.div(a).toVar(), r2 = c.div(select(abs(q).lessThan(1e-9), float(1e-9), q)).toVar(); return { ok: d.greaterThan(0), lo: min(r1, r2), hi: max(r1, r2) }; };
    const B = roots(this.base), K = roots(this.top), G = roots(float(0)), below = alt0.lessThan(this.base), above = alt0.greaterThan(this.top), down = b.lessThan(0);
    const t0 = select(below, B.hi, select(above, K.lo, float(0))).toVar(), t1 = min(select(below, K.hi, select(down.and(B.ok), B.lo, K.hi)), t0.add(150000)).toVar();
    const hits = select(below, select(G.ok.and(down), float(0), float(1)), select(above, select(down.and(K.ok), float(1), float(0)), float(1))).mul(select(t0.lessThan(260000), float(1), float(0))).toVar();
    const T = float(1).toVar(), L = vec3(0).toVar(), wsum = float(0).toVar(), tsum = float(0).toVar(), first = float(-1).toVar(), last = float(0).toVar();
    const sun = light.dir, cs = dot(dir, sun).toVar(), hg = (g: number, c: N) => float((1 - g * g) / (4 * Math.PI)).div(pow(max(float(1 + g * g).sub(c.mul(2 * g)), 1e-3), 1.5));
    const P0 = hg(0.82, cs).mul(0.5).add(hg(0.4, cs).mul(0.28)).add(hg(-0.25, cs).mul(0.22)).toVar(), P1 = hg(0.42, cs).mul(0.7).add(hg(-0.1, cs).mul(0.3)).toVar();
    const skyT = light.skyDiffuse(vec3(0, 1, 0)).toVar(), skyB = light.skyDiffuse(vec3(0, -1, 0)).toVar(), size = (t: N) => max(this.stepMin, t.mul(this.stepK));
    If(hits.greaterThan(0.5), () => {
      // Clear air is crossed in strides. On meeting cloud the ray returns to its last clear point and walks in with short steps:
      // edges are then found to a fraction of a stride, and small clouds are neither missed nor sliced into layers.
      const t = t0.add(size(t0).mul(jitter)).toVar(), clear = float(-1).toVar(), walk = float(0).toVar();
      Loop({ start: int(0), end: typeof steps === 'number' ? int(steps) : steps, type: 'int', condition: '<' }, () => {
        If(t.greaterThan(t1).or(T.lessThan(0.012)), () => { Break(); });
        const S0 = size(t).toVar(), ds = S0.mul(select(walk.greaterThan(0), float(SHORT), float(1))).toVar(), h = dir.xz.mul(t).toVar(), alt = alt0.add(b.mul(t)).add(a.mul(t).mul(t)).toVar(), m = F.camPos.xz.add(h).add(this.off).toVar(), col = this.column(m).toVar(), d = float(0).toVar();
        If(col.x.greaterThan(0.004), () => { d.assign(this.density(m, alt, col, fine)); });
        If(d.lessThan(0.004), () => { clear.assign(select(walk.greaterThan(0), float(-1), t)); walk.subAssign(1); t.addAssign(ds); })
        .ElseIf(clear.greaterThan(0), () => { t.assign(clear.add(S0.mul(SHORT))); clear.assign(-1); walk.assign(6); })
        .Else(() => {
          walk.assign(5);
          // optical depth towards the light, in steps that grow with distance
          const tau = float(0).toVar(), q = vec3(m.x, alt, m.y).toVar();
          for (let i = 0, l = fine ? 22 : 90; i < lightSteps; i++, l *= 1.85) { q.addAssign(sun.mul(l)); const c = this.column(q.xz).toVar(); tau.addAssign(this.density(q.xz, q.y, c, fine && i < 3).mul(l)); }
          tau.mulAssign(this.sigma);
          const mu = sun.y.add(dot(h, sun.xz).div(EARTH)), E = light.E.mul(atm.lightT(max(alt, 0).div(1000), mu)), rel = alt.sub(this.base).div(this.top.sub(this.base)), cap = max(col.y.sub(rel), 0).mul(this.top.sub(this.base)).mul(this.sigma).mul(col.x);
          // direct light: single scattering and two octaves standing in for light scattered many times
          const S = E.mul(P0.mul(exp(tau.negate())).add(P1.mul(0.85).mul(exp(tau.mul(-0.27)))).add(exp(tau.mul(-0.055)).mul(0.135))).toVar();
          S.addAssign(skyT.mul(exp(cap.mul(-0.05)).mul(0.36).add(0.12)).add(skyB.mul(exp(max(rel, 0).mul(-3)).mul(0.3).add(0.1))));
          const st = exp(d.mul(this.sigma).mul(ds).negate()).toVar(), w = T.mul(st.oneMinus()).toVar(); L.addAssign(S.mul(w)); wsum.addAssign(w); tsum.addAssign(w.mul(t)); If(first.lessThan(0), () => { first.assign(t.sub(ds.mul(0.5))); });
          T.mulAssign(st); t.addAssign(ds); last.assign(t);
        });
      });
    });
    const has = wsum.greaterThan(1e-4), Tc = saturate(T.sub(0.012).div(1 - 0.012)).toVar(), far = select(hits.greaterThan(0.5), t0, float(6e4));
    return { L, T: Tc, d0: select(has, max(first, 0), far).toVar(), dm: select(has, tsum.div(max(wsum, 1e-4)), far.add(500)).toVar(), d1: select(has, max(last, first), far.add(1500)).toVar(), hits };
  }

  private traceNode(): N {
    const { atm } = this.e;
    return twoOutputs(() => {
      const s = uv().add(this.jit).toVar(), dir = normalize(atm.viewRay(vec2(s.x.mul(2).sub(1), s.y.mul(-2).add(1)))).toVar(), ig = fract(fract(dot(floor(screenCoordinate.xy), vec2(0.06711056, 0.00583715))).mul(52.9829189).add(this.phase));
      const c = this.march(dir, ig, this.steps, 5, true), ap = atm.aerialAt(c.dm, s), C = c.L.mul(ap.T).add(ap.L.mul(c.T.oneMinus())).toVar(), T = c.T.toVar(), z = vec3(c.d0, c.dm, c.d1).div(1000).toVar();
      // seen from above, high thin cloud lies in front of everything else
      If(this.e.frame.camAlt.greaterThan(CIRRUS).and(dir.y.lessThan(0)), () => { const k = this.sheet(dir).toVar(), a2 = atm.aerialAt(k.w, s), t2 = k.z.oneMinus().toVar(); C.assign(C.mul(t2).add(this.sheetLight(dir).mul(k.z).mul(a2.T)).add(a2.L.mul(k.z))); T.mulAssign(t2); z.x.assign(mix(z.x, k.w.div(1000), select(k.z.greaterThan(0.01), float(1), float(0)))); });
      return [vec4(min(C, vec3(3000)), T), vec4(z, 1)];
    });
  }
  /** Accumulate over time: follow each cloud to where it was in the last frame and keep its history if it still fits. */
  private resolveNode(): N {
    const { atm } = this.e, F = this.e.frame, a = texture(this.trace.textures[0]), b = texture(this.trace.textures[1]), ha = this.histA, hb = this.histB, px = (this.px = uniform(new THREE.Vector2()));
    return twoOutputs(() => {
      const q = uv(), s = q.sub(this.jit).toVar(), c = a.sample(s).level(0).toVar(), z = b.sample(s).level(0).toVar(), m1 = c.toVar(), m2 = c.mul(c).toVar();
      for (const [x, y] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1], [-1, 1], [1, -1]]) { const v = a.sample(s.add(px.mul(vec2(x, y)))).level(0).toVar(); m1.addAssign(v); m2.addAssign(v.mul(v)); }
      m1.divAssign(9); m2.divAssign(9); const sd = sqrt(max(m2.sub(m1.mul(m1)), 0)).mul(1.25).add(m1.mul(0.02)).toVar();
      const dir = normalize(atm.viewRay(vec2(q.x.mul(2).sub(1), q.y.mul(-2).add(1)))), P = F.camPos.add(dir.mul(z.y.mul(1000))).sub(this.pCam).toVar(), w = dot(P, this.pF).toVar(), nx = dot(P, this.pR).div(max(w, 1e-3)).div(dot(this.pR, this.pR)), ny = dot(P, this.pU).div(max(w, 1e-3)).div(dot(this.pU, this.pU)), h = vec2(nx.mul(0.5).add(0.5), ny.mul(-0.5).add(0.5)).toVar();
      const inside = select(w.greaterThan(0).and(abs(nx).lessThan(1)).and(abs(ny).lessThan(1)), float(1), float(0)), near = smoothstep(1.6, 0.15, z.y), k = mix(float(1), max(this.blend, near.mul(0.45)), inside).toVar();
      const old = clampN(ha.sample(h).level(0), m1.sub(sd), m1.add(sd)); return [mix(old, mix(c, m1, 0.6), k), mix(hb.sample(h).level(0), z, max(k, 0.3))];
    });
  }
  private px!: N; private readonly histA = texture(this.hist[0].textures[0]); private readonly histB = texture(this.hist[0].textures[1]); private readonly packA = texture(this.hist[1].textures[0]); private readonly packB = texture(this.hist[1].textures[1]);

  // ---------------------------------------------------------------- what surfaces and sky ask for
  private read(suv: N, half: number): N { const e = float(0.5).div(this.outW); return texture(this.out.texture, vec2(clampN(suv.x, e, e.oneMinus()).add(half).div(PANELS), suv.y)).level(0); }
  /** Put the cloud between the camera and a point at `dist` metres over a colour. */
  private apply(c: N, dist: N, suv: N): N {
    const k = this.read(suv, 0).toVar(), z = this.read(suv, 1).toVar(), d = dist.div(1000).toVar();
    const f = select(d.lessThan(z.y), saturate(d.sub(z.x).div(max(z.y.sub(z.x), 0.004))).mul(0.5), saturate(d.sub(z.y).div(max(z.z.sub(z.y), 0.004))).mul(0.5).add(0.5)), T = pow(max(k.a, 1e-5), f).toVar();
    return c.mul(T).add(k.rgb.mul(min(T.oneMinus().div(max(k.a.oneMinus(), 1e-4)), 1)));
  }
  /** Share of light from a point that gets through the clouds. */
  through(dist: N, suv: N): N { return this.apply(vec3(1), dist, suv).r.min(1); }
  /** Cirrus: x y map position, z opacity, w distance. */
  private readonly sheet = Fn(([dir]: [N]) => {
    const F = this.e.frame, b = dir.y, a = max(b.mul(b).oneMinus().div(2 * EARTH), 1e-12), c = F.camAlt.sub(CIRRUS), d = max(b.mul(b).sub(a.mul(c).mul(4)), 0), q = b.add(select(b.lessThan(0), float(-1), float(1)).mul(sqrt(d))).mul(-0.5), r1 = q.div(a), r2 = c.div(select(abs(q).lessThan(1e-9), float(1e-9), q));
    const t = select(c.lessThan(0), max(r1, r2), min(r1, r2)).toVar(), m = F.camPos.xz.add(dir.xz.mul(t)).add(this.off).toVar(), lod = t.mul(F.pixel).div(max(abs(b), 0.02)).toVar();
    // fibres drawn out along the wind in loose bundles, slightly curled
    const nz = this.e.noise, L = (s: number) => lod.mul(256 / s).max(1).log2(), w1 = texture(nz, m.div(98304)).level(L(98304)).rg.sub(0.5).toVar(), w2 = texture(nz, m.div(24576).add(0.3)).level(L(24576)).rg.sub(0.5);
    const r = vec2(m.x.mul(0.94).add(m.y.mul(0.34)), m.y.mul(0.94).sub(m.x.mul(0.34))).add(w1.mul(vec2(5200, 3000))).add(w2.mul(vec2(900, 420))).toVar();
    const f1 = texture(nz, r.div(vec2(61000, 9000))).level(L(9000)).r, f2 = texture(nz, r.div(vec2(30000, 3300)).add(0.37)).level(L(3300)).g, f3 = texture(nz, r.div(vec2(9000, 1100)).add(0.11)).level(L(1100)).r, patch = smoothstep(-0.16, 0.20, w1.x.add(w1.y.mul(0.5)).add(this.cirrus.sub(0.5).mul(0.42)));
    const o = smoothstep(0.40, 0.92, f1.mul(0.5).add(f2.mul(0.36)).add(f3.mul(0.20))).mul(patch).mul(this.cirrus.mul(1.1).add(0.1)).mul(smoothstep(0, 0.08, this.cirrus)); return vec4(m.x, m.y, saturate(o).mul(smoothstep(330000, 120000, t)), t);
  }) as unknown as (d: N) => N;
  private sheetLight(dir: N): N {
    const { light, atm } = this.e, c = dot(dir, light.dir), hg = (g: number) => float((1 - g * g) / (4 * Math.PI)).div(pow(max(float(1 + g * g).sub(c.mul(2 * g)), 1e-3), 1.5));
    return light.E.mul(atm.lightT(float(CIRRUS / 1000), light.dir.y)).mul(hg(0.72).mul(0.6).add(0.10)).add(light.skyDiffuse(vec3(0, 1, 0)).mul(0.6));
  }
  /** Sky colour with cirrus in front of it, for rays that leave the lower atmosphere. */
  private thin(dir: N, c: N): N {
    const k = this.sheet(dir).toVar(), up = select(this.e.frame.camAlt.lessThan(CIRRUS), smoothstep(-0.01, 0.03, dir.y), float(0)), o = k.z.mul(up).toVar(), T = this.e.atm.transmittance(max(this.e.frame.camAlt, 2).div(1000), max(dir.y, 0.004)), T2 = this.e.atm.transmittance(float(CIRRUS / 1000), max(dir.y, 0.004));
    return c.mul(o.mul(0.9).oneMinus()).add(this.sheetLight(dir).mul(o).mul(T.div(max(T2, vec3(1e-3))).min(1)));
  }
  /** A cheap march for the reflection panorama. */
  private reflected(dir: N, c: N): N { const m = this.march(dir, float(0.5), 20, 2, false); return this.thin(dir, c).mul(m.T).add(mix(m.L, c.mul(m.T.oneMinus()), smoothstep(8000, 90000, m.dm))); }

  /** Light left at each point of the plane at cloud base, for one tile of the periodic shadow map. */
  private shadeNode(): N {
    const L = this.e.light.dir;
    return Fn(() => {
      const m0 = this.tile.add(uv()).div(TILES).mul(MAP_M).toVar(), H = this.top.sub(this.base).toVar(), run = L.xz.div(max(L.y, 0.05)).toVar(), tau = float(0).toVar();
      for (let i = 0; i < 9; i++) { const h = (i + 0.5) / 9, m = m0.add(run.mul(H.mul(h))).toVar(), c = this.column(m).toVar(); tau.addAssign(this.density(m, this.base.add(H.mul(h)), c, false)); }
      return vec4(exp(tau.mul(H.div(9)).mul(this.sigma).div(max(L.y, 0.12)).mul(-0.45)), 0, 0, 1);
    })();
  }
  /** Sun or moon light reaching a point through the clouds, 0..1. */
  shadow(p: N): N {
    const L = this.e.light.dir, m = p.xz.add(L.xz.div(max(L.y, 0.05)).mul(max(this.base.sub(p.y), 0))).add(this.off), s = texture(this.shade.texture, m.div(MAP_M)).level(0).r, d = p.sub(this.e.frame.camPos);
    const far = smoothstep(60000, 160000, sqrt(dot(d.xz, d.xz))), k = mix(mix(s, float(1), saturate(p.y.sub(this.base).div(this.top.sub(this.base)))), float(1).sub(this.cover.mul(0.45)), far); return mix(float(1), k.mul(0.94).add(0.06), this.shadowK);
  }

  // ---------------------------------------------------------------- per frame
  set(w: Weather, quality: number) {
    const n = this.now; n.cover = sat(w.cover * 1.12); n.base = w.base; n.top = w.top; n.density = w.density; this.cover.value = n.cover; this.base.value = w.base; this.top.value = w.top; this.sigma.value = 0.042 * w.density; this.cirrus.value = w.cirrus;
    this.quality = quality; this.steps.value = Math.round(44 + 36 * quality);
  }
  /** Move with the wind at cloud height. `from` in degrees. */
  move(dt: number, wind: number, from: number) { const v = wind * 1.5 + 2, a = from * DEG; this.drift[0] += Math.sin(a) * v * dt; this.drift[1] -= Math.cos(a) * v * dt; this.rise = (this.rise + dt * 0.4) % BASE_M; }
  /** Shift the cloud field so that the sun reaches a place through a gap; for staged scenes. */
  part(p: V3) {
    const L = this.e.light.dir.value as THREE.Vector3, n = this.now, ly = Math.max(L.y, 0.03), N = 70, free = () => { let q = 0; for (let i = 0; i < N; i++) { const s = (n.base + ((i + 0.5) / N) * (n.top - n.base) - p[1]) / ly; for (const w of [-0.02, 0, 0.02]) q += this.cpu(p[0] + this.drift[0] + (L.x - L.z * w) * s, p[1] + L.y * s, p[2] + this.drift[1] + (L.z + L.x * w) * s); } return q; };
    let best = 1e9, bx = 0, bz = 0; for (let i = 0; i < 260 && best > 0.02; i++) { const a = i * 2.39996, r = 900 * Math.sqrt(i); this.drift[0] = Math.cos(a) * r; this.drift[1] = Math.sin(a) * r; const q = free(); if (q < best) { best = q; bx = this.drift[0]; bz = this.drift[1]; } } this.drift[0] = bx; this.drift[1] = bz; this.cut();
  }
  /** Redraw everything at once after a cut, a change of hour or of weather. */
  cut() { this.reset = 3; this.full = 1; }
  private render(r: THREE.WebGPURenderer, dt: number) {
    const e = this.e, o = e.origin, w = (v: number) => ((v % MAP_M) + MAP_M) % MAP_M, div = this.quality > 0.8 ? 3 : 4, tw = Math.max(32, Math.ceil(e.width / div)), th = Math.max(16, Math.ceil(e.height / div)), ow = Math.max(32, e.width >> 1), oh = Math.max(16, e.height >> 1); void dt;
    this.off.value.set(w(o[0] + this.drift[0]), w(o[2] + this.drift[1])); this.lift.value = this.rise;
    if (this.trace.width !== tw || this.trace.height !== th || this.outW.value !== ow || this.out.height !== oh) { this.trace.setSize(tw, th); this.out.setSize(ow * PANELS, oh); this.outW.value = ow; for (const h of this.hist) h.setSize(ow, oh); this.px.value.set(1 / tw, 1 / th); this.reset = Math.max(this.reset, 2); }
    // shadow map: a few tiles per frame, all of them after a cut
    const vp = this.shade.viewport, sc = this.shade.scissor, S = SHADOW / TILES; this.shade.scissorTest = true; for (let k = this.full > 0 ? TILES * TILES : 1; k > 0; k--) { const n = this.tileNo++ % (TILES * TILES), x = n % TILES, y = (n / TILES) | 0; vp.set(x * S, y * S, S, S); sc.copy(vp); this.tile.value.set(x, y); this.shadePass.render(r, this.shade); } if (this.full > 0) this.full--;
    const f = this.frame++, hx = halton(f % 8 + 1, 2) - 0.5, hy = halton(f % 8 + 1, 3) - 0.5; this.jit.value.set(hx / tw, hy / th); this.phase.value = (f * 0.61803399) % 1; this.blend.value = this.reset > 0 ? 1 : 0.11; if (this.reset > 0) this.reset--;
    this.pCam.value.set(this.pCamAbs[0] - o[0], this.pCamAbs[1], this.pCamAbs[2] - o[2]);
    const cur = this.hist[f & 1], old = this.hist[1 - (f & 1)]; this.histA.value = old.textures[0]; this.histB.value = old.textures[1]; this.packA.value = cur.textures[0]; this.packB.value = cur.textures[1];
    this.tracePass.render(r, this.trace); this.outPass.render(r, cur); this.packPass.render(r, this.out);
    const m = e.camera.matrixWorld.elements, ty = Math.tan((e.camera.fov * Math.PI) / 360) / e.camera.zoom, tx = ty * e.camera.aspect; this.pR.value.set(m[0], m[1], m[2]).multiplyScalar(tx); this.pU.value.set(m[4], m[5], m[6]).multiplyScalar(ty); this.pF.value.set(-m[8], -m[9], -m[10]); this.pCamAbs[0] = e.camAbs[0]; this.pCamAbs[1] = e.camAbs[1]; this.pCamAbs[2] = e.camAbs[2];
  }

  // ---------------------------------------------------------------- the same clouds for the simulation
  private cpu(mx: number, alt: number, mz: number): number {
    const n = this.now, t = (alt - n.base) / (n.top - n.base); if (t <= 0 || t >= 1 || n.cover <= 0.001) return 0;
    const M = MAP_N, u = (((mx / MAP_M) % 1) + 1) % 1 * M - 0.5, v = (((mz / MAP_M) % 1) + 1) % 1 * M - 0.5, i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, g = (x: number, y: number, c: number) => this.d.map[(((y + M) % M) * M + ((x + M) % M)) * 2 + c] / 255, bl = (c: number) => (g(i, j, c) * (1 - a) + g(i + 1, j, c) * a) * (1 - b) + (g(i, j + 1, c) * (1 - a) + g(i + 1, j + 1, c) * a) * b;
    const k = clamp((bl(0) - 1 + n.cover) * 3.4, 0, 1); if (k <= 0) return 0; const H = bl(1) * (k * 0.62 + 0.38), C = k ** 0.55 * smooth(0, 0.07, t) * smooth(1, 0.42, t / Math.max(H, 0.05)); if (C <= 0.001) return 0;
    const d = clamp(((this.vol(mx / BASE_M, (alt + this.rise) / BASE_M, mz / BASE_M) - 0.5) * ROUGH + BULK - 1 + C) / Math.max(C, 0.08), 0, 1); return clamp((d - 0.5 * EROSION * (1 - d)) * CRISP, 0, 1) * (0.5 + 0.9 * t);
  }
  private vol(x: number, y: number, z: number) {
    const n = BASE_N, w = n - 1, u = x * n - 0.5, v = y * n - 0.5, q = z * n - 0.5, i = Math.floor(u), j = Math.floor(v), k = Math.floor(q), a = u - i, b = v - j, c = q - k, d = this.d.base, g = (X: number, Y: number, Z: number) => d[(((Z & w) * n) + (Y & w)) * n + (X & w)];
    const e = (Z: number) => (g(i, j, Z) * (1 - a) + g(i + 1, j, Z) * a) * (1 - b) + (g(i, j + 1, Z) * (1 - a) + g(i + 1, j + 1, Z) * a) * b; return (e(k) * (1 - c) + e(k + 1) * c) / 255;
  }
  /** Cloud density 0..1 at an absolute position. */
  at(p: V3) { return this.cpu(p[0] + this.drift[0], p[1], p[2] + this.drift[1]); }
  /** Share of direct light that reaches an absolute position. */
  sunAt(p: V3) {
    const L = this.e.light.dir.value as THREE.Vector3, n = this.now; if (L.y < 0.01 || p[1] > n.top) return 1; const y0 = Math.max(p[1], n.base), ly = Math.max(L.y, 0.05), S = 10, dh = (n.top - y0) / S; let tau = 0;
    for (let i = 0; i < S; i++) { const s = (y0 - p[1] + (i + 0.5) * dh) / ly; tau += this.cpu(p[0] + this.drift[0] + L.x * s, p[1] + L.y * s, p[2] + this.drift[1] + L.z * s); } return Math.exp((-tau * dh * 0.042 * n.density * 0.45) / Math.max(L.y, 0.12)) * 0.94 + 0.06;
  }
}
function volume(d: Uint8Array, n: number) { const t = new THREE.Data3DTexture(d as never, n, n, n); t.format = THREE.RedFormat; t.type = THREE.UnsignedByteType; t.minFilter = t.magFilter = THREE.LinearFilter; t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping; t.unpackAlignment = 1; t.needsUpdate = true; return t; }
function halton(i: number, b: number) { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; }
