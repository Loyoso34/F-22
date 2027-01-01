import * as THREE from 'three/webgpu';
import {
  Fn,
  If,
  abs,
  atan,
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
  normalize,
  saturate,
  select,
  sign,
  cos,
  sin,
  smoothstep,
  sqrt,
  step,
  texture,
  vec2,
  vec3,
} from '../../render/tsl';
import type { N } from '../../render/tsl';
import type { AssetLoader } from '../../core/assets';
import { readGlb } from '../../core/assets';
import { dataTexture } from '../../render/gpu';
import { KIND } from '../materials';
import type { Surf } from '../materials';
import { AircraftVisual } from '../visual';
import type { AircraftAssets } from '../visual';
import type { Manifest57 } from './manifest';
import { Rig57 } from './rig';
import { KIND57, METAL, SURFACES57 } from './surfaces';

export interface Assets57 extends AircraftAssets {
  man: Manifest57;
  camo: THREE.DataTexture;
}
export async function load57(a: AssetLoader): Promise<Assets57> {
  const [man, glb, l, m, c, k] = await Promise.all([
    a.json<Manifest57>('aircraft/su57.json'),
    a.bytes('aircraft/su57.glb'),
    a.rdt('aircraft/su57_lines.rdt'),
    a.rdt('aircraft/su57_mask.rdt'),
    a.rdt('aircraft/su57_cockpit.rdt'),
    a.rdt('aircraft/su57_camo.rdt'),
  ]);
  const geo = await readGlb(glb),
    o = { mip: true, aniso: 8, once: true };
  return {
    man,
    geo,
    lines: dataTexture(l.data, l.w, l.h, THREE.RedFormat, THREE.UnsignedByteType, o),
    mask: dataTexture(m.data, m.w, m.h, THREE.RGBAFormat, THREE.UnsignedByteType, o),
    atlas: dataTexture(c.data, c.w, c.h, THREE.RGFormat, THREE.UnsignedByteType, o),
    camo: dataTexture(k.data, k.w, k.h, THREE.RGFormat, THREE.UnsignedByteType, o),
  };
}

/** Linear colours of the paints, measured in the photographs against the pale radome. The numbers are the share of the way from light to dark the camouflage map gives them. */
const P = {
  light: vec3(0.66, 0.635, 0.57),
  blue: vec3(0.056, 0.1, 0.133),
  grey: vec3(0.243, 0.281, 0.288),
  slate: vec3(0.04, 0.072, 0.081),
  fresh: vec3(0.67, 0.655, 0.6),
  beige: vec3(0.442, 0.441, 0.378),
  drab: vec3(0.336, 0.342, 0.293),
  belly: vec3(0.066, 0.08, 0.11),
  flap: vec3(0.161, 0.204, 0.241),
  pale: vec3(0.72, 0.74, 0.68),
};
const CLEAR = { outer: vec3(0.8, 0.815, 0.81), inner: vec3(0.97, 0.975, 0.97) };

/** The Su-57: its own skin, paint and bare engine sections on the frame that all aircraft share. */
export class Visual57 extends AircraftVisual {
  declare readonly man: Manifest57;
  declare readonly assets: Assets57;
  protected override makeRig() {
    return new Rig57(this.man);
  }
  protected override get surfaces(): Record<string, Surf> {
    return SURFACES57;
  }
  protected override get density() {
    return 200;
  }
  /** Clear acrylic with a very light smoke; its anti-radar coating only shows as a faint play of colours. */
  protected override get tint() {
    return CLEAR;
  }
  protected override film(nv: N): N {
    const play = vec3(sin(nv.mul(8)), sin(nv.mul(8).add(2.1)), sin(nv.mul(8).add(4.2)));
    return vec3(0.94, 0.97, 1).add(play.mul(0.07).mul(nv));
  }

