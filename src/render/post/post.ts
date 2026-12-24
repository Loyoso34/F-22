import * as THREE from 'three/webgpu';
import {
  Fn,
  If,
  Loop,
  clamp,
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
  positionGeometry,
  pow,
  saturate,
  screenCoordinate,
  select,
  smoothstep,
  step,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
  mat3,
  fn,
} from '../tsl';
import type { N } from '../tsl';
import { Pass, makeTarget, rawMaterial } from '../gpu';

const LUMA = vec3(0.2126, 0.7152, 0.0722);

/** HDR resolve chain: exposure metering, bloom, lens and heat effects, tone mapping, reconstruction. */
export class Post {
  readonly bloomStrength = uniform(0.045);
  readonly vignette = uniform(0.16);
  readonly key = uniform(0.235);
  readonly exposureBias = uniform(1);
  private readonly adapt = uniform(1);
  private readonly limits = uniform(new THREE.Vector2(0.3, 5));
  /** pilot effects: grey-out and tunnel vision under load, red-out under negative load */
  readonly blackout = uniform(0);
  readonly redout = uniform(0);
  readonly fade = uniform(1);
  readonly saturation = uniform(1.04);
  /** strength of the lower end of the tone curve by day: the film curve's own 0.0246 turns everything in shade black, cameras and eyes open it up */
  lift = 0.05;
  private readonly toe = uniform(0.0246);
  /** what the camera travels while the shutter is open, as a part of its height above the ground, in its own axes */
  readonly flow = uniform(new THREE.Vector3());
  /** direction to the ground in the same axes */
  readonly down = uniform(new THREE.Vector3(0, -1, 0));
  /** the camera's own turning in the same time: shift in uv, roll angle; w is the aspect ratio */
  readonly pan = uniform(new THREE.Vector4(0, 0, 0, 2));
  /** any of it at work */
  moving = false;
  /** position of the sun on screen (uv, 1 when it can be seen), its disc radius in uv, its colour, and tangents of the half field of view */
  readonly sunUv = uniform(new THREE.Vector3(0, 0, 0));
  readonly sunR = uniform(new THREE.Vector2(0.01, 0.01));
  readonly sunCol = uniform(new THREE.Color(0, 0, 0));
  readonly tan = uniform(new THREE.Vector2(1, 0.5));
  readonly glare = uniform(1);
  /** partial adaptation of the eye to the colour of the light */
  readonly balance = uniform(new THREE.Vector3(1, 1, 1));
  private readonly dark = uniform(0);
  readonly sharpen = uniform(0.35);
  private levels: THREE.RenderTarget[] = [];
  private ups: THREE.RenderTarget[] = [];
  private downPass: Pass[] = [];
  private upPass: Pass[] = [];
  private readonly exp = [
    makeTarget(1, 1, { filter: THREE.NearestFilter, name: 'expA' }),
    makeTarget(1, 1, { filter: THREE.NearestFilter, name: 'expB' }),
  ];
  private flip = 0;
  private readonly expPrev = texture(this.exp[0].texture);
  private readonly expCur = texture(this.exp[1].texture);
  private readonly src: N;
  private readonly distort: N;
  private meter!: Pass;
  private composite!: Pass;
  private readonly ldrTex: N;
  /** the finished picture at native resolution, to be drawn first in the scene that goes to the screen */
  screen!: THREE.QuadMesh;
  private ldr: THREE.RenderTarget;
  private readonly texel = uniform(new THREE.Vector2());
  private readonly outTexel = uniform(new THREE.Vector2());
  private w = 0;
  private h = 0;

