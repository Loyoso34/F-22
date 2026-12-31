import * as THREE from 'three/webgpu';
import {
  Fn,
  Loop,
  If,
  abs,
  acos,
  asin,
  atan,
  clamp,
  cos,
  dot,
  exp,
  float,
  floor,
  fract,
  int,
  max,
  min,
  mix,
  normalize,
  pow,
  saturate,
  select,
  sin,
  smoothstep,
  sqrt,
  step,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
  fn,
  cross,
  varying,
  positionGeometry,
  screenUV,
} from '../tsl';
import type { N } from '../tsl';
import { Pass, dataTexture, makeTarget, rawMaterial, toHalf } from '../gpu';
import { mirrored, toned } from '../space';
import { AtmosphereModel, H_MIE, H_RAY, MIE_A, MIE_G, MIE_S, MS_N, OZ, RAY, RG, RT, T_H, T_W } from './model';
import type { AtmoParams, RGB } from './model';
import { TOWNS, TOWN_COLOR } from './towns';

const AP_X = 32,
  AP_Y = 24,
  AP_Z = 32;
const SV_W = 192,
  SV_H = 112;

/** GPU side of the atmosphere: sky-view table, aerial perspective froxels and sky drawing. */
export class Atmosphere {
  readonly model: AtmosphereModel;
  // --- uniforms
  readonly sunDir = uniform(new THREE.Vector3(0, 1, 0));
  readonly moonDir = uniform(new THREE.Vector3(0, -1, 0));
  /** outer-space irradiance of both lights, already multiplied by the frame pre-exposure */
  readonly sunE = uniform(new THREE.Color(1, 1, 1));
  readonly moonE = uniform(new THREE.Color(0, 0, 0));
  /** luminance of the lunar disc */
  readonly moonL = uniform(0);
  readonly camH = uniform(0.1);
  /** worked out once per picture for `radiance`: angles from the nadir (x) and from the zenith (y) to the horizon, headings of sun and moon */
  private readonly horizon = uniform(new THREE.Vector2(1.5, 1.6));
  private readonly sunTo = uniform(new THREE.Vector2(1, 0));
  private readonly moonTo = uniform(new THREE.Vector2(1, 0));
  private readonly mie = uniform(1);
  private readonly fog = uniform(0);
  private readonly fogH = uniform(0.1);
  /** closed cloud deck: height of its base and of its general roof in km, optical depth between them for light from straight above */
  readonly deck = uniform(new THREE.Vector4(1, 2, 0, 0));
  readonly apRange = uniform(120); // km covered by the froxels
  readonly camRight = uniform(new THREE.Vector3());
  readonly camUp = uniform(new THREE.Vector3());
  private readonly camFwd = uniform(new THREE.Vector3());
  readonly nightSky = uniform(0);
  /** strength of town light, zero by day; and the camera's place in world kilometres */
  readonly town = uniform(0);
  readonly camKm = uniform(new THREE.Vector2());
  readonly starRot = uniform(new THREE.Matrix3());
  readonly discs = uniform(1);
  private readonly tTex: THREE.DataTexture;
  private readonly mTex: THREE.DataTexture;
  readonly skyRT = makeTarget(SV_W, SV_H * 2, { name: 'skyview' });
  /** upper half: scattered light, lower half: transmittance */
  readonly apRT = makeTarget(AP_X * AP_Z, AP_Y * 2, { name: 'aerial' });
  private readonly skyPass: Pass;
  private readonly apPass: Pass;

