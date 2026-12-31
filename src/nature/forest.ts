/** Trees around the camera: modelled ones close by, single cards from the species atlas out to the painted canopy of the terrain. */
import * as THREE from 'three/webgpu';
import {
  Discard,
  Fn,
  If,
  abs,
  asin,
  atan,
  attribute,
  clamp,
  cos,
  cross,
  dFdx,
  dFdy,
  dot,
  exp,
  float,
  floor,
  fract,
  fwidth,
  length,
  max,
  mix,
  mod,
  modelWorldMatrix,
  normalize,
  pow,
  round,
  saturate,
  screenUV,
  sin,
  smoothstep,
  sqrt,
  step,
  texture,
  uniform,
  uniformArray,
  varyingProperty,
  vec2,
  vec3,
  vec4,
} from '../render/tsl';
import type { N } from '../render/tsl';
import { discard, put, rawMaterial, squares } from '../render/gpu';
import type { Placed } from '../render/graph';
import { TOWN_COLOR, townLux } from '../render/atmosphere/towns';
import { NIT } from '../render/units';
import { LAYER } from '../render/shadows';
import { depthMode, makeCurve, toClip } from '../render/space';
import type { V3 } from '../core/math';
import { room, surplus } from '../world/stock';
import type { Stocked } from '../world/stock';
import type { World } from '../world/world';
import { ELEV, TreeAtlas, leafColour } from './atlas';
import { foliage } from './foliage';
import { LEAF_N } from './leaves';
import { CROWD, SIZE, SP, SPECIES } from './species';
import type { TreeCell } from './place';
import { hyp, hyp3 } from '../core/math';

const S = 512,
  CAP = 1400;
/** Room for trees that are out of use. */
const SPARE = room(3);
interface Cell extends Stocked {
  key: number;
  x: number;
  z: number;
  state: 0 | 1 | 2;
  t: TreeCell | null;
  o: THREE.Mesh | null;
  cast: THREE.Mesh | null;
  lo: number;
  hi: number;
}
interface Near {
  sp: number;
  lod: number;
  pos: THREE.InstancedBufferAttribute;
  aux: THREE.InstancedBufferAttribute;
  n: number;
  mesh: THREE.Mesh;
  cast: THREE.Mesh;
}

