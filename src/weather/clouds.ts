/**
 * Volumetric clouds. A small buffer is ray-marched every frame, jittered, and accumulated over time at higher
 * resolution. It stores the light scattered towards the eye, the transmittance and where along the ray the cloud
 * begins, has its centre and ends. Every surface then applies the part of the cloud that lies in front of it, so
 * edges stay as sharp as the geometry and no depth buffer has to be read back.
 */
import * as THREE from 'three/webgpu';
import { DEG, clamp, sat, smooth, hyp } from '../core/math';
import type { V3 } from '../core/math';
import type { RenderEngine } from '../render/engine';
import { TOWN_COLOR, townLux } from '../render/atmosphere/towns';
import { Pass, dataTexture, makeTarget, recheckTextures } from '../render/gpu';
import {
  Break,
  Fn,
  If,
  Loop,
  abs,
  clamp as clampN,
  dot,
  exp,
  float,
  floor,
  fract,
  int,
  length,
  log,
  max,
  min,
  mix,
  normalize,
  pow,
  round,
  saturate,
  screenCoordinate,
  select,
  smoothstep,
  sqrt,
  step,
  texture,
  texture3D,
  twoOutputs,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from '../render/tsl';
import type { N } from '../render/tsl';
import type { WorkerPool } from '../world/pool';
import {
  BASE_M,
  BASE_N,
  DETAIL_M,
  DETAIL_N,
  MAP_M,
  MAP_N,
  REACH_N,
  SPAN,
  coverLevels,
  equalise,
  levelFor,
  reachMap,
} from './cloudnoise';
import type { Sky } from './environment';

/** Metres covered by the fine shadow map, a whole fraction of the coarse one, which holds the whole cloud map. */
const NEAR_M = MAP_M / 8;
const EARTH = 6.371e6,
  SHADOW = 2048,
  TILES = 8,
  CIRRUS = 12800,
  PANELS = 3;
/**
 * Crossing clear air: normal steps are a share of the distance (finer close to the camera), long strides cover the distance
 * that is certainly free of cloud, and once at a cloud the ray walks in with short steps. The distance that the shape itself
 * gives is only trusted up to NEAR: beside small clouds it can be far too long, and rays would jump over them at some heights
 * and cut them into slabs. Compared with even steps of 8 m the mean error of the transmittance is about 1 percent, from
 * below, above and inside the layer. OVERHANG is how far a cloud can bulge out over its rim.
 */
const SHORT = 0.24,
  STRIDE = 0.9,
  NEAR = 350,
  FARTHEST = 2500,
  OVERHANG = 150;
/** Shape of the clouds: growth and lumps as a share of the cloud's height; billows, finest billows and soft edge in metres. */
const GROW = 0.2,
  LUMP = 0.36,
  BILLOW = 110,
  FINEST = 70,
  EDGE = 16,
  BASE = 2.4;
/** Height for a given half width, least height in metres; share of the height at which the cloud is widest and how far it draws in below. */
const RISE = 0.95,
  LOW = 70,
  WAIST = 0.16,
  TUCK = 0.7,
  FINER = 3,
  SMALL = 0.62;
/** Share of the billows that is left at the flat underside. */
const FLAT = 0.12;
/** Weight of a distance where there is no cloud at all. */
const THIN = 0.002;
/** Depth over which a surface sinks into a cloud, as a share of its distance. */
const BLUR = 0.012;
/** Texture value from a cubic spline over four linear samples: what it bends has no kinks. `n` is the size of the mip level used. */
const soft = (t: THREE.Texture, p: N, n: number, lod: N): N => {
  const q = p.mul(n).sub(0.5).toVar(),
    i = floor(q).toVar(),
    f = fract(q).toVar(),
    g = f.oneMinus(),
    a = g.mul(g).mul(g).div(6),
    b = f
      .mul(f)
      .mul(f.mul(0.5).sub(1))
      .add(2 / 3)
      .toVar(),
    d = f.mul(f).mul(f).div(6).toVar(),
    w = a.add(b).toVar(),
    lo = i.add(b.div(w)).sub(0.5).div(n).toVar(),
    hi = i.add(d.div(w.oneMinus())).add(1.5).div(n).toVar();
  const s = (x: N, y: N) => texture(t, vec2(x, y)).level(lod);
  return mix(mix(s(hi.x, hi.y), s(lo.x, hi.y), w.x), mix(s(hi.x, lo.y), s(lo.x, lo.y), w.x), w.y);
};
export interface CloudData {
  map: Uint8Array;
  base: Uint8Array;
  detail: Uint8Array;
}

export class Clouds {
  private readonly cover = uniform(0.3);
  private readonly level = uniform(0.5);
  private readonly levels: Float32Array;
  private readonly base = uniform(1200);
  private readonly top = uniform(2700);
  private readonly sigma = uniform(0.045);
  private readonly cirrus = uniform(0.3);
  private readonly off = uniform(new THREE.Vector2());
  private readonly lift = uniform(0);
  private readonly drift: [number, number] = [0, 0];
  private rise = 0;
  private readonly steps = uniform(64, 'int');
  private readonly stepMin = uniform(46);
  private readonly stepK = uniform(0.012);
  private readonly jit = uniform(new THREE.Vector2());
  private readonly phase = uniform(0);
  private readonly blend = uniform(0.1);
  private readonly pCam = uniform(new THREE.Vector3());
  private readonly pR = uniform(new THREE.Vector3());
  private readonly pU = uniform(new THREE.Vector3());
  private readonly pF = uniform(new THREE.Vector3());
  private readonly pCamAbs: V3 = [0, 0, 0];
  private readonly mapT: THREE.DataTexture;
  private readonly reachT: THREE.DataTexture;
  private readonly baseT: THREE.Data3DTexture;
  private readonly detT: THREE.Data3DTexture;
  private readonly trace = makeTarget(4, 4, { count: 2, name: 'cloudTrace' });
  private readonly hist = [0, 1].map((k) => makeTarget(4, 4, { count: 2, name: 'cloudHist' + k }));
  /** left half: light and transmittance, right half: distances in km. One texture, so surfaces need a single binding. */
  private readonly out = makeTarget(8, 4, { name: 'cloud' });
  private readonly outW = uniform(4);
  /**
   * Light below the clouds in two maps that share one texture. Both start again at their edges: red covers the whole cloud map,
   * green is eight times finer and holds, for each of its points, the copy that is nearest to the camera.
   */
  private readonly shade = makeTarget(SHADOW, SHADOW, {
    type: THREE.UnsignedByteType,
    format: THREE.RGFormat,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    name: 'cloudShade',
  });
  private readonly tile = uniform(new THREE.Vector2());
  /** middle of the fine map, how far out it is up to date, and the width of the half-shadow in metres */
  private readonly nearC = uniform(new THREE.Vector2());
  private readonly nearR = uniform(1);
  private readonly rim = uniform(15);
  /** the middle in metres of the cloud field that never start again, now and when each tile was drawn */
  private readonly mid: [number, number] = [0, 0];
  private readonly drawnAt = new Float64Array(TILES * TILES * 2);
  private tileNo = 0;
  private full = 1;
  private readonly tracePass: Pass;
  private readonly outPass: Pass;
  private readonly packPass: Pass;
  private readonly shadePass: Pass;
  private frame = 0;
  private reset = 3;
  private quality = 1;
  private readonly now = { cover: 0.3, level: 0.5, base: 1200, top: 2700, density: 1, land: 0 };
  /** 0 switches cloud shadows off */
  readonly shadowK = uniform(1);

  static async load(pool: WorkerPool): Promise<CloudData> {
    const q = (part: string, z0 = 0, z1 = 0) =>
        pool.request<{ d: Uint8Array & Uint16Array }>({ kind: 'cloud', part, z0, z1 } as never, 1.5e9).then((r) => r.d),
      S = BASE_N / 4;
    const [map, detail, ...b] = await Promise.all([
      q('map'),
      q('detail'),
      ...[0, 1, 2, 3].map((k) => q('base', k * S, k * S + S)),
    ]);
    const all = new Uint16Array(BASE_N ** 3);
    b.forEach((s, k) => all.set(s, k * S * BASE_N * BASE_N));
    return { map, detail, base: equalise(all) };
  }
  constructor(
    private readonly e: RenderEngine,
    private readonly d: CloudData,
  ) {
    this.levels = coverLevels(d.map);
    this.mapT = dataTexture(d.map, MAP_N, MAP_N, THREE.RGBAFormat, THREE.UnsignedByteType, { repeat: true });
    this.reachT = dataTexture(reachMap(d.map), REACH_N, REACH_N, THREE.RGBAFormat, THREE.UnsignedByteType, {
      repeat: true,
      filter: THREE.NearestFilter,
    });
    this.baseT = volume(d.base, BASE_N);
    this.detT = volume(d.detail, DETAIL_N);
    this.tracePass = new Pass(this.traceNode(), 'cloud-trace', this.trace);
    this.outPass = new Pass(this.resolveNode(), 'cloud-resolve', this.hist[0]);
    this.shadePass = new Pass(this.shadeNode(), 'cloud-shade', this.shade);
    this.packPass = new Pass(
      Fn(() => {
        const x = uv().x.mul(PANELS),
          u = vec2(fract(x), uv().y).toVar(),
          mi = e.mirror,
          live = step(0.001, mi.on);
        const c = this.packA.sample(u).level(0).toVar(),
          z = this.packB.sample(u).level(0).toVar();
        return select(
          x.lessThan(1),
          c,
          select(
            x.lessThan(2),
            vec4(z.rgb.div(z.w).mul(c.a.oneMinus().add(THIN)), mi.distance(u).mul(live)),
            mi.colour(u).mul(live),
          ),
        );
      })(),
      'cloud-pack',
      this.out,
    );
    e.mirror.read = (suv, k) => this.read(suv, k);
    e.atm.clouds = (c, dist, suv) => this.apply(c, dist, suv);
    e.atm.cloudSky = (c, dir, suv) => {
      const k = this.read(suv, 0).toVar();
      return this.thin(dir, c).mul(k.a).add(k.rgb);
    };
    e.light.envClouds = (dir, c) => this.reflected(dir, c);
    e.light.occluders.push((p) => this.shadow(p));
    e.prePasses.push((r) => this.render(r));
  }

  // ---------------------------------------------------------------- shape: positions are map coordinates (metres), heights above sea level
  /** x: metres inside the rim of the cloud, y: height its top can reach above the base. */
  private column(m: N): N {
    const w = texture(this.mapT, m.div(MAP_M)).level(0).toVar(),
      s = w.w.mul(w.w).mul(SPAN).toVar();
    return vec2(
      w.x.add(w.y.div(255)).sub(this.level).mul(s),
      min(
        max(w.z.sub(this.level).mul(s).mul(RISE), 0).add(LOW),
        this.top
          .sub(this.base)
          .mul(saturate(w.z.mul(1.5).sub(0.35)).mul(0.5).add(0.5))
          .div(1 + GROW),
      ),
    );
  }
  /** Metres around a place that are certainly free of cloud, 0 if there could be some within 512 m. */
  private clearAir(m: N): N {
    return dot(step(texture(this.reachT, m.div(MAP_M)).level(0), vec4(this.level)), vec4(512, 512, 1024, 2048)).sub(
      OVERHANG,
    );
  }
  /** Metres below the surface of the cloud, how deep in a crease between billows (0..1), and metres per unit of depth across the surface. `near` brings in the finest billows. */
  private depth(m: N, alt: N, col: N, fine: boolean, near?: N): { d: N; k: N; g: N } {
    const z = alt.sub(this.base).toVar(),
      H = col.y,
      w = vec3(m.x, alt.add(this.lift), m.y).toVar(),
      u = float(1).sub(clampN(col.x.div(H.mul(0.8)), -1, 1)),
      y = z.div(H).sub(WAIST).toVar(),
      v = select(y.greaterThan(0), y.div(1 - WAIST), y.mul(-TUCK / WAIST));
    // a dome on a flat base, less the hollows of the shape noise
    // (small clouds take theirs from a finer copy, else they would be smooth pillows)
    const big = smoothstep(350, 900, H).toVar(),
      lump = float(0).toVar();
    If(big.greaterThan(0), () => {
      lump.addAssign(texture3D(this.baseT, w.div(BASE_M)).level(0).r.oneMinus().mul(big).mul(LUMP));
    });
    If(big.lessThan(1), () => {
      lump.addAssign(
        texture3D(this.baseT, w.yzx.div(BASE_M / FINER))
          .level(0)
          .r.oneMinus()
          .mul(big.oneMinus())
          .mul(SMALL),
      );
    });
    const dome = float(1 + GROW)
        .sub(sqrt(u.mul(u).add(v.mul(v))))
        .mul(0.85)
        .sub(lump)
        .mul(H)
        .toVar(),
      d = min(dome, z.mul(BASE)).toVar(),
      k = float(0.33).toVar(),
      soft = saturate(z.div(min(H.mul(0.35), 240)))
        .mul(1 - FLAT)
        .add(FLAT)
        .toVar(),
      full = min(H.mul(0.3), BILLOW).toVar(),
      size = full.mul(soft).toVar();
    // fine noise hollows out the underside in wisps; everywhere else it bulges out in round billows with sharp creases
    if (fine) {
      const q = vec3(dot(w, vec3(1, 2, 2)), dot(w, vec3(2, 1, -2)), dot(w, vec3(2, -2, 1)))
          .div(DETAIL_M)
          .toVar(),
        e = texture3D(this.detT, q).level(0).r.toVar();
      if (near)
        If(near.greaterThan(0.01), () => {
          e.addAssign(
            texture3D(this.detT, q.mul(4).add(0.37))
              .level(0)
              .r.sub(0.5)
              .mul(near)
              .mul(min(float(FINEST).div(full), 0.9)),
          );
        });
      k.assign(mix(e, e.oneMinus(), saturate(z.div(min(H.mul(0.3), 180)))));
      k.assign(k.mul(max(k, 0)));
    }
    return {
      d: d.sub(k.mul(size)),
      k: min(k, 1).mul(soft),
      g: select(z.mul(BASE).lessThan(dome), float(1 / BASE), float(1)),
    };
  }
  /** Density 0..1.4 at a depth. `edge` is the distance in metres over which cloud thickens at its surface. */
  private dense(d: N, alt: N, edge: N | number): N {
    return saturate(d.div(edge)).mul(
      saturate(alt.sub(this.base).div(this.top.sub(this.base)))
        .mul(0.9)
        .add(0.5),
    );
  }

  /** Integrate along a ray from the camera. Everything returned is a shader variable. */
  private march(dir: N, jitter: N, steps: N | number, lightSteps: number, fine: boolean) {
    // weights of the steps towards the light in the slope of the surface: scattering blurs small bumps, so wide ones count as well
    const lean = lightSteps > 3 ? [0.4, 0.1, 0.3, 0.2] : [0.4, 0.6],
      { light, atm } = this.e,
      F = light.frame,
      alt0 = F.camAlt,
      b = dir.y,
      a = max(
        b
          .mul(b)
          .oneMinus()
          .div(2 * EARTH),
        1e-12,
      ).toVar();
    const roots = (H: N) => {
      const c = alt0.sub(H),
        d = b.mul(b).sub(a.mul(c).mul(4)).toVar(),
        q = b
          .add(select(b.lessThan(0), float(-1), float(1)).mul(sqrt(max(d, 0))))
          .mul(-0.5)
          .toVar(),
        r1 = q.div(a).toVar(),
        r2 = c.div(select(abs(q).lessThan(1e-9), float(1e-9), q)).toVar();
      return { ok: d.greaterThan(0), lo: min(r1, r2), hi: max(r1, r2) };
    };
    const B = roots(this.base),
      K = roots(this.top),
      G = roots(float(0)),
      below = alt0.lessThan(this.base),
      above = alt0.greaterThan(this.top),
      down = b.lessThan(0);
    const t0 = select(below, B.hi, select(above, K.lo, float(0))).toVar(),
      t1 = min(select(below, K.hi, select(down.and(B.ok), B.lo, K.hi)), t0.add(150000)).toVar();
    const hits = select(
      below,
      select(G.ok.and(down), float(0), float(1)),
      select(above, select(down.and(K.ok), float(1), float(0)), float(1)),
    )
      .mul(select(t0.lessThan(260000), float(1), float(0)))
      .toVar();
    const T = float(1).toVar(),
      L = vec3(0).toVar(),
      wsum = float(0).toVar(),
      tsum = float(0).toVar(),
      first = float(-1).toVar(),
      last = float(0).toVar();
    const sun = light.dir,
      cs = dot(dir, sun).toVar(),
      hg = (g: number, c: N) =>
        float((1 - g * g) / (4 * Math.PI)).div(pow(max(float(1 + g * g).sub(c.mul(2 * g)), 1e-3), 1.5));
    const P0 = hg(0.82, cs).mul(0.5).add(hg(0.4, cs).mul(0.28)).add(hg(-0.25, cs).mul(0.22)).toVar(),
      P1 = hg(0.42, cs).mul(0.14).add(hg(-0.1, cs).mul(0.06)).toVar(),
      high = smoothstep(0.04, 1.2, sun.y).toVar();
    const skyT = light
        .skyDiffuse(vec3(0, 1, 0))
        .mul(light.cloudK)
        .toVar(),
      skyB = light.skyDiffuse(vec3(0, -1, 0)).toVar(),
      size = (t: N) => max(min(this.stepMin, t.mul(0.12).add(9)), t.mul(this.stepK)),
      town = vec3(...TOWN_COLOR)
        .mul(atm.town)
        .div(Math.PI)
        .toVar();
    If(hits.greaterThan(0.5), () => {
      // Clear air is crossed in strides. On meeting cloud the ray returns to its last clear point and walks in with short steps:
      // edges are then found to a fraction of a stride, and small clouds are neither missed nor sliced into layers.
      const t = t0.add(size(t0).mul(jitter)).toVar(),
        clear = float(-1).toVar(),
        walk = float(0).toVar(),
        hold = float(-1).toVar();
      Loop({ start: int(0), end: typeof steps === 'number' ? int(steps) : steps, type: 'int', condition: '<' }, () => {
        If(t.greaterThan(t1).or(T.lessThan(0.012)), () => {
          Break();
        });
        const S0 = size(t).toVar(),
          ds = S0.mul(select(walk.greaterThan(0), float(SHORT), float(1))).toVar(),
          h = dir.xz.mul(t).toVar(),
          alt = alt0.add(b.mul(t)).add(a.mul(t).mul(t)).toVar(),
          m = F.camPos.xz.add(h).add(this.off).toVar(),
          col = this.column(m).toVar(),
          d = float(0).toVar(),
          under = col.x.toVar(),
          crease = float(0).toVar(),
          slope = float(1).toVar();
        If(col.x.greaterThan(col.y.mul(-0.8 * GROW)), () => {
          const g = this.depth(m, alt, col, fine, fine ? smoothstep(9000, 3500, t) : undefined);
          under.assign(g.d);
          crease.assign(g.k);
          slope.assign(g.g);
          d.assign(this.dense(under, alt, max(t.mul(0.005), EDGE)));
        });
        If(d.lessThan(0.004), () => {
          If(walk.lessThanEqual(0).and(t.greaterThanEqual(hold)), () => {
            ds.assign(
              max(ds, fine ? max(this.clearAir(m), min(under.mul(-STRIDE), NEAR)) : min(under.mul(-STRIDE), FARTHEST)),
            );
          });
          clear.assign(select(walk.greaterThan(0), float(-1), t));
          walk.subAssign(1);
          t.addAssign(ds);
        })
          .ElseIf(clear.greaterThan(0), () => {
            // a long stride ended in cloud: come up to it with normal ones first
            const s = size(clear).toVar();
            If(t.sub(clear).greaterThan(s.mul(1.5)), () => {
              hold.assign(t);
              t.assign(clear.add(s));
            }).Else(() => {
              t.assign(clear.add(s.mul(SHORT)));
              clear.assign(-1);
              walk.assign(6);
            });
          })
          .Else(() => {
            walk.assign(5);
            // optical depth towards the light, in steps that grow with distance
            const tau = float(0).toVar(),
              q = vec3(m.x, alt, m.y).toVar(),
              face = float(0).toVar();
            for (let i = 0, l = fine ? 22 : 90, far = 0; i < lightSteps; i++, l *= 1.85) {
              q.addAssign(sun.mul(l));
              far += l;
              const c = this.column(q.xz).toVar(),
                g = this.depth(q.xz, q.y, c, fine && i < 3).d.toVar();
              tau.addAssign(this.dense(g, q.y, EDGE * 2).mul(l));
              // how fast the surface comes nearer on the way to the light: the cosine of its angle
              if (lean[i]) face.addAssign(clampN(under.sub(g).mul(slope).div(far), -1, 1.2).mul(lean[i]));
              // the cloud goes on behind the last step: sideways to its rim or up to its top, whichever comes first
              if (i === lightSteps - 1)
                tau.addAssign(
                  min(
                    max(c.x, 0).div(max(length(sun.xz), 0.15)),
                    max(c.y.sub(q.y.sub(this.base)), 0).div(max(sun.y, 0.05)),
                  )
                    .mul(step(0, g))
                    .mul(0.8),
                );
            }
            tau.mulAssign(this.sigma);
            const mu = sun.y.add(dot(h, sun.xz).div(EARTH)),
              E = light.E.mul(atm.lightT(max(alt, 0).div(1000), mu)).mul(atm.under(alt.div(1000), mu)),
              rel = alt.sub(this.base).div(this.top.sub(this.base)),
              thick = col.y.mul(this.sigma),
              lit = saturate(face.add(0.105)).toVar(),
              // Light scattered once, light scattered a few times, and light that has lost its direction: with a low sun it leaks out on all sides
              // on its way through the cloud, from a high one it comes down through the whole of it. There is more of it inside than at the surface.
              S = E.mul(
                P0.mul(exp(tau.negate()))
                  .add(P1.mul(exp(tau.mul(-0.27))))
                  .add(
                    mix(exp(tau.div(col.y).mul(-33)), float(1).div(tau.mul(0.045).add(1)), high).mul(
                      lit
                        .mul(lit.mul(0.16).add(0.11))
                        .mul(thick.div(thick.add(57)))
                        .add(min(under, 300).mul(0.00048))
                        .add(0.0096),
                    ),
                  ),
              ).toVar();
            // light from sky and country together: nothing is lost in a cloud, so the two shares add up to one
            S.addAssign(
              mix(
                skyT,
                skyB,
                pow(saturate(alt.sub(this.base).div(col.y)).oneMinus(), 1.6)
                  .mul(0.68)
                  .add(0.145),
              ).mul(crease.mul(-0.25).add(1.08)),
            );
            // light that has filtered through a closed deck: its underside then is as bright as the light it gives to the ground, darker where it is thick
            S.addAssign(
              skyT
                .mul(atm.under(alt.div(1000), float(1)).oneMinus())
                .mul(
                  mix(
                    float(1.12),
                    float(0.42),
                    saturate(col.y.sub(alt.sub(this.base)).div(1400)).mul(
                      saturate(col.x.div(col.y.mul(0.8)))
                        .mul(0.8)
                        .add(0.2),
                    ),
                  ),
                )
                .mul(crease.mul(-0.3).add(1)),
            );
            S.addAssign(
              town
                .mul(townLux(F.camPos.xz.add(h).div(1000).add(F.originKm)))
                .mul(exp(max(rel, 0).mul(-2.6)).mul(0.22).add(0.02)),
            );
            const st = exp(d.mul(this.sigma).mul(ds).negate()).toVar(),
              w = T.mul(st.oneMinus()).toVar();
            L.addAssign(S.mul(w));
            wsum.addAssign(w);
            tsum.addAssign(w.mul(t));
            If(first.lessThan(0), () => {
              first.assign(t.sub(ds.mul(0.5)));
            });
            T.mulAssign(st);
            t.addAssign(ds);
            last.assign(t);
          });
      });
    });
    const has = wsum.greaterThan(1e-4),
      Tc = saturate(T.sub(0.012).div(1 - 0.012)).toVar(),
      far = select(hits.greaterThan(0.5), t0, float(6e4));
    return {
      L,
      T: Tc,
      d0: select(has, max(first, 0), far).toVar(),
      dm: select(has, tsum.div(max(wsum, 1e-4)), far.add(500)).toVar(),
      d1: select(has, max(last, first), far.add(1500)).toVar(),
      hits,
    };
  }

  private traceNode(): N {
    const { atm } = this.e;
    return twoOutputs(() => {
      const s = uv().add(this.jit).toVar(),
        dir = normalize(atm.viewRay(vec2(s.x.mul(2).sub(1), s.y.mul(-2).add(1)))).toVar(),
        ig = fract(
          fract(dot(floor(screenCoordinate.xy), vec2(0.06711056, 0.00583715)))
            .mul(52.9829189)
            .add(this.phase),
        );
      const c = this.march(dir, ig, this.steps, 5, true),
        ap = atm.aerialAt(c.dm, s),
        C = c.L.mul(ap.T).add(ap.L.mul(c.T.oneMinus())).toVar(),
        T = c.T.toVar(),
        z = vec3(c.d0, c.dm, c.d1).div(1000).toVar();
      // seen from above, high thin cloud lies in front of everything else
      If(this.e.frame.camAlt.greaterThan(CIRRUS).and(dir.y.lessThan(0)), () => {
        const k = this.sheet(dir).toVar(),
          a2 = atm.aerialAt(k.w, s),
          t2 = k.z.oneMinus().toVar();
        C.assign(C.mul(t2).add(this.sheetLight(dir).mul(k.z).mul(a2.T)).add(a2.L.mul(k.z)));
        T.mulAssign(t2);
        z.x.assign(mix(z.x, k.w.div(1000), select(k.z.greaterThan(0.01), float(1), float(0))));
      });
      // distances are weighted with opacity, else the edge of a cloud would get a distance between the cloud and the empty air beside it
      const w = T.oneMinus().add(THIN);
      return [vec4(min(C, vec3(3000)), T), vec4(z.mul(w), w)];
    });
  }
  /** Accumulate over time: follow each cloud to where it was in the last frame and keep its history if it still fits. */
  private resolveNode(): N {
    const { atm } = this.e,
      F = this.e.frame,
      a = texture(this.trace.textures[0]),
      b = texture(this.trace.textures[1]),
      ha = this.histA,
      hb = this.histB,
      px = (this.px = uniform(new THREE.Vector2()));
    return twoOutputs(() => {
      const q = uv(),
        s = q.sub(this.jit).toVar(),
        c = a.sample(s).level(0).toVar(),
        z = b.sample(s).level(0).toVar(),
        mid = z.y.div(z.w).toVar(),
        m1 = c.toVar(),
        m2 = c.mul(c).toVar();
      for (const [x, y] of [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
        [-1, -1],
        [1, 1],
        [-1, 1],
        [1, -1],
      ]) {
        const v = a
          .sample(s.add(px.mul(vec2(x, y))))
          .level(0)
          .toVar();
        m1.addAssign(v);
        m2.addAssign(v.mul(v));
      }
      m1.divAssign(9);
      m2.divAssign(9);
      const sd = sqrt(max(m2.sub(m1.mul(m1)), 0))
        .mul(1.25)
        .add(m1.mul(0.02))
        .toVar();
      const dir = normalize(atm.viewRay(vec2(q.x.mul(2).sub(1), q.y.mul(-2).add(1)))),
        P = F.camPos
          .add(dir.mul(mid.mul(1000)))
          .sub(this.pCam)
          .toVar(),
        w = dot(P, this.pF).toVar(),
        nx = dot(P, this.pR).div(max(w, 1e-3)).div(dot(this.pR, this.pR)),
        ny = dot(P, this.pU).div(max(w, 1e-3)).div(dot(this.pU, this.pU)),
        h = vec2(nx.mul(0.5).add(0.5), ny.mul(-0.5).add(0.5)).toVar();
      const inside = select(w.greaterThan(0).and(abs(nx).lessThan(1)).and(abs(ny).lessThan(1)), float(1), float(0)),
        near = smoothstep(1.6, 0.15, mid),
        k = mix(float(1), max(this.blend, near.mul(0.45)), inside).toVar();
      const old = clampN(ha.sample(h).level(0), m1.sub(sd), m1.add(sd));
      return [mix(old, mix(c, m1, 0.35), k), mix(hb.sample(h).level(0), z, max(k, 0.3))];
    });
  }
  private px!: N;
  private readonly histA = texture(this.hist[0].textures[0]);
  private readonly histB = texture(this.hist[0].textures[1]);
  private readonly packA = texture(this.hist[1].textures[0]);
  private readonly packB = texture(this.hist[1].textures[1]);

  // ---------------------------------------------------------------- what surfaces and sky ask for
  // a little inside of the outermost texel centres: rounding there would mix in the next panel, whose numbers are of another kind
  private read(suv: N, half: number): N {
    const e = float(0.53).div(this.outW);
    return texture(this.out.texture, vec2(clampN(suv.x, e, e.oneMinus()).add(half).div(PANELS), suv.y)).level(0);
  }
  /** Put the cloud between the camera and a point at `dist` metres over a colour. */
  private apply(c: N, dist: N, suv: N): N {
    const k = this.read(suv, 0).toVar(),
      z = this.read(suv, 1).rgb.div(k.a.oneMinus().add(THIN)).toVar(),
      d = dist.div(1000).toVar();
    // neighbouring pixels meet the billows of a distant cloud at depths that far apart: a slope then sinks into it over that range, not along a line
    const sink = z.x.mul(BLUR).add(0.004).toVar(),
      mid = max(z.y, z.x.add(sink)).toVar(),
      last = max(z.z, mid.add(sink)).toVar();
    // at the centre of the light it sends, a cloud still lets through 40 percent if it is opaque and all of it if it is a breath
    const half = log(k.a.mul(0.6).add(0.4)).toVar(),
      end = log(max(k.a, 0.012)),
      f = select(
        d.lessThan(mid),
        saturate(d.sub(z.x).div(mid.sub(z.x))).mul(half),
        mix(half, end, saturate(d.sub(mid).div(last.sub(mid)))),
      ),
      T = select(d.lessThan(last), exp(f), k.a).toVar();
    return c.mul(T).add(k.rgb.mul(min(T.oneMinus().div(max(k.a.oneMinus(), 1e-4)), 1)));
  }
  /** Share of light from a point that gets through the clouds. */
  through(dist: N, suv: N): N {
    return this.apply(vec3(1), dist, suv).r.min(1);
  }
  /** Cirrus: x y map position, z opacity, w distance. */
  private readonly sheet = Fn(([dir]: [N]) => {
    const F = this.e.frame,
      b = dir.y,
      a = max(
        b
          .mul(b)
          .oneMinus()
          .div(2 * EARTH),
        1e-12,
      ),
      c = F.camAlt.sub(CIRRUS),
      d = max(b.mul(b).sub(a.mul(c).mul(4)), 0),
      q = b.add(select(b.lessThan(0), float(-1), float(1)).mul(sqrt(d))).mul(-0.5),
      r1 = q.div(a),
      r2 = c.div(select(abs(q).lessThan(1e-9), float(1e-9), q));
    const t = select(c.lessThan(0), max(r1, r2), min(r1, r2)).toVar(),
      m = F.camPos.xz.add(dir.xz.mul(t)).add(this.off).toVar(),
      lod = t
        .mul(F.pixel)
        .div(max(abs(b), 0.02))
        .toVar();
    // Fibres drawn out along (3, 1) in loose bundles that bend with the regional noise. Every layer repeats a whole number of
    // times over the map, so nothing jumps where the map starts again.
    const nz = this.e.noise,
      L = (repeats: number) =>
        lod
          .mul((256 * Math.sqrt(10) * repeats) / MAP_M)
          .max(1)
          .log2(),
      w1 = soft(nz, m.div(MAP_M), 32, max(L(1 / Math.sqrt(10)), 3))
        .rg.sub(0.5)
        .toVar();
    const r = vec2(m.x.mul(3).add(m.y), m.y.mul(3).sub(m.x))
        .div(MAP_M)
        .add(w1.mul(vec2(0.2, 0.11)))
        .toVar(),
      f1 = soft(nz, r.mul(vec2(1, 4)), 128, max(L(4), 1)).r.toVar(),
      q2 = vec2(r.x, r.y.add(f1.sub(0.5).mul(0.011))).toVar();
    const f2 = texture(nz, q2.mul(vec2(2, 13)).add(0.37)).level(L(13)).g,
      f3 = texture(nz, q2.mul(vec2(3, 32)).add(0.11)).level(L(32)).r,
      f4 = texture(nz, q2.mul(vec2(6, 85)).add(0.63)).level(L(85)).g,
      patch = smoothstep(-0.16, 0.2, w1.x.add(w1.y.mul(0.5)).add(this.cirrus.sub(0.5).mul(0.42)));
    const o = smoothstep(0.42, 0.98, f1.mul(0.38).add(f2.mul(0.22)).add(f3.mul(0.25)).add(f4.mul(0.21)))
      .mul(patch)
      .mul(this.cirrus.mul(1.1).add(0.1))
      .mul(smoothstep(0, 0.08, this.cirrus));
    return vec4(m.x, m.y, saturate(o).mul(smoothstep(330000, 120000, t)), t);
  }) as unknown as (d: N) => N;
  private sheetLight(dir: N): N {
    const { light, atm } = this.e,
      c = dot(dir, light.dir),
      hg = (g: number) =>
        float((1 - g * g) / (4 * Math.PI)).div(pow(max(float(1 + g * g).sub(c.mul(2 * g)), 1e-3), 1.5));
    return light.E.mul(atm.lightT(float(CIRRUS / 1000), light.dir.y))
      .mul(hg(0.72).mul(0.6).add(0.1))
      .add(light.skyDiffuse(vec3(0, 1, 0)).mul(0.6));
  }
  /** Sky colour with cirrus in front of it, for rays that leave the lower atmosphere. */
  private thin(dir: N, c: N): N {
    const k = this.sheet(dir).toVar(),
      up = select(this.e.frame.camAlt.lessThan(CIRRUS), smoothstep(-0.01, 0.03, dir.y), float(0)),
      o = k.z.mul(up).toVar(),
      T = this.e.atm.transmittance(max(this.e.frame.camAlt, 2).div(1000), max(dir.y, 0.004)),
      T2 = this.e.atm.transmittance(float(CIRRUS / 1000), max(dir.y, 0.004));
    return c.mul(o.mul(0.9).oneMinus()).add(
      this.sheetLight(dir)
        .mul(o)
        .mul(T.div(max(T2, vec3(1e-3))).min(1)),
    );
  }
  /** A cheap march for the reflection panorama. */
  private reflected(dir: N, c: N): N {
    const m = this.march(dir, float(0.5), 20, 2, false);
    return this.thin(dir, c)
      .mul(m.T)
      .add(mix(m.L, c.mul(m.T.oneMinus()), smoothstep(8000, 90000, m.dm)));
  }

  /**
   * Light left at a point of the plane at cloud base. The ray walks up to the sun, in strides through clear air and in short steps
   * at a cloud. How deep it dives into the cloud gives the edge of the shadow its half-shadow; `texel` is the least width of it.
   */
  private sunlight(m0: N, texel: number): N {
    const L = this.e.light.dir,
      up = max(L.y, 0.05),
      H = this.top.sub(this.base).toVar(),
      edge = max(this.rim, texel).toVar(),
      short = 40 + 0.4 * texel,
      z = float(0).toVar(),
      tau = float(0).toVar(),
      deep = float(-1e4).toVar();
    Loop({ start: int(0), end: int(44), type: 'int', condition: '<' }, () => {
      If(z.greaterThan(H).or(tau.greaterThan(400)), () => {
        Break();
      });
      const m = m0.add(L.xz.div(up).mul(z)).toVar(),
        alt = this.base.add(z).toVar(),
        c = this.column(m).toVar(),
        d = c.x.toVar(),
        ds = float(short).toVar();
      If(c.x.greaterThan(c.y.mul(-0.8 * GROW).sub(edge)), () => {
        d.assign(this.depth(m, alt, c, false).d);
        tau.addAssign(this.dense(d.add(min(edge, 24).mul(0.25)), alt, EDGE * 2).mul(short));
      });
      deep.assign(max(deep, d));
      If(d.lessThan(edge.negate()), () => {
        ds.assign(max(max(this.clearAir(m), min(d.mul(-STRIDE), NEAR)), short));
      });
      z.addAssign(ds.mul(up));
    });
    const cover = saturate(deep.div(edge).add(0.5));
    return cover.mul(exp(tau.mul(this.sigma).mul(-0.25)).oneMinus()).oneMinus();
  }
  /** One tile of both shadow maps. */
  private shadeNode(): N {
    return Fn(() => {
      const t = this.tile.add(uv()).div(TILES).toVar(),
        q = t.sub(this.nearC.div(NEAR_M)).toVar(),
        far = this.sunlight(t.mul(MAP_M).toVar(), MAP_M / SHADOW).toVar(),
        near = this.sunlight(this.nearC.add(q.sub(round(q)).mul(NEAR_M)).toVar(), NEAR_M / SHADOW);
      return vec4(far, near, 0, 1);
    })();
  }
  /** Sun or moon light reaching a point through the clouds, 0..1. */
  shadow(p: N): N {
    const L = this.e.light.dir,
      map = this.shade.texture,
      m = p.xz
        .add(L.xz.div(max(L.y, 0.05)).mul(max(this.base.sub(p.y), 0)))
        .add(this.off)
        .toVar(),
      s = Fn(() => {
        const a = abs(m.sub(this.nearC)).toVar(),
          k = smoothstep(this.nearR, this.nearR.mul(0.8), max(a.x, a.y)).toVar(),
          o = float(0).toVar();
        If(k.greaterThan(0), () => {
          o.assign(texture(map, m.div(NEAR_M)).level(0).g.mul(k));
        });
        If(k.lessThan(1), () => {
          o.addAssign(soft(map, m.div(MAP_M), SHADOW, float(0)).r.mul(k.oneMinus()));
        });
        return o;
      })(),
      d = p.sub(this.e.frame.camPos),
      under = this.e.atm.under(p.y.div(1000), L.y).toVar();
    const far = smoothstep(60000, 160000, sqrt(dot(d.xz, d.xz))),
      k = mix(
        mix(s, float(1), saturate(p.y.sub(this.base).div(this.top.sub(this.base)))),
        float(1).sub(this.cover.mul(0.45)).mul(under),
        far,
      );
    return mix(float(1), k.mul(0.94).add(under.mul(0.06)), this.shadowK);
  }

  // ---------------------------------------------------------------- per frame
  set(w: Sky, quality: number) {
    const n = this.now;
    n.cover = sat(w.cover);
    n.level = this.level.value = levelFor(this.levels, n.cover);
    n.base = w.base;
    n.top = w.top;
    n.density = w.density;
    n.land = w.land;
    this.cover.value = n.cover;
    this.base.value = w.base;
    this.top.value = w.top;
    this.sigma.value = 0.075 * w.density;
    this.cirrus.value = w.cirrus;
    this.quality = quality;
    this.steps.value = Math.round(64 + 36 * quality);
  }
  /** Move with the wind at cloud height. `from` in degrees. */
  move(dt: number, wind: number, from: number) {
    const v = wind * 1.5 + 2,
      a = from * DEG;
    this.drift[0] += Math.sin(a) * v * dt;
    this.drift[1] -= Math.cos(a) * v * dt;
    this.rise = (this.rise + dt * 0.4) % BASE_M;
  }
  /**
   * Shift the cloud field for the start of a flight. The view along `ahead` (metres east and south) then shows as much cloud as the
   * weather promises, the start itself is outside of it, and where `lit` is set (and the deck is not closed) the sun reaches the place, its surroundings and the way ahead.
   * Without `ahead` only the sun counts (the menu, whose sky has to match the title picture).
   */
  part(p: V3, ahead: readonly [number, number] = [0, 0], lit = true) {
    const L = this.e.sun.y > 0 ? this.e.sun : this.e.moon,
      n = this.now,
      ly = Math.max(L.y, 0.03),
      N = 48,
      l = Math.hypot(...ahead) || 1,
      sx = (-ahead[1] / l) * 450,
      sz = (ahead[0] / l) * 450;
    // where light is wanted, the start itself first
    const spots = [
      [0, 0, 3],
      [ahead[0] * 0.3, ahead[1] * 0.3, 2],
      [ahead[0] * 0.65, ahead[1] * 0.65, 1],
      [ahead[0], ahead[1], 1],
      [sx, sz, 1],
      [-sx, -sz, 1],
      [ahead[0] * 0.4 + sx, ahead[1] * 0.4 + sz, 0.5],
      [ahead[0] * 0.4 - sx, ahead[1] * 0.4 - sz, 0.5],
    ];
    const shade = (limit: number) => {
      let sum = 0;
      for (const [x, z, k] of spots) {
        let q = 0;
        for (let i = 0; i < N && q < 3; i++) {
          const s = (n.base + ((i + 0.5) / N) * (n.top - n.base) - p[1]) / ly;
          q += this.cpu(p[0] + this.drift[0] + x + L.x * s, p[1] + L.y * s, p[2] + this.drift[1] + z + L.z * s);
        }
        sum += Math.min(q, 3) * k;
        if (sum >= limit) break;
      }
      return sum;
    };
    const fan: number[] = [],
      hd = Math.atan2(ahead[0], -ahead[1]);
    for (let r = 2500; r < 32000; r *= 1.45)
      for (let a = -0.75; a < 0.8; a += 0.3) fan.push(Math.sin(hd + a) * r, -Math.cos(hd + a) * r);
    // what is missing or too much in the view, and cloud around the start and just ahead of it
    const view = () => {
      let c = 0;
      for (let i = 0; i < fan.length; i += 2)
        if (this.covered(p[0] + this.drift[0] + fan[i], p[2] + this.drift[1] + fan[i + 1])) c++;
      const o = (2 * c) / fan.length - n.cover;
      return n.cover > 0.02 ? (3 * Math.max(0, Math.abs(o) - 0.12 * n.cover)) / n.cover : 0;
    };
    const inside = () => {
      let q = 0;
      for (let k = 0; k < 9; k++) {
        const s = (k / 8) * 2600;
        q += this.cpu(p[0] + this.drift[0] + (ahead[0] / l) * s, p[1], p[2] + this.drift[1] + (ahead[1] / l) * s);
      }
      return Math.min(q, 3);
    };
    const sun = lit ? smooth(0.85, 0.6, n.cover) : 0; // nobody expects the sun under a closed deck
    let best = 1e9,
      bx = 0,
      bz = 0;
    for (let i = 0; i < 700 && best > 0.02; i++) {
      const a = i * 2.39996,
        r = 700 * Math.sqrt(i);
      this.drift[0] = Math.cos(a) * r;
      this.drift[1] = Math.sin(a) * r;
      let q = 0;
      if (ahead[0] || ahead[1]) {
        q = view();
        if (q < best) q += inside();
      }
      if (sun > 0 && q < best) q += shade((best - q) / sun) * sun;
      if (q < best) {
        best = q;
        bx = this.drift[0];
        bz = this.drift[1];
      }
    }
    this.drift[0] = bx;
    this.drift[1] = bz;
    this.cut();
  }
  /** Redraw everything at once after a cut, a change of hour or of weather. */
  cut() {
    this.reset = 3;
    this.full = 1;
  }
  /** Lay the fine shadow map around the place where the sun's rays to the ground below the camera pass the cloud base. */
  private aim() {
    const { e, now: n, mid } = this,
      L = e.light.dir.value,
      up = Math.max(L.y, 0.05),
      rise = Math.max(0, n.base - n.land) / up,
      x = e.camAbs[0] + this.drift[0] + L.x * rise,
      z = e.camAbs[2] + this.drift[1] + L.z * rise,
      o = this.off.value;
    // after a jump everything is drawn at once
    if (Math.max(Math.abs(x - mid[0]), Math.abs(z - mid[1])) > 1500) this.full = 1;
    mid[0] = x;
    mid[1] = z;
    this.nearC.value.set(x - e.origin[0] - this.drift[0] + o.x, z - e.origin[2] - this.drift[1] + o.y);
    this.rim.value = clamp(0.0093 * rise, 8, 90);
  }
  /** Keep both shadow maps up to date: one tile per frame, all of them after a cut. */
  private shadows(r: THREE.WebGPURenderer) {
    const { e } = this;
    this.aim();
    const vp = this.shade.viewport,
      sc = this.shade.scissor,
      S = SHADOW / TILES;
    this.shade.scissorTest = true;
    for (let k = this.full > 0 ? TILES * TILES : 1; k > 0; k--) {
      const n = this.tileNo++ % (TILES * TILES),
        x = n % TILES,
        y = (n / TILES) | 0;
      vp.set(x * S, y * S, S, S);
      sc.copy(vp);
      this.tile.value.set(x, y);
      this.drawnAt[2 * n] = this.mid[0];
      this.drawnAt[2 * n + 1] = this.mid[1];
      this.shadePass.render(r, this.shade, true);
      if (k > 1) e.send();
    }
    // the oldest tile decides how far out the fine map holds the copy that is looked up
    let lag = 0;
    for (let i = 0; i < this.drawnAt.length; i++) lag = Math.max(lag, Math.abs(this.drawnAt[i] - this.mid[i & 1]));
    this.nearR.value = Math.max(1, NEAR_M / 2 - 60 - lag);
    if (this.full > 0) this.full--;
  }
  private render(r: THREE.WebGPURenderer) {
    const e = this.e,
      o = e.origin,
      w = (v: number) => ((v % MAP_M) + MAP_M) % MAP_M,
      div = this.quality > 0.8 ? 3 : 4,
      tw = Math.max(32, Math.ceil(e.width / div)),
      th = Math.max(16, Math.ceil(e.height / div)),
      ow = Math.max(32, e.width >> 1),
      oh = Math.max(16, e.height >> 1);
    this.off.value.set(w(o[0] + this.drift[0]), w(o[2] + this.drift[1]));
    this.lift.value = this.rise;
    if (this.trace.width !== tw || this.trace.height !== th || this.outW.value !== ow || this.out.height !== oh) {
      e.send();
      this.trace.setSize(tw, th);
      this.out.setSize(ow * PANELS, oh);
      this.outW.value = ow;
      for (const h of this.hist) h.setSize(ow, oh);
      this.px.value.set(1 / tw, 1 / th);
      this.reset = Math.max(this.reset, 2);
      recheckTextures();
    }
    this.shadows(r);
    const f = this.frame++,
      hx = halton((f % 8) + 1, 2) - 0.5,
      hy = halton((f % 8) + 1, 3) - 0.5;
    this.jit.value.set(hx / tw, hy / th);
    this.phase.value = (f * 0.61803399) % 1;
    this.blend.value = this.reset > 0 ? 1 : 0.11;
    if (this.reset > 0) this.reset--;
    this.pCam.value.set(this.pCamAbs[0] - o[0], this.pCamAbs[1], this.pCamAbs[2] - o[2]);
    const cur = this.hist[f & 1],
      old = this.hist[1 - (f & 1)];
    this.histA.value = old.textures[0];
    this.histB.value = old.textures[1];
    this.packA.value = cur.textures[0];
    this.packB.value = cur.textures[1];
    this.tracePass.render(r);
    this.outPass.render(r, cur);
    this.packPass.render(r);
    const m = e.camera.matrixWorld.elements,
      ty = Math.tan((e.camera.fov * Math.PI) / 360) / e.camera.zoom,
      tx = ty * e.camera.aspect;
    this.pR.value.set(m[0], m[1], m[2]).multiplyScalar(tx);
    this.pU.value.set(m[4], m[5], m[6]).multiplyScalar(ty);
    this.pF.value.set(-m[8], -m[9], -m[10]);
    this.pCamAbs[0] = e.camAbs[0];
    this.pCamAbs[1] = e.camAbs[1];
    this.pCamAbs[2] = e.camAbs[2];
  }

  // ---------------------------------------------------------------- the same clouds for the simulation
  private covered(mx: number, mz: number) {
    const w = MAP_N - 1,
      i = Math.floor((mx / MAP_M) * MAP_N) & w,
      j = Math.floor((mz / MAP_M) * MAP_N) & w;
    return this.d.map[(j * MAP_N + i) * 4] > this.now.level * 255;
  }
  private cpu(mx: number, alt: number, mz: number): number {
    const n = this.now,
      t = (alt - n.base) / (n.top - n.base);
    if (t <= 0 || t >= 1 || n.cover <= 0.001) return 0;
    const M = MAP_N,
      u = ((((mx / MAP_M) % 1) + 1) % 1) * M - 0.5,
      v = ((((mz / MAP_M) % 1) + 1) % 1) * M - 0.5,
      i = Math.floor(u),
      j = Math.floor(v),
      a = u - i,
      b = v - j,
      g = (x: number, y: number, c: number) => this.d.map[(((y + M) % M) * M + ((x + M) % M)) * 4 + c] / 255,
      bl = (c: number) =>
        (g(i, j, c) * (1 - a) + g(i + 1, j, c) * a) * (1 - b) + (g(i, j + 1, c) * (1 - a) + g(i + 1, j + 1, c) * a) * b;
    const s = bl(3) ** 2 * SPAN,
      P = bl(2),
      H = Math.min(
        Math.max(0, P - n.level) * s * RISE + LOW,
        ((n.top - n.base) * (0.5 + 0.5 * clamp(P * 1.5 - 0.35, 0, 1))) / (1 + GROW),
      ),
      z = alt - n.base,
      D = (bl(0) + bl(1) / 255 - n.level) * s,
      y = z / H - WAIST,
      r = hyp(1 - clamp(D / (0.8 * H), -1, 1), y > 0 ? y / (1 - WAIST) : (-y * TUCK) / WAIST);
    if (r > 1 + GROW) return 0;
    const X = mx / BASE_M,
      Y = (alt + this.rise) / BASE_M,
      Z = mz / BASE_M,
      big = smooth(350, 900, H),
      lump =
        (big > 0 ? (1 - this.vol(X, Y, Z)) * big * LUMP : 0) +
        (big < 1 ? (1 - this.vol(Y * FINER, Z * FINER, X * FINER)) * (1 - big) * SMALL : 0);
    const d =
      Math.min(((1 + GROW - r) * 0.85 - lump) * H, z * BASE) -
      0.33 * Math.min(H * 0.3, BILLOW) * (FLAT + (1 - FLAT) * clamp(z / Math.min(H * 0.35, 240), 0, 1));
    return clamp(d / EDGE, 0, 1) * (0.5 + 0.9 * t);
  }
  private vol(x: number, y: number, z: number) {
    const n = BASE_N,
      w = n - 1,
      u = x * n - 0.5,
      v = y * n - 0.5,
      q = z * n - 0.5,
      i = Math.floor(u),
      j = Math.floor(v),
      k = Math.floor(q),
      a = u - i,
      b = v - j,
      c = q - k,
      d = this.d.base,
      g = (X: number, Y: number, Z: number) => d[((Z & w) * n + (Y & w)) * n + (X & w)];
    const e = (Z: number) =>
      (g(i, j, Z) * (1 - a) + g(i + 1, j, Z) * a) * (1 - b) + (g(i, j + 1, Z) * (1 - a) + g(i + 1, j + 1, Z) * a) * b;
    return (e(k) * (1 - c) + e(k + 1) * c) / 255;
  }
  /** Cloud density 0..1 at an absolute position. */
  at(p: V3) {
    return this.cpu(p[0] + this.drift[0], p[1], p[2] + this.drift[1]);
  }
  /** Share of direct light that reaches an absolute position. */
  sunAt(p: V3) {
    const L = this.e.light.dir.value as THREE.Vector3,
      n = this.now;
    if (L.y < 0.01 || p[1] > n.top) return 1;
    const y0 = Math.max(p[1], n.base),
      ly = Math.max(L.y, 0.05),
      S = 10,
      dh = (n.top - y0) / S;
    let tau = 0;
    for (let i = 0; i < S; i++) {
      const s = (y0 - p[1] + (i + 0.5) * dh) / ly;
      tau += this.cpu(p[0] + this.drift[0] + L.x * s, p[1] + L.y * s, p[2] + this.drift[1] + L.z * s);
    }
    return (
      Math.exp((-tau * dh * 0.075 * n.density * 0.25) / Math.max(L.y, 0.12)) * 0.94 + 0.06 * (1 - this.e.deck.closed)
    );
  }
}
function volume(d: Uint8Array, n: number) {
  const t = new THREE.Data3DTexture(d as never, n, n, n);
  t.format = THREE.RedFormat;
  t.type = THREE.UnsignedByteType;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}
function halton(i: number, b: number) {
  let f = 1,
    r = 0;
  while (i > 0) {
    f /= b;
    r += f * (i % b);
    i = Math.floor(i / b);
  }
  return r;
}