  constructor(p: AtmoParams) {
    this.model = new AtmosphereModel(p);
    this.tTex = dataTexture(toHalf(this.model.transmittance), T_W, T_H, THREE.RGBAFormat, THREE.HalfFloatType);
    this.mTex = dataTexture(toHalf(this.model.multi), MS_N, MS_N, THREE.RGBAFormat, THREE.HalfFloatType);
    this.skyPass = new Pass(this.skyViewNode(), 'sky-view', this.skyRT);
    this.apPass = new Pass(this.aerialNode(), 'aerial', this.apRT);
    this.setParams(p, false);
  }
  setParams(p: AtmoParams, recompute = true) {
    if (recompute) {
      this.model.compute(p);
      (this.tTex.image as { data: Uint16Array }).data.set(toHalf(this.model.transmittance));
      (this.mTex.image as { data: Uint16Array }).data.set(toHalf(this.model.multi));
      this.tTex.needsUpdate = this.mTex.needsUpdate = true;
    }
    this.mie.value = p.mie;
    this.fog.value = p.fog;
    this.fogH.value = p.fogH;
  }

  // ------------------------------------------------------------------ table lookups
  /** Transmittance to space from height h (km) along zenith cosine mu, no ground test. */
  readonly transmittance = fn(([h, mu]) => {
    const H = Math.sqrt(RT * RT - RG * RG);
    const r = h.add(RG),
      rho = sqrt(max(h.mul(h.add(2 * RG)), 0));
    const d = max(
      r
        .negate()
        .mul(mu)
        .add(
          sqrt(
            max(
              r
                .mul(r)
                .mul(mu.mul(mu).sub(1))
                .add(RT * RT),
              0,
            ),
          ),
        ),
      0,
    );
    const dmin = float(RT).sub(r),
      dmax = rho.add(H);
    const x = saturate(d.sub(dmin).div(dmax.sub(dmin))),
      y = saturate(rho.div(H));
    return texture(this.tTex, vec2(x.mul((T_W - 1) / T_W).add(0.5 / T_W), y.mul((T_H - 1) / T_H).add(0.5 / T_H))).level(
      0,
    ).rgb;
  });
  readonly horizonMu = fn(([h]) =>
    sqrt(max(h.mul(h.add(2 * RG)), 0))
      .negate()
      .div(h.add(RG)),
  );
  /** Direct light attenuated by the atmosphere, zero below the horizon. */
  readonly lightT = fn(([h, mu]) => {
    const v = saturate(mu.sub(this.horizonMu(h)).add(0.0046).div(0.0092));
    return this.transmittance(h, mu).mul(v.mul(v).mul(v.mul(-2).add(3)));
  });
  /**
   * Share of direct light left below a closed deck of cloud. Its shadow map follows single clouds near the camera; this stands for
   * the rest of the deck, which a low sun would have to pass far away on its way in underneath.
   */
  readonly under = fn(([h, mu]) =>
    exp(
      saturate(this.deck.y.sub(h).div(max(this.deck.y.sub(this.deck.x), 0.05)))
        .mul(this.deck.z)
        .negate()
        .div(max(mu, 0.045)),
    ),
  );
  private multi(h: N, mu: N) {
    const k = (MS_N - 1) / MS_N,
      o = 0.5 / MS_N;
    return texture(
      this.mTex,
      vec2(
        saturate(mu.mul(0.5).add(0.5)).mul(k).add(o),
        saturate(h.div(RT - RG))
          .mul(k)
          .add(o),
      ),
    ).level(0).rgb;
  }
  private phaseM(c: N) {
    const g = MIE_G;
    return float(((3 / (8 * Math.PI)) * (1 - g * g)) / (2 + g * g))
      .mul(c.mul(c).add(1))
      .div(pow(float(1 + g * g).sub(c.mul(2 * g)), 1.5));
  }
  private phaseR(c: N) {
    return c
      .mul(c)
      .add(1)
      .mul(3 / (16 * Math.PI));
  }