export class Forest {
  /** scales viewing distances; set by the quality governor */
  detail = 1;
  loading = 0;
  count = 0;
  private readonly cells = new Map<number, Cell>();
  private readonly root: Placed = Object.assign(new THREE.Group(), { shown: [] });
  private readonly nearRoot = new THREE.Group();
  private readonly near: Near[] = [];
  private tick = 0;
  private dirty = true;
  private readonly last: V3 = [1e9, 0, 0];
  private readonly anchor: V3 = [0, 0, 0];
  readonly rNear = uniform(135);
  readonly rMid = uniform(45);
  readonly rFull = uniform(700);
  readonly rFar = uniform(2600);
  readonly wind = uniform(new THREE.Vector2(0.4, 0.2));
  private readonly size = uniformArray(
    SIZE.map((q) => new THREE.Vector2(...q)),
    'vec2',
  );
  private readonly card: THREE.NodeMaterial;
  private readonly cardCast: THREE.NodeMaterial;
  readonly atlas: TreeAtlas;
  /** Draws the leaf textures in a worker and photographs the species once. */
  static async create(w: World) {
    const l = await w.pool.request<{ d: Uint8Array }>({ kind: 'leaves' } as never, 2e9),
      f = new Forest(w, l.d);
    f.atlas.render(w.e.renderer);
    return f;
  }
  private constructor(
    private readonly w: World,
    leaves: Uint8Array,
  ) {
    this.atlas = new TreeAtlas(leaves);
    this.card = this.cardMaterial(false);
    this.cardCast = this.cardMaterial(true);
    for (const o of this.cards(new Float32Array(4), new Uint8Array(4))) w.e.keep(o);
    this.root.name = 'trees';
    this.nearRoot.name = 'treesNear';
    w.e.scene.add(this.root, this.nearRoot);
    for (const lod of [0, 1]) {
      const m = this.treeMaterial(lod),
        c = this.treeCast();
      for (let sp = 0; sp < SPECIES; sp++) {
        const g = new THREE.InstancedBufferGeometry(),
          src = this.atlas.geo[lod][sp];
        for (const k of ['position', 'normal', 'uv', 'color']) g.setAttribute(k, src.getAttribute(k));
        g.setIndex(src.getIndex());
        const pos = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 4), 4),
          aux = new THREE.InstancedBufferAttribute(new Uint8Array(CAP * 4), 4, true);
        g.setAttribute('tPos', pos);
        g.setAttribute('tAux', aux);
        g.instanceCount = 0;
        const mesh = new THREE.Mesh(g, m),
          cast = new THREE.Mesh(g, c);
        mesh.frustumCulled = cast.frustumCulled = false;
        mesh.layers.set(LAYER.MAIN);
        mesh.renderOrder = 2;
        cast.layers.set(LAYER.SHADOW_NEAR);
        cast.layers.enable(LAYER.SHADOW_MID);
        mesh.visible = cast.visible = false;
        this.nearRoot.add(mesh, cast);
        this.near.push({ sp, lod, pos, aux, n: 0, mesh, cast });
      }
    }
    w.onUpdate.push((c) => this.update(c));
    w.e.onOrigin.push(() => {
      for (const c of this.cells.values()) this.place(c);
      this.dirty = true;
    });
  }

  // ---------------------------------------------------------------- shading
  private common() {
    const p = attribute('tPos', 'vec4'),
      a = attribute('tAux', 'vec4'),
      kind = round(a.x.mul(255)),
      sp = mod(kind, 8),
      hdg = a.y.mul(Math.PI * 2);
    return {
      foot: modelWorldMatrix.mul(vec4(p.xyz, 1)).xyz,
      s: p.w,
      sp,
      hdg,
      hue: a.z,
      rank: a.w,
      crowd: floor(kind.div(8)).mul(CROWD / 31),
    };
  }
  /** Light of the town in the crown of a tree: strong on the few that stand beside a lamp, and palms along streets and beaches are lit from below. */
  private lamplit(foot: N, id: N, sp: N) {
    const F = this.w.deps.light.frame,
      near = fract(id.mul(91.7)),
      palm = step(sp, 1.5).mul(step(0.25, fract(id.mul(37.1))));
    return townLux(foot.xz.div(1000).add(F.originKm))
      .mul(0.25)
      .min(1.5)
      .mul(mix(near.mul(near).mul(near).mul(34).add(5), near.mul(46).add(18), palm))
      .mul(F.pre.mul(F.night).mul(NIT / Math.PI));
  }
  private hue(c: N, h: N) {
    return c.mul(mix(vec3(0.68, 0.8, 0.84), vec3(1.2, 1.1, 0.94), h));
  }
  /** Sun in a crown beyond the finer shadow maps: how much light the trees around leave at a place on it whose normal points `up`. Whoever looks along the light (`along` near 1) sees lit places only. Fitted to rays through a planted wood.
   *  Single crowns are lit down to a line of their own (`lot` 0..1), as the edge of a shadow would cut them; over many trees this gives the fitted share. */
  private between(dim: N, up: N, along: N, lot: N): N {
    const share = exp(
        dim
          .mul(up.mul(-0.8).add(1))
          .mul(pow(saturate(along), 90).oneMinus())
          .negate(),
      ),
      line = saturate(lot).mul(0.86);
    return smoothstep(line.sub(0.14), line.add(0.14), share);
  }
  private sun(P: N, off: N): N {
    const { light, shadows } = this.w.deps,
      q = P.add(light.dir.mul(off));
    return shadows.world(q, vec3(0, 1, 0)).mul(light.occlusion(P));
  }
  /** Cards: facing the camera when seen, facing the light when casting. */
  private cardMaterial(cast: boolean) {
    const { light, atm, shadows } = this.w.deps,
      F = light.frame,
      curve = makeCurve(F),
      T = this.atlas,
      vP = varyingProperty('vec3', 'kP'),
      vA = varyingProperty('vec4', 'kA'),
      vR = varyingProperty('vec4', 'kR'),
      vU = varyingProperty('vec4', 'kU'),
      vD = varyingProperty('vec4', 'kD'),
      vG = varyingProperty('vec3', 'kG');
    const vertex = Fn(() => {
      const i = this.common(),
        g = this.size.element(i.sp.toInt()).toVar(),
        C = i.foot.add(vec3(0, g.x.mul(0.5).mul(i.s), 0)).toVar(),
        to = F.camPos.sub(C).toVar(),
        dist = length(to).toVar();
      // thinning with distance: trees of high rank dissolve first and the remaining ones grow to keep the cover
      const keep = clamp(this.rFull.div(dist), 0.24, 1).toVar(),
        grow = pow(keep, -0.36),
        fade = saturate(keep.mul(1.09).sub(i.rank).mul(14))
          .mul(smoothstep(this.rFar, this.rFar.mul(0.9), dist))
          .mul(cast ? step(this.rNear, dist) : smoothstep(this.rNear.mul(0.88), this.rNear.mul(0.97), dist))
          .toVar();
      const D = (cast ? vec3(light.dir) : to.div(dist)).toVar(),
        R = normalize(vec3(D.z, 0, D.x.negate())).toVar(),
        U = cross(D, R).toVar(),
        rad = g.y
          .mul(i.s)
          .mul(grow)
          .mul(cast ? smoothstep(this.rFull.mul(1.85), this.rFull.mul(1.4), dist) : 1)
          .toVar(),
        q = attribute('position', 'vec3').xy;
      const el = asin(clamp(D.y, -0.2, 1)),
        rf = clamp(
          el.lessThan(ELEV[1]).select(
            el.sub(ELEV[0]).div(ELEV[1] - ELEV[0]),
            el.lessThan(ELEV[2]).select(
              el
                .sub(ELEV[1])
                .div(ELEV[2] - ELEV[1])
                .add(1),
              el
                .sub(ELEV[2])
                .div(ELEV[3] - ELEV[2])
                .add(2),
            ),
          ),
          0,
          2.999,
        ).toVar(),
        row = floor(rf).toVar();
      const col = mod(
          round(
            atan(D.x, D.z)
              .sub(i.hdg)
              .div(Math.PI / 2),
          ).add(8),
          4,
        ),
        cell = vec2(mod(i.sp, 4).mul(4).add(col), floor(i.sp.div(4).add(0.01)).mul(4).add(row)),
        uvq = q.mul(vec2(0.5, -0.5)).add(0.5);
      const p = C.add(vec3(0, g.x.mul(0.5).mul(i.s).mul(grow.sub(1)), 0))
        .add(R.mul(q.x.mul(rad.div(0.98))))
        .add(U.mul(q.y.mul(rad.div(0.98))))
        .toVar();
      vP.assign(p);
      vA.assign(vec4(cell.add(uvq).div(vec2(16, 8)), smoothstep(0.25, 0.75, rf.sub(row)), fade));
      vR.assign(vec4(R, i.hue));
      vU.assign(vec4(U, rad));
      vD.assign(vec4(D, cast ? 0 : this.lamplit(i.foot, i.hue, i.sp)));
      vG.assign(
        vec3(
          i.crowd
            .mul(g.x)
            .mul(i.s)
            .mul(exp(light.dir.y.mul(-1.9)))
            .mul(5.7),
          fract(i.hue.mul(91.7).add(i.rank.mul(37.3))),
          step(0.5, abs(i.sp.sub(SP.SAGUARO))),
        ),
      );
      const c = toClip(cast ? curve(p) : curve(p)).toVar(),
        k = cast ? float(0) : rad.mul(0.55).div(dist);
      if (!cast)
        c.assign(
          depthMode.reversed ? vec4(c.xy, c.z.mul(k.add(1)), c.w) : vec4(c.xy, c.z.sub(c.w.sub(c.z).mul(k)), c.w),
        );
      return fade.lessThan(0.02).select(vec4(2, 2, 2, 1).mul(depthMode.reversed ? 1 : 1), c);
    })();
    const fragment = Fn(() => {
      const a = texture(T.color.texture, vA.xy).toVar(),
        b = texture(T.color.texture, vA.xy.add(vec2(0, 1 / 8))),
        t = mix(a, b, vA.z).toVar();
      if (cast) {
        If(t.a.lessThan(0.42), () => {
          Discard();
        });
        return vec4(1);
      }
      const cov = saturate(
        t.a
          .sub(0.4)
          .div(clamp(fwidth(t.a), 0.25, 1.0))
          .add(0.5),
      )
        .mul(vA.w)
        .toVar();
      If(cov.lessThan(0.1), () => {
        Discard();
      });
      const s = mix(texture(T.shape.texture, vA.xy), texture(T.shape.texture, vA.xy.add(vec2(0, 1 / 8))), vA.z).toVar(),
        nx = s.x.mul(2).sub(1).toVar(),
        ny = s.y.mul(2).sub(1).toVar(),
        n = normalize(
          vR.xyz
            .mul(nx)
            .add(vU.xyz.mul(ny))
            .add(vD.xyz.mul(sqrt(max(float(1).sub(nx.mul(nx)).sub(ny.mul(ny)), 0.02)))),
        ).toVar();
      const P = vP,
        V = F.camPos.sub(P).toVar(),
        dist = length(V).toVar();
      V.divAssign(dist);
      const alb = this.hue(t.rgb.mul(t.rgb).mul(0.5), mix(float(0.5), vR.w, vG.z));
      const out = foliage(this.w.deps, {
        alb,
        n,
        V,
        ao: s.z,
        leaf: vG.z,
        sh: shadows
          .crown(
            P,
            vU.w.mul(1.15),
            this.between(vG.x, n.y, dot(V, light.dir), vG.y.add(nx.mul(fract(vG.y.mul(7.3)).sub(0.5)).mul(0.7))),
            smoothstep(this.rFull.mul(1.35), this.rFull.mul(1.8), dist),
          )
          .mul(light.occlusion(P)),
        alt: P.y,
      }).add(alb.mul(vec3(...TOWN_COLOR)).mul(vD.w.mul(n.y.mul(-0.45).add(0.75))));
      return vec4(atm.aerial(out, dist, screenUV).mul(cov), cov);
    })();
    return rawMaterial(cast ? 'treeCardCast' : 'treeCard', vertex, fragment, {
      side: THREE.DoubleSide,
      alphaToCoverage: !cast,
    });
  }
  /** World position of a vertex of a modelled tree, swaying in the wind. */
  private bend(i: ReturnType<Forest['common']>): [N, N] {
    const F = this.w.deps.light.frame,
      l = attribute('position', 'vec3'),
      c = cos(i.hdg),
      s = sin(i.hdg),
      rot = (v: N) => vec3(v.x.mul(c).add(v.z.mul(s)), v.y, v.z.mul(c).sub(v.x.mul(s))),
      p = rot(l).mul(i.s).toVar(),
      h = p.y.mul(0.1),
      t = F.time,
      ph = i.rank.mul(40),
      w = length(this.wind).toVar();
    const slow = sin(t.mul(0.9).add(ph)).mul(0.35).add(0.65).mul(h.mul(h)).mul(0.1),
      fast = sin(t.mul(4.1).add(l.x.mul(2.3)).add(l.z.mul(1.9)).add(ph))
        .mul(0.018)
        .mul(h.add(0.2));
    p.addAssign(vec3(this.wind.x.mul(slow), fast.mul(w), this.wind.y.mul(slow)));
    return [i.foot.add(p), rot(attribute('normal', 'vec3'))];
  }
  private treeMaterial(lod: number) {
    const { light, atm } = this.w.deps,
      F = light.frame,
      curve = makeCurve(F),
      vP = varyingProperty('vec3', 'tP'),
      vN = varyingProperty('vec4', 'tN'),
      vU = varyingProperty('vec4', 'tU'),
      vC = varyingProperty('vec4', 'tC');
    const vertex = Fn(() => {
      const i = this.common(),
        [p, n] = this.bend(i),
        d = length(F.camPos.sub(i.foot)).toVar(),
        fade = lod
          ? smoothstep(this.rNear, this.rNear.mul(0.94), d).mul(smoothstep(this.rMid.mul(0.9), this.rMid.mul(0.97), d))
          : smoothstep(this.rMid, this.rMid.mul(0.95), d);
      vP.assign(p);
      vN.assign(vec4(n, i.hue));
      vU.assign(vec4(attribute('uv', 'vec2'), fade, this.lamplit(i.foot, i.hue, i.sp)));
      vC.assign(attribute('color', 'vec4'));
      return toClip(curve(p));
    })();
    const fragment = Fn(() => {
      const wood = step(1.5, vU.x).toVar(),
        t = texture(this.atlas.leaves, vU.xy).toVar(),
        texel = max(length(dFdx(vU.xy)), length(dFdy(vU.xy))).mul(LEAF_N),
        P = vP,
        V = F.camPos.sub(P).toVar(),
        dist = length(V).toVar(),
        flat = normalize(cross(dFdx(P), dFdy(P))).toVar();
      V.divAssign(dist);
      // close up the outline of every leaf, further away the share of the pixel that leaves cover; a spray seen edge-on would be a blade, so it fades
      const cov = mix(
        mix(
          saturate(
            t.a
              .sub(0.42)
              .div(clamp(fwidth(t.a), 0.2, 1.0))
              .add(0.5),
          ),
          saturate(t.a.mul(1.25)),
          smoothstep(1.2, 3.5, texel),
        ).mul(smoothstep(0.05, 0.3, abs(dot(flat, V)))),
        float(1),
        wood,
      )
        .mul(vU.z)
        .toVar();
      If(cov.lessThan(0.08), () => {
        Discard();
      });
      const n = normalize(vN.xyz).toVar(),
        alb = this.hue(leafColour(vC.rgb, t, wood), mix(vN.w, float(0.5), wood)).toVar();
      alb.mulAssign(
        mix(
          float(1),
          texture(this.w.deps.noise, vec2(vU.x.mul(3), vU.y.mul(0.4)))
            .g.mul(0.8)
            .add(0.6),
          wood,
        ),
      );
      const out = foliage(this.w.deps, {
        alb,
        n,
        V,
        ao: vC.a,
        leaf: wood.oneMinus(),
        sh: this.sun(P, mix(float(1.0), float(0.25), wood)),
        alt: P.y,
      }).toVar();
      out.addAssign(alb.mul(light.local(P, n).add(vec3(...TOWN_COLOR).mul(vU.w.mul(n.y.mul(-0.45).add(0.75))))));
      return vec4(atm.aerial(out, dist, screenUV).mul(cov), cov);
    })();
    return rawMaterial('tree' + lod, vertex, fragment, { side: THREE.DoubleSide, alphaToCoverage: true });
  }
  private treeCast() {
    const curve = makeCurve(this.w.deps.light.frame),
      vU = varyingProperty('vec2', 'tU');
    const vertex = Fn(() => {
      const [p] = this.bend(this.common());
      vU.assign(attribute('uv', 'vec2'));
      return toClip(curve(p));
    })();
    return rawMaterial(
      'treeCast',
      vertex,
      Fn(() => {
        If(texture(this.atlas.leaves, vU).a.lessThan(0.4).and(vU.x.lessThan(1.5)), () => {
          Discard();
        });
        return vec4(1);
      })(),
      { side: THREE.DoubleSide },
    );
  }

  // ---------------------------------------------------------------- streaming
  private place(c: Cell) {
    const o = this.w.e.origin;
    if (c.o) put(c.o, c.x - o[0], 0, c.z - o[2]);
    if (c.cast) put(c.cast, c.x - o[0], 0, c.z - o[2]);
  }
  private cell(i: number, j: number): Cell {
    const key = (i + 2048) * 4096 + j + 2048;
    let c = this.cells.get(key);
    if (!c) {
      c = {
        key,
        x: (i + 0.5) * S,
        z: (j + 0.5) * S,
        state: 0,
        used: 0,
        bytes: 0,
        t: null,
        o: null,
        cast: null,
        lo: 0,
        hi: 0,
      };
      this.cells.set(key, c);
    }
    c.used = this.w.clock;
    return c;
  }
  private build(c: Cell, t: TreeCell) {
    c.state = 2;
    c.t = t;
    c.bytes = t.pos.byteLength + t.aux.byteLength;
    if (!t.pos.length) return;
    let lo = 1e9,
      hi = -1e9;
    for (let k = 1; k < t.pos.length; k += 4) {
      lo = Math.min(lo, t.pos[k]);
      hi = Math.max(hi, t.pos[k]);
    }
    c.lo = lo;
    c.hi = hi + 24;
    [c.o, c.cast] = this.cards(t.pos, t.aux);
    c.o.geometry.boundingSphere = new THREE.Sphere(
      new THREE.Vector3(0, (c.lo + c.hi) / 2, 0),
      hyp(S * 0.72, (c.hi - c.lo) / 2) + 12,
    );
    (c.o as Placed).fit = ({ shore }) => !(shore && t.dry);
    c.o.visible = c.cast.visible = false;
    this.root.add(c.o, c.cast);
    this.place(c);
    this.dirty = true;
  }
  /** Cards for a group of trees, and what casts their shadows. */
  private cards(pos: Float32Array, aux: Uint8Array): [THREE.Mesh, THREE.Mesh] {
    const g = squares();
    g.setAttribute('tPos', new THREE.InstancedBufferAttribute(pos, 4));
    g.setAttribute('tAux', new THREE.InstancedBufferAttribute(aux, 4, true));
    g.instanceCount = pos.length / 4;
    const o = new THREE.Mesh(g, this.card),
      cast = new THREE.Mesh(g, this.cardCast);
    o.layers.set(LAYER.MAIN);
    o.layers.enable(LAYER.MIRROR);
    o.renderOrder = 4;
    cast.layers.set(LAYER.SHADOW_MID);
    cast.layers.enable(LAYER.SHADOW_FAR);
    return [o, cast];
  }
  private update(cam: V3) {
    this.tick++;
    const k = this.detail,
      R = 2600 * k;
    this.rFar.value = R;
    this.rFull.value = 700 * k;
    this.rNear.value = 135 * Math.max(0.6, k);
    this.rMid.value = 45 * Math.max(0.6, k);
    this.count = 0;
    const i0 = Math.floor((cam[0] - R) / S),
      i1 = Math.floor((cam[0] + R) / S),
      j0 = Math.floor((cam[2] - R) / S),
      j1 = Math.floor((cam[2] + R) / S),
      high = cam[1] > R + 3200,
      seen = this.root.shown!;
    for (const o of seen) o.visible = false;
    seen.length = 0;
    if (!high)
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
          const x = (i + 0.5) * S,
            z = (j + 0.5) * S,
            h = hyp(Math.max(0, Math.abs(x - cam[0]) - S / 2), Math.max(0, Math.abs(z - cam[2]) - S / 2));
          if (h > R) continue;
          const c = this.cell(i, j);
          if (c.state === 0) {
            c.state = 1;
            this.loading++;
            this.w.pool.run<TreeCell>(
              { kind: 'trees', cx: c.x, cz: c.z } as never,
              () =>
                this.w.clock - c.used > 0.7 ? -1 : 2.5e5 - hyp(c.x - this.w.e.camAbs[0], c.z - this.w.e.camAbs[2]) * 10,
              (r) => {
                this.loading--;
                this.build(c, r);
              },
              () => {
                this.loading--;
                c.state = 0;
              },
            );
          }
          if (!c.o || !c.t) continue;
          const d = hyp(h, Math.max(0, cam[1] - c.hi));
          if (d > R || (d > 1300 * k && this.w.horizon.hides(x - S / 2, z - S / 2, S, c.hi))) continue;
          const n = c.t.pos.length / 4,
            keep = Math.min(1, Math.max(0.24, (700 * k) / Math.max(d, 1)) * 1.1 + 0.02),
            g = c.o.geometry as THREE.InstancedBufferGeometry;
          // in sixteenths, see `rungs`: the shader leaves out what is not wanted yet
          g.instanceCount = Math.ceil((n * Math.ceil(keep * 16)) / 16);
          c.o.visible = true;
          seen.push(c.o);
          if (d < 1300 * k) {
            c.cast!.visible = true;
            seen.push(c.cast!);
          }
          this.count += g.instanceCount;
        }
    if (this.dirty || hyp3(cam[0] - this.last[0], cam[1] - this.last[1], cam[2] - this.last[2]) > 4) this.gather(cam);
    if (this.tick % 12 === 0)
      for (const c of surplus(this.cells.values(), this.w.clock, SPARE, 4)) if (c.state !== 1) this.drop(c);
  }
  /** Collect modelled trees around the camera. */
  private gather(cam: V3) {
    this.dirty = false;
    this.last[0] = cam[0];
    this.last[1] = cam[1];
    this.last[2] = cam[2];
    const o = this.w.e.origin,
      R = (this.rNear.value as number) + 6,
      M = this.rMid.value as number,
      R2 = R * R;
    this.anchor[0] = o[0];
    this.anchor[2] = o[2];
    for (const n of this.near) n.n = 0;
    for (let j = Math.floor((cam[2] - R) / S); j <= Math.floor((cam[2] + R) / S); j++)
      for (let i = Math.floor((cam[0] - R) / S); i <= Math.floor((cam[0] + R) / S); i++) {
        const c = this.cells.get((i + 2048) * 4096 + j + 2048),
          t = c?.t;
        if (!c || !t) continue;
        const p = t.pos,
          dx = c.x - cam[0],
          dz = c.z - cam[2];
        for (let q = 0; q < p.length; q += 4) {
          const x = p[q] + dx,
            z = p[q + 2] + dz,
            h = x * x + z * z;
          if (h > R2) continue;
          const y = p[q + 1] - cam[1],
            d = h + y * y;
          if (d > R2) continue;
          const e = Math.sqrt(d);
          if (e < M + 5) this.push(t.aux[q] & 7, 0, c, p, t.aux, q, o);
          if (e > M * 0.9 - 5) this.push(t.aux[q] & 7, 1, c, p, t.aux, q, o);
        }
      }
    for (const n of this.near) {
      const g = n.mesh.geometry as THREE.InstancedBufferGeometry;
      g.instanceCount = n.n;
      n.mesh.visible = n.cast.visible = n.n > 0;
      if (n.n)
        for (const a of [n.pos, n.aux]) {
          a.clearUpdateRanges();
          a.addUpdateRange(0, n.n * 4);
          a.needsUpdate = true;
        }
    }
  }
  private push(sp: number, lod: number, c: Cell, p: Float32Array, a: Uint8Array, q: number, o: V3) {
    const n = this.near[lod * SPECIES + sp];
    if (n.n >= CAP) return;
    const k = n.n++ * 4,
      P = n.pos.array as Float32Array,
      A = n.aux.array as Uint8Array;
    P[k] = p[q] + c.x - o[0];
    P[k + 1] = p[q + 1];
    P[k + 2] = p[q + 2] + c.z - o[2];
    P[k + 3] = p[q + 3];
    A[k] = a[q];
    A[k + 1] = a[q + 1];
    A[k + 2] = a[q + 2];
    A[k + 3] = a[q + 3];
  }
  private drop(c: Cell) {
    this.cells.delete(c.key);
    for (const m of [c.o, c.cast]) if (m) discard(m);
  }
  dispose() {
    for (const c of [...this.cells.values()]) this.drop(c);
    this.w.e.scene.remove(this.root, this.nearRoot);
    for (const n of this.near) n.mesh.geometry.dispose();
    this.atlas.dispose();
  }
}
