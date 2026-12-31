import * as THREE from 'three/webgpu';
import {
  If,
  abs,
  clamp,
  cos,
  cross,
  dot,
  float,
  floor,
  fract,
  int,
  length,
  max,
  min,
  mix,
  mod,
  normalize,
  saturate,
  select,
  sin,
  smoothstep,
  step,
  uint,
  uniform,
  uniformArray,
  vec2,
  vec3,
} from '../render/tsl';
import type { N } from '../render/tsl';
import type { FrameUniforms, Lighting } from '../render/lighting';
import { NIT } from '../render/units';
import { MAT } from './mesh';
import { bandAA, hash21, stripe } from './patterns';
import { OPEN, REACH, RECIPE_N, recipeData } from './towers/recipes';

/** Lamps are worked out from here on: how far night has fallen, 0..1. By day it is exactly 0. */
export const DARK = 0.002;
/** What the shader of all buildings hands over for a point of a facade, and the variables it wants filled. */
export interface FacadeIn {
  /** metres along the wall and up it, and the size of the pixel in both */
  u: N;
  v: N;
  fu: N;
  fv: N;
  /** towards the eye; outward normal of the wall */
  V: N;
  n: N;
  /** +1 or -1: does `u` grow along (n.z, 0, -n.x)? */
  uDir: N;
  /** how far the wall has already moved back, see `moved` */
  gone: N;
  /** parts of balconies: which way they face, for they carry the normal of the wall behind them, and how far they lie behind its outer face */
  way(): N;
  inn: N;
  recipe: N;
  col: N;
  seed: N;
  grime: N;
  fine: N;
  /** light of the sky on the wall */
  sky: N;
  /** sun on this place, cloud and other buildings considered, and its colour */
  sun: N;
  light: Lighting;
  F: FrameUniforms;
  litShare: N;
  window(cell: N, share: N, cover: N, wide: N, high: N, q: N, work: N): N;
  out: FacadeOut;
}
export interface FacadeOut {
  /** outer face */
  alb: N;
  rough: N;
  metal: N;
  /** share of glass in the pixel, its normal, mirror reflection, and what is seen through it */
  glass: N;
  gn: N;
  f1: N;
  inner: N;
  /** share of ceilings, decks, reveals and bars, and the light they send */
  nook: N;
  nookL: N;
  /** share of the reflections that get out past the balcony above, and what is mirrored instead */
  free: N;
  lid: N;
  /** share of glass balustrades */
  rail: N;
  emit: N;
}
/**
 * Facades of the towers, worked out for every pixel from a recipe (towers/recipes.ts): slab edges and uprights in the outer face, the glass
 * behind it at its true depth, with the ceilings, decks and reveals one sees on the way in, their shade and the light of the sun that gets
 * past them. Where a pixel covers more than half a storey, everything turns into its average, so that nothing flickers and a tower keeps its
 * colour however far away it is.
 */