  /** Integrate in-scattering along a ray. Returns accumulated radiance and transmittance variables. */
  private march(h0: N, dir: N, dist: N, steps: number | N, lights: { dir: N; E: N }[], quad: boolean) {
    const L = vec3(0).toVar(),
      T = vec3(1).toVar();
    const r0 = h0.add(RG),
      n = float(steps as N);
    const ph = lights.map((l) => {
      const c = dot(dir, l.dir).toVar();
      return { c, r: this.phaseR(c).toVar(), m: this.phaseM(c).toVar(), l };
    });
    const tPrev = float(0).toVar();
    Loop({ start: int(0), end: int(steps as N), type: 'int', condition: '<' }, ({ i }: { i: N }) => {
      const f = float(i).add(1).div(n);
      const t1 = dist.mul(quad ? f.mul(f) : f),
        dt = t1.sub(tPrev).toVar(),
        t = tPrev.add(dt.mul(0.45)).toVar();
      tPrev.assign(t1);
      const rr = sqrt(r0.mul(r0).add(t.mul(t)).add(r0.mul(2).mul(dir.y).mul(t))),
        h = max(rr.sub(RG), 0).toVar();
      const ray = exp(h.div(-H_RAY)),
        mie = exp(h.div(-H_MIE)).mul(this.mie),
        fog = this.fog.mul(exp(h.div(this.fogH).negate())),
        oz = max(float(1).sub(abs(h.sub(25)).div(15)), 0);
      const sR = vec3(...RAY)
          .mul(ray)
          .toVar(),
        sM = mie.mul(MIE_S).add(fog).toVar();
      const ext = sR
        .add(mie.mul(MIE_S + MIE_A))
        .add(fog)
        .add(vec3(...OZ).mul(oz))
        .toVar();
      const S = vec3(0).toVar(),
        shut = this.under(h, float(1)).oneMinus().toVar();
      for (const p of ph) {
        const mu = r0.mul(p.l.dir.y).add(t.mul(p.c)).div(rr).toVar();
        const ms = this.multi(h, mu).toVar();
        ms.assign(mix(ms, vec3(dot(ms, vec3(0.2126, 0.7152, 0.0722))), shut).mul(shut.mul(-0.45).add(1)));
        S.addAssign(
          p.l.E.mul(
            this.lightT(h, mu)
              .mul(this.under(h, mu))
              .mul(sR.mul(p.r).add(sM.mul(p.m)))
              .add(ms.mul(sR.add(sM))),
          ),
        );
      }
      const st = exp(ext.mul(dt).negate()).toVar();
      L.addAssign(T.mul(S).mul(st.oneMinus()).div(max(ext, 1e-7)));
      T.mulAssign(st);
    });
    return { L, T };
  }
  /** Light of towns scattered towards the eye by the haze along `dist` km: the glow that stands over a city at night. */
  private readonly halo = fn(([dir, dist]) => {
    const h0 = max(this.camH, 0.002),
      a = max(dot(dir.xz, dir.xz), 1e-3).toVar(),
      sum = float(0).toVar(),
      ext = this.mie
        .mul(MIE_S + MIE_A)
        .add(this.fog)
        .mul(0.8)
        .toVar(),
      up = dir.y,
      TOP = 5;
    const lo = select(
        h0.greaterThan(TOP).and(up.lessThan(-1e-4)),
        float(TOP).sub(h0).div(min(up, -1e-4)),
        select(h0.greaterThan(TOP), float(1e4), float(0)),
      ),
      hi = select(up.greaterThan(1e-4), float(TOP).sub(h0).div(max(up, 1e-4)), float(1e4)).toVar();
    for (const [x, z, r, lux] of TOWNS) {
      // six samples across the part of the ray that passes over the town
      const c = this.camKm.sub(vec2(x, z)).toVar(),
        tc = dot(c, dir.xz).negate().div(a).toVar(),
        w = float(r * 2.2).div(sqrt(a)),
        t0 = clamp(max(tc.sub(w), lo), 0, dist).toVar(),
        dt = max(clamp(min(tc.add(w), hi), 0, dist).sub(t0), 0)
          .div(6)
          .toVar();
      for (let i = 0; i < 6; i++) {
        const t = t0.add(dt.mul(i + 0.5)).toVar(),
          h = max(
            h0.add(up.mul(t)).add(
              t
                .mul(t)
                .mul(a)
                .div(2 * RG),
            ),
            0,
          ).toVar(),
          q = c.add(dir.xz.mul(t)).toVar(),
          s = exp(h.div(-H_MIE))
            .mul(this.mie.mul(MIE_S))
            .add(this.fog.mul(exp(h.div(this.fogH).negate())))
            .add(exp(h.div(-H_RAY)).mul(0.004));
        sum.addAssign(
          s
            .mul(exp(dot(q, q).div(-r * r)))
            .mul(dt)
            .div(pow(h.div(3.5), 2).add(1))
            .mul(
              exp(
                t
                  .mul(ext)
                  .mul(exp(min(h0, h).div(-H_MIE)))
                  .negate(),
              ),
            )
            .mul(lux),
        );
      }
    }
    return sum.mul(1.6 / (4 * Math.PI));
  });
  /** The same as a colour, for passes that do not follow the camera's view. */
  readonly townSky = (dir: N): N => {
    const g = vec3(0).toVar();
    If(this.town.greaterThan(0), () => {
      g.assign(
        vec3(...TOWN_COLOR)
          .mul(this.halo(dir, float(160)))
          .mul(this.town),
      );
    });
    return g;
  };
  private rayLength(h: N, mu: N) {
    const r = h.add(RG),
      top = max(
        r
          .negate()
          .mul(mu)
          .add(
            sqrt(
              max(
                r
                  .mul(r)
                  .mul(mu.mul(mu).sub(1))
                  .add(RT * RT),
                0,
              ),
            ),
          ),
        0,
      );
    const dg = r
      .mul(r)
      .mul(mu.mul(mu).sub(1))
      .add(RG * RG);
    const g = r
      .negate()
      .mul(mu)
      .sub(sqrt(max(dg, 0)));
    return select(mu.lessThan(0).and(dg.greaterThan(0)), max(g, 0), top);
  }