  constructor(hdr: THREE.Texture, distortion: THREE.Texture) {
    this.src = texture(hdr);
    this.distort = texture(distortion);
    this.ldr = makeTarget(4, 4, { type: THREE.UnsignedByteType, name: 'ldr' });
    this.ldrTex = texture(this.ldr.texture);
    for (let i = 0; i < 6; i++) {
      this.levels.push(makeTarget(4, 4, { name: 'bd' + i }));
      this.ups.push(makeTarget(4, 4, { name: 'bu' + i }));
    }
    this.build();
  }
  /** Night settings: a darker target and less automatic gain, so night stays night. */
  setDark(k: number) {
    this.dark.value = k;
    this.key.value = 0.235 + (0.1 - 0.235) * k;
    this.toe.value = this.lift + (0.0246 - this.lift) * k;
    (this.limits.value as THREE.Vector2).set(0.3, 5 + (1.7 - 5) * k);
  }
  /** The picture at 1/32 of its size, before exposure. */
  get coarse(): THREE.RenderTarget {
    return this.levels[4];
  }
  /** Current exposure multiplier, for materials that must hold a constant screen brightness. */
  get exposure(): N {
    return this.expCur.sample(vec2(0.5)).level(0).r;
  }

  /** The main picture at a place on screen, see `toned`. */
  private hdr(q: N): N {
    const s = this.src.sample(q).level(0).toVar();
    return s.rgb.div(max(s.a, 1e-4));
  }