export class Facades {
  private readonly table = uniformArray(
    recipeData().map((r) => new THREE.Vector4(r[0], r[1], r[2], r[3])),
    'vec4',
  );
  /** Between these distances walls with balconies move from the outer edge of the slabs back to the glass; see `moved`. */
  readonly relief = uniform(new THREE.Vector2(420, 280));
  private row(i: N, k: number): N {
    return this.table.element(int(i).mul(RECIPE_N).add(k));
  }
  /** Storey, bay, directions and the light in the openings of a facade: all that `paint` and `nook` have in common. */
  private layout(c: FacadeIn) {
    const { u, fu, fv, V, light, col } = c,
      r0 = this.row(c.recipe, 0).toVar(),
      r1 = this.row(c.recipe, 1).toVar(),
      r2 = this.row(c.recipe, 2).toVar(),
      r5 = this.row(c.recipe, 5).toVar(),
      fh = r0.x,
      bay = r0.y,
      slab = r0.z,
      full = r1.x;
    // ---- directions as seen from the wall: how far a ray shifts along and up it for every metre inwards, and one to the sun outwards
    const n = c.n,
      side0 = normalize(vec3(n.z, 1e-5, n.x.negate())).toVar(),
      T = side0.mul(c.uDir).toVar(),
      B = cross(n, side0).toVar(),
      s = vec2(dot(V, T), dot(V, B))
        .div(max(dot(V, n), 0.06))
        .negate()
        .toVar(),
      as = max(abs(s), 1e-3).toVar(),
      ln = dot(light.dir, n).toVar(),
      lt = dot(light.dir, T).toVar(),
      l = vec2(lt, dot(light.dir, B)).div(max(ln, 0.05)).toVar(),
      facing = saturate(ln.mul(14)).toVar();
    // ---- storey and bay
    const f = vec2(fu, fv).toVar(),
      y = c.v.div(fh).toVar(),
      iy = floor(y).toVar(),
      x = u.div(bay).add(iy.mul(r5.w)).toVar(),
      ix = floor(x).toVar(),
      fx = fu.div(bay).toVar(),
      fy = fv.div(fh).toVar(),
      wide = step(0.5, r5.y).toVar(),
      big = max(r5.y, 1),
      pw = mix(r0.w, r5.z, wide.mul(step(mod(ix, big), 0.5))).toVar(),
      lo = vec2(pw, slab).toVar(),
      hi = vec2(bay, fh).toVar(),
      size = max(hi.sub(lo), 0.01).toVar(),
      // where the pattern gets finer than the pixels only its mean is left
      k = smoothstep(0.3, 0.75, vec2(fx, fy)).toVar(),
      cell = mix(vec2(x.sub(ix).mul(bay), y.sub(iy).mul(fh)), lo.add(hi).mul(0.5), k).toVar(),
      soft = max(f, 0.004).toVar();
    /** share of a pixel around `p` that lies in the opening; `m` metres behind the face, seen or lit under the slope `q` */
    const through = (p: N, q: N, m: N): N => {
      const w = saturate(min(p.sub(lo), hi.sub(p)).div(soft).add(1)),
        a = saturate(abs(q).mul(m).div(size).oneMinus()),
        e = mix(w, a, k);
      return e.x.mul(e.y);
    };
    /** share of the sun that gets `m` metres into an opening and arrives at `p` */
    const sunned = (p: N, m: N): N =>
      select(facing.greaterThan(0), facing.mul(through(p.add(l.mul(m)), l, m)), float(0));
    // ---- light in the opening, `d` metres behind the outer face
    const { sky } = c,
      sunE = c.sun.div(Math.PI).toVar(),
      high = max(light.dir.y, 0).toVar(),
      dim = (d: N): N => float(1).div(d.div(size.y).mul(1.15).add(1)),
      deck = (at: N, d: N): N =>
        vec3(0.4, 0.385, 0.36).mul(
          sunE.mul(sunned(vec2(at, slab.add(0.03)), d).mul(high)).add(sky.mul(dim(d)).mul(1.1)),
        ),
      soffit = (d: N): N =>
        col.mul(0.9).mul(
          sky
            .mul(dim(d).mul(0.34))
            .add(light.floor.mul(0.42))
            .add(sunE.mul(high.mul(facing).mul(saturate(size.y.div(max(abs(l.y).mul(full).add(0.5), 0.5))).mul(0.16)))),
        ),
      /** `to` is positive on the reveal that ends the opening in the direction of `u` */
      reveal = (up: N, d: N, to: N): N =>
        col.mul(
          sunE
            .mul(
              facing
                .mul(step(lt.mul(to), 0))
                .mul(abs(lt))
                .mul(
                  saturate(
                    hi.y
                      .sub(up.add(l.y.mul(d)))
                      .div(soft.y)
                      .add(0.5),
                  ),
                ),
            )
            .add(sky.mul(dim(d).mul(0.8)))
            .add(light.floor.mul(0.2)),
        );
    return {
      ...{
        r1,
        r2,
        r5,
        fh,
        bay,
        slab,
        full,
        n,
        T,
        B,
        s,
        as,
        ln,
        l,
        facing,
        f,
        y,
        iy,
        x,
        fx,
        fy,
        wide,
        big,
        lo,
        hi,
        size,
        k,
        cell,
        soft,
      },
      ...{ sunned, sky, sunE, dim, deck, soffit, reveal },
    };
  }
  /** Decks, ceilings and partitions of the balconies that are modelled, in the same light as those which the pixels make up. */
  nook(c: FacadeIn): void {
    const { cell, deck, soffit, reveal, T, iy, fh } = this.layout(c),
      { inn, out } = c,
      way = c.way(),
      rw = max(abs(this.row(c.recipe, 2).w), 1),
      work = step(0, this.row(c.recipe, 2).w);
    out.nook.assign(1);
    out.nookL.assign(
      select(
        way.y.greaterThan(0.7),
        deck(cell.x, inn),
        select(way.y.lessThan(-0.7), soffit(inn), reveal(cell.y, inn, dot(way, T).negate())),
      ),
    );
    If(c.F.night.greaterThan(DARK), () => {
      out.emit.addAssign(
        c
          .window(vec2(floor(c.u.div(rw)), iy), this.lamps(c, iy, work), float(0), rw, fh, vec2(0.5, 0.5), work)
          .mul(c.col)
          .mul(0.2),
      );
    });
  }
  /** Share of rooms with their lamps lit. */
  private lamps(c: FacadeIn, iy: N, work: N): N {
    return c.litShare.mul(
      mix(
        float(1.25),
        hash21(vec2(iy, c.seed.mul(91)))
          .mul(1.7)
          .add(0.15),
        work,
      ),
    );
  }
  /**
   * For the vertex shader: how far a wall has moved back at `p`. From afar a tower with balconies is a smooth body around their outer edge, and
   * the pixels supply the depth. Coming nearer the wall withdraws to where the glass really is, and the modelled slabs and balustrades, which
   * until then lay in it, stay behind. What the pixels still have to supply shrinks by the same amount, so nobody sees it happen.
   */
  moved(ids: N, p: N, cam: N): N {
    const deep = this.row(ids.w, 1).x;
    return select(
      ids.x.equal(uint(MAT.FACADE)).and(deep.greaterThan(OPEN)),
      deep.mul(smoothstep(this.relief.x, this.relief.y, length(p.sub(cam)))),
      float(0),
    );
  }
  /** Metres from the outer face to the inner end of modelled decks, which reach a little into the wall. */
  thick(recipe: N): N {
    return this.row(recipe, 1).x.add(REACH);
  }
  /** The same for shadows: only the wall itself throws one, the pixels see to that of the balconies. */
  deep(ids: N): N {
    const deep = this.row(ids.w, 1).x;
    return select(ids.x.equal(uint(MAT.FACADE)).and(deep.greaterThan(OPEN)), deep.add(0.1), float(0));
  }