  // ------------------------------------------------------------------ sky-view table: upper half sun, lower half moon
  private skyViewNode() {
    return Fn(() => {
      const u0 = uv(),
        moon = step(0.5, u0.y).toVar();
      const v = fract(u0.y.mul(2)).toVar(),
        h = max(this.camH, 0.002).toVar();
      const r = h.add(RG),
        cosB = sqrt(h.mul(h.add(2 * RG))).div(r),
        beta = acos(clamp(cosB, 0, 1)),
        zh = float(Math.PI).sub(beta);
      const vv = saturate(v.sub(0.5 / SV_H).div(1 - 1 / SV_H));
      const a = vv.mul(2).oneMinus(),
        b = vv.mul(2).sub(1);
      const ang = select(vv.lessThan(0.5), zh.mul(a.mul(a).oneMinus()), zh.add(beta.mul(b.mul(b))));
      const cz = cos(ang).toVar(),
        sz = sin(ang);
      const uu = saturate(u0.x.sub(0.5 / SV_W).div(1 - 1 / SV_W));
      const cAz = uu.mul(uu).mul(-2).add(1),
        sAz = sqrt(max(cAz.mul(cAz).oneMinus(), 0));
      const ld = mix(this.sunDir, this.moonDir, moon).toVar(),
        E = mix(this.sunE, this.moonE, moon).toVar();
      const sh = sqrt(max(ld.y.mul(ld.y).oneMinus(), 0));
      const dir = vec3(sz.mul(cAz), cz, sz.mul(sAz)),
        l = vec3(sh, ld.y, 0);
      const { L } = this.march(h, dir, this.rayLength(h, cz), 26, [{ dir: l, E }], true);
      return vec4(L, 1);
    })();
  }
  /** Sky radiance without discs or stars. */
  readonly radiance = fn(([dir]) => {
    const beta = this.horizon.x,
      zh = this.horizon.y,
      ang = acos(clamp(dir.y, -1, 1)).toVar();
    // sun and moon have a half of the table each, and in both a direction lies at the same height
    const v = select(
        ang.lessThan(zh),
        sqrt(max(ang.div(zh).oneMinus(), 0))
          .oneMinus()
          .mul(0.5),
        sqrt(saturate(ang.sub(zh).div(beta)))
          .mul(0.5)
          .add(0.5),
      ),
      vy = v
        .mul(1 - 1 / SV_H)
        .add(0.5 / SV_H)
        .mul(0.5)
        .toVar(),
      to = normalize(dir.xz.add(vec2(1e-6, 0))).toVar(),
      from = (light: N, half: number) =>
        texture(
          this.skyRT.texture,
          vec2(
            sqrt(saturate(dot(to, light).negate().mul(0.5).add(0.5)))
              .mul(1 - 1 / SV_W)
              .add(0.5 / SV_W),
            vy.add(half * 0.5),
          ),
        ).level(0).rgb;
    return from(this.sunTo, 0)
      .add(from(this.moonTo, 1))
      .add(
        vec3(0.35, 0.5, 1.0)
          .mul(this.nightSky)
          .mul(saturate(dir.y.mul(2).add(0.5))),
      );
  });
  /** Full sky with sun, moon and stars. */
  readonly sky = fn(([dir]) => {
    const c = this.radiance(dir).toVar();
    const disc = (to: N, radius: number) =>
        saturate(
          dot(dir, to)
            .sub(Math.cos(radius))
            .div(1 - Math.cos(radius)),
        ).toVar(),
      x = disc(this.sunDir, 0.00475),
      xm = disc(this.moonDir, 0.0052);
    // by day most of the sky holds neither the sun nor the moon
    If(x.greaterThan(0).or(xm.greaterThan(0)).or(this.nightSky.greaterThan(1e-7)), () => {
      const h = max(this.camH, 0.002),
        T = this.transmittance(h, dir.y).toVar(),
        up = smoothstep(-0.0025, 0.0025, dir.y.sub(this.horizonMu(h))).toVar();
      // sun disc with limb darkening
      const limb = pow(x, 0.35).mul(0.75).add(0.25),
        edge = smoothstep(0, 0.12, x);
      c.addAssign(this.sunE.mul(T).mul(up).mul(limb).mul(edge).mul(900).mul(this.discs));
      // moon: lit disc with phase and mare shading
      If(xm.greaterThan(0), () => {
        const f = this.moonDir,
          a = normalize(cross(vec3(0, 1, 0), f)),
          b = cross(f, a),
          q = vec2(dot(dir, a), dot(dir, b)).div(0.0052),
          nz = sqrt(max(float(1).sub(dot(q, q)), 0));
        const n = a.mul(q.x).add(b.mul(q.y)).sub(f.mul(nz)),
          lit = saturate(dot(n, this.sunDir).mul(4))
            .mul(0.6)
            .add(saturate(dot(n, this.sunDir)).mul(0.4));
        const mare = sin(q.x.mul(5.1).add(sin(q.y.mul(4.2)).mul(1.7)))
          .mul(sin(q.y.mul(6.3).add(q.x.mul(2.0))))
          .mul(0.24)
          .add(0.78);
        c.addAssign(
          vec3(1, 0.965, 0.9)
            .mul(this.moonL)
            .mul(T)
            .mul(up)
            .mul(lit.mul(mare).mul(smoothstep(0, 0.1, xm)))
            .mul(this.discs),
        );
      });
      // stars: one candidate per cell of a rotating cube-like grid
      If(this.nightSky.greaterThan(1e-7), () => {
        const s = this.starRot.mul(dir),
          al = asin(clamp(s.y, -1, 1)),
          az = atan(s.z, s.x),
          row = floor(al.mul(110)),
          cw = max(floor(cos(row.add(0.5).div(110)).mul(690)), 4);
        const col = floor(
            az
              .div(Math.PI * 2)
              .add(0.5)
              .mul(cw),
          ),
          id = vec2(col, row);
        const h1 = fract(sin(dot(id, vec2(127.1, 311.7))).mul(43758.5453)).toVar(),
          h2 = fract(h1.mul(713.13)),
          h3 = fract(h1.mul(1931.7));
        const f = vec2(
          fract(
            az
              .div(Math.PI * 2)
              .add(0.5)
              .mul(cw),
          ),
          fract(al.mul(110)),
        ).sub(vec2(h2.mul(0.7).add(0.15), h3.mul(0.7).add(0.15)));
        const mag = pow(fract(h1.mul(91.7)), 14)
            .mul(4)
            .add(0.05),
          d2 = dot(f, f);
        const star = exp(d2.mul(-420)).mul(mag).mul(step(0.45, h1));
        const band = exp(pow(dot(s, normalize(vec3(0.35, 0.86, -0.36))).mul(3.4), 2).negate()).mul(0.1);
        c.addAssign(
          mix(vec3(1.0, 0.86, 0.7), vec3(0.75, 0.87, 1.0), h3)
            .mul(star.mul(9).add(band))
            .mul(this.nightSky)
            .mul(T)
            .mul(up)
            .mul(this.discs),
        );
      });
    });
    return min(c, vec3(4000));
  });