  // ---------------------------------------------------------------- paint
  /** Share of dark paint at this place of the skin: cells stay sharp when they are large and turn into their mean when they are small. */
  private cells(raw: N, cls: N) {
    const M = this.man,
      C = M.camo,
      z = raw.z.div(M.scale).add(M.sref),
      y = raw.x.div(M.scale),
      up = raw.y.div(M.scale).add(M.zref);
    const h = abs(y).sub(C.fin_y).mul(C.fin_e[1]).add(up.sub(C.fin_z).mul(C.fin_e[2])),
      outer = cls.lessThan(2.5),
      row = select(
        y.greaterThan(0),
        select(outer, C.rows.foR, C.rows.fiR) as N,
        select(outer, C.rows.foL, C.rows.fiL) as N,
      ),
      fin = cls.greaterThan(1.5).and(cls.lessThan(3.5));
    const t = select(
      fin,
      vec2(z.sub(C.fin_s0).div(C.cf).add(C.fin_x), h.div(C.cf).add(row)),
      vec2(z.div(C.cs), y.add(7.1).div(C.cy)),
    ).toVar();
    const size = vec2(C.w, C.h),
      dx = dFdx(t).toVar(),
      dy = dFdy(t).toVar(),
      w = clamp(abs(dx).add(abs(dy)), 1e-4, 1),
      q = floor(t.add(0.5)),
      at = q.add(clamp(t.sub(q).div(w), -0.5, 0.5));
    const c = texture(this.assets.camo, at.div(size)).grad(dx.div(size), dy.div(size));
    return select(cls.greaterThan(0.5).and(cls.lessThan(1.5)), c.g, c.r);
  }
  private paint(raw: N, cls: N, pale: N) {
    const c = this.cells(raw, cls).toVar(),
      ramp = (stops: [number, N][]) => {
        let o: N = stops[0][1];
        for (let i = 1; i < stops.length; i++)
          o = mix(o, stops[i][1], saturate(c.sub(stops[i - 1][0]).div(stops[i][0] - stops[i - 1][0])));
        return o;
      };
    const col = ramp([
      [0, P.light],
      [1, P.blue],
    ]).toVar();
    If(cls.greaterThan(0.5), () => {
      col.assign(
        ramp([
          [0, P.fresh],
          [0.368, P.beige],
          [0.536, P.drab],
          [1, P.belly],
        ]),
      );
    });
    If(cls.greaterThan(1.5), () => {
      col.assign(
        select(
          cls.lessThan(2.5),
          ramp([
            [0, P.light],
            [0.636, P.grey],
            [1, P.slate],
          ]),
          ramp([
            [0, P.light],
            [1, P.blue],
          ]),
        ),
      );
    });
    // dielectric panels; the one in the starboard leading edge is painted over on the underside
    const over = cls
      .greaterThan(0.5)
      .and(cls.lessThan(1.5))
      .and(raw.x.greaterThan(0))
      .and(raw.z.greaterThan(-3))
      .and(raw.z.lessThan(0.6));
    col.assign(mix(col, select(over, P.flap, P.pale), pale));
    col.assign(select(cls.greaterThan(3.5), select(cls.lessThan(4.5), P.pale, P.light), col));
    return col;
  }
  /** Markings: distance from an edge, in colours that follow from the place in the sheet. */
  private marking(v: ReturnType<AircraftVisual['vertex']>, paint: N, on: N) {
    const K = this.man.marks,
      at = v.uv1.mul(K.size).toVar(),
      d = texture(this.assets.lines, v.uv1).r.toVar(),
      fw = max(fwidth(d), 0.012).toVar(),
      edge = (e: number) => saturate(d.sub(e).div(fw).add(0.5)),
      [[y0, A], [y1, B]] = K.rows,
      from = (r: [string, number][], n: string) => r.find((x) => x[0] === n)![1] - 2;
    const second = step(y1 - 2, at.y),
      used = step(y0 - 2, at.y).mul(on).toVar(),
      first = (n: string, next: string | null) =>
        step(from(A, n), at.x)
          .mul(next ? step(at.x, from(A, next)) : float(1))
          .mul(second.oneMinus());
    const c = paint.toVar(),
      put = (col: N, m: N) => c.assign(mix(c, col, m.mul(used)));
    const white = vec3(0.78, 0.78, 0.76),
      black = vec3(0.012, 0.012, 0.013);
    put(white, edge(0.5).mul(first('white', 'star')));
    const warn = first('warn', 'blue'),
      blue = first('blue', 'heat'),
      heat = first('heat', null),
      last = step(from(B, 'red'), at.x);
    put(vec3(0.75, 0.28, 0.02), edge(0.25).mul(warn));
    put(black, edge(0.75).mul(warn));
    put(vec3(0.012, 0.022, 0.1), edge(0.25).mul(blue));
    put(white, edge(0.75).mul(blue));
    put(vec3(0.85, 0.36, 0.012), edge(0.25).mul(heat));
    put(vec3(0.25, 0.005, 0.005), edge(0.75).mul(heat));
    put(mix(black, vec3(0.42, 0.05, 0.03), last), edge(0.5).mul(second));
    // stars: a red line, white, blue and red again, measured inward from the edge
    const S = Object.values(K.stars).sort((a, b) => a[0] - b[0]),
      pick = (i: number) =>
        select(at.x.lessThan(S[1][0] - 2), float(S[0][i]), select(at.x.lessThan(S[2][0] - 2), float(S[1][i]), float(S[2][i])));
    const reach = pick(2).mul(2).toVar(),
      k = pick(3).toVar(),
      m = d.sub(0.5).mul(reach).toVar(),
      mw = fw.mul(reach).toVar(),
      star = first('star', 'warn').toVar(),
      band = (e: number, col: N) => put(col, saturate(m.sub(k.mul(e)).div(mw).add(0.5)).mul(star));
    const red = vec3(0.5, 0.012, 0.016);
    band(0, red);
    band(0.006, white);
    band(0.05, vec3(0.012, 0.022, 0.1));
    band(0.078, red);
    return { c, used };
  }

