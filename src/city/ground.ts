import * as THREE from 'three/webgpu';
import {
  If,
  abs,
  clamp,
  cos,
  dot,
  exp,
  exp2,
  log2,
  float,
  floor,
  fract,
  int,
  ivec2,
  length,
  max,
  min,
  mix,
  mod,
  saturate,
  select,
  sign,
  sin,
  smoothstep,
  step,
  texture,
  textureLoad,
  uint,
  uniform,
  uniformArray,
  vec2,
  vec3,
  vec4,
} from '../render/tsl';
import type { N } from '../render/tsl';
import type { V3 } from '../core/math';
import { TOWNS } from '../world/design';
import { dataTexture } from '../render/gpu';
import type { FrameUniforms } from '../render/lighting';
import { WRAP, repeats } from '../render/space';
import { GRIDS, K, MAP_H, MAP_W, METRO, extent, nearestTowns } from './lattice';
import type { BlockMap } from './lattice';
import { NIT, bandAA, carHashNode, hash21, stripe } from './material';
import { PALETTE } from './mesh';
import { portGround } from './portground';
import { ROOFS, ROOFS_DESERT, ROOFS_WHITE, WALLS } from './lots';
import { BAY, BAY_MAX, KERB_MAX, MARGIN, PARK_FAR, ROWS, SPACE, YARD_MAX } from './parking';
import { COLOURS } from './slots';

/** Grids the shader knows at a time: city, barrier island and four towns. */
const USED = [0, 1, 2, 3, 4, 5];
/** What stands on the ground hides it at a flat angle: colour of walls, roofs and crowns, as the block's own mean colour times one number plus another. */
const DENSE_K = 0.6,
  DENSE = [0.148, 0.134, 0.128] as const;
const ARID = new Set(GRIDS.filter((g) => TOWNS.some((t) => t.name === g.name && t.kind === 'desert-town')));

/** Streets, pavements, lots, pools and distant roofs, evaluated per pixel from the block map. Mirrors lots.ts. */
export class UrbanGround {
  readonly map: THREE.DataTexture;
  /** origin of the floating frame relative to each grid in use: city, barrier island, the nearest towns */
  private readonly off = uniformArray(
    USED.map(() => new THREE.Vector4()),
    'vec4',
  );
  /** place in the block map, block pitch along u, and 1 in the desert */
  private readonly tn = uniformArray(
    USED.map(() => new THREE.Vector4()),
    'vec4',
  );
  /** first and end cell of each of these grids along both axes */
  private readonly ex = uniformArray(
    USED.map(() => new THREE.Vector4()),
    'vec4',
  );
  readonly abs = uniform(new THREE.Vector2());
  /** centres and half extents of the towns in use, one per component */
  private readonly townX = uniform(new THREE.Vector4());
  private readonly townZ = uniform(new THREE.Vector4());
  private readonly townR = uniform(new THREE.Vector4());
  /** beyond this distance houses exist only as painted roofs, and larger buildings beyond the second value */
  readonly houseFar = uniform(2300);
  readonly bigFar = uniform(7500);
  /** where the last tree cards fade out */
  readonly treeFar = uniform(2600);
  readonly lamps = uniform(1);
  readonly litShare = uniform(0.5);
  /** parked cars nearer than this are vehicles, of which only the shade is painted */
  readonly parkFar = uniform(PARK_FAR);
  private readonly paint = uniformArray(
    COLOURS.map((c) => new THREE.Vector3(...c)),
    'vec3',
  );
  private readonly roofs = uniformArray(
    [...ROOFS, ...ROOFS_WHITE, ...ROOFS_DESERT].map((i) => new THREE.Vector3(...PALETTE[i])),
    'vec3',
  );
  private readonly walls = uniformArray(
    WALLS.map((i) => new THREE.Vector3(...PALETTE[i])),
    'vec3',
  );
  constructor(
    m: BlockMap,
    private readonly F: FrameUniforms,
    private readonly noise: THREE.Texture,
  ) {
    this.map = dataTexture(m.d, MAP_W, MAP_H, THREE.RGBAFormat, THREE.UnsignedByteType, {});
    this.map.minFilter = this.map.magFilter = THREE.NearestFilter;
  }
  /** Call every frame: beside the two grids of the city the nearest towns are in use. */
  update(o: V3, cam: V3) {
    nearestTowns(cam[0], cam[2], this.used);
    this.used.forEach((g, i) => {
      (this.off.array[i] as THREE.Vector4).set(o[0] - g.ox, o[2] - g.oz, g.c, g.s);
      (this.tn.array[i] as THREE.Vector4).set(g.tx - g.i0, g.ty - g.j0, g.cu, ARID.has(g) ? 1 : 0);
      (this.ex.array[i] as THREE.Vector4).set(g.i0, g.j0, g.i0 + g.ni, g.j0 + g.nj);
      if (i < 2) return;
      this.townX.value.setComponent(i - 2, g.ox - o[0]);
      this.townZ.value.setComponent(i - 2, g.oz - o[2]);
      this.townR.value.setComponent(i - 2, extent(g));
    });
    this.abs.value.set(o[0], o[2]);
  }
  private readonly used = USED.map((i) => GRIDS[i]);