  // ------------------------------------------------------------------ aerial perspective froxels in a 2D atlas
  private aerialNode() {
    return Fn(() => {
      const u2 = uv(),
        p = vec2(u2.x, fract(u2.y.mul(2))).mul(vec2(AP_X * AP_Z, AP_Y)),
        sl = floor(p.x.div(AP_X)).toVar(),
        q = vec2(p.x.sub(sl.mul(AP_X)), p.y);
      const n = q
        .sub(0.5)
        .div(vec2(AP_X - 1, AP_Y - 1))
        .mul(2)
        .sub(1);
      const dir = normalize(this.camFwd.add(this.camRight.mul(n.x)).sub(this.camUp.mul(n.y))).toVar();
      const w = sl.add(1).div(AP_Z),
        h = max(this.camH, 0.002);
      const dist = min(
        w.mul(w).mul(this.apRange),
        this.rayLength(h, dir.y).add(select(dir.y.lessThan(0), float(3), float(1e5))),
      );
      const { L, T } = this.march(
        h,
        dir,
        dist,
        int(sl.mul(0.4).add(5)),
        [
          { dir: this.sunDir, E: this.sunE },
          { dir: this.moonDir, E: this.moonE },
        ],
        false,
      );
      const G = float(0).toVar();
      If(this.town.greaterThan(0).and(u2.y.lessThan(0.5)), () => {
        G.assign(this.halo(dir, dist).mul(this.town));
      });
      return vec4(select(u2.y.lessThan(0.5), L, T), G);
    })();
  }
  /** Light scattered in and light getting through between the camera and a distance in metres. */
  aerialAt(dist: N, suv: N): { L: N; T: N } {
    const w = sqrt(saturate(dist.div(1000).div(this.apRange)))
        .mul(AP_Z)
        .toVar(),
      k = clamp(w.sub(1), 0, AP_Z - 1).toVar(),
      s0 = floor(k),
      f = k.sub(s0),
      s1 = min(s0.add(1), AP_Z - 1);
    const q = clamp(suv, 0.001, 0.999)
        .mul(vec2(AP_X - 1, AP_Y - 1))
        .add(0.5)
        .toVar(),
      at = (s: N, half: number) =>
        texture(
          this.apRT.texture,
          vec2(
            s
              .mul(AP_X)
              .add(q.x)
              .div(AP_X * AP_Z),
            q.y.div(AP_Y * 2).add(half * 0.5),
          ),
        ).level(0),
      near = saturate(w),
      n2 = near.mul(near);
    const l = mix(at(s0, 0), at(s1, 0), f).mul(n2).toVar(),
      L = l.rgb.add(vec3(...TOWN_COLOR).mul(l.a));
    const T = mix(vec3(1), mix(at(s0, 1).rgb, at(s1, 1).rgb, f), n2);
    return { L, T };
  }
  /** Cloud in front of a surface (its light, and the share of what is behind that passes), and in front of the open sky; supplied by the weather system before materials are built. */
  clouds?: (dist: N, suv: N) => N;
  cloudSky?: (sky: () => N, dir: N, suv: N) => N;
  /** Haze and cloud up to a distance in metres at a screen position (0..1, y down): a colour c there is seen as c * T + L. */
  veil(dist: N, at: N): { T: N; L: N } {
    const suv = vec2(at.x, mix(at.y, at.y.oneMinus(), mirrored)).toVar(),
      a = this.aerialAt(dist, suv);
    if (!this.clouds) return a;
    const k = this.clouds(dist, suv).toVar();
    return { T: a.T.mul(k.a).toVar(), L: a.L.mul(k.a).add(k.rgb).toVar() };
  }
  /** Apply aerial perspective and clouds to a colour. */
  readonly aerial = fn(([color, dist, at]) => {
    const v = this.veil(dist, at);
    return color.mul(v.T).add(v.L);
  });

