/** Draws the vehicles of every road, street and car park near the camera, and their lights after dark. */
import * as THREE from 'three/webgpu';
import type { V3 } from '../core/math';
import {
  Fn,
  abs,
  attribute,
  cameraProjectionMatrix,
  dot,
  exp,
  float,
  floor,
  length,
  max,
  min,
  mix,
  mod,
  modelWorldMatrix,
  normalize,
  saturate,
  screenUV,
  select,
  smoothstep,
  step,
  uint,
  uniform,
  uniformArray,
  varyingProperty,
  vec2,
  vec3,
  vec4,
} from '../render/tsl';
import type { N } from '../render/tsl';
import { rawMaterial } from '../render/gpu';
import { LC } from '../render/lights';
import type { LightSprites } from '../render/lights';
import { LAYER } from '../render/shadows';
import { makeCurve, toClipNear, toned } from '../render/space';
import { groundLight } from '../world/terrain';
import type { World } from '../world/world';
import { StructureKit, carHashNode } from './material';
import { PARKED_N, PARK_FAR } from './parking';
import { MAT, MeshBuf } from './mesh';
import { vehicle } from './parts';
import { CLS, COLOURS, CYCLE, RATE, SLOT, Slots, TYPES, carHash, parkedType, typeOf } from './slots';
import { laneSlots } from './roadmesh';
import { hyp, hyp3 } from '../core/math';

export interface SlotPart {
  x: number;
  z: number;
  cars: Float32Array | null;
  /** see parking.ts */
  parked?: Float32Array | null;
}
/** Length, width, height of the simple shape used far away. */
const SIZE = [
  [4.5, 1.84, 0.92, 1.42],
  [4.5, 1.84, 1.12, 1.78],
  [4.5, 1.84, 1.12, 1.76],
  [5.6, 2.1, 1.3, 2.3],
  [9.2, 2.4, 2.9, 3.6],
  [11.8, 2.2, 1.7, 3.1],
];
const MAX = 9000,
  NEAR = 260,
  FAR = 2300,
  PARKED_MAX = 6000,
  PARKED_NEAR = 130,
  MODELS = 420,
  FINE_NEAR = 75,
  FINE = 90;
/** A parked car so far away that it is never drawn. */
const NOBODY = [1e6, 0, 0, CLS.PARKED + 0.5, 1, 0, 0, 0, 1, 0, 1, 0, 0, -1, 1, 0.0012];
function copy(from: Float32Array, i: number, to: Float32Array, k: number) {
  for (const e = i + SLOT; i < e;) to[k++] = from[i++];
}
/** Sends the first `n` cars of a list and enough of nobody's to make the count a multiple of `by`, see `rungs`. Returns that count. */
function round(b: THREE.InstancedInterleavedBuffer, n: number, by: number) {
  const a = b.array as Float32Array,
    all = Math.min(a.length / SLOT, Math.ceil(n / by) * by);
  for (let i = n; i < all; i++) a.set(NOBODY, i * SLOT);
  if (n) {
    b.clearUpdateRanges();
    b.addUpdateRange(0, all * SLOT);
    b.needsUpdate = true;
  }
  return all;
}

const _eye = new THREE.Vector3(),
  _way = new THREE.Sphere();