  // ---------------------------------------------------------------- engines
  /** Place on an engine: angle about its axis, 0 outboard and a quarter turn up, and distance from it. */
  private around(raw: N) {
    const O = this.man.nozzle,
      x = abs(raw.x).sub(raw.z.sub(O.pivot[2]).mul(O.dir[0]).add(O.pivot[0])),
      y = raw.y.sub(O.pivot[1]);
    return { phi: atan(y, x), r: length(vec2(x, y)) };
  }
  /**
   * Titanium and steel that has seen heat. Oxide layers give tempering colours - straw, bronze, purple, blue - which follow the
   * temperature of the wall; rain and oil have drawn streaks around the tubes.
   */
  private metalled(raw: N, cls: N, base: N, w: N) {
    const { noise } = this.ctx,
      { phi } = this.around(raw),
      z = raw.z,
      a = phi.mul(0.5).toVar(); // metres around a tube of half a metre
    const flow = texture(noise, vec2(z.mul(1.9), a.mul(0.33))).toVar(),
      fine = texture(noise, vec2(z.mul(7.3), a.mul(0.61))).toVar(),
      blot = texture(noise, vec2(z.mul(0.55), a.mul(0.7))).toVar();
    const is = (k: number) => step(abs(cls.sub(k)), 0.5);
    const rib = is(METAL.rib).toVar(),
      tube = is(METAL.tube).toVar(),
      ring = is(METAL.ring).toVar(),
      flap = is(METAL.flap).toVar(),
      shell = rib.add(tube).toVar();
    const c = base.toVar(),
      rough = float(0).toVar();
    // tempering: how far the colour has run from straw over bronze and purple to blue
    const heat = blot.r.mul(0.6).add(flow.g.mul(0.5)).sub(0.15).toVar();
    const straw = vec3(0.64, 0.5, 0.33),
      bronze = vec3(0.44, 0.3, 0.215),
      purple = vec3(0.31, 0.235, 0.25),
      blue = vec3(0.17, 0.24, 0.34),
      temper = (t: N) =>
        mix(
          mix(mix(base, straw, smoothstep(0.1, 0.35, t)), bronze, smoothstep(0.35, 0.6, t)),
          mix(purple, blue, smoothstep(0.75, 0.95, t)),
          smoothstep(0.62, 0.8, t),
        );
    c.assign(mix(c, temper(heat.add(smoothstep(4.1, 2.6, z).mul(0.1)).min(0.74)), rib.mul(0.6).add(tube.mul(0.4))));
    // overlapping plates: two rows around the joint to the nozzle with a narrow band between them, each plate from another sheet
    const fore = step(z, 5.49).toVar(),
      band = step(5.49, z).mul(step(z, 5.6)).mul(ring).toVar(),
      count = mix(float(32), float(24), fore),
      turns = phi.mul(count.div(2 * Math.PI)).add(fore.mul(0.5)),
      id = floor(turns),
      h = fract(sin(id.mul(12.99).add(fore.mul(78.2))).mul(4375.5)).toVar(),
      f = fract(turns),
      line = (mm: N, half: number) => saturate(w.mul(0.5).add(half).sub(mm).div(w)).mul(saturate(float(half * 2).div(w))),
      gap = line(min(f, f.oneMinus()).mul(float(2 * Math.PI * 590).div(count)), 1).mul(band.oneMinus());
    c.assign(mix(c, mix(temper(h.mul(0.92).add(heat.mul(0.12))), blue, band.mul(0.6)), ring.mul(0.62)));
    c.mulAssign(h.mul(7.3).fract().sub(0.5).mul(ring).mul(0.5).add(1));
    c.assign(mix(c, temper(heat.mul(0.6).add(0.4)), flap.mul(0.4)));
    // joints: rings with a row of rivets on either side, and a few seams along the shell
    const pitch = z.sub(4.187).div(0.505),
      dz = abs(pitch.sub(floor(pitch.add(0.5)))).mul(505),
      turn = phi.add(0.35).mul(3 / Math.PI),
      dphi = abs(turn.sub(floor(turn.add(0.5)))).mul((Math.PI / 3) * 620),
      dots = length(vec2(dz.sub(16), fract(a.mul(1.24 / 0.03)).sub(0.5).mul(30)));
    const cut = max(
      max(line(dz, 0.8), line(dphi, 0.8)).mul(shell),
      max(gap.mul(ring), smoothstep(3, 1.5, dots).mul(saturate(float(2.5).div(w))).mul(shell).mul(0.7)),
    );
    c.mulAssign(flow.r.sub(0.5).mul(0.35).add(fine.r.sub(0.5).mul(0.4)).add(1));
    c.mulAssign(cut.mul(0.75).oneMinus());
    // the front shell is corrugated around the engine; the ribs are no longer drawn where they would fall between the pixels
    const wave = z.mul((2 * Math.PI) / 0.098),
      show = smoothstep(60, 20, w).toVar(),
      tilt = cos(wave).mul(rib).mul(show).mul(0.13).toVar(); // full below, where the sheet is thinner; hardly more than a ripple above
    // soot and oil cover the underside almost black, thinnest on the crests of the ribs
    const low = smoothstep(0.2, -0.65, abs(phi.add(Math.PI / 2)).sub(Math.PI / 2).add(blot.g.sub(0.5).mul(0.5))).toVar();
    const soot = mix(vec3(0.135, 0.115, 0.1), vec3(0.3, 0.235, 0.18), sin(wave).mul(0.5).add(0.5).mul(show).add(show.oneMinus().mul(0.5)))
      .mul(rib)
      .add(vec3(0.05, 0.047, 0.045).mul(tube))
      .add(vec3(0.24, 0.25, 0.26).mul(ring))
      .add(vec3(0.085, 0.088, 0.092).mul(flap))
      .add(vec3(0.3).mul(is(METAL.hub)));
    c.mulAssign(mix(vec3(1), soot, low));
    tilt.mulAssign(low.mul(0.72).add(0.28));
    rough.assign(fine.g.sub(0.5).mul(0.2).add(blot.b.sub(0.5).mul(0.2)).add(low.mul(0.16)));
    return { c, rough, tilt };
  }