  /** World direction through a point in normalised device coordinates. */
  viewRay(ndc: N): N {
    return this.camFwd.add(this.camRight.mul(ndc.x)).add(this.camUp.mul(ndc.y));
  }
  /** Background drawn at the far plane, after opaque geometry. */
  background(reversed: boolean): THREE.Mesh {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    const ray = varying(this.viewRay(positionGeometry.xy), 'vSkyRay');
    const m = rawMaterial(
      'sky',
      vec4(positionGeometry.xy, reversed ? 0 : 1, 1),
      Fn(() => {
        const d = normalize(ray).toVar(),
          open = () => {
            const c = this.sky(d).toVar();
            // light of towns in the haze, as far as the table reaches
            If(this.town.greaterThan(0), () => {
              c.addAssign(
                vec3(...TOWN_COLOR).mul(
                  texture(
                    this.apRT.texture,
                    vec2(
                      screenUV.x
                        .mul(AP_X - 1)
                        .add(0.5)
                        .add((AP_Z - 1) * AP_X)
                        .div(AP_X * AP_Z),
                      screenUV.y
                        .mul(AP_Y - 1)
                        .add(0.5)
                        .div(AP_Y * 2),
                    ),
                  ).level(0).a,
                ),
              );
            });
            return c;
          };
        return toned(this.cloudSky ? this.cloudSky(open, d, screenUV) : open());
      })(),
      { depthWrite: false },
    );
    const o = new THREE.Mesh(g, m);
    o.frustumCulled = false;
    o.renderOrder = 50;
    o.name = 'sky';
    return o;
  }

