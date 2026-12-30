import * as THREE from 'three/webgpu';
import {
  Break,
  Fn,
  If,
  Loop,
  abs,
  attribute,
  cameraProjectionMatrix,
  cameraViewMatrix,
  ceil,
  clamp as between,
  dot,
  exp,
  float,
  floor,
  fract,
  int,
  length,
  max,
  min,
  mix,
  pow,
  saturate,
  screenCoordinate,
  screenUV,
  select,
  smoothstep,
  sqrt,
  texture,
  texture3D,
  uniformArray,
  uniform,
  varyingProperty,
  vec2,
  vec3,
  vec4,
} from '../render/tsl';
import type { N } from '../render/tsl';
import type { V3 } from '../core/math';
import { clamp, lerp, sat, smooth } from '../core/math';
import { draw, makeTarget, rawMaterial } from '../render/gpu';
import { recheckTextures } from '../render/notes';
import type { RenderEngine } from '../render/engine';
import { LAYER } from '../render/shadows';
import { depthMode, makeCurve, toneWeight } from '../render/space';
import { CH } from '../sim/snapshot';
import type { Snapshot } from '../sim/snapshot';
import type { AircraftVisual } from '../aircraft/visual';
import type { Moisture } from './moist';
import { wander } from './plume';

/** Leading and trailing edge of the wing, z = a + b * |x| in the aircraft's axes, and where the wing ends. */
const LE = [-3.98, 0.9004],
  TE = [5.87, -0.3075],
  ROOT = 1.6,
  TIP = 6.8;
/** Extinction per metre of fully formed cloud in warm, moist air. */
const THICK = 1.8;
/** Rows of the list of numbers below. */
const ROWS = 10;

/**
 * Water that condenses in the low pressure around the aircraft: over the wings and in the vortices of a tight turn, and in the wide
 * region of low pressure that ends in a shock close to the speed of sound. The shape is that of the suction itself: cloud stands
 * wherever it exceeds what the air can bear without condensing (`Moisture.crit`), so it starts at the peaks of suction, swells as the
 * load grows and shrinks back the same way. It is one volume, seen in two parts: up to the skin of the aircraft where that is in the
 * way, and right through everywhere else, so that both meet without a seam.
 */