  paint(c: FacadeIn): void {
    const L = this.layout(c),
      { r5, fh, slab, x, y, fx, fy, wide, big } = L,
      r0 = this.row(c.recipe, 0);
    const belt = select(
        r5.x.greaterThan(0.5),
        stripe(y.div(max(r5.x, 1)), float(1).div(max(r5.x, 1)), fy.div(max(r5.x, 1))),
        0,
      ).toVar(),
      thin = stripe(x, r0.w.div(r0.y), fx),
      post = select(
        wide.greaterThan(0.5),
        max(thin, stripe(x.div(big), r5.z.div(r0.y.mul(big)), fx.div(big))),
        thin,
      ).toVar(),
      edge = stripe(y, slab.div(fh), fy).toVar(),
      face = max(edge.oneMinus().mul(post.oneMinus()).oneMinus(), belt).toVar(),
      open = face.oneMinus().toVar();
    // near by a pixel lies either in an opening or on the outer face, and only one of the two has to be worked out
    If(open.greaterThan(0.002), () => this.opening(c, L, open));
    If(face.greaterThan(0.002), () => this.skin(c, L, belt));
  }
  /** What one sees in the openings: glass, rooms, and the ceilings, decks and reveals on the way in. `open` is their share of the pixel. */
  private opening(c: FacadeIn, L: ReturnType<Facades['layout']>, open: N): void {
    const { u, fu, fv, light, out, col, seed } = c,
      { r1, r2, fh, slab, full, n, T, B, s, as, ln, l, facing, iy, fy, lo, hi, size, k, cell, soft } = L,
      { sunned, sky, sunE, dim } = L,
      r3 = this.row(c.recipe, 3).toVar(),
      gone = c.gone,
      deep = max(full.sub(gone), 0).toVar(),
      tint = r3.xyz,
      frame = this.row(c.recipe, 4).xyz;
    // ---- the way in: does it end at the glass, at a ceiling or deck, or at an upright?
    const at = cell.add(s.mul(deep)).toVar(),
      wx = mix(
        saturate(min(at.sub(lo), hi.sub(at)).div(soft).add(1)),
        saturate(as.mul(deep).div(size).oneMinus()),
        k,
      ).toVar(),
      back = wx.x.mul(wx.y).toVar(),
      z = select(s.greaterThan(0), hi.sub(cell), cell.sub(lo)).div(as).toVar(),
      far = max(k.x, k.y).toVar(),
      level = mix(step(z.y, z.x), wx.y.oneMinus().div(max(wx.x.oneMinus().add(wx.y.oneMinus()), 1e-3)), far).toVar(),
      lid = back.oneMinus().mul(level).toVar(),
      jamb = back.oneMinus().mul(level.oneMinus()).toVar(),
      hit = clamp(at, lo, hi).toVar(),
      zy = clamp(z.y, 0, deep).toVar(),
      zx = clamp(z.x, 0, deep).toVar(),
      above = step(0, s.y).toVar(),
      sunG = sunned(at, full).toVar(),
      lidL = vec3(0).toVar(),
      wall = vec3(0).toVar();
    If(open.mul(back.oneMinus()).greaterThan(0.002), () => {
      lidL.assign(select(s.y.greaterThan(0), L.soffit(zy.add(gone)), L.deck(cell.x.add(s.x.mul(zy)), zy.add(gone))));
      wall.assign(L.reveal(cell.y.add(s.y.mul(zx)), zx.add(gone), s.x));
    });
    // ---- the glass: panes, bars, panels in front of the slabs
    const U = u.add(s.x.mul(deep)).toVar(),
      up = hit.y.sub(slab).toVar(),
      barX = select(r1.w.greaterThan(0.001), stripe(U.div(r1.z), r1.w.div(r1.z), fu.div(r1.z)), 0),
      transom = select(fh.greaterThan(12).and(up.greaterThan(r2.x)), mod(up, max(r2.x, 1)).add(r2.x), up),
      barY = select(r2.x.greaterThan(0.001), bandAA(transom, r2.x, r2.x.add(r1.w), fv), 0),
      bars = barX.oneMinus().mul(barY.oneMinus()).oneMinus().toVar(),
      behind = open.mul(back).toVar(),
      pane = vec2(floor(U.div(r1.z)), iy).toVar(),
      sharp = smoothstep(0.85, 0.3, max(fu.div(r1.z), fy)).toVar(),
      h1 = hash21(pane.add(seed.mul(377))).toVar(),
      panel = mix(saturate(r2.y.mul(fh).sub(up).div(soft.y).add(0.5)), r2.y.mul(fh).div(size.y), k.y)
        .mul(step(0.001, r2.y))
        .toVar();
    out.glass.assign(behind.mul(bars.oneMinus()));
    out.f1.assign(r2.z);
    // no two panes hang quite alike, balustrades included, and none is quite flat: tempering leaves it with shallow waves, which bend what it mirrors
    If(out.glass.greaterThan(0.004).or(r1.y.greaterThan(0.01)), () => {
      const swell = float(0).toVar();
      If(max(fu, fv).lessThan(0.5), () => {
        swell.assign(
          sin(hit.y.mul((2 * Math.PI) / 0.85).add(h1.mul(40)))
            .mul(0.0014)
            .add(
              sin(
                U.mul((2 * Math.PI) / 1.7)
                  .add(hit.y.mul(1.1))
                  .add(h1.mul(70)),
              ).mul(0.0012),
            )
            .mul(smoothstep(0.5, 0.15, max(fu, fv))),
        );
      });
      out.gn.assign(
        normalize(
          n.add(T.mul(h1.sub(0.5).mul(0.014).mul(sharp).add(swell))).add(
            B.mul(
              hash21(pane.yx.add(seed.mul(91)))
                .sub(0.5)
                .mul(0.011)
                .mul(sharp)
                .add(swell),
            ),
          ),
        ),
      );
    });
    const daylight = sky.add(sunE.mul(saturate(ln).mul(sunG).mul(0.4))).toVar(),
      average = tint.mul(1.9).mul(daylight).toVar(),
      inner = average.mul(h1.sub(0.5).mul(0.35).mul(sharp).add(1)).toVar(),
      work = step(0, r2.w).toVar(),
      rw = max(abs(r2.w), 1).toVar(),
      hall = step(17.5, r2.w).mul(step(r2.w, 36)).toVar(),
      X = U.div(rw).toVar(),
      room = vec2(floor(X), iy).toVar(),
      // at night the lamps say what one sees of a room (`window`), only halls keep theirs burning
      coarse = max(
        smoothstep(0.13, 0.34, mix(max(fy, fu.div(rw)), max(fu, fv).div(8), hall)),
        smoothstep(0.93, 0.995, c.F.night).mul(hall.oneMinus()),
      ).toVar();
    If(coarse.lessThan(0.99).and(out.glass.greaterThan(0.01)), () => {
      // rooms behind the panes, found by following the view to their ceiling, floor and walls
      const rx = fract(X).mul(rw).toVar(),
        a1 = hash21(room.add(seed.mul(431))).toVar(),
        a2 = hash21(room.yx.add(seed.mul(173)).add(7)).toVar(),
        a3 = fract(a1.mul(57.3)).toVar(),
        a4 = fract(a2.mul(91.7)).toVar(),
        rd = mix(mix(float(5.2), float(8.5), work), float(26), hall).toVar(),
        // a hall runs on behind the walls that offices have, and the ceiling of a very high one is just above whoever looks in
        ex = select(s.x.greaterThan(0), rw.sub(rx), rx).div(as.x).add(hall.mul(100)).toVar(),
        roof = select(fh.greaterThan(12), max(float(13), up.add(0.6)), size.y),
        ey = select(s.y.greaterThan(0), roof.sub(up), up).div(as.y).toVar(),
        zr = min(min(ex, ey), rd).toVar(),
        px = rx.add(s.x.mul(zr)).toVar(),
        py = up.add(s.y.mul(zr)).toVar(),
        flat = step(ey, min(ex, rd)).toVar(),
        deepest = step(rd, min(ex, ey)).toVar();
      const paint = mix(vec3(0.74, 0.7, 0.62), vec3(0.6, 0.64, 0.68), a4)
          .mul(a3.mul(0.35).add(0.6))
          .toVar(),
        ground = mix(
          mix(mix(vec3(0.27, 0.17, 0.1), vec3(0.42, 0.38, 0.33), a3), vec3(0.16, 0.165, 0.175), work),
          vec3(0.45, 0.42, 0.38),
          hall,
        ),
        // doors, pictures and shelves on the wall opposite
        slot = floor(px.div(1.3)).toVar(),
        g = hash21(vec2(slot, a2.mul(311))).toVar(),
        inset = abs(fract(px.div(1.3)).sub(0.5)).toVar(),
        thing = step(inset, 0.38)
          .mul(step(py, g.mul(0.9).add(1.35)))
          .mul(step(fract(g.mul(7.1)).mul(1.1), py))
          .mul(step(0.35, fract(g.mul(3.7))))
          .mul(deepest),
        solid = mix(
          mix(paint.mul(0.82), mix(ground, mix(vec3(0.8), vec3(0.55, 0.4, 0.26), hall), above), flat),
          paint.mul(fract(g.mul(17.3)).mul(0.75).add(0.12)),
          thing,
        ).toVar();
      // how far daylight gets: halls have skylights
      const fade = mix(float(0.1), float(0.008), hall).toVar(),
        lit = float(1).div(zr.mul(zr).mul(fade).add(1)).toVar(),
        patch = flat
          .mul(above.oneMinus())
          .mul(facing)
          .mul(step(zr.mul(l.y).add(l.y.mul(full)), size.y))
          .mul(max(light.dir.y, 0));
      // tables, sofas and desks between the window and that wall
      const zf = mix(mix(float(1.2), float(3), a2), float(4.4), hall).toVar(),
        qx = rx.add(s.x.mul(zf)).toVar(),
        g2 = hash21(vec2(floor(qx.div(1.1)), a1.mul(517))).toVar(),
        someone = float(0).toVar(),
        tall = float(0).toVar();
      If(hall.greaterThan(0.5), () => {
        // in halls people, rows of seats with ways between them, and round columns behind them
        someone.assign(step(0.7, g2).mul(step(abs(fract(qx.div(1.1)).sub(0.5)), 0.2)));
        tall.assign(
          max(
            someone.mul(fract(g2.mul(17.9)).mul(0.2).add(1.6)),
            step(fract(qx.div(9.3)), 0.78)
              .mul(step(abs(fract(qx.div(0.6)).sub(0.5)), 0.45))
              .mul(0.86),
          ),
        );
        const column = step(abs(fract(rx.add(s.x.mul(9.5)).div(9)).sub(0.5)), 0.05).mul(step(9.5, zr));
        solid.assign(mix(solid, vec3(0.78, 0.77, 0.74), column));
      }).Else(() => {
        tall.assign(
          mix(
            fract(g2.mul(7.7)).mul(0.75).add(0.35),
            step(0.7, fract(g2.mul(13.1)))
              .mul(0.5)
              .add(0.74),
            work,
          ).mul(step(0.3, g2)),
        );
      });
      const stuff = step(up.add(s.y.mul(zf)), tall)
        .mul(step(zf, zr))
        .toVar();
      solid.assign(
        mix(
          solid,
          mix(
            mix(vec3(0.06, 0.055, 0.05), vec3(0.5, 0.46, 0.4), fract(g2.mul(31.7))),
            vec3(0.055, 0.08, 0.1),
            hall.mul(someone.oneMinus()),
          ),
          stuff,
        ),
      );
      lit.assign(mix(lit, float(1).div(zf.mul(zf).mul(fade).add(1)), stuff));
      const gain = tint.mul(7).toVar(),
        view = gain
          .mul(solid)
          .mul(
            sky
              .mul(lit)
              .add(sunE.mul(saturate(ln).mul(sunG).mul(0.1)))
              .add(sunE.mul(patch).mul(stuff.oneMinus())),
          )
          .toVar();
      // lamps under the ceilings of offices also burn by day
      const strips = flat
        .mul(above)
        .mul(work)
        .mul(step(fract(zr.div(2.4)), 0.16))
        .mul(max(step(0.35, a3), hall))
        .mul(step(abs(fract(px.div(3)).sub(0.5)), 0.4))
        .toVar();
      view.addAssign(
        vec3(1, 0.95, 0.86)
          .mul(gain)
          .mul(strips.mul(c.F.pre).mul(NIT * 2600))
          .mul(c.F.night.oneMinus()),
      );
      If(hall.greaterThan(0.5), () => {
        // the lamps of a hall burn all night, and one sees everything in it
        out.emit.addAssign(
          vec3(1, 0.87, 0.7)
            .mul(gain)
            .mul(solid.mul(lit.mul(70).add(60)).add(strips.mul(900)))
            .mul(out.glass)
            .mul(coarse.oneMinus()),
        );
      }).Else(() => {
        // blinds let down to different heights in offices, curtains drawn to the sides in homes
        const cloth = float(0).toVar();
        If(work.greaterThan(0.5), () => {
          const g3 = hash21(vec2(floor(U.div(r1.z.mul(2))), iy.mul(1.7).add(seed.mul(57)))).toVar(),
            drop = max(g3.mul(2.3).sub(1.3), 0).toVar();
          cloth.assign(saturate(up.sub(size.y.mul(drop.oneMinus())).div(soft.y).add(0.5)).mul(step(0.01, drop)));
        }).Else(() => {
          const across = rw.mul(mix(a4.mul(0.22).add(0.05), float(1), step(0.88, a2))),
            folds = cos(rx.mul((2 * Math.PI) / 0.31))
              .mul(smoothstep(0.16, 0.05, fu))
              .mul(0.14)
              .add(0.86);
          cloth.assign(
            saturate(
              across
                .sub(min(rx, rw.sub(rx)))
                .div(soft.x)
                .add(0.5),
            ).mul(folds),
          );
        });
        view.assign(
          mix(
            view,
            gain
              .mul(mix(mix(vec3(0.72, 0.68, 0.6), vec3(0.78), a3), vec3(0.64, 0.64, 0.62), work))
              .mul(daylight.mul(0.85)),
            cloth,
          ),
        );
      });
      inner.assign(mix(view, average, coarse));
    });
    out.inner.assign(inner);
    // painted glass or an insulated panel hides the edge of the slab
    If(panel.greaterThan(0.002), () => {
      out.inner.assign(
        mix(
          inner,
          tint
            .mul(1.9)
            .add(0.016)
            .mul(sky.add(sunE.mul(saturate(ln).mul(sunG)))),
          panel,
        ),
      );
    });
    // ---- after dark; crowns and stairwells of clear glass shine evenly instead of room by room
    If(c.F.night.greaterThan(DARK), () => {
      const lantern = step(abs(r2.w), 0.5).toVar(),
        glow = c.window(
          room,
          this.lamps(c, iy, work).mul(max(lantern, hall).oneMinus()),
          out.glass.mul(panel.oneMinus()).mul(0.8),
          rw,
          fh,
          fract(vec2(X, hit.y.div(fh))),
          work,
        );
      out.emit.addAssign(glow.mul(col).mul(open.mul(back.oneMinus()).mul(0.2)));
      If(lantern.greaterThan(0.5), () => {
        // through a glass roof one sees the dim space below it, brighter here and there where a lamp hangs
        const lying = smoothstep(0.25, 0.6, n.y),
          below = mix(float(0.1), h1.mul(h1).mul(0.24).add(0.02), sharp);
        out.emit.addAssign(
          mix(vec3(1, 0.84, 0.62), vec3(0.84, 0.94, 1), step(0.76, fract(seed.mul(13.7))))
            .mul(mix(h1.sub(0.5).mul(0.3).mul(sharp).add(1), below, lying))
            .mul(out.glass.mul(26)),
        );
      });
      // a hall as one sees it from afar
      If(hall.greaterThan(0.5), () => {
        out.emit.addAssign(vec3(1, 0.85, 0.66).mul(tint.mul(7)).mul(out.glass.mul(coarse).mul(38)));
      });
    });
    // ---- what a recessed pane mirrors: the ceiling or deck of its own balcony before anything outside
    If(full.greaterThan(0.2).and(out.glass.greaterThan(0.004)), () => {
      const gone2 = at.add(s.mul(full)).toVar(),
        zm = clamp(select(s.y.greaterThan(0), hi.y.sub(at.y), at.y.sub(lo.y)).div(as.y), 0, full).toVar(),
        dm = full.sub(zm).toVar();
      out.free.assign(
        mix(
          saturate(min(gone2.y.sub(lo.y), hi.y.sub(gone2.y)).div(max(soft.y, 0.05)).add(0.7)),
          saturate(as.y.mul(full).mul(2).div(size.y).oneMinus()),
          k.y,
        ),
      );
      out.lid.assign(select(s.y.greaterThan(0), L.soffit(dm), L.deck(at.x, dm)));
    });
    // ---- ceilings, decks, reveals and bars
    const top = slab.add(r1.y),
      has = open.mul(step(0.01, r1.y)).mul(step(gone, 0.02)).toVar(),
      hand = float(0).toVar();
    If(has.greaterThan(0.002), () => {
      hand.assign(bandAA(cell.y, top.sub(0.055), top, max(fv, 0.02)).mul(has));
      out.rail.assign(
        bandAA(cell.y, slab, top.sub(0.055), max(fv, 0.02))
          .mul(has)
          .mul(stripe(u.div(1.6), float(0.012), fu.div(1.6)).oneMinus()),
      );
    });
    const rest = hand.oneMinus().toVar();
    out.nook.assign(
      open
        .mul(back.oneMinus().add(back.mul(bars)))
        .mul(rest)
        .add(hand),
    );
    If(out.nook.greaterThan(0.002), () => {
      out.nookL.assign(
        lidL
          .mul(open.mul(lid))
          .add(wall.mul(open.mul(jamb)))
          .add(frame.mul(sunE.mul(saturate(ln).mul(sunG)).add(sky.mul(dim(full)))).mul(behind.mul(bars)))
          .mul(rest)
          .add(
            frame
              .mul(1.4)
              .mul(sunE.mul(saturate(ln)).add(sky))
              .mul(hand),
          ),
      );
    });
    out.glass.mulAssign(rest);
  }
  /** Outer face: metal, plaster, stone in panels, louvres, planting. */
  private skin(c: FacadeIn, L: ReturnType<Facades['layout']>, belt: N): void {
    const { u, fu, fv, out, col, seed } = c,
      { fh, slab, y, fy } = L,
      r4 = this.row(c.recipe, 4).toVar(),
      kind = this.row(c.recipe, 3).w.toVar(),
      louvre = max(step(2.5, kind).mul(step(kind, 3.5)), belt).toVar();
    const skin = col.toVar();
    If(kind.greaterThan(1.5).and(kind.lessThan(2.5)), () => {
      const slabs = vec2(u.div(1.25), c.v.div(0.62)).toVar(),
        fs = max(fu.div(1.25), fv.div(0.62)).toVar(),
        tone = hash21(floor(slabs).add(seed.mul(59)))
          .sub(0.5)
          .mul(smoothstep(0.8, 0.25, fs)),
        joint = max(stripe(slabs.x, float(0.012), fu.div(1.25)), stripe(slabs.y, float(0.024), fv.div(0.62)));
      skin.mulAssign(
        tone
          .mul(0.16)
          .add(c.fine.sub(0.5).mul(0.24))
          .add(c.grime.sub(0.5).mul(0.16))
          .add(1)
          .mul(joint.mul(-0.45).add(1)),
      );
    });
    // plaster and metal have a shadow joint at every storey, and closed walls one at every bay as well; sheets differ a little in tone
    If(kind.lessThan(0.5).and(slab.add(this.row(c.recipe, 0).w).greaterThan(1.6)), () => {
      const shut = step(fh.sub(0.01), slab),
        sheet = vec2(u.div(3), y).toVar(),
        cuts = max(stripe(y, float(0.03).div(fh), fy), stripe(sheet.x, float(0.01), fu.div(3)).mul(shut));
      skin.mulAssign(
        hash21(floor(sheet).add(seed.mul(23)))
          .sub(0.5)
          .mul(0.09)
          .mul(smoothstep(0.8, 0.25, max(fu.div(3), fy)))
          .sub(cuts.mul(0.42))
          .add(c.grime.sub(0.5).mul(0.1))
          .add(1),
      );
    });
    If(louvre.greaterThan(0.002), () => {
      const slats = stripe(c.v.div(0.2), float(0.55), fv.div(0.2)),
        vents = mix(vec3(0.028), mix(col, vec3(0.3, 0.31, 0.32), 0.65).mul(0.8), slats);
      skin.assign(mix(skin, vents, louvre));
    });
    If(kind.greaterThan(3.5), () => {
      skin.assign(
        mix(
          vec3(0.02, 0.045, 0.012),
          vec3(0.075, 0.12, 0.03),
          saturate(c.fine.mul(0.8).add(c.grime.mul(0.5)).sub(0.1)),
        ),
      );
    });
    out.alb.assign(skin);
    out.rough.assign(mix(r4.w, 0.6, louvre));
    out.metal.assign(step(0.5, kind).mul(step(kind, 1.5)).mul(louvre.oneMinus()).mul(0.55));
  }
}