export class Traffic {
  /** fraction and whole part of the slots passed, per class */
  private readonly clock = uniformArray(
    RATE.map(() => new THREE.Vector2()),
    'vec2',
  );
  private readonly t = RATE.map(() => 0);
  private readonly n = RATE.map(() => -1);
  /** how busy the roads are, 0..1 */
  readonly flow = uniform(1);
  readonly near = uniform(NEAR);
  detail = 1;
  count = 0;
  close = 0;
  /** parked cars: drawn within this distance, where they rise out of their painted outlines */
  private readonly parkFar = uniform(PARK_FAR);
  standing = 0;
  private readonly pbuf = new THREE.InstancedInterleavedBuffer(new Float32Array(PARKED_MAX * SLOT), SLOT, 1);
  private readonly parked: THREE.Mesh;
  private readonly pc: V3 = [1e9, 0, 0];
  private now: SlotPart[] = [];
  private prev: SlotPart[] = [];
  private dirty = true;
  private wait = 0;
  private readonly colours = uniformArray(
    COLOURS.map((c) => new THREE.Vector3(...c)),
    'vec3',
  );
  private readonly sizes = uniformArray(
    SIZE.map((s) => new THREE.Vector4(...s)),
    'vec4',
  );
  private readonly buf = new THREE.InstancedInterleavedBuffer(new Float32Array(MAX * SLOT), SLOT, 1);
  private readonly far: THREE.Mesh;
  private readonly lamps: THREE.Mesh;
  private readonly distant: THREE.Mesh | null = null;
  /** models of each type for the middle distance, then the detailed ones for the closest vehicles */
  private readonly types: {
    buf: THREE.InstancedInterleavedBuffer;
    geo: THREE.InstancedBufferGeometry;
    mesh: THREE.Mesh;
    cast: THREE.Mesh;
    n: number;
  }[] = [];
  constructor(
    private readonly w: World,
    kit: StructureKit,
    private readonly sprites: LightSprites,
  ) {
    const root = new THREE.Group();
    root.name = 'traffic';
    w.e.scene.add(root);
    const box = this.boxes(),
      fg = Traffic.instanced(box, this.buf);
    const fm = this.farMaterial();
    this.far = this.add(root, fg, fm, 'cars');
    this.parked = this.add(root, Traffic.instanced(box, this.pbuf), fm, 'parked');
    const q = new THREE.BufferGeometry();
    q.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3),
    );
    q.setIndex([0, 1, 2, 0, 2, 3]);
    const lm = this.lampMaterial();
    this.lamps = this.add(root, Traffic.instanced(q, this.buf), lm, 'carLights');
    this.lamps.renderOrder = 54;
    const mat = kit.mover(
        'car',
        (p, n) => {
          const s = this.pose();
          return { p: s.place(p), n: s.turn(n), keep: s.keep.mul(step(s.dist, s.near)), pull: s.pull, lit: s.lit };
        },
        () => this.pose().colour,
      ),
      cast = kit.moverShadow('carShadow', (p) => {
        const s = this.pose();
        return { p: s.place(p), keep: s.keep.mul(step(s.dist, s.near)) };
      });
    for (const fine of [false, true])
      TYPES.forEach((k) => {
        const g = Traffic.model(k, fine),
          buf = new THREE.InstancedInterleavedBuffer(new Float32Array((fine ? FINE : MODELS) * SLOT), SLOT, 1);
        const geo = Traffic.instanced(g, buf),
          mesh = this.add(root, geo, mat, (fine ? 'fine-' : 'car-') + k),
          s = new THREE.Mesh(geo, cast);
        s.layers.set(LAYER.SHADOW_NEAR);
        s.frustumCulled = false;
        root.add(s);
        this.types.push({ buf, geo, mesh, cast: s, n: 0 });
      });
    // sparse lights of all freeways, for the view from altitude
    const all = new Slots();
    for (const p of w.shape.roads.paths)
      if (p.kind === 'freeway' || p.kind === 'causeway') laneSlots(all, p, 0, p.len, 0, 0, true);
    if (all.d.length) {
      const b = new THREE.InstancedInterleavedBuffer(all.done(), SLOT, 1);
      this.distant = this.add(root, Traffic.instanced(q, b), lm, 'farLights');
      this.distant.renderOrder = 54;
      this.distant.visible = false;
    }
    const settle = (o: V3) => {
      this.dirty = true;
      this.wait = 0;
      this.pc[0] = 1e9;
      this.distant?.position.set(-o[0], 0, -o[2]);
    };
    settle(w.e.origin);
    w.e.onOrigin.push(settle);
  }
  /** Register for updates after the streamers, so this sees what they show. */
  start() {
    this.w.onUpdate.push((c, dt) => this.update(c, dt));
  }
  private add(root: THREE.Group, g: THREE.BufferGeometry, m: THREE.NodeMaterial, name: string) {
    const o = new THREE.Mesh(g, m);
    o.layers.set(LAYER.MAIN);
    o.frustumCulled = false;
    o.name = name;
    root.add(o);
    return o;
  }
  private static instanced(
    g: THREE.BufferGeometry,
    b: THREE.InstancedInterleavedBuffer,
  ): THREE.InstancedBufferGeometry {
    const o = new THREE.InstancedBufferGeometry();
    for (const k of Object.keys(g.attributes)) o.setAttribute(k, g.getAttribute(k));
    o.setIndex(g.getIndex());
    for (let i = 0; i < 4; i++) o.setAttribute('s' + i, new THREE.InterleavedBufferAttribute(b, 4, i * 4));
    o.instanceCount = b.count;
    return o;
  }
  /** Detailed vehicle with lamps. Palette index 63 stands for the vehicle's own colour. */
  private static model(k: (typeof TYPES)[number], fine: boolean) {
    const b = new MeshBuf(1);
    if (fine) {
      vehicle(b, k, 0, 0, 0, 0, 63, 5, true);
      return StructureKit.geometry(b.done());
    }
    const z0 = { car: -2.27, suv: -2.27, pickup: -3.01, van: -2.82, truck: -4.62, bus: -5.92 }[k],
      z1 = { car: 2.22, suv: 2.22, pickup: 3.02, van: 2.82, truck: 4.62, bus: 5.92 }[k],
      w = k === 'truck' ? 1.0 : k === 'bus' || k === 'van' ? 0.82 : 0.66,
      y = k === 'truck' ? 0.9 : k === 'bus' ? 0.75 : 0.62;
    vehicle(b, k, 0, 0, 0, 0, 63, 5);
    b.frame(0, 0, 0);
    for (const s of [-1, 1]) {
      const a = s * w - 0.17,
        c = s * w + 0.17;
      b.use(MAT.LAMP, 0, 1, 200);
      b.quad([c, y, z0], [a, y, z0], [a, y + 0.14, z0 + 0.02], [c, y + 0.14, z0 + 0.02]);
      b.use(MAT.LAMP, 24, 1, 60);
      b.quad([a, y + 0.06, z1], [c, y + 0.06, z1], [c, y + 0.2, z1], [a, y + 0.2, z1]);
    }
    const m = b.done(),
      g = StructureKit.geometry(m);
    return g;
  }
  /** Two boxes: x, y, z in units of the vehicle's size, and which one. */
  private boxes() {
    const P: number[] = [],
      Q: number[] = [],
      I: number[] = [];
    for (const c of [0, 1])
      for (const [nx, ny, nz] of [
        [1, 0, 0],
        [-1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
        [0, 0, -1],
      ]) {
        const b = P.length / 3,
          u = ny ? [1, 0, 0] : [-nz, 0, nx],
          v = ny ? [0, 0, -1] : [0, 1, 0];
        for (const [i, j] of [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ]) {
          P.push(nx + u[0] * i + v[0] * j, ny + v[1] * j, nz + u[2] * i + v[2] * j);
          Q.push(nx, ny, nz, c);
        }
        I.push(b, b + 1, b + 2, b, b + 2, b + 3);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
    g.setAttribute('face', new THREE.BufferAttribute(new Float32Array(Q), 4));
    g.setIndex(I);
    return g;
  }
  // ---------------------------------------------------------------- shader side
  /** Where the vehicle of this slot is now, and who it is. `placed`: the slots count from the position of their mesh. */
  private pose(placed = false) {
    const F = this.w.deps.light.frame,
      a = attribute('s0', 'vec4'),
      e = attribute('s1', 'vec4'),
      d = attribute('s2', 'vec4'),
      m = attribute('s3', 'vec4'),
      cls = floor(a.w).toVar(),
      ck = this.clock.element(cls.toInt()).toVar(),
      id = mod(e.w.sub(ck.y).add(65536), 8192).toVar();
    const h = carHashNode(id, m.x),
      still = cls.equal(CLS.PARKED).toVar();
    const bits = (s: number, k: number) => float(h.shiftRight(uint(s)).bitAnd(uint(k))),
      street = cls.equal(CLS.STREET),
      J = select(still, float(0), select(street, float(0.05), select(cls.equal(CLS.RAMP), float(0.02), float(0.46)))),
      u = ck.x.add(bits(20, 255).div(255).mul(J)).toVar();
    const ty = bits(10, 63),
      type = select(
        still,
        step(31, ty).add(step(52, ty)).add(step(59, ty)),
        select(
          ty.lessThan(29),
          float(0),
          select(
            ty.lessThan(45),
            float(1),
            select(
              ty.lessThan(51),
              float(2),
              select(
                ty.lessThan(57),
                float(3),
                select(
                  ty.lessThan(select(street, float(59), float(62))),
                  float(4),
                  select(street.and(ty.greaterThan(61)), float(0), float(5)),
                ),
              ),
            ),
          ),
        ),
      ).toVar();
    const v = min(u, 1),
      w = v.oneMinus(),
      E = e.xyz,
      d0 = vec3(d.x, 0, d.y).mul(m.z),
      d1 = vec3(d.z, 0, d.w).mul(m.z),
      Eh = vec3(E.x, 0, E.z),
      dir = normalize(mix(d.xy, d.zw, v)).toVar(),
      at = a.xyz
        .add(E.mul(u))
        .add(
          w
            .mul(d0.sub(Eh))
            .sub(v.mul(d1.sub(Eh)))
            .mul(v.mul(w)),
        )
        .toVar(),
      slope = E.y.div(max(m.z, 1));
    const c = (placed ? modelWorldMatrix.mul(vec4(at, 1)).xyz : at).toVar(),
      dist = length(c.sub(F.camPos)).toVar(),
      here = select(
        still,
        step(dist, this.parkFar),
        step(bits(0, 1023).div(1024), a.w.sub(cls).mul(this.flow)).mul(
          select(m.y.lessThan(0), float(1), step(mod(id.add(m.y), CYCLE), 2.5)),
        ),
      );
    return {
      c,
      dir,
      dist,
      type,
      keep: here,
      pull: m.w,
      lit: select(still, float(0), float(1)),
      /** the detailed model takes over within this distance */
      near: select(still, min(this.near, PARKED_NEAR), this.near),
      /** share of its height */
      rise: select(still, smoothstep(this.parkFar, this.parkFar.mul(0.7), dist), float(1)),
      colour: this.colours.element(
        h.shiftRight(uint(16)).bitAnd(uint(15)).toInt(),
      ) /** local x right, y up, -z ahead */,
      place: (p: N) =>
        c
          .add(vec3(dir.y.negate(), 0, dir.x).mul(p.x))
          .add(vec3(0, 1, 0).mul(p.y))
          .sub(vec3(dir.x, slope, dir.y).mul(p.z)),
      turn: (n: N) =>
        vec3(dir.y.negate(), 0, dir.x)
          .mul(n.x)
          .add(vec3(0, 1, 0).mul(n.y))
          .sub(vec3(dir.x, 0, dir.y).mul(n.z)),
    };
  }
  private farMaterial() {
    const { light, atm } = this.w.deps,
      F = light.frame,
      curve = makeCurve(F),
      vP = varyingProperty('vec3', 'cP'),
      vN = varyingProperty('vec3', 'cN'),
      vC = varyingProperty('vec4', 'cC'),
      vQ = varyingProperty('vec3', 'cQ');
    const vertex = Fn(() => {
      const s = this.pose(),
        z = this.sizes.element(s.type.toInt()).toVar(),
        q = attribute('position', 'vec3'),
        f = attribute('face', 'vec4'),
        cab = f.w,
        L = z.x.mul(0.5),
        W = z.y.mul(0.5),
        top = mix(z.z, z.w, cab),
        bot = mix(float(0.25), z.z, cab),
        sl = cab.mul(step(0, q.y)).mul(select(s.type.lessThan(3), float(0.24), float(0.05)));
      const p = vec3(
        q.x.mul(W).mul(sl.mul(0.8).oneMinus()),
        mix(bot, top, q.y.mul(0.5).add(0.5)),
        q.z
          .mul(L)
          .mul(mix(float(1), select(s.type.lessThan(3), float(0.48), float(0.97)), cab).sub(sl.mul(0.5)))
          .add(cab.mul(select(s.type.lessThan(3), L.mul(0.12), float(0)))),
      ).toVar();
      p.y.mulAssign(s.rise);
      const P = s.place(p).toVar();
      vP.assign(P);
      vN.assign(s.turn(f.xyz));
      vC.assign(vec4(s.colour, cab.mul(step(f.y, 0.5)).mul(select(s.type.equal(4), float(0), float(1)))));
      vQ.assign(q);
      const c = toClipNear(curve(P), s.pull).toVar();
      return vec4(c.xyz, select(s.keep.mul(step(s.near, s.dist)).lessThan(0.5), float(-1), c.w));
    })();
    const fragment = Fn(() => {
      const V = F.camPos.sub(vP).toVar(),
        dist = length(V),
        n = normalize(vN),
        alb = mix(vC.rgb, vec3(0.02, 0.023, 0.027), vC.w).toVar();
      V.divAssign(dist);
      const sh = groundLight(this.w.deps, vP, n).toVar(),
        Lc = light.lightAt(vP.y).mul(sh),
        sky = light.skyOn(n, vP.y),
        fr = float(0.05).add(vC.w.mul(0.06));
      const out = alb
        .mul(
          Lc.mul(saturate(dot(n, light.dir)))
            .div(Math.PI)
            .add(sky),
        )
        .add(sky.mul(fr))
        .add(alb.mul(F.night.mul(F.pre).mul(2.0e-4 * 5)));
      return toned(atm.aerial(out, dist, screenUV));
    })();
    return rawMaterial('cars', vertex, fragment, { side: THREE.DoubleSide });
  }
  /** Headlights when the vehicle comes towards the eye, tail lights when it drives away. */
  private lampMaterial() {
    const F = this.w.deps.light.frame,
      curve = makeCurve(F),
      vQ = varyingProperty('vec2', 'kQ'),
      vC = varyingProperty('vec3', 'kC');
    const vertex = Fn(() => {
      const s = this.pose(true),
        q = attribute('position', 'vec3').xy,
        to = normalize(F.camPos.sub(s.c)).toVar(),
        cs = dot(to.xz, s.dir).toVar(),
        front = step(0, cs),
        L = this.sizes.element(s.type.toInt()).x.mul(0.5),
        P = curve(s.c.add(vec3(s.dir.x, 0, s.dir.y).mul(mix(L.negate(), L, front))).add(vec3(0, 0.75, 0))).toVar(),
        d = max(length(P.sub(F.camPos)), 1).toVar();
      const beam = saturate(cs),
        cd = mix(
          float(150).mul(beam.add(abs(cs))),
          float(420).add(exp(max(to.y, 0).mul(-9)).mul(beam.pow(6)).mul(7000)),
          front,
        ),
        e = cd
          .div(d.mul(d))
          .mul(2.0e-4)
          .mul(exp(d.mul(-0.00006))),
        sz = max(float(0.55).div(d), F.pixel.mul(1.2)).toVar(),
        farSet = step(CLS.FAR - 0.5, floor(attribute('s0', 'vec4').w)).toVar(),
        // the thin selection for the distance holds about every sixth vehicle, see `laneSlots`
        many = mix(float(2), float(5.7), smoothstep(2500, 8000, d)),
        I = e
          .mul(F.pre)
          .div(sz.mul(sz).mul(1.6))
          .mul(
            mix(
              float(1),
              step(FAR * 0.95, d)
                .mul(smoothstep(17000, 12000, d))
                .mul(many),
              farSet,
            ),
          )
          .toVar(),
        grow = saturate(I.div(6).log2().mul(0.12)).mul(3).add(1).toVar();
      vC.assign(mix(vec3(...LC.red), vec3(1, 0.93, 0.8), front).mul(min(I, 50)));
      vQ.assign(q.mul(grow));
      const on = s.keep.mul(step(0.0015, I));
      const c = toClipNear(P, 0.0016).toVar();
      vC.mulAssign(this.sprites.dim(c, d));
      return vec4(
        c.xy.add(
          q
            .mul(sz)
            .mul(grow)
            .mul(d)
            .mul(vec2(cameraProjectionMatrix.element(0).x, cameraProjectionMatrix.element(1).y)),
        ),
        c.z,
        select(on.lessThan(0.5), float(-1), c.w),
      );
    })();
    const fragment = Fn(() => {
      const r = dot(vQ, vQ);
      return vec4(vC.mul(exp(r.mul(-3.2))), 0);
    })();
    const m = rawMaterial('carLights', vertex, fragment, {
      transparent: true,
      blending: THREE.CustomBlending,
      depthWrite: false,
    });
    m.blendSrc = THREE.OneFactor;
    m.blendDst = THREE.OneFactor;
    m.blendEquation = THREE.AddEquation;
    return m;
  }
  // ---------------------------------------------------------------- per frame
  /** Called by the streamers for every visible part that carries traffic. */
  show(p: SlotPart) {
    if (p.cars?.length || p.parked?.length) this.now.push(p);
  }
  private update(c: V3, dt: number) {
    let turned = false;
    RATE.forEach((r, i) => {
      this.t[i] = (this.t[i] + r * dt) % 8192;
      const n = Math.floor(this.t[i]);
      (this.clock.array[i] as THREE.Vector2).set(this.t[i] - n, n);
      if (n !== this.n[i]) {
        this.n[i] = n;
        turned = true;
      }
    });
    this.sprites.signal.value = this.t[CLS.STREET] % CYCLE;
    const { now, prev } = this;
    if (now.length !== prev.length) this.dirty = true;
    else
      for (let i = 0; i < now.length; i++)
        if (now[i] !== prev[i]) {
          this.dirty = true;
          break;
        }
    this.prev = now;
    this.now = prev;
    this.now.length = 0;
    const night = (this.w.e.frame.night.value as number) > 0.02;
    this.lamps.visible = night && this.count > 0;
    if (this.distant) this.distant.visible = night;
    this.parkFar.value = PARK_FAR * this.detail;
    if (this.w.terrain.urban) this.w.terrain.urban.parkFar.value = this.parkFar.value;
    if (this.dirty && --this.wait <= 0) {
      this.dirty = false;
      this.wait = 6;
      this.gather(c);
      this.park(c);
      turned = true;
    } else if (hyp3(c[0] - this.pc[0], c[1] - this.pc[1], c[2] - this.pc[2]) > 40) {
      this.park(c);
      turned = true;
    }
    if (turned || this.age++ > 20) {
      this.age = 0;
      this.sort(c);
    }
    this.look(c);
  }
  private age = 0;
  private readonly o = [0, 0];
  private gather(c: V3) {
    const o = this.w.e.origin,
      a = this.buf.array as Float32Array,
      R = FAR * this.detail;
    let n = 0;
    const l = this.prev.map((p) => [hyp(p.x - c[0], p.z - c[2]), p] as const).sort((x, y) => x[0] - y[0]);
    this.o[0] = o[0];
    this.o[1] = o[2];
    for (const [d, p] of l) {
      if (d > R + 400) break;
      const s = p.cars,
        k = (s?.length ?? 0) / SLOT;
      if (!s || !k) continue;
      if (n + k > MAX) break;
      a.set(s, n * SLOT);
      const dx = p.x - o[0],
        dz = p.z - o[2];
      for (let i = n * SLOT, e = i + s.length; i < e; i += SLOT) {
        a[i] += dx;
        a[i + 2] += dz;
      }
      n += k;
    }
    this.count = n;
    const all = round(this.buf, n, 256);
    for (const m of [this.far, this.lamps]) {
      (m.geometry as THREE.InstancedBufferGeometry).instanceCount = all;
      m.visible = n > 0;
    }
  }
  /** Parked cars around the camera, a little further than they are drawn so that this need not run every frame. */
  private park(c: V3) {
    const o = this.w.e.origin,
      a = this.pbuf.array as Float32Array,
      R = (this.parkFar.value as number) + 50;
    let n = 0;
    this.pc[0] = c[0];
    this.pc[1] = c[1];
    this.pc[2] = c[2];
    for (const p of this.prev) {
      const s = p.parked;
      if (!s?.length || Math.abs(p.x - c[0]) > R + 300 || Math.abs(p.z - c[2]) > R + 300) continue;
      const dx = p.x - o[0],
        dz = p.z - o[2],
        lx = c[0] - p.x,
        lz = c[2] - p.z;
      for (let i = 0; i < s.length && n < PARKED_MAX; i += PARKED_N) {
        const x = s[i],
          y = s[i + 1],
          z = s[i + 2];
        if ((x - lx) ** 2 + (z - lz) ** 2 + (y - c[1]) ** 2 > R * R) continue;
        const k = n++ * SLOT,
          q = s[i + 5],
          hx = s[i + 3],
          hz = s[i + 4],
          lot = Math.floor(q / 8192);
        a[k] = x + dx;
        a[k + 1] = y;
        a[k + 2] = z + dz;
        a[k + 3] = CLS.PARKED + 0.5;
        a[k + 4] = hx;
        a[k + 5] = 0;
        a[k + 6] = hz;
        a[k + 7] = q - lot * 8192;
        a[k + 8] = a[k + 10] = hx;
        a[k + 9] = a[k + 11] = hz;
        a[k + 12] = lot;
        a[k + 13] = -1;
        a[k + 14] = 1;
        a[k + 15] = 0.0012;
      }
    }
    this.standing = n;
    (this.parked.geometry as THREE.InstancedBufferGeometry).instanceCount = round(this.pbuf, n, 64);
    this.parked.visible = n > 0;
  }
  /** The list a vehicle of a type belongs to, by the square of its distance. */
  private pick(type: number, d2: number) {
    const f = this.types[type + TYPES.length];
    return d2 < FINE_NEAR * FINE_NEAR && this.w.high < 120 && f.n < FINE ? f : this.types[type];
  }
  /** Nearby vehicles are sorted by type for the detailed models. */
  private sort(c: V3) {
    const a = this.buf.array as Float32Array,
      x = c[0] - this.o[0],
      z = c[2] - this.o[1],
      over = (y: number) => (y - c[1]) ** 2,
      R = this.near.value + 110,
      fl = this.flow.value;
    for (const t of this.types) t.n = 0;
    if (this.w.high < 700)
      for (let i = 0, e = this.count * SLOT; i < e; i += SLOT) {
        const dx = a[i] - x,
          dz = a[i + 2] - z;
        if (dx * dx + dz * dz + over(a[i + 1]) > R * R) continue;
        const cls = Math.floor(a[i + 3]),
          id = (((a[i + 7] - this.n[cls]) % 8192) + 8192) % 8192,
          h = carHash(id, a[i + 12]);
        if ((h & 1023) / 1024 > (a[i + 3] - cls) * fl || (a[i + 13] >= 0 && (id + a[i + 13]) % CYCLE > 2.5)) continue;
        const t = this.pick(typeOf(h, cls === CLS.STREET), dx * dx + dz * dz);
        if (t.n * SLOT >= t.buf.array.length) continue;
        copy(a, i, t.buf.array as Float32Array, t.n++ * SLOT);
      }
    const p = this.pbuf.array as Float32Array,
      S = PARKED_NEAR + 50;
    if (this.w.high < 700)
      for (let i = 0, e = this.standing * SLOT; i < e; i += SLOT) {
        const dx = p[i] - x,
          dz = p[i + 2] - z;
        if (dx * dx + dz * dz + over(p[i + 1]) > S * S) continue;
        const t = this.pick(parkedType(carHash(p[i + 7], p[i + 12])), dx * dx + dz * dz);
        if (t.n >= MODELS) continue;
        copy(p, i, t.buf.array as Float32Array, t.n++ * SLOT);
      }
    this.close = 0;
    for (const t of this.types) {
      this.close += t.n;
      t.geo.instanceCount = round(t.buf, t.n, 2);
    }
  }
  /**
   * The models are heavy, and from the air hardly any of the vehicles around is in the picture: a type is drawn only while one of its own is
   * close enough and in view, or the shadow it may cast.
   */
  private look(c: V3) {
    const { sight, deps } = this.w,
      shade = 3.2 / Math.max((deps.light.dir.value as THREE.Vector3).y, 0.06),
      eye = _eye.set(c[0] - this.o[0], c[1], c[2] - this.o[1]),
      near = this.near.value as number;
    for (const t of this.types) {
      const a = t.buf.array as Float32Array;
      let seen = false;
      for (let i = 0, e = t.n * SLOT; i < e && !seen; i += SLOT) {
        // somewhere on the way through its slot
        const x = a[i + 4],
          y = a[i + 5],
          z = a[i + 6],
          reach = a[i + 3] >= CLS.PARKED ? Math.min(near, PARKED_NEAR) : near;
        _way.center.set(a[i] + x * 0.7, a[i + 1] + y * 0.7, a[i + 2] + z * 0.7);
        _way.radius = hyp(x, z) * 0.8 + 8;
        if (_way.center.distanceTo(eye) > reach + _way.radius) continue;
        _way.radius += shade;
        seen = sight.intersectsSphere(_way);
      }
      t.mesh.visible = t.cast.visible = seen;
    }
  }
}