  private readonly inMetro = (X: N, Z: N) =>
    X.greaterThan(METRO.x0).and(X.lessThan(METRO.x1)).and(Z.greaterThan(METRO.z0)).and(Z.lessThan(METRO.z1));
  /** Which of the towns in use holds a point: 1 in its component. */
  private readonly inTown = (p: N): N => step(max(abs(this.townX.sub(p.x)), abs(this.townZ.sub(p.z))), this.townR) as N;
  /** Is a point where streets may be? Everything else needs no look at the block map. The same areas as `gridAt`. */
  near(p: N): N {
    return this.inMetro(p.x.add(this.abs.x), p.z.add(this.abs.y)).or(dot(this.inTown(p), vec4(1)).greaterThan(0.5));
  }
  /**
   * Surface at a point: `p` relative position, `dx`/`dy` its screen derivatives, `painted` the tile colour to fall back
   * to when a pixel covers whole blocks, `tileMask` the share of built-up land in the tile, `up` height above the water,
   * `built` 0 on lots without a house.
   * `mask` says how much of the pixel is covered: all of a built-up lot, but only the street beside open land and parks.
   * Its edges come from the street plan, not from the tile, whose cells would show as teeth. Returns nodes assigned
   * inside the caller's branch.
   *
   * Distant houses are painted the way they project onto the ground: the roof moves away from the viewer by the height of
   * the walls, and the walls fill what it leaves. `stand` is the share of such upright surfaces in the pixel, `lit` the
   * sunlight they receive (`sun`: direction towards the light).
   */
  surface(
    p: N,
    dx: N,
    dy: N,
    dist: N,
    painted: N,
    tileMask: N,
    up: N,
    built: N,
    sun: N,
  ): { alb: N; rough: N; emit: N; mask: N; stand: N; lit: N } {
    const alb = vec3(painted).toVar(),
      rough = float(0.9).toVar(),
      emit = vec3(0).toVar(),
      mask = float(0).toVar(),
      stand = float(0).toVar(),
      X = p.x.add(this.abs.x).toVar(),
      Z = p.z.add(this.abs.y).toVar();
    const metro = this.inMetro(X, Z).toVar(),
      mer = X.greaterThan(6180).and(X.lessThan(11700)).and(Z.greaterThan(-8300)).and(Z.lessThan(5450)).toVar(),
      gi = select(mer, int(1), select(metro, int(0), int(max(dot(this.inTown(p), vec4(2, 3, 4, 5)), 2)))).toVar();
    const o = this.off.element(gi).toVar(),
      d = vec2(p.x.add(o.x), p.z.add(o.y)).toVar(),
      a = d.x.mul(o.z).add(d.y.mul(o.w)).toVar(),
      b = d.y.mul(o.z).sub(d.x.mul(o.w)).toVar(),
      u = a.toVar(),
      v = b.toVar(),
      t = this.tn.element(gi).toVar(),
      gp = select(
        mer,
        vec4(105, 165, 3, 6),
        select(metro, vec4(190, 95, 8, 8), vec4(t.z, GRIDS[2].cv, GRIDS[2].au, GRIDS[2].av)),
      ).toVar();
    If(gi.equal(0), () => {
      u.addAssign(
        smoothstep(3000, 9000, abs(b)).mul(
          sin(b.div(5200).add(0.6))
            .mul(180)
            .add(sin(b.div(2300).add(2.1)).mul(70)),
        ),
      );
      v.addAssign(
        smoothstep(4500, 11000, abs(u.add(1500))).mul(
          sin(u.div(6100).add(1.1))
            .mul(160)
            .add(sin(u.div(2700)).mul(60)),
        ),
      );
    }).ElseIf(gi.equal(1), () => {
      u.addAssign(
        smoothstep(-300, 1500, b)
          .mul(95)
          .add(smoothstep(3000, 5000, b).mul(140)),
      );
    });
    // towards the viewer along the axes of the grid, and how steeply he looks down
    const eye = this.F.camPos.sub(p).toVar(),
      reach = length(eye.xz).max(1).toVar(),
      rise = eye.y.div(reach).max(0.012).toVar(),
      dg = vec2(eye.x.mul(o.z).add(eye.z.mul(o.w)), eye.z.mul(o.z).sub(eye.x.mul(o.w)))
        .div(reach)
        .toVar();
    // low sun reaches few walls: the next house stands 6 m away along the street, 30 m across it
    const high = max(sun.y, 0).div(length(sun.xz).max(1e-3)).toVar(),
      beside = saturate(high.mul(1.3)),
      across = saturate(high.mul(7)).mul(saturate(high).mul(0.3).add(0.7)),
      rows = gi.equal(1).toVar();
    const litU = max(sign(dg.x).mul(sun.x.mul(o.z).add(sun.z.mul(o.w))), 0)
        .mul(select(rows, across, beside))
        .toVar(),
      litV = max(sign(dg.y).mul(sun.z.mul(o.z).sub(sun.x.mul(o.w))), 0)
        .mul(select(rows, beside, across))
        .toVar(),
      sunny = litU
        .mul(abs(dg.x))
        .add(litV.mul(abs(dg.y)))
        .div(abs(dg.x).add(abs(dg.y)))
        .toVar(),
      crowd = saturate(float(0.13).div(rise)).toVar();
    const ij = floor(vec2(u, v).div(gp.xy)).toVar(),
      q = vec2(u, v).sub(ij.mul(gp.xy)).toVar(),
      at = ij.add(t.xy).toVar();
    const ex = this.ex.element(gi).toVar(),
      inside = step(ex.x, ij.x.add(0.5))
        .mul(step(ex.y, ij.y.add(0.5)))
        .mul(step(ij.x.add(0.5), ex.z))
        .mul(step(ij.y.add(0.5), ex.w))
        .toVar();
    const bl = textureLoad(this.map, ivec2(clamp(at.x, 0, MAP_W - 1), clamp(at.y, 0, MAP_H - 1)))
        .mul(255)
        .round()
        .toVar(),
      kind = bl.x.mul(inside).toVar(),
      fl = bl.y.mul(inside).toVar(),
      seed = bl.z.toVar(),
      bit = (n: number) => step(0.5, mod(floor(fl.div(n)), 2));
    // pixel footprint along the grid axes
    const fw = vec2(
        abs(dot(dx, o.zw)).add(abs(dot(dy, o.zw))),
        abs(dx.y.mul(o.z).sub(dx.x.mul(o.w))).add(abs(dy.y.mul(o.z).sub(dy.x.mul(o.w)))),
      )
        .max(0.01)
        .toVar(),
      fp = max(fw.x, fw.y).toVar(),
      is = (...k: number[]) => k.slice(1).reduce((s: N, m) => s.or(kind.equal(m)), kind.equal(k[0]));
    // ---- pixels that cover several streets, seen from afar or at a flat angle: the average of the district with its
    // streets as lines. A line widens with the pixel and keeps its share of it, until all of them fade into their mean.
    const plain = vec3(mix(painted, painted.mul(DENSE_K).add(vec3(...DENSE)), crowd.mul(0.8))).toVar(),
      glow = vec3(0).toVar(),
      along = float(1).toVar(),
      main = float(0).toVar();
    If(fp.greaterThan(5), () => {
      const P = gp.xy.mul(gp.zw).toVar(),
        D = vec2(u, v).toVar(),
        toMain = abs(D.sub(floor(D.div(P).add(0.5)).mul(P))).toVar(),
        toNext = min(q, gp.xy.sub(q)).toVar(),
        /** share of the pixel, along both axes, that streets of half the given width take, `per` metres apart */
        cover = (d: N, half: N, per: N): N =>
          mix(
            saturate(half.sub(d).div(fw).add(0.5)).sub(saturate(half.add(d).negate().div(fw).add(0.5))),
            half.mul(2).div(per),
            smoothstep(0.45, 0.9, fw.div(per)),
          );
      If(fp.greaterThan(30), () => {
        // houses hide a street from a viewer who looks across it, but not from one who looks along it
        const hid = max(abs(dg).mul(6.5).div(rise).sub(11), 0).mul(0.5).toVar(),
          quiet = max(vec2(4.6).sub(hid), 0).toVar(),
          broad = max(vec2(9.5).sub(hid), 0).toVar(),
          share = cover(toNext, quiet, gp.xy)
            .sub(quiet.mul(2).div(gp.xy))
            .mul(1.3)
            .add(cover(toMain, broad, P).sub(broad.mul(2).div(P)))
            // land without blocks has no streets of the grid
            .mul(step(0.5, kind))
            .toVar();
        // Roofs, crowns and yards too small to be told apart leave a grain that averages out with distance as they would:
        // white noise, one value for every 8 m. Its smooth channel lets neighbourhoods differ a little in colour.
        const per = 2 / WRAP,
          grain = texture(this.noise, vec2(mod(X, WRAP), mod(Z, WRAP)).mul(per))
            .grad(dx.mul(per), dy.mul(per))
            .sub(0.5)
            .toVar();
        plain.mulAssign(vec3(0.25, 0, -0.35).mul(grain.g).add(grain.a.mul(2.5).add(1)).max(0.1));
        plain.assign(mix(plain, vec3(0.12, 0.12, 0.125), clamp(share.x.add(share.y), -0.3, 0.95)));
      });
      // Street lighting in lux: as much as `lampRow` below puts on the ground, so that one runs into the other.
      // Built-up land in no grid is either a highway with its lamps or an estate, whose lit walls and windows cover the
      // more of the ground the flatter the view.
      If(this.F.night.greaterThan(0.01).and(kind.lessThan(0.5)), () => {
        along.assign(built);
        glow.assign(
          mix(
            vec3(1, 0.62, 0.29)
              .mul(26)
              .add(vec3(1, 0.8, 0.58).mul(crowd.mul(32))),
            vec3(22, 13.6, 6.4),
            built,
          ),
        );
      }).ElseIf(this.F.night.greaterThan(0.01), () => {
        const wide = fw.mul(fw).mul(0.25).add(300).toVar(),
          // shops, offices and works, whose blocks have a neutral mean colour, light their yards and car parks as well
          busy = smoothstep(0.7, 0.85, painted.z.div(painted.x.max(0.02))),
          line = exp(toMain.mul(toMain).div(wide).negate()).div(wide.sqrt()).toVar(),
          row = cover(toNext, vec2(9), gp.xy).toVar();
        // both families give the same light per metre of street: relative to the mean of all of them
        along.assign(row.x.add(row.y).div(float(18).div(gp.x).add(float(18).div(gp.y))));
        main.assign(line.x.add(line.y).mul(1060));
        glow.assign(
          vec3(1, 0.62, 0.29)
            .mul(along.mul(15))
            .add(vec3(1, 0.86, 0.66).mul(busy.mul(18)))
            .add(vec3(1, 0.82, 0.58).mul(main)),
        );
      });
    });
    If(kind.greaterThan(0.5).or(mod(fl, 16).greaterThan(0.5)).and(fp.lessThan(110)), () => {
      /** blotches of about `m` metres */
      const n = (m: number, r: N) => {
        const s = repeats(m);
        return texture(this.noise, vec2(mod(X, WRAP), mod(Z, WRAP)).mul(s))
          .grad(dx.mul(s), dy.mul(s))
          .r.sub(0.5)
          .mul(r);
      };
      const art = (l: N, per: N) => step(mod(l.add(per.mul(4096)), per), 0.5);
      const hi = step(gp.xy.mul(0.5), q).toVar(),
        ln = ij.add(hi).toVar(),
        aU = art(ln.x, gp.z).toVar(),
        aV = art(ln.y, gp.w).toVar(),
        on = vec2(mix(bit(4), bit(8), hi.x), mix(bit(1), bit(2), hi.y)).toVar();
      const s = min(q, gp.xy.sub(q)).toVar(),
        half = is(K.MIDTOWN, K.CORE, K.FINANCE).toVar(),
        mid = abs(q.x.sub(gp.x.mul(0.5))).toVar();
      const midU = select(half.and(mid.lessThan(s.x)), float(1), float(0)).toVar();
      If(midU.greaterThan(0.5), () => {
        s.x.assign(mid);
        aU.assign(0);
        on.x.assign(1);
      });
      const row = vec2(mix(float(8.5), float(16), aU), mix(float(8.5), float(16), aV)).toVar(),
        car = vec2(mix(float(4.6), float(9.5), aU), mix(float(4.6), float(9.5), aV)).toVar(),
        urban = is(K.MIDTOWN, K.CORE, K.FINANCE, K.BEACH, K.DECO, K.MIXED, K.STRIP).toVar();
      const inR = (x: N, y: N, x0: N, x1: N, y0: N, y1: N, fx: N, fy: N) =>
        bandAA(x, x0, x1, fx).mul(bandAA(y, y0, y1, fy));
      // ---- block coordinates: p along the lots, r across
      const sw = gi.equal(1).toVar(),
        size = select(sw, gp.yx, gp.xy).toVar(),
        pq = select(sw, vec2(q.y, gp.x.sub(q.x)), q).toVar(),
        f2 = select(sw, fw.yx, fw).toVar();
      const e = vec4(art(ij.x, gp.z), art(ij.x.add(1), gp.z), art(ij.y, gp.w), art(ij.y.add(1), gp.w))
          .mul(7.5)
          .add(8.5)
          .toVar(),
        ends = select(sw, vec4(e.z, e.w, e.y, e.x), e).toVar(); // p low, p high, q low, q high
      const L = size.sub(ends.xz).sub(ends.yw).toVar(),
        l = pq.sub(ends.xz).toVar();
      const houses = is(K.SUBURB, K.VILLAGE, K.RESORT, K.DESERT, K.FARM).toVar(),
        dry = is(K.DESERT).toVar(),
        nl = select(
          is(K.SUBURB, K.VILLAGE),
          float(7),
          select(
            is(K.DESERT, K.DECO),
            float(5),
            select(
              is(K.RESORT, K.FARM, K.MIXED),
              float(4),
              select(is(K.BAYSIDE), float(3), select(is(K.STRIP, K.LOT), float(1), float(2))),
            ),
          ),
        ).toVar(),
        two = select(houses.or(is(K.MIXED, K.DECO)), float(1), float(0)).toVar();
      const LW = L.x.div(nl).toVar(),
        lot = floor(l.x.div(LW)).clamp(0, nl.sub(1)).toVar(),
        back = step(L.y.mul(0.5), l.y).mul(two).toVar(),
        D = L.y.mul(mix(float(1), float(0.5), two)).toVar(),
        y = mix(l.y, L.y.sub(l.y), back).toVar(),
        x0 = l.x.sub(lot.mul(LW)).toVar(),
        x = mix(x0, LW.sub(x0), back).toVar();
      const h = mod(seed.add(lot.mul(37)).add(back.mul(101)), 256).toVar(),
        bits = (at2: number, m: number) => mod(floor(h.div(at2)), m),
        lawnV = n(47, float(0.7))
          .add(n(7.3, float(0.5)))
          .toVar();
      const flatCar = smoothstep(this.parkFar.mul(0.76), this.parkFar.mul(0.88), dist).toVar(),
        c = vec3(0).toVar(),
        fine = smoothstep(0.9, 0.25, fp).toVar(),
        nightE = vec3(0).toVar();
      const green = mix(
        vec3(0.062, 0.098, 0.033),
        vec3(0.115, 0.115, 0.05),
        smoothstep(-0.25, 0.45, lawnV.add(hash21(vec2(h, seed)).sub(0.5).mul(0.9))),
      )
        .mul(lawnV.mul(0.5).add(1))
        .toVar();
      const gravel = mix(vec3(0.36, 0.265, 0.175), vec3(0.22, 0.17, 0.1), smoothstep(0, 0.5, lawnV)).toVar(),
        arid = t.w.toVar();
      green.assign(mix(green, gravel, arid.mul(0.85))); // verges and yards in desert towns are gravel
      const canopy = float(0).toVar();
      If(dist.greaterThan(700), () => {
        canopy.assign(
          smoothstep(
            0.02,
            0.11,
            n(23, float(1))
              .add(n(61, float(0.8)))
              .add(select(houses, float(0.0), float(-0.12))),
          ).mul(smoothstep(700, 1500, dist)),
        );
      });
      If(houses, () => {
        const w = min(LW.sub(5), bits(1, 4).mul(1.4).add(13.5)),
          hd = bits(4, 4).mul(1.3).add(10.5),
          sb = bits(16, 2).mul(2).add(7),
          sd = bits(2, 2),
          dcx = mix(float(4.2), LW.sub(4.2), sd),
          ground = select(dry, gravel, green).toVar();
        c.assign(ground);
        c.assign(
          mix(
            c,
            vec3(0.022, 0.04, 0.014).mul(lawnV.mul(0.9).add(1)),
            canopy.mul(select(dry, float(0.15), float(0.85))),
          ),
        );
        const pave = mix(
            vec3(0.34, 0.33, 0.31),
            mix(vec3(0.4, 0.3, 0.22), vec3(0.17, 0.17, 0.165), step(0.5, bits(64, 2))),
            step(0.5, bits(8, 2)),
          ),
          dw = inR(x, y, dcx.sub(2.7), dcx.add(2.7), float(-3.6), sb.add(1), f2.x, f2.y),
          walk = inR(x, y, LW.mul(0.5).sub(0.7), LW.mul(0.5).add(0.7), float(-0.5), sb, f2.x, f2.y);
        c.assign(mix(c, pave.mul(lawnV.mul(0.25).add(1)), max(dw, walk).mul(built)));
        const pool = step(0.5, bits(4 / 3, 4))
            .mul(select(is(K.FARM), float(0), float(1)))
            .mul(built),
          px = LW.mul(0.5).add(mix(float(-2.5), float(2.5), bits(8, 2))),
          py = sb.add(hd).add(3.2),
          deck = inR(x, y, px.sub(6), px.add(6), py.sub(3), py.add(5.8), f2.x, f2.y).mul(pool).toVar(),
          wat = inR(x, y, px.sub(4.2), px.add(4.2), py, py.add(4), f2.x, f2.y).mul(pool).toVar();
        If(deck.greaterThan(0), () => {
          c.assign(mix(c, mix(vec3(0.55, 0.5, 0.42), vec3(0.42, 0.33, 0.26), step(0.5, bits(16, 2))), deck));
          c.assign(mix(c, vec3(0.065, 0.33, 0.39).mul(n(3.1, float(0.5)).mul(fine).add(1)), wat));
          rough.assign(mix(rough, float(0.08), wat.mul(fine)));
        });
        // a car on the driveway
        const cx = abs(x.sub(dcx.add(1.25))),
          cy = y.sub(sb.sub(3)),
          cc = mix(
            vec3(0.55),
            mix(vec3(0.03), vec3(0.22, 0.03, 0.03), step(0.75, bits(32, 8).div(8))),
            step(0.45, bits(32, 8).div(8)),
          );
        c.assign(
          mix(
            c,
            mix(cc, vec3(0.02), bandAA(cy, float(-1.1), float(0.2), f2.y).mul(0.8)),
            inR(cx, cy, float(-1), float(0.92), float(-2.3), float(2.3), f2.x, f2.y)
              .mul(step(0.4, bits(16, 8).div(8)))
              .mul(smoothstep(60, 200, dist))
              .mul(built),
          ),
        );
        // the house itself, once its geometry is no longer drawn
        If(dist.greaterThan(min(this.houseFar.mul(0.86), this.treeFar.mul(0.84))), () => {
          const far = smoothstep(this.houseFar.mul(0.86), this.houseFar, dist),
            rc = this.roofs.element(
              bits(32, 8)
                .add(select(is(K.RESORT, K.BAYSIDE), float(8), select(dry, float(16), float(0))))
                .toInt(),
            ),
            wc = this.walls.element(mod(h.mul(7).add(seed), 16).toInt());
          // what a hip roof and the walls below it cover of the ground behind, along both sides of the lot. A nearer roof hides the feet of the next walls
          const to = select(sw, vec2(dg.y, dg.x.negate()), dg).mul(back.mul(2).sub(1)).toVar(),
            slope = hd.mul(max(float(0.22).div(rise).sub(0.5), 0)).toVar(),
            eaves = step(2.5, bits(8, 4)).mul(3.1).add(3.1).div(rise).toVar();
          const rx = min(abs(to.x).mul(slope).add(w), LW).toVar(),
            ry = min(abs(to.y).mul(slope).add(hd), D).toVar(),
            gx = min(abs(to.x).mul(eaves), LW.sub(rx)).toVar(),
            gy = min(abs(to.y).mul(eaves), D.sub(ry)).toVar();
          const over = (sx: N, w: N, sy: N, d: N) =>
            stripe(x.sub(sx).div(LW), w.div(LW), f2.x.div(LW))
              .mul(stripe(y.sub(sy).div(D), d.div(D), f2.y.div(D)))
              .mul(built)
              .mul(far);
          const x1 = LW.sub(rx).sub(gx).mul(0.5).toVar(),
            yy = max(min(select(to.y.greaterThan(0), sb, sb.add(hd).sub(ry).sub(gy)), D.sub(ry).sub(gy)), 0).toVar(),
            roof = over(x1.add(gx.mul(step(0, to.x))), rx, yy.add(gy.mul(step(0, to.y))), ry).toVar(),
            wall = saturate(over(x1, rx.add(gx), yy, ry.add(gy)).sub(roof)).toVar(),
            front = over(x1, rx.add(gx), yy.add(ry.mul(step(to.y, 0))), gy).toVar();
          // crowns in gardens and along the streets hide part of the houses
          const spots = texture(this.noise, vec2(mod(X, WRAP), mod(Z, WRAP)).div(2048))
            .grad(dx.div(2048), dy.div(2048))
            .a.sub(0.5);
          const crowns = smoothstep(0.25, 0.75, mix(float(0.27), float(0.62), canopy).add(spots.mul(2.0)))
            .mul(smoothstep(this.treeFar.mul(0.84), this.treeFar.mul(0.98), dist))
            .mul(saturate(float(0.13).div(rise)))
            .mul(select(dry, float(0.2), float(1)))
            .mul(built)
            .toVar();
          c.assign(mix(c, wc.mul(0.7), wall));
          c.assign(mix(c, rc.mul(0.92), roof));
          c.assign(mix(c, vec3(0.034, 0.052, 0.02).mul(lawnV.mul(0.6).add(1)), crowns));
          stand.assign(mix(wall.add(roof.mul(0.55)), float(0.6), crowns));
          sunny.assign(
            mix(
              sunny,
              mix(select(sw, litV, litU), select(sw, litU, litV), saturate(front.div(wall.max(1e-3)))),
              wall.mul(crowns.oneMinus()),
            ),
          );
        });
        const por = length(vec2(x.sub(LW.mul(0.5)), y.sub(sb.sub(0.5)))),
          lit = step(hash21(vec2(h, seed.add(3))), this.litShare).mul(built);
        nightE.addAssign(
          vec3(1, 0.7, 0.4).mul(
            exp(
              por
                .mul(por)
                .div(float(6).add(fp.mul(fp).mul(0.35)))
                .negate(),
            )
              .mul(float(6).div(float(6).add(fp.mul(fp).mul(0.35))))
              .mul(lit)
              .mul(smoothstep(500, 1500, dist).mul(30).add(5)),
          ),
        );
        nightE.addAssign(vec3(0.1, 0.65, 0.85).mul(wat.mul(step(0.5, bits(32, 2))).mul(90)));
      })
        .ElseIf(is(K.VERGE), () => {
          c.assign(mix(green, vec3(0.022, 0.04, 0.014), canopy.mul(0.9)));
        })
        .ElseIf(is(K.PARK, K.GOLF), () => {
          c.assign(painted);
        })
        .ElseIf(kind.lessThan(0.5), () => {
          c.assign(green);
        })
        .ElseIf(is(K.PORT), () => {
          const g = portGround(X, Z, dx, dy, n, green);
          c.assign(g.c);
          nightE.addAssign(vec3(1, 0.88, 0.7).mul(g.lux));
        })
        .Else(() => {
          // paved lots: parking bays between buildings, or plazas downtown
          // each lot is either planted or paved, with a planted strip along its borders
          const lotE = min(min(x, LW.sub(x)), min(y, D.sub(y))).toVar(),
            yard = step(float(carHashNode(h, seed.add(1024)).bitAnd(uint(1023))), YARD_MAX).toVar(),
            garden = max(yard, smoothstep(2.6, 2.2, lotE)).toVar();
          const plaza = is(K.CORE, K.FINANCE, K.MIDTOWN, K.BEACH, K.DECO, K.BAYSIDE).toVar(),
            slab = mix(vec3(0.4, 0.385, 0.36), vec3(0.3, 0.29, 0.275), step(0.5, bits(2, 2))).mul(
              lawnV.mul(0.25).add(1),
            ),
            joints = max(
              bandAA(fract(l.x.div(2.4)), float(0), float(0.02), f2.x.div(2.4)),
              bandAA(fract(l.y.div(2.4)), float(0), float(0.02), f2.y.div(2.4)),
            ).mul(fine);
          c.assign(slab.mul(joints.mul(-0.35).add(1)));
          c.assign(
            mix(
              c,
              green,
              select(
                is(K.CAMPUS),
                float(0.9),
                select(
                  is(K.BEACH, K.BAYSIDE, K.DECO),
                  garden,
                  bit(16)
                    .mul(smoothstep(2.2, 2.6, lotE))
                    .mul(0.95),
                ),
              ),
            ),
          );
          // lots without a tower are small parks, with walks from corner to corner that meet in a round square
          const lawnE = lotE.toVar(),
            walks = min(abs(x.div(LW).sub(y.div(D))), abs(x.div(LW).add(y.div(D)).sub(1))).mul(min(LW, D).mul(0.72)),
            round = length(vec2(x.sub(LW.mul(0.5)), y.sub(D.mul(0.5)))),
            paths = max(
              smoothstep(float(1.6).add(fp), float(1.6), walks),
              smoothstep(float(9).add(fp), float(9), round),
            )
              .mul(smoothstep(8, 3, fp))
              .mul(smoothstep(3, 3.4, lawnE)),
            grass = mix(green, slab.mul(1.1), paths);
          c.assign(mix(c, mix(slab, grass, smoothstep(2.2, 2.6, lawnE)), plaza.select(built.oneMinus(), float(0))));
          If(plaza.not().and(is(K.CAMPUS).not()), () => {
            const asp = vec3(0.105, 0.106, 0.108).mul(lawnV.mul(0.5).add(1)).toVar(),
              rowId = floor(l.y.sub(MARGIN).div(ROWS)).toVar(),
              rr = l.y.sub(MARGIN).sub(rowId.mul(ROWS)).toVar(),
              stall = floor(l.x.div(BAY)).toVar(),
              sx = l.x.sub(stall.mul(BAY)).toVar(),
              side = step(8.5, rr).toVar(),
              sy = mix(rr, rr.sub(11.8), side).toVar(); // two bays of 5.2 m around a 6.6 m aisle
            const bay = bandAA(sy, float(0), float(5.2), f2.y).toVar(),
              edge = smoothstep(1, 2.2, min(l.x, L.x.sub(l.x)))
                .mul(smoothstep(1, 2.2, min(l.y, L.y.sub(l.y))))
                .toVar(),
              line = bandAA(sx, float(-0.06), float(0.06), f2.x)
                .add(bandAA(sx, float(2.59), float(2.71), f2.x))
                .mul(bay);
            // which car stands here: the same rules as in parking.ts, applied to the middle of the bay
            const o2 = vec2(
                stall.add(0.5).mul(BAY),
                rowId
                  .mul(ROWS)
                  .add(MARGIN + 2.6)
                  .add(side.mul(11.8)),
              ).toVar(),
              into = min(o2, L.sub(o2)).toVar(),
              tx = mod(o2.x, LW),
              ty = min(o2.y, L.y.sub(o2.y)),
              own = select(
                is(K.MIXED),
                step(3.4, min(tx, LW.sub(tx)))
                  .mul(step(4.6, min(ty, D.sub(ty))))
                  .mul(yard.oneMinus()),
                float(1),
              );
            const hs = carHashNode(stall.add(side.mul(128)).add(rowId.mul(256)), seed).toVar(),
              occ = step(float(hs.bitAnd(uint(1023))), BAY_MAX)
                .mul(step(4.2, min(into.x, into.y)))
                .mul(own)
                .toVar(),
              cy = mix(sy, float(5.2).sub(sy), float(hs.shiftRight(uint(24)).bitAnd(uint(1)))).toVar();
            asp.assign(
              mix(
                asp,
                vec3(0.55),
                line
                  .mul(0.7)
                  .mul(edge)
                  .mul(smoothstep(3, 0.8, fp)),
              ),
            );
            const cc = this.paint.element(hs.shiftRight(uint(16)).bitAnd(uint(15)).toInt()),
              gls = bandAA(cy, float(1.55), float(2.3), f2.y).add(bandAA(cy, float(3.75), float(4.35), f2.y));
            const carM = inR(sx, sy, float(0.41), float(2.24), float(0.35), float(4.85), f2.x, f2.y)
                .mul(occ)
                .mul(smoothstep(4, 1.5, fp))
                .mul(flatCar),
              shd = inR(sx, sy, float(0.2), float(2.45), float(0.15), float(5.05), f2.x, f2.y)
                .mul(occ)
                .mul(smoothstep(3, 1, fp));
            asp.assign(mix(asp, asp.mul(0.35), shd));
            asp.assign(mix(asp, mix(cc, vec3(0.02, 0.022, 0.025), gls.mul(0.9)), carM));
            asp.assign(mix(asp, vec3(0.17), smoothstep(1.5, 4, fp).mul(bay).mul(0.45)));
            const isl = step(14.5, mod(stall, 16)).mul(bay);
            asp.assign(mix(asp, green, isl.mul(edge)));
            c.assign(mix(asp, select(is(K.MIXED), green, slab.mul(0.8)), select(is(K.MIXED), garden, edge.oneMinus())));
            nightE.addAssign(vec3(1, 0.9, 0.74).mul(select(is(K.STRIP, K.LOT), float(20), float(7))));
          });
          const far = smoothstep(this.bigFar.mul(0.86), this.bigFar, dist),
            b1 = hash21(vec2(h, seed.mul(3))).toVar(),
            br = mix(vec3(0.24), vec3(0.62, 0.61, 0.58), b1);
          c.assign(
            mix(
              c,
              br,
              inR(x.div(LW), y.div(D), float(0.12), float(0.86), float(0.16), float(0.84), f2.x.div(LW), f2.y.div(D))
                .mul(far)
                .mul(select(is(K.LOT), float(0), float(1))),
            ),
          );
          const low = far
            .mul(select(is(K.LOT), float(0), float(0.5)))
            .mul(saturate(float(9).div(rise.mul(min(LW, D)).mul(0.4))));
          c.assign(mix(c, br.mul(0.8), low));
          stand.assign(low);
          nightE.addAssign(vec3(1, 0.86, 0.66).mul(select(plaza, float(16), float(4))));
        });
      // ---- pavements, then carriageways with markings
      const wk = select(urban, vec2(4.6, 0.4), vec2(2.2, 0.35)).toVar(),
        wx = bandAA(s.x, car.x.add(select(urban, float(0.3), float(2.0))), row.x.sub(wk.y), fw.x)
          .mul(on.x)
          .toVar(),
        wy = bandAA(s.y, car.y.add(select(urban, float(0.3), float(2.0))), row.y.sub(wk.y), fw.y)
          .mul(on.y)
          .toVar(),
        walk = max(wx, wy).toVar();
      const verge = max(bandAA(s.x, float(0), row.x, fw.x).mul(on.x), bandAA(s.y, float(0), row.y, fw.y).mul(on.y));
      c.assign(mix(c, green, verge));
      If(walk.greaterThan(0.002), () => {
        const jt = bandAA(fract(q.y.div(1.8)), float(0), float(0.03), fw.y.div(1.8))
            .mul(wx)
            .add(bandAA(fract(q.x.div(1.8)), float(0), float(0.03), fw.x.div(1.8)).mul(wy))
            .mul(fine),
          walkC = vec3(0.36, 0.35, 0.33).mul(n(5.1, float(0.4)).add(1));
        c.assign(mix(c, walkC.mul(jt.mul(-0.4).add(1)), walk));
      });
      const rx = bandAA(s.x, float(-1e3), car.x, fw.x).mul(on.x).toVar(),
        ry = bandAA(s.y, float(-1e3), car.y, fw.y).mul(on.y).toVar(),
        road = max(rx, ry).toVar(),
        curb = max(
          bandAA(s.x, car.x, car.x.add(0.3), fw.x).mul(on.x).mul(ry.oneMinus()),
          bandAA(s.y, car.y, car.y.add(0.3), fw.y).mul(on.y).mul(rx.oneMinus()),
        ).toVar();
      c.assign(mix(c, vec3(0.42, 0.41, 0.39), curb.mul(0.8)));
      If(road.greaterThan(0.002), () => {
        const tar = mix(
          vec3(0.115, 0.115, 0.114),
          vec3(0.075, 0.077, 0.08),
          hash21(vec2(ln.x.add(ln.y.mul(3)), 5)).mul(0.8),
        )
          .mul(
            n(37, float(0.55))
              .add(n(4.1, float(0.3)))
              .add(1),
          )
          .toVar();
        // the street running north-south is measured across x, the other across z; arterials win at crossings
        const mk = (S: N, T: N, fS: N, fT: N, A: N, cross: N, cw: N) => {
          const clear = smoothstep(cw.add(4.8), cw.add(5.4), cross),
            dash = bandAA(fract(T.div(12)), float(0), float(0.27), fT.div(12)),
            y2 = bandAA(S, float(0.1), float(0.24), fS).mul(A),
            w1 = bandAA(S, float(3.38), float(3.52), fS).mul(dash).mul(A),
            w2 = bandAA(S, float(6.82), float(6.96), fS).mul(A),
            zebra = bandAA(cross, cw.add(1.2), cw.add(4.0), fT)
              .mul(bandAA(fract(S.div(1.3)), float(0), float(0.5), fS.div(1.3)))
              .mul(select(urban, float(1), float(0))),
            stop = bandAA(cross, cw.add(4.7), cw.add(5.1), fT).mul(select(urban, float(1), A));
          return vec2(w1.add(w2).mul(clear).add(zebra).add(stop).mul(0.8), y2.mul(clear));
        };
        const mU = mk(s.x, q.y, fw.x, fw.y, aU, s.y, car.y).mul(rx).mul(ry.oneMinus()),
          mV = mk(s.y, q.x, fw.y, fw.x, aV, s.x, car.x).mul(ry).mul(rx.oneMinus()),
          mm = mU
            .add(mV)
            .mul(
              smoothstep(-0.35, 0.25, n(2.3, float(1)))
                .mul(0.4)
                .add(0.5),
            )
            .toVar();
        tar.assign(mix(tar, vec3(0.6), saturate(mm.x)));
        tar.assign(mix(tar, vec3(0.52, 0.32, 0.04), saturate(mm.y)));
        // cars parked along the kerb
        const pk = (
          S: N,
          T: N,
          fS: N,
          fT: N,
          cw: N,
          len: N,
          hi1: N,
          mid1: N,
          lane: number,
          ahead: N,
          clear: (t: N) => N,
        ) => {
          const cl = floor(T.div(SPACE)).toVar(),
            t0 = T.sub(cl.mul(SPACE)),
            ty = mix(t0, float(SPACE).sub(t0), ahead).toVar(),
            tc = cl.add(0.5).mul(SPACE).toVar(),
            hh = carHashNode(cl.add(hi1.mul(32)).add(mid1.mul(64)), seed.add(lane)).toVar(),
            cross = min(min(tc, len.sub(tc)), clear(tc)),
            cc = this.paint.element(hh.shiftRight(uint(16)).bitAnd(uint(15)).toInt());
          return vec4(
            mix(
              asphalt.mul(0.35),
              mix(
                cc,
                vec3(0.02),
                bandAA(ty, float(2.25), float(3.0), fT)
                  .add(bandAA(ty, float(4.45), float(5.05), fT))
                  .mul(0.9),
              ),
              flatCar,
            ),
            inR(S, ty, cw.sub(2.12), cw.sub(0.28), float(1.05), float(5.55), fS, fT)
              .mul(step(float(hh.bitAnd(uint(1023))), KERB_MAX))
              .mul(step(cw.add(11.2), cross))
              .mul(step(0.5, kind))
              .mul(smoothstep(4, 1.5, fp)),
          );
        };
        const asphalt = tar.toVar(),
          pu = pk(s.x, q.y, fw.x, fw.y, car.x, gp.y, hi.x, midU, 256, abs(hi.x.sub(midU)), () => float(1e6)),
          pv = pk(s.y, q.x, fw.y, fw.x, car.y, gp.x, hi.y, float(0), 512, hi.y.oneMinus(), (t: N) =>
            select(half, abs(t.sub(gp.x.mul(0.5))), float(1e6)),
          );
        tar.assign(mix(tar, pu.rgb, pu.a.mul(rx).mul(ry.oneMinus())));
        tar.assign(mix(tar, pv.rgb, pv.a.mul(ry).mul(rx.oneMinus())));
        c.assign(mix(c, tar, road));
        rough.assign(mix(rough, float(0.85), road));
      });
      // ---- street lighting: lamps every 38 m, warm in quiet streets and white on main ones
      // (the pools of neighbouring lamps overlap: along the street their sum is close to a cosine, which can be filtered exactly)
      If(this.F.night.greaterThan(0.01), () => {
        const lampRow = (S: N, T: N, A: N, w: N, f: N) => {
          const ff = f.mul(f).toVar(),
            at = T.div(38).toVar(),
            dt = abs(fract(at).sub(0.5)).mul(38),
            ds = S.sub(w).toVar(),
            across = ff.mul(0.25).add(100).toVar(),
            pools = cos(at.sub(0.5).mul(2 * Math.PI))
              .mul(exp(ff.mul(-0.0017)))
              .mul(0.395)
              .add(0.59)
              .mul(exp(ds.mul(ds).div(across).negate()))
              .mul(float(100).div(across).pow(0.25));
          const tight = ff.mul(0.3).add(1.2).toVar(),
            core = exp(dt.mul(dt).add(ds.mul(ds)).div(tight).negate()).mul(float(3).div(tight).min(1));
          return pools.mul(mix(float(42), float(90), A)).add(
            core
              .mul(mix(float(150), float(420), A))
              .mul(smoothstep(900, 2600, dist))
              .mul(smoothstep(40, 14, f)),
          );
        };
        const lU = lampRow(s.x, q.y, aU, car.x, fp).mul(on.x),
          lV = lampRow(s.y, q.x, aV, car.y, fp).mul(on.y),
          warm = vec3(1, 0.6, 0.26),
          white = vec3(1, 0.86, 0.66);
        nightE.addAssign(mix(warm, white, max(aU, select(urban, float(0.8), float(0)))).mul(lU));
        nightE.addAssign(mix(warm, white, max(aV, select(urban, float(0.8), float(0)))).mul(lV));
        nightE.addAssign(vec3(1, 0.66, 0.36).mul(select(kind.lessThan(0.5), float(0.3), float(1.5))));
      });
      // beside parks and open land only the street itself covers the ground
      const own = select(is(K.PARK, K.GOLF).or(kind.lessThan(0.5)), saturate(max(road, max(walk, curb))), float(1))
          .mul(smoothstep(1.0, 1.5, up))
          .toVar(),
        w = smoothstep(95, 34, fp).toVar();
      emit.assign(
        max(mix(painted, c, own), vec3(0.07))
          .mul(mix(glow.mul(own), nightE, w))
          .mul(
            this.F.pre
              .mul(this.F.night)
              .mul(this.lamps)
              .mul(NIT / Math.PI),
          )
          .mul(smoothstep(0.8, 1.3, up)),
      );
      alb.assign(mix(plain, c, w));
      mask.assign(own);
      stand.assign(mix(crowd.mul(0.7), stand, w));
    }).Else(() => {
      // whole blocks inside a pixel: average glow
      mask.assign(tileMask);
      emit.assign(
        max(painted, vec3(0.07))
          .mul(glow)
          .mul(
            this.F.pre
              .mul(this.F.night)
              .mul(this.lamps)
              .mul(NIT / Math.PI),
          )
          .mul(tileMask),
      );
      alb.assign(plain);
      stand.assign(crowd.mul(0.7));
    });
    // A carpet of single lamps wherever they are too small to draw: one light per cell of a grid that coarsens with
    // distance, each as wide as a pixel and carrying the light of its whole cell. The cells are as long as the pixel is
    // along either axis: with square ones a flat view over the suburbs held a light in every thirtieth pixel only.
    If(this.F.night.greaterThan(0.01).and(tileMask.greaterThan(0.02)).and(fp.greaterThan(5)), () => {
      const det = dx.x.mul(dy.y).sub(dx.y.mul(dy.x)).toVar(),
        area = abs(det).max(1e-3).toVar(),
        lv = log2(max(abs(dx).add(abs(dy)).mul(1.4), vec2(16))).toVar(),
        k = floor(lv).toVar(),
        f = smoothstep(0.2, 0.8, lv.sub(k)).toVar(),
        sum = vec3(0).toVar(),
        G = vec2(X, Z).toVar();
      const layer = (e: N, w: N) => {
        const S = exp2(e).toVar(),
          c = floor(G.div(S)).toVar(),
          a1 = hash21(mod(c, 4096).add(e.mul(7.3))).toVar(),
          a2 = fract(a1.mul(97.13)),
          a3 = fract(a1.mul(611.7)).toVar(),
          d2 = c.add(vec2(a1, a2).mul(0.6).add(0.2)).mul(S).sub(G).toVar(),
          px = vec2(d2.x.mul(dy.y).sub(d2.y.mul(dy.x)), d2.y.mul(dx.x).sub(d2.x.mul(dx.y)))
            .div(det)
            .toVar(),
          each = min(S.x.mul(S.y).div(area.mul(2.4)), 60).toVar(),
          // where the dots would stand far apart most of the light belongs to lamps too weak to be seen on their own
          own = float(1).div(each.mul(0.12).add(1)).toVar();
        const dot2 = exp(dot(px, px).mul(-1.3))
          .mul(each)
          .mul(a3.mul(a3).mul(1.2).add(0.35).add(step(0.94, a3).mul(4.2)));
        sum.addAssign(
          mix(
            vec3(1, 0.7, 0.42),
            mix(vec3(1, 0.52, 0.2), mix(vec3(1, 0.8, 0.56), vec3(0.85, 0.93, 1.0), step(0.86, a2)), step(0.5, a2)).mul(
              dot2,
            ),
            own,
          ).mul(w),
        );
      };
      const g = f.oneMinus().toVar();
      layer(k, g.x.mul(g.y));
      layer(k.add(vec2(1, 0)), f.x.mul(g.y));
      layer(k.add(vec2(0, 1)), g.x.mul(f.y));
      layer(k.add(1), f.x.mul(f.y));
      emit.addAssign(
        sum
          .mul(main.mul(0.06).add(0.75))
          .mul(select(kind.lessThan(0.5), built, along.mul(0.6).add(0.4)))
          .mul(smoothstep(5, 16, fp))
          .mul(tileMask)
          .mul(
            this.F.pre
              .mul(this.F.night)
              .mul(this.lamps)
              .mul(NIT * 0.9),
          ),
      );
    });
    return { alb, rough, emit, mask, stand, lit: sunny };
  }
  dispose() {
    this.map.dispose();
  }
}