  // ---------------------------------------------------------------- airframe and landing gear
  protected override exterior(v: ReturnType<AircraftVisual['vertex']>) {
    const { light, shadows, noise } = this.ctx,
      M = this.man;
    return Fn(() => {
      const s = this.surface(v),
        kind = s.B.y.toVar(),
        cls = s.B.z.toVar();
      const alb = s.A.rgb.toVar(),
        rough = s.A.w.toVar(),
        metal = s.B.x.toVar(),
        emis = vec3(0).toVar(),
        ao = v.ao.mul(v.ao).toVar(),
        n = s.N.toVar();
      const is = (k: number) => step(abs(kind.sub(k)), 0.5);
      const isSkin = is(KIND.SKIN).toVar(),
        isMetal = is(KIND57.METAL).toVar();
      const nTex = texture(noise, v.raw.xz.mul(0.31).add(v.raw.y.mul(0.17))).toVar(),
        nFine = texture(noise, v.raw.xz.mul(2.7).add(v.raw.yy.mul(vec2(1.9, 1.3)))).toVar();
      // --- seams, covers and fasteners from the line map, millimetres
      const px = v.uv.mul(M.marks.size),
        w = max(length(vec2(length(dFdx(px)), length(dFdy(px)))).mul(1000 / this.density / 1.41), 0.35).toVar(),
        wr = max(s.dist.mul(this.ctx.frame.pixel).mul(1000), 0.35).toVar(); // the same for surfaces without a chart
      const d = texture(this.assets.lines, v.uv).r.mul(24).toVar(),
        mk = texture(this.assets.mask, v.uv).toVar(),
        pale = saturate(
          mk.r
            .sub(0.5)
            .div(max(fwidth(mk.r), 0.004))
            .add(0.5),
        ).toVar();
      this.trace(d, v.uv, w);
      const soft = clamp(w.mul(0.09), 0.1, 0.5),
        recess = smoothstep(soft.negate().add(0.5), soft.add(0.5), saturate(mk.a.mul(1.8)))
          .mul(max(mk.a, 0.55))
          .mul(isSkin)
          .toVar();
      const half = smoothstep(0.6, 0.72, mk.g).mul(1.7).add(0.5),
        seam = saturate(half.add(w.mul(0.5)).sub(d).div(w))
          .mul(saturate(float(3.4).div(w)))
          .mul(isSkin)
          .toVar(),
        lip = smoothstep(9, 2, d)
          .mul(saturate(float(9).div(w)))
          .mul(isSkin);
      // the gaps along the leading and trailing edge of the wing, once the skin has closed over them (see `seal`)
      const plan = vec2(abs(v.raw.x), v.raw.z);
      let near: N = float(1e3);
      for (const [a, b] of M.gap.hinges) {
        const A = vec2(a[0], a[2]),
          U = vec2(b[0] - a[0], b[2] - a[2]),
          t = saturate(dot(plan.sub(A), U).div((b[0] - a[0]) ** 2 + (b[2] - a[2]) ** 2));
        near = min(near, length(plan.sub(A).sub(U.mul(t))));
      }
      const hinge = saturate(float(8).add(wr.mul(0.5)).sub(near.mul(1000)).div(wr))
        .mul(saturate(float(16).div(wr)))
        .mul(step(cls, 1.5))
        .mul(isSkin)
        .mul(this.sealed)
        .toVar();
      seam.assign(max(seam, hinge));
      If(isSkin.greaterThan(0.5), () => {
        const paint = this.paint(v.raw, cls, pale).toVar();
        // spray patterns, filler along the joints, a little chalk on the dark paint and a little grime on the light one
        paint.mulAssign(nTex.r.sub(0.5).mul(0.1).add(nFine.g.sub(0.5).mul(0.07)).add(1));
        paint.assign(mix(paint, vec3(0.3, 0.31, 0.32), smoothstep(0.55, 0.95, nTex.b).mul(nFine.b).mul(0.05)));
        paint.mulAssign(mk.g.mul(0.05).add(1));
        paint.assign(mix(paint, vec3(0.075, 0.068, 0.058), mk.b.mul(0.34).mul(nFine.r.mul(0.7).add(0.5))));
        const mark = this.marking(v, paint, isSkin);
        paint.assign(mix(mark.c, vec3(0.012), recess.mul(0.9)));
        paint.mulAssign(seam.mul(0.86).oneMinus());
        paint.mulAssign(lip.mul(0.08).oneMinus());
        alb.assign(paint);
        rough.addAssign(mk.b.mul(0.2).add(nTex.g.sub(0.5).mul(0.14)).add(nFine.a.sub(0.5).mul(0.05)));
        rough.assign(mix(rough, float(1), seam.mul(0.5)));
      });
      // perforated panels in the roof of the inlet
      const wm = wr.mul(0.001),
        lane = abs(v.raw.x).sub(0.93).div(0.108),
        fl = fract(lane),
        row = (a: number, b: number) => saturate(min(v.raw.z.sub(a), float(b).sub(v.raw.z)).div(wm).add(0.5));
      alb.mulAssign(
        saturate(min(fl, fl.oneMinus()).mul(0.108).sub(0.014).div(wm).add(0.5))
          .mul(step(0, lane).mul(step(lane, 7)))
          .mul(row(-3.16, -2.95).add(row(-2.82, -2.25)))
          .mul(smoothstep(-0.2, -0.05, v.raw.y))
          .mul(is(KIND57.DUCT))
          .mul(0.45)
          .oneMinus(),
      );
      If(isMetal.greaterThan(0.5), () => {
        const m = this.metalled(v.raw, cls, alb, wr);
        alb.assign(m.c);
        rough.addAssign(m.rough);
        n.assign(normalize(n.add(this.rot.mul(vec3(0, 0, m.tilt)))));
      });
      rough.assign(mix(rough, float(0.24), this.wetness.mul(max(isSkin, isMetal)).mul(0.7)));
      // skin between its frames is never quite flat, which keeps long reflections from looking machined
      const wv = texture(noise, v.raw.xz.mul(0.83).add(v.raw.y.mul(0.6)))
        .rg.sub(0.5)
        .mul(isSkin.mul(0.018).add(isMetal.mul(0.05)));
      n.assign(normalize(n.add(this.rot.mul(vec3(wv.x, 0, wv.y)))));
      ao.mulAssign(recess.mul(0.7).oneMinus());
      const shut = hinge.oneMinus().toVar();
      ao.mulAssign(shut.mul(0.8).add(0.2));
      // --- heated metal inside the exhaust
      const side = step(0, v.raw.x),
        hq = mix(this.heat.x, this.heat.y, side),
        ab = mix(this.heat.z, this.heat.w, side),
        depthIn = saturate(float(6.66).sub(v.raw.z).div(2.6));
      emis.addAssign(
        vec3(1.0, 0.19, 0.015)
          .mul(hq)
          .mul(depthIn.mul(depthIn))
          .add(vec3(1.0, 0.47, 0.17).mul(ab.mul(1.5)).mul(depthIn.mul(0.8).add(0.2)).mul(nTex.r.mul(0.9).add(0.55)))
          .mul(is(KIND.HOT)),
      );
      // --- lights
      emis.addAssign(vec3(0.33, 1.0, 0.42).mul(this.formation).mul(is(KIND.FORM)));
      const navC = select(
        v.raw.z.greaterThan(4),
        this.nav.element(2),
        select(
          v.raw.x.greaterThan(3),
          this.nav.element(1),
          select(v.raw.x.lessThan(-3), this.nav.element(0), this.nav.element(3)),
        ),
      );
      emis.addAssign(navC.mul(is(KIND.NAV)));
      emis.addAssign(vec3(1, 0.93, 0.82).mul(this.landing).mul(is(KIND.LENS)));
      // --- shade
      const r = light.filterRough(rough, n).toVar(),
        L = light.lightAt(s.alt).mul(this.key),
        below = this.fromBelow(n, s.V, r, this.under, this.sunVis.mul(0.7).add(0.3));
      const c = light
        .shade({
          albedo: alb,
          N: n,
          V: s.V,
          rough: r,
          metal,
          ao,
          shadow: shadows.onAircraft(s.pw.add(shadows.air.center), s.N).mul(this.sunVis).mul(shut),
          light: L,
          bounce: below.bounce,
          env: below.env,
        })
        .toVar();
      c.addAssign(emis);
      c.addAssign(this.plumeSpill(v, n, alb));
      return this.finish(c, s.dist);
    })();
  }
  /** As for the F-22, with the flames where this aircraft has them: each tail surface sees the one on its own side. */
  protected override plumeSpill(v: ReturnType<AircraftVisual['vertex']>, n: N, alb: N) {
    const a = vec2(sign(v.local.x).mul(1.45), 0.07).sub(v.local.xy).toVar(),
      q = dot(a, a).add(0.3).toVar(),
      z0 = float(6.8).sub(v.local.z).toVar(),
      z1 = z0.add(4),
      r0 = sqrt(q.add(z0.mul(z0))).toVar(),
      r1 = sqrt(q.add(z1.mul(z1))).toVar(),
      g = vec3(a.mul(z1.div(r1).sub(z0.div(r0)).div(q)), r0.reciprocal().sub(r1.reciprocal()))
        .div(4)
        .toVar();
    return alb
      .mul(this.spill)
      .mul(dot(this.rot.mul(g), n).max(0).add(length(g).mul(0.04)))
      .div(Math.PI);
  }
}