  update(r: THREE.WebGPURenderer, cam: THREE.PerspectiveCamera, altitude: number) {
    const h = Math.max(0.002, altitude / 1000),
      beta = Math.acos(Math.min(1, Math.sqrt(h * (h + 2 * RG)) / (h + RG)));
    this.camH.value = h;
    this.horizon.value.set(beta, Math.PI - beta);
    this.sunTo.value.set(this.sunDir.value.x + 1e-6, this.sunDir.value.z).normalize();
    this.moonTo.value.set(this.moonDir.value.x + 1e-6, this.moonDir.value.z).normalize();
    this.apRange.value = Math.min(420, 60 + 2.2 * Math.sqrt(Math.max(0, altitude)));
    const e = cam.matrixWorld.elements,
      ty = Math.tan((cam.fov * Math.PI) / 360) / cam.zoom,
      tx = ty * cam.aspect;
    this.camRight.value.set(e[0], e[1], e[2]).multiplyScalar(tx);
    this.camUp.value.set(e[4], e[5], e[6]).multiplyScalar(ty);
    this.camFwd.value.set(-e[8], -e[9], -e[10]);
    this.skyPass.render(r);
    this.apPass.render(r);
  }
  sunRGB(h: number, mu: number, o: RGB) {
    return this.model.sunColor(h, mu, o);
  }
  dispose() {
    this.skyRT.dispose();
    this.apRT.dispose();
    this.tTex.dispose();
    this.mTex.dispose();
  }
}