  private build() {
    // --- 13-tap downsample; the first level suppresses isolated bright samples
    const down = (src: N, px: N, first: boolean) =>
      Fn(() => {
        const q = uv(),
          s = (x: number, y: number) => {
            const at = q.add(px.mul(vec2(x, y)));
            return first ? this.hdr(at) : src.sample(at).level(0).rgb;
          };
        const w = (c: N) => (first ? c.div(dot(c, LUMA).mul(0.25).add(1)) : c),
          u = (c: N) => (first ? c.div(max(dot(c, LUMA).mul(-0.25).add(1), 0.02)) : c);
        const a = w(s(-1, -1))
          .add(w(s(1, -1)))
          .add(w(s(-1, 1)))
          .add(w(s(1, 1)))
          .mul(0.125);
        const b = w(s(-2, -2))
          .add(w(s(2, -2)))
          .add(w(s(-2, 2)))
          .add(w(s(2, 2)))
          .mul(0.03125);
        const c = w(s(0, -2))
          .add(w(s(-2, 0)))
          .add(w(s(2, 0)))
          .add(w(s(0, 2)))
          .mul(0.0625);
        return vec4(
          min(
            u(
              a
                .add(b)
                .add(c)
                .add(w(s(0, 0)).mul(0.125)),
            ),
            vec3(3000),
          ),
          1,
        );
      })();
    const up = (small: N, big: N, px: N, k: number) =>
      Fn(() => {
        const q = uv(),
          s = (x: number, y: number) => small.sample(q.add(px.mul(vec2(x, y)))).level(0).rgb;
        const t = s(0, 0)
          .mul(4)
          .add(s(-1, 0).add(s(1, 0)).add(s(0, -1)).add(s(0, 1)).mul(2))
          .add(s(-1, -1))
          .add(s(1, -1))
          .add(s(-1, 1))
          .add(s(1, 1))
          .div(16);
        return vec4(mix(big.sample(q).level(0).rgb, t, k), 1);
      })();
    const px = this.levels.map(() => uniform(new THREE.Vector2()));
    this.px = px;
    this.levels.forEach((_, i) => {
      const s = i === 0 ? this.src : texture(this.levels[i - 1].texture);
      this.downPass.push(
        new Pass(down(s, i === 0 ? this.texel : px[i - 1], i === 0), 'bloom-down' + i, this.levels[i]),
      );
    });
    for (let i = this.levels.length - 2; i >= 0; i--) {
      const small =
        i === this.levels.length - 2 ? texture(this.levels[i + 1].texture) : texture(this.ups[i + 1].texture);
      this.upPass.push(
        new Pass(up(small, texture(this.levels[i].texture), px[i + 1], 0.62), 'bloom-up' + i, this.ups[i]),
      );
    }
    // --- centre-weighted log-average meter with temporal adaptation
    const met = texture(this.levels[4].texture);
    this.meter = new Pass(
      Fn(() => {
        const sum = float(0).toVar(),
          wt = float(0).toVar();
        Loop({ start: int(0), end: int(128), type: 'int', condition: '<' }, ({ i }: { i: N }) => {
          const f = float(i),
            x = fract(f.mul(0.754877666).add(0.5)),
            y = fract(f.mul(0.569840291).add(0.5));
          const l = dot(met.sample(vec2(x, y)).level(0).rgb, LUMA),
            c = vec2(x, y).sub(vec2(0.5, 0.55)).mul(vec2(1.5, 1.7)),
            k = exp(dot(c, c).mul(-2.2)).add(0.12);
          sum.addAssign(log(max(min(l, 30), 1e-4)).mul(k));
          wt.addAssign(k);
        });
        // Bright scenes (cloud tops, snow) keep part of the surplus, or white would come out grey. Dark ones (open sea) stay
        // darker, as with a photographer who knows how strong the light is, or a grey aircraft would come out white.
        const avg = exp(sum.div(wt)).toVar(),
          gain = this.key
            .div(avg)
            .mul(pow(max(avg.div(0.24), 1), 0.42))
            .toVar(),
          target = clamp(min(gain, pow(gain.div(1.4), 0.5).mul(1.4)), this.limits.x, this.limits.y),
          prev = this.expPrev.sample(vec2(0.5)).level(0).r;
        // how much of the sun's disc is in view: bright samples in a small spiral around it
        const seen = float(0).toVar();
        for (let k = 0; k < 14; k++) {
          const a = k * 2.399963,
            r = Math.sqrt((k + 0.5) / 14) * 0.85;
          seen.addAssign(
            step(45, dot(this.hdr(this.sunUv.xy.add(this.sunR.mul(vec2(Math.cos(a) * r, Math.sin(a) * r)))), LUMA)),
          );
        }
        const vis = seen.div(14).mul(this.sunUv.z),
          was = this.expPrev.sample(vec2(0.5)).level(0).g;
        return vec4(
          mix(select(prev.greaterThan(0), prev, target), target, this.adapt),
          mix(was, vis, max(this.adapt, 0.35)),
          0,
          1,
        );
      })(),
      'meter',
      this.exp[1],
    );

    // --- composite: ACES-style curve (fitted RRT and ODT), grading, dither
    const aces = fn(([c]) => {
      // row-major order
      const i = mat3(0.59719, 0.35458, 0.04823, 0.076, 0.90834, 0.01566, 0.0284, 0.13383, 0.83777),
        o = mat3(1.60475, -0.53108, -0.07367, -0.10208, 1.10813, -0.00605, -0.00327, -0.07276, 1.07602);
      const v = i.mul(c),
        a = v.mul(v.add(this.toe)).sub(0.000090537),
        b = v.mul(v.mul(0.983729).add(0.432951)).add(0.238081);
      return saturate(o.mul(a.div(b)));
    });
    const bloom = texture(this.ups[0].texture);
    this.composite = new Pass(
      Fn(() => {
        // hot air bends the picture, but neither the airframe in front of it nor its edges
        const q0 = uv(),
          ds = this.distort.sample(q0).level(0).toVar(),
          q = q0
            .add(ds.rg.mul(saturate(max(ds.b, this.distort.sample(q0.add(ds.rg)).level(0).b).mul(4)).oneMinus()))
            .toVar();
        // motion blur: every point slides by the camera's own movement divided by its distance. The distance is that of level ground, so sky, clouds and the horizon stay sharp
        const at0 = vec2(q.x.mul(2).sub(1), q.y.mul(-2).add(1)).mul(this.tan),
          slide = this.flow.xy
            .add(at0.mul(this.flow.z))
            .mul(max(dot(vec3(at0, -1), this.down), 0))
            .div(this.tan.mul(2)),
          asp = this.pan.w;
        const roll = vec2(q.y.sub(0.5).negate().div(asp), q.x.sub(0.5).mul(asp)).mul(this.pan.z),
          free = vec2(slide.x.negate(), slide.y).add(roll).add(this.pan.xy).toVar();
        // the aircraft and its flame move with the camera: they stay sharp and do not smear into the scenery
        const loose = (at: N) => saturate(this.distort.sample(at).level(0).a.mul(3)).oneMinus(),
          vel = free
            .mul(min(float(0.034).div(max(length(free), 1e-5)), 1))
            .mul(saturate(ds.a.mul(3)).oneMinus())
            .toVar();
        const n = fract(float(52.9829189).mul(fract(dot(screenCoordinate.xy, vec2(0.06711056, 0.00583715))))).toVar();
        const c = this.hdr(q).toVar();
        If(length(vel).greaterThan(0.0006), () => {
          const b = c.toVar(),
            sum = float(1).toVar();
          for (let k = 1; k <= 5; k++) {
            const at = q
                .add(
                  vel.mul(
                    n
                      .add(k - 1)
                      .div(5)
                      .sub(0.5),
                  ),
                )
                .toVar(),
              s = this.hdr(at).toVar(),
              w = loose(at).toVar();
            b.addAssign(s.mul(min(float(40).div(max(s.r, max(s.g, s.b)).add(1e-3)), 1)).mul(w));
            sum.addAssign(w);
          }
          c.assign(b.div(sum));
        });
        c.assign(mix(c, bloom.sample(q).level(0).rgb, this.bloomStrength));
        // light of the sun scattered inside the lens: a tight core and a faint wide veil
        const g = length(
            q0
              .sub(this.sunUv.xy)
              .mul(this.tan)
              .mul(2 * 57.3),
          ).toVar(),
          sv = this.expCur.sample(vec2(0.5)).level(0).g;
        c.addAssign(
          this.sunCol.mul(sv.mul(this.glare)).mul(
            exp(g.mul(-1.15))
              .mul(3.2)
              .add(exp(g.mul(-0.42)).mul(0.26))
              .add(exp(g.mul(-0.1)).mul(0.03)),
          ),
        );
        c.mulAssign(this.exposure.mul(this.exposureBias));
        const p = q0.sub(0.5),
          d2 = dot(p, p);
        c.mulAssign(d2.mul(this.vignette).mul(2).oneMinus());
        c.mulAssign(this.balance);
        const l = dot(c, LUMA);
        c.assign(max(mix(vec3(l), c, this.saturation), vec3(0)));
        // in the dark the eye loses colour and shifts towards blue
        c.assign(mix(c, vec3(0.7, 0.92, 1.35).mul(l), smoothstep(0.1, 0.004, l).mul(this.dark).mul(0.8)));
        // load effects: colour fades first, then vision narrows
        const tun = smoothstep(
          float(1.05).sub(this.blackout.mul(1.25)),
          float(1.35).sub(this.blackout.mul(0.95)),
          length(p.mul(vec2(1.7, 2.0))),
        );
        c.assign(mix(c, vec3(dot(c, LUMA)), saturate(this.blackout.mul(1.6))));
        c.mulAssign(tun.mul(saturate(this.blackout.mul(3))).oneMinus());
        c.mulAssign(saturate(this.blackout.sub(0.8).mul(5)).oneMinus());
        c.assign(mix(c, c.mul(vec3(1.5, 0.35, 0.3)), this.redout));
        // Curves that treat each channel alone turn bright orange into yellow. Warm highlights keep half of their own hue,
        // and what is far brighter than the picture can show (the sun itself, burner cores) goes white.
        const hot = max(c.r, max(c.g, c.b)).add(1e-5).toVar(),
          peak = aces(vec3(hot.mul(1.55))).g,
          own = mix(
            c.div(hot).mul(peak),
            vec3(peak),
            peak
              .mul(peak)
              .mul(peak)
              .mul(0.3)
              .add(saturate(log(hot.div(2.6)).mul(0.4)).mul(0.68)),
          ),
          warm = smoothstep(0.08, 0.55, c.r.sub(c.b).div(hot)).mul(0.55);
        const t = mix(aces(c.mul(1.55)), own, warm).mul(this.fade);
        const s = select(
          t.lessThanEqual(vec3(0.0031308)),
          t.mul(12.92),
          pow(max(t, vec3(1e-6)), vec3(1 / 2.4))
            .mul(1.055)
            .sub(0.055),
        );
        return vec4(s.add(n.sub(0.5).div(255)), 1);
      })(),
      'composite',
      this.ldr,
    );

    // --- reconstruction to native resolution: Catmull-Rom with clamped overshoot and light sharpening
    this.screen = new THREE.QuadMesh(
      rawMaterial(
        'upscale',
        vec4(positionGeometry.xy, 0, 1),
        Fn(() => {
          const T = this.texel,
            pos = uv().div(T),
            c = floor(pos.sub(0.5)).add(0.5),
            f = pos.sub(c).toVar();
          const w0 = f.mul(f.mul(f.mul(-0.5).add(1)).sub(0.5)),
            w1 = f.mul(f).mul(f.mul(1.5).sub(2.5)).add(1),
            w2 = f.mul(f.mul(f.mul(-1.5).add(2)).add(0.5)),
            w3 = f.mul(f).mul(f.mul(0.5).sub(0.5));
          const w12 = w1.add(w2),
            t0 = c.sub(1).mul(T),
            t3 = c.add(2).mul(T),
            t12 = c.add(w2.div(w12)).mul(T),
            s = (x: N, y: N) => this.ldrTex.sample(vec2(x, y)).level(0).rgb;
          const mid = s(t12.x, t12.y).toVar();
          const a = s(t12.x, t0.y).toVar(),
            b = s(t0.x, t12.y).toVar(),
            d = s(t3.x, t12.y).toVar(),
            e = s(t12.x, t3.y).toVar();
          const k = [w12.x.mul(w0.y), w0.x.mul(w12.y), w12.x.mul(w12.y), w3.x.mul(w12.y), w12.x.mul(w3.y)];
          const sum = a
            .mul(k[0])
            .add(b.mul(k[1]))
            .add(mid.mul(k[2]))
            .add(d.mul(k[3]))
            .add(e.mul(k[4]))
            .div(k[0].add(k[1]).add(k[2]).add(k[3]).add(k[4]));
          const lo = min(mid, min(min(a, b), min(d, e))),
            hi = max(mid, max(max(a, b), max(d, e)));
          const sh = sum.add(sum.sub(a.add(b).add(d).add(e).mul(0.25)).mul(this.sharpen));
          return vec4(clamp(sh, lo.sub(0.015), hi.add(0.015)), 1);
        })(),
        { depthTest: false, depthWrite: false },
      ),
    );
    this.screen.name = 'upscale';
    this.screen.renderOrder = -1000;
    this.screen.frustumCulled = false;
  }
  private px: N[] = [];

  resize(w: number, h: number, outW: number, outH: number) {
    this.outTexel.value.set(1 / outW, 1 / outH);
    if (w === this.w && h === this.h) return;
    this.w = w;
    this.h = h;
    this.texel.value.set(1 / w, 1 / h);
    this.ldr.setSize(w, h);
    this.levels.forEach((l, i) => {
      const a = Math.max(2, w >> (i + 1)),
        b = Math.max(2, h >> (i + 1));
      l.setSize(a, b);
      this.ups[i].setSize(a, b);
      this.px[i].value.set(1 / a, 1 / b);
    });
  }
  render(r: THREE.WebGPURenderer, dt: number, instant: boolean) {
    this.adapt.value = instant ? 1 : 1 - Math.exp(-dt * 1.7);
    for (const p of this.downPass) p.render(r);
    for (const p of this.upPass) p.render(r);
    const cur = this.exp[1 - this.flip],
      prev = this.exp[this.flip];
    this.expPrev.value = prev.texture;
    this.meter.render(r, cur);
    this.expCur.value = cur.texture;
    this.flip = 1 - this.flip;
    this.composite.render(r);
  }
  dispose() {
    for (const t of [...this.levels, ...this.ups, ...this.exp, this.ldr]) t.dispose();
  }
}