export class Vapour {
  /** everything that belongs into the main picture */
  readonly root = new THREE.Group();
  /** 1 when the camera looks at the cloud from behind, across the jets and the trails of the wing tips, -1 from elsewhere, 0 without cloud */
  order = 0;
  /** marks the cloud as something that moves with the aircraft, see `Plumes.distort` */
  readonly hold: THREE.Mesh;
  /**
   * camera in the aircraft's axes, extinction per metre | corners of the box around the cloud, softness of its edge, 1 above ground |
   * suction over the critical one: left wing, right wing, leading edge, vortices | height of the domes, separation 0..1, where the
   * shock stands on the wing, transonic 0..1 | the same for the body, its reach across, place of its shock, lift |
   * vortices: start, slope up, drift sideways, metres in which the cloud is gone behind the suction | drift of the large eddies, rise of the wake | drift of the small eddies | direction of the light
   */
  private readonly d = Array.from({ length: ROWS }, () => new THREE.Vector4());
  private readonly u = uniformArray(this.d, 'vec4');
  private readonly floor = uniform(0);
  /** the cloud as if nothing stood in it, in half the size of the main picture: it is far too soft to show the difference */
  private readonly soft = makeTarget(2, 2, { name: 'vapour' });
  private readonly point = uniform(new THREE.Vector2());
  private readonly own = new THREE.Scene();
  private readonly through: THREE.Mesh;
  /** each with the mesh of the aircraft that it covers; the canopy only counts when it is looked at through the cloud */
  private readonly skins: { mesh: THREE.Mesh; of: THREE.Mesh; glass: boolean }[] = [];
  private readonly drift = [0.13, 0.57, 0.31, 0.77, 0.24, 0.66];
  private t = 0;
  constructor(
    private readonly e: RenderEngine,
    private readonly ac: AircraftVisual,
  ) {
    const box = new THREE.BoxGeometry(1, 1, 1).translate(0.5, 0.5, 0.5),
      set = (m: THREE.Mesh, name: string) => {
        m.name = name;
        m.frustumCulled = false;
        m.layers.set(LAYER.MAIN);
        m.matrixAutoUpdate = false;
        return m;
      };
    this.own.matrixWorldAutoUpdate = false;
    this.own.add(set(new THREE.Mesh(box, this.around()), 'vapour'));
    e.extras.push({ scene: this.own, target: this.soft, camera: e.camera });
    this.through = set(new THREE.Mesh(box, this.behind()), 'vapour');
    this.hold = set(new THREE.Mesh(box, this.still()), 'vapour hold');
    this.hold.renderOrder = 1;
    const skin = ac.skins((clip, local) => this.before(clip, local));
    for (const glass of [false, true])
      for (const { mesh, of } of skin[glass ? 'glass' : 'air']) {
        set(mesh, 'vapour on skin').visible = false;
        this.skins.push({ mesh, of, glass });
        ac.root.add(mesh);
      }
    this.through.visible = this.hold.visible = false;
    this.root.name = 'vapour';
    this.root.add(this.through);
    e.scene.add(this.root);
    e.beforeMain.push((r) => this.draw(r));
  }
  private draw(r: THREE.WebGPURenderer) {
    if (!this.through.visible) return;
    const { width, height } = this.e,
      k = Math.min(1, Math.max(0.5, 640 / width)),
      w = Math.ceil(width * k),
      h = Math.ceil(height * k);
    if (this.soft.width !== w || this.soft.height !== h) {
      this.soft.setSize(w, h);
      recheckTextures();
    }
    (this.point.value as THREE.Vector2).set(1 / w, 1 / h);
    r.setClearColor(0x000000, 0);
    draw(r, this.soft, this.own, this.e.camera);
  }
  private rows(): N[] {
    return Array.from({ length: ROWS }, (_, k) => this.u.element(int(k)).toVar());
  }
  /**
   * Suction at a place in the aircraft's axes as a multiple of the critical one, minus 1: positive inside the cloud. x: wings and
   * vortices, y: body near the speed of sound. z and w: metres downstream of the end of the suction, for each.
   */
  private field(p: N, R: N[]): N {
    const X = abs(p.x).toVar(),
      [, , , load, wing, body, vort, big] = R,
      inner = max(float(ROOT).sub(X), 0).toVar(),
      le = X.mul(LE[1]).add(LE[0]).add(inner.mul(1.8)).toVar(),
      te = X.mul(TE[1]).add(TE[0]).toVar(),
      c = te.sub(le).toVar(),
      q = p.z.sub(le).toVar(),
      t = q.div(c).toVar(),
      wake = max(p.z.sub(te), 0).toVar(),
      k = saturate(t).mul(2).sub(1).toVar(),
      // the upper side of body and wing; behind the wing the air goes its own way
      top = mix(X.mul(X).mul(-0.115).add(0.86), X.mul(-0.085).add(0.59), smoothstep(1.2, 2.1, X))
        .sub(k.mul(k).mul(k.mul(k)).mul(0.17))
        .add(wake.mul(big.w)),
      h = p.y.sub(top).toVar(),
      up = max(h, 0).div(c.mul(0.12).add(0.1)).toVar(),
      // it reaches down to the skin, and behind the wing no lower than that
      thin = smoothstep(1.5, 4.5, X)
        .mul(0.2)
        .sub(0.35)
        .mul(smoothstep(-1.2, 0.1, p.z.sub(te)).mul(-0.85).add(1)),
      over = smoothstep(thin, thin.add(0.14), h).toVar(),
      // lift spread over the span like half an ellipse, less of it on the back of the body
      w = X.div(TIP + 0.15),
      share = sqrt(max(w.mul(w).oneMinus(), 0))
        .mul(smoothstep(0.1, 2, X).mul(0.42).add(0.58))
        .toVar(),
      dome = share
        .mul(smoothstep(-0.01, 0.2, t))
        .mul(saturate(t).mul(-0.4).add(1.08))
        .mul(exp(up.div(wing.x).negate())),
      // close to the speed of sound the suction keeps growing up to a shock that runs straight across the wing
      zs = min(wing.z, te).toVar(),
      lens = smoothstep(1.3, 2, X)
        .mul(smoothstep(0, 0.45, q))
        .mul(
          saturate(q.div(max(zs.sub(le), 0.3)))
            .mul(0.5)
            .add(0.5),
        )
        .mul(smoothstep(TIP + 0.1, TIP - 0.9, X))
        .mul(exp(up.mul(-1.05))),
      edge = smoothstep(-0.01, 0.05, t)
        .mul(exp(max(t, 0).mul(-3.4)))
        .mul(smoothstep(TIP + 0.1, TIP - 0.5, X))
        .mul(exp(up.mul(-1.6)));
    // vortices from the noseband, the shoulders of the intakes and the roots of the wings, wound up more loosely the further they go
    const s = p.z.sub(vort.x).toVar(),
      z = p.z.add(2.6).toVar(),
      cx = X.sub(min(z.mul(0.26), z.mul(0.05)).add(2.05))
        .sub(vort.z.mul(s).mul(p.x.sign()))
        .toVar(),
      cy = p.y.sub(max(z.add(3), 0).mul(vort.y).add(0.45)).toVar(),
      // they wind like any vortex, and no two of them alike
      ph = p.z
        .mul(0.15)
        .add(big.z)
        .mul(2 * Math.PI)
        .add(p.x.sign().mul(0.9))
        .toVar(),
      sway = smoothstep(0, 5, s).mul(0.055).toVar(),
      wx = cx.add(ph.mul(2).sin().add(ph.mul(3).add(1.3).sin()).mul(sway)),
      wy = cy.add(ph.mul(2).cos().add(ph.mul(3).add(0.4).cos()).mul(sway)),
      rc = max(s, 0).mul(0.057).add(0.1).mul(wing.y.mul(1.55).add(1)).mul(ph.add(2).sin().mul(0.16).add(1)).toVar(),
      core = min(exp(wx.mul(wx).add(wy.mul(wy)).div(rc.mul(rc)).mul(-0.8)).mul(load.w), wing.y.mul(1.5).add(1.6))
        .mul(smoothstep(-0.9, 3.9, s))
        .mul(exp(max(p.z.sub(1.8), 0).mul(-0.27)));
    const side = select(p.x.lessThan(0), load.x, load.y),
      a = mix(dome, lens, wing.w).mul(side).add(edge.mul(load.z)).mul(over).add(core).sub(1);
    // the low pressure around the whole body: wide, highest just ahead of the shock, and stronger on the side of the lift
    const y = p.y.sub(0.1),
      r2 = X.mul(X).add(y.mul(y)).toVar(),
      zb = body.z.add(r2.mul(0.004)).toVar(),
      b = body.x
        .mul(saturate(p.z.sub(zb).div(13).add(1)))
        .mul(exp(r2.mul(-0.1)).mul(0.28).add(1))
        .div(r2.div(body.y.mul(body.y)).add(1))
        .mul(y.div(r2.add(1).sqrt()).mul(body.w).add(1))
        .sub(1);
    return vec4(a, b, max(p.z.sub(mix(te, zs, wing.w)), 0), max(p.z.sub(zb), 0));
  }
  /** How much water has condensed, 0..1: the field with everything that turbulence does to it. */
  private water(p: N, f: N, R: N[]): N {
    const eddy = (q: N) => texture3D(this.e.turbulence, q).level(0),
      [, , , , wing, , vort, big, small] = R,
      a = eddy(p.mul(vec3(0.27, 0.27, 0.15)).add(big.xyz)).toVar(),
      n = eddy(p.yxz.mul(vec3(1.25, 1.25, 0.32)).add(small.xyz)).toVar(),
      rag = a.r.sub(0.5).mul(2).add(n.g.sub(0.5).mul(0.35)).toVar(),
      web = a.a.mul(0.6).add(n.a.mul(0.75)).toVar(),
      // smooth where the air has just come over the edge, torn into threads behind the wing
      lost = f.z.div(vort.w).toVar(),
      out = abs(p.x).sub(2.4),
      wound = exp(out.mul(out).mul(-1.1))
        .mul(smoothstep(-2.6, 0.5, p.z))
        .mul(wing.w.oneMinus())
        .mul(0.55),
      wild = saturate(lost.mul(0.8).add(wing.y).add(wound)).toVar(),
      threads = web.mul(web).mul(1.5).toVar(),
      A = smoothstep(0, mix(R[1].w, small.w, wild), f.x.add(rag.mul(wild.mul(0.85).add(0.14))).sub(lost.mul(0.2)))
        .mul(exp(lost.mul(-0.5)))
        .mul(mix(float(1), threads, wild.mul(0.8).add(0.2))),
      // the shock dries the air at once, but for thin streaks that last a little longer
      gone = f.w.div(mix(float(0.2), float(1.7), saturate(n.r.add(a.g).sub(0.72).mul(1.6)))).toVar(),
      lobes = float(0).toVar();
    If(R[5].x.greaterThan(0.9), () => {
      lobes.assign(
        eddy(p.mul(vec3(0.085, 0.085, 0.05)).add(big.xyz))
          .b.sub(0.5)
          .mul(0.3)
          .add(a.r.sub(0.5).mul(0.08)),
      );
    });
    const B = smoothstep(0, 0.45, f.y.add(lobes).sub(gone.mul(0.12)))
      .mul(exp(gone.negate()))
      .mul(mix(float(1), threads, 0.16));
    return A.oneMinus().mul(B.mul(0.45).oneMinus()).oneMinus();
  }
  /** Dither that starts every ray at a different depth, and at another one in the next frame. */
  private grain(): N {
    return fract(
      fract(dot(floor(screenCoordinate.xy), vec2(0.06711056, 0.00583715)))
        .mul(52.9829189)
        .add(floor(this.e.frame.time.mul(60)).mul(0.618)),
    );
  }
  /**
   * Light and opacity gathered along the ray that ends at `vL`, in the aircraft's axes. `skin`: the ray ends on the aircraft, where the
   * cloud is often a thin layer, so the steps get shorter towards it.
   */
  private march(vL: N, skin: boolean): N {
    const { light, atm } = this.e,
      R = this.rows(),
      o = R[0].xyz.toVar(),
      v = vL.sub(o).toVar(),
      far = length(v).toVar(),
      d = v.div(max(far, 1e-4)).toVar(),
      inv = vec3(1).div(d.add(vec3(1e-5))),
      a = R[1].xyz.sub(o).mul(inv).toVar(),
      b = R[2].xyz.sub(o).mul(inv).toVar(),
      lo = min(a, b),
      hi = max(a, b),
      t0 = max(max(lo.x, lo.y), max(lo.z, 0)).toVar(),
      whole = max(min(min(hi.x, hi.y), min(hi.z, far)).sub(t0), 0).toVar(),
      sum = vec3(0).toVar(),
      clear = float(1).toVar(),
      mid = float(0).toVar(),
      from = whole.toVar(),
      to = float(0).toVar();
    // how far below the critical suction turbulence can still make cloud: positive wherever there may be some
    const room = (f: N): N =>
      max(
        saturate(f.z.div(R[6].w).mul(0.8).add(R[4].y).add(0.35)).mul(0.62).add(0.12).add(f.x).sub(f.z.mul(0.12)),
        f.y.sub(f.w.mul(0.3)).add(0.2),
      );
    // first find the stretch of the ray that matters: suction has no small features
    const rough = between(ceil(whole.mul(0.8)), 4, 18).toVar(),
      h = whole.div(rough).toVar();
    Loop({ start: int(0), end: int(rough), type: 'int', condition: '<', name: 'j' }, ({ j }: { j: N }) => {
      const t = float(j).add(0.5).mul(h).toVar();
      If(room(this.field(o.add(d.mul(t.add(t0))), R).toVar()).greaterThan(-0.3), () => {
        from.assign(min(from, t.sub(h)));
        to.assign(t.add(h));
      });
    });
    t0.addAssign(max(from, 0));
    const span = max(min(to, whole).sub(max(from, 0)), 0).toVar(),
      most = skin ? 30 : 44,
      fine = max(span.div(most), 0.16).toVar(),
      t = this.grain().mul(fine).mul(0.8).add(t0).toVar(),
      end = t0.add(span).toVar(),
      dt = fine.toVar();
    If(span.greaterThan(0.01), () => {
      const sun = R[9].xyz.toVar(),
        D = this.ac.rot.mul(d).toVar(),
        E = light.lightAt(this.ac.altitude).mul(this.ac.sunVis).toVar(),
        mu = dot(d, sun),
        hg = (g: number) =>
          float((1 - g * g) / (4 * Math.PI)).div(pow(max(float(1 + g * g).sub(mu.mul(2 * g)), 1e-3), 1.5)),
        ahead = hg(0.72).mul(0.5).add(hg(0.15).mul(0.5)).toVar(),
        over = light.skyDiffuse(vec3(0, 1, 0)).toVar(),
        under = light.skyDiffuse(vec3(0, -1, 0)).toVar(),
        // the afterburners light it from behind, the tail far more than the front
        fire = this.ac.spill.mul(vec3(0.16, 0.19, 0.28)),
        zenith = vec3(this.ac.rot.element(0).y, this.ac.rot.element(1).y, this.ac.rot.element(2).y),
        air = this.e.shadows.air,
        put = this.ac.rot;
      Loop({ start: int(0), end: int(most), type: 'int', condition: '<' }, () => {
        const p = o.add(d.mul(t)).toVar(),
          f = this.field(p, R).toVar(),
          near = room(f).toVar();
        dt.assign(max(fine, min(near.mul(-0.7), 0.8)));
        If(near.greaterThan(0), () => {
          const w = this.water(p, f, R)
            // nothing right before the eye
            .mul(smoothstep(0.35, 2.2, t))
            .toVar();
          If(w.greaterThan(0.004), () => {
            // how deep the light has to come through the cloud
            const g1 = this.field(p.add(sun.mul(0.4)), R),
              g2 = this.field(p.add(sun.mul(1.3)), R),
              thick = (g: N) => max(smoothstep(0, 0.6, g.x), smoothstep(0, 0.6, g.y)),
              way = thick(g1).mul(0.7).add(thick(g2).mul(1.3)).add(w.mul(0.2)).mul(R[0].w).toVar(),
              c = air.coords(put.mul(p).add(air.center), float(0.05)).toVar(),
              lit = texture(air.depth, c.xy).compare(c.z).mul(0.75).add(0.25),
              deep = saturate(max(f.x, f.y).mul(0.6)),
              flame = p.sub(vec3(0, -0.1, 11.8)).toVar(),
              high = dot(p.sub(vec3(0, 0.5, 1)), zenith)
                .mul(0.18)
                .add(0.55),
              // no further than to the end of the ray
              take = exp(
                w
                  .mul(min(dt, end.sub(t)))
                  .mul(R[0].w)
                  .negate(),
              )
                .oneMinus()
                .mul(clear)
                .toVar(),
              // light that has been scattered more than once needs cloud all around
              glow = E.mul(lit)
                .mul(
                  ahead
                    .mul(exp(way.negate()))
                    .add(exp(way.mul(-0.28)).mul(saturate(max(f.x, f.y).add(0.1)).mul(0.13).add(0.04))),
                )
                .add(mix(under, over, saturate(high)).mul(deep.mul(-0.45).add(1)))
                .add(fire.div(dot(flame, flame).add(6)));
            sum.addAssign(glow.mul(take));
            mid.addAssign(t.mul(take));
            clear.subAssign(take);
          });
        });
        t.addAssign(dt);
        If(clear.lessThan(0.015).or(t.greaterThan(end)), () => {
          Break();
        });
      });
      // haze and cloud in between
      const full = clear.oneMinus().toVar(),
        q = atm.veil(mid.div(max(full, 1e-4)), screenUV),
        // the picture counts its samples by brightness, see `toned`: this keeps the cloud as transparent as it is
        behind = skin ? float(0.18) : light.env(D, float(0.2)),
        W = (skin ? behind : max(behind.r, max(behind.g, behind.b))).mul(toneWeight).add(1).reciprocal(),
        s = W.div(clear.add(full.mul(W)));
      sum.assign(sum.mul(q.T).add(q.L.mul(full)).mul(s));
      clear.assign(full.mul(s).oneMinus());
    });
    return vec4(sum, clear.oneMinus());
  }
  /** Corner of the box in the aircraft's axes and on screen. Close to the ground its underside is held above it, or the ground would hide it. */
  private corner(vL: N): N {
    const curve = makeCurve(this.e.frame),
      { rel, rot } = this.ac;
    return Fn(() => {
      const p = mix(this.u.element(int(1)).xyz, this.u.element(int(2)).xyz, attribute('position', 'vec3')),
        w = rot.mul(p).add(rel).add(this.e.frame.camPos).toVar();
      w.y.assign(max(w.y, this.floor));
      vL.assign(rot.transpose().mul(w.sub(this.e.frame.camPos).sub(rel)));
      return cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(curve(w), 1)));
    })();
  }
  private around() {
    const vL = varyingProperty('vec3', 'vaL');
    return veil('vapour', this.corner(vL), Fn(() => this.march(vL, false))(), THREE.BackSide);
  }
  private before(clip: N, local: N) {
    // a hair in front of the skin itself
    const near = depthMode.reversed ? clip.z.mul(1.0006) : clip.z.sub(clip.w.sub(clip.z).mul(0.0006));
    return veil('vapour on skin', vec4(clip.xy, near, clip.w), Fn(() => this.march(local, true))(), THREE.FrontSide);
  }
  /** Wherever nothing of the aircraft or the country is nearer. */
  private behind() {
    // four taps between the points take out the dither
    const tap = (x: number, y: number) => texture(this.soft.texture, screenUV.add(this.point.mul(vec2(x, y)))),
      sum = tap(-0.8, -0.8).add(tap(0.8, -0.8)).add(tap(-0.8, 0.8)).add(tap(0.8, 0.8)).mul(0.25);
    return veil('vapour', this.corner(varyingProperty('vec3', 'vbL')), sum, THREE.BackSide);
  }
  /** Where the cloud hides the scenery, for the motion blur. */
  private still() {
    const m = rawMaterial(
      'vapour hold',
      this.corner(varyingProperty('vec3', 'vhL')),
      vec4(-9, -9, -9, smoothstep(0.03, 0.3, texture(this.soft.texture, screenUV).a)),
      { transparent: true, blending: THREE.CustomBlending, depthWrite: false, depthTest: false, side: THREE.BackSide },
    );
    m.blendSrc = m.blendDst = THREE.OneFactor;
    m.blendEquation = THREE.MaxEquation;
    return m;
  }
  update(v: Snapshot, o: Moisture, pos: THREE.Vector3, rot: THREE.Quaternion, dt: number) {
    const { d, drift: D, e } = this,
      t = (this.t += dt),
      speed = v[CH.tas],
      M = v[CH.mach],
      alpha = v[CH.alpha],
      sep = smooth(0.3, 0.62, Math.abs(alpha)),
      // no two wings carry quite the same: slip and roll, and the air itself
      lean = clamp(v[CH.beta] * 1.6 + v[CH.p] * 0.05, -0.35, 0.35),
      gust = (k: number, a: number) => 1 + a * (0.6 * wander(t * 1.7, k) + 0.4 * wander(t * 7.3, k + 5)),
      L = o.wing * (1 - lean) * gust(41, 0.1),
      Rr = o.wing * (1 + lean) * gust(42, 0.1),
      V = o.core * gust(43, 0.15),
      B = o.shock * gust(44, 0.06),
      Q = o.edge * gust(45, 0.08),
      most = Math.max(L, Rr) * 1.05,
      near = V > 1 || most + Q * 0.5 > 0.95 || Q > 0.95,
      wide = B > 0.97,
      on = (near || wide) && o.water > 0.3;
    this.through.visible = this.hold.visible = on;
    const slow = (u: number) => u * (1 - Math.exp(-speed / u)),
      run = (i: number, r: number) => (D[i] = (((D[i] + r * dt) % 1) + 1) % 1);
    run(0, 0.23);
    run(1, 0.31);
    run(2, -slow(58) * 0.15);
    run(3, 0.61);
    run(4, -0.47);
    run(5, -slow(34) * 0.32);
    // where the camera is, in the aircraft's axes
    const back = _q.copy(rot).invert(),
      cam = _c.copy(e.camera.position).sub(pos).applyQuaternion(back),
      outside = cam.z > -4.5;
    this.order = on ? (cam.z > 6 ? 1 : -1) : 0;
    this.through.renderOrder = outside ? 61 : 56;
    for (const { mesh, of, glass } of this.skins) {
      mesh.visible = on && of.visible && (outside || !glass);
      mesh.renderOrder = this.through.renderOrder;
    }
    if (!on) return;
    const H = 2.9 * (1 + 0.35 * sep),
      reach = lerp(5, 19, smooth(0.945, 1, M)),
      zb = lerp(2.4, 5.6, smooth(0.93, 1.01, M)) + 0.25 * wander(t * 2.3, 47),
      fade = lerp(1, 3, smooth(0.5, 0.95, o.rh)),
      lift = clamp(v[CH.CL] * 1.1, -0.8, 0.8);
    // the box around all of it
    const lo: V3 = [0, 9, 9],
      hi: V3 = [0, -9, -9],
      grow = (x: number, y0: number, y1: number, z0: number, z1: number) => {
        hi[0] = Math.max(hi[0], x);
        lo[1] = Math.min(lo[1], y0);
        hi[1] = Math.max(hi[1], y1);
        lo[2] = Math.min(lo[2], z0);
        hi[2] = Math.max(hi[2], z1);
      };
    const climb = Math.tan(clamp(alpha, -0.7, 0.7)) * 0.55,
      start = lerp(-3, -8.7, sep),
      top = 0.8 + H * Math.log(Math.max(most + 0.35 * Q + 0.25 + 0.7 * sep, 1.15)) + 0.35;
    if (near) {
      const end = 5.4 + fade * (2.4 + 1.5 * sep);
      grow(TIP + 0.25, -0.45, top + Math.max(0, climb) * (end - 5.4), Math.min(start, -3), end);
    }
    if (wide) {
      const r = reach * Math.sqrt(Math.max(0.05, B * (1 + Math.abs(lift)) * 1.1 - 1)) + 0.6;
      grow(r, 0.1 - r, 0.1 + r, zb - 13 * Math.min(0.85, 1 - 0.75 / B) - 0.5, zb + r * r * 0.004 + 3);
    }
    lo[0] = -hi[0];
    const s = _s.copy(e.light.dir.value as THREE.Vector3).applyQuaternion(back);
    d[0].set(cam.x, cam.y, cam.z, THICK * sat(o.water / 17) ** 0.8 * (1 + 0.7 * o.sonic));
    d[1].set(lo[0], lo[1], lo[2], lerp(1.25, 0.42, o.sonic));
    d[2].set(hi[0], hi[1], hi[2], 0);
    d[3].set(L, Rr, Q, V);
    d[4].set(H, sep, lerp(0.6, 5.2, smooth(0.87, 1.02, M)) + 0.12 * wander(t * 3.1, 48), o.sonic);
    d[5].set(B, reach, zb, lift);
    d[6].set(start, 0.35 * Math.sin(clamp(alpha, -0.2, 0.8)), -0.4 * v[CH.beta], lerp(fade, 0.22, o.sonic));
    d[7].set(D[0], D[1], D[2], climb);
    d[8].set(D[3], D[4], D[5], lerp(1.9, 0.8, sat((V - 1.4) / 2.4)));
    d[9].set(s.x, s.y, s.z, 0);
    this.floor.value = v[CH.groundH] + 0.15;
  }
}
/** Thin cloud: hides what is behind it by its own opacity. */
function veil(name: string, vertex: N, fragment: N, side: THREE.Side) {
  const m = rawMaterial(name, vertex, fragment, {
    transparent: true,
    blending: THREE.CustomBlending,
    depthWrite: false,
    side,
  });
  m.blendSrc = THREE.OneFactor;
  m.blendDst = THREE.OneMinusSrcAlphaFactor;
  m.blendEquation = THREE.AddEquation;
  return m;
}
const _c = new THREE.Vector3(),
  _s = new THREE.Vector3(),
  _q = new THREE.Quaternion();
