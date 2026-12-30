/** Boats and ships under way: courses on the CPU, riding the waves and drawing their wakes on the GPU. */
import * as THREE from 'three/webgpu';
import type { V3 } from '../core/math';
import { hash01 } from '../world/noise';
import {
  Fn,
  abs,
  attribute,
  cos,
  exp,
  exp2,
  float,
  length,
  max,
  min,
  mix,
  saturate,
  screenUV,
  select,
  sin,
  smoothstep,
  sqrt,
  step,
  texture,
  uniform,
  varyingProperty,
  vec2,
  vec3,
  vec4,
} from '../render/tsl';
import type { N } from '../render/tsl';
import { rawMaterial } from '../render/gpu';
import { LC, LIGHT_STRIDE, LightList } from '../render/lights';
import type { LightSprites } from '../render/lights';
import { LAYER } from '../render/shadows';
import { makeCurve, toClipNear } from '../render/space';
import { ANCHORED, COURSES } from '../world/searoutes';
import { groundLight } from '../world/terrain';
import { PATCH, SEA_LEVELS } from '../world/waves';
import type { World } from '../world/world';
import { course } from './course';
import type { Course } from './course';
import { StructureKit } from './material';
import { MeshBuf } from './mesh';
import { boat, bulker, containerShip, cruiseShip, sailboat } from './ships';
import { hyp, hyp3 } from '../core/math';

/** length, beam, speed m/s, wake strength, heel or trim, mesh scale */
const KINDS = {
  speed: {
    L: 8,
    B: 2.5,
    v: 16,
    near: 420,
    far: 9000,
    plane: 1,
    make: (b: MeshBuf, l: number) => boat(b, 0, 0, 0, 8, 3, l),
  },
  cruiser: {
    L: 14,
    B: 4,
    v: 11,
    near: 500,
    far: 11000,
    plane: 1,
    make: (b: MeshBuf, l: number) => boat(b, 0, 0, 0, 14, 11, l),
  },
  yacht: {
    L: 30,
    B: 7,
    v: 8,
    near: 700,
    far: 16000,
    plane: 0.5,
    make: (b: MeshBuf, l: number) => boat(b, 0, 0, 0, 30, 21, l),
  },
  super: {
    L: 58,
    B: 11,
    v: 7.5,
    near: 900,
    far: 24000,
    plane: 0.2,
    make: (b: MeshBuf, l: number) => boat(b, 0, 0, 0, 58, 25, l),
  },
  sail: {
    L: 13,
    B: 4,
    v: 3.4,
    near: 600,
    far: 12000,
    plane: 0,
    make: (b: MeshBuf, l: number) => sailboat(b, 13, 1, l),
  },
  moored: {
    L: 11,
    B: 3.4,
    v: 0,
    near: 500,
    far: 8000,
    plane: 0,
    make: (b: MeshBuf, l: number) => sailboat(b, 11, 4, l, false),
  },
  box: {
    L: 294,
    B: 40,
    v: 6.5,
    near: 1800,
    far: 70000,
    plane: 0,
    make: (b: MeshBuf, l: number) => containerShip(b, 9, l),
  },
  bulk: { L: 180, B: 30, v: 5.5, near: 1500, far: 60000, plane: 0, make: (b: MeshBuf, l: number) => bulker(b, 6, l) },
  cruise: {
    L: 312,
    B: 40,
    v: 8,
    near: 1800,
    far: 70000,
    plane: 0,
    make: (b: MeshBuf, l: number) => cruiseShip(b, 2, l),
  },
} as const;
type Kind = keyof typeof KINDS;
/** Shipping lanes: [kind, points in km, start as a fraction of the course] */
const LANES: [Kind, [number, number][], number][] = [
  [
    'box',
    [
      [2.6, 2.86],
      [4.2, 3.02],
      [5.3, 3.9],
      [6.1, 5.25],
      [9.2, 5.6],
      [20, 6.4],
      [34, 16],
      [40, 0],
      [30, -6],
      [16, 4.4],
      [9.2, 5.45],
      [6.3, 5.15],
      [5.45, 3.75],
      [4.3, 2.94],
    ],
    0.105,
  ],
  [
    'box',
    [
      [24, -90],
      [22, -40],
      [25, 10],
      [30, 60],
      [44, 110],
      [50, 60],
      [36, 10],
      [32, -40],
    ],
    0.33,
  ],
  [
    'box',
    [
      [24, -90],
      [22, -40],
      [25, 10],
      [30, 60],
      [44, 110],
      [50, 60],
      [36, 10],
      [32, -40],
    ],
    0.86,
  ],
  [
    'bulk',
    [
      [24.5, -90],
      [22.6, -40],
      [26, 10],
      [31, 60],
      [45, 110],
      [51, 60],
      [37, 10],
      [33, -40],
    ],
    0.24,
  ],
  [
    'bulk',
    [
      [24.5, -90],
      [22.6, -40],
      [26, 10],
      [31, 60],
      [45, 110],
      [51, 60],
      [37, 10],
      [33, -40],
    ],
    0.45,
  ],
  [
    'bulk',
    [
      [24.5, -90],
      [22.6, -40],
      [26, 10],
      [31, 60],
      [45, 110],
      [51, 60],
      [37, 10],
      [33, -40],
    ],
    0.71,
  ],
  [
    'cruise',
    [
      [17, 30],
      [14, 4],
      [17, -12],
      [26, -14],
      [30, 6],
      [26, 34],
    ],
    0.17,
  ],
];
const MAX = 96,
  STRIDE = 12,
  /** Wakes are laid over the waves up to here, and farther away simply on the water. */
  WAKES = 1500;
interface Unit {
  k: Kind;
  c: Course | null;
  s: number;
  v: number;
  ex: number;
  x: number;
  z: number;
  hx: number;
  hz: number;
  q: number;
  tint: number;
}

export class Boats {
  private readonly units: Unit[] = [];
  private readonly sets: {
    k: Kind;
    lod: number;
    buf: THREE.InstancedInterleavedBuffer;
    geo: THREE.InstancedBufferGeometry;
    mesh: THREE.Mesh;
    cast: THREE.Mesh | null;
    n: number;
  }[] = [];
  /** those nearby and those far away */
  private readonly wakes: {
    buf: THREE.InstancedInterleavedBuffer;
    geo: THREE.InstancedBufferGeometry;
    mesh: THREE.Mesh;
    n: number;
  }[];
  private readonly lamps: THREE.Mesh;
  private readonly lampBuf: Float32Array;
  private readonly lampAttr: THREE.InstancedInterleavedBuffer;
  private readonly windH = uniform(new THREE.Vector2(1, 0));
  count = 0;
  detail = 1;
  constructor(
    private readonly w: World,
    kit: StructureKit,
    sprites: LightSprites,
  ) {
    const root = new THREE.Group();
    root.name = 'boats';
    w.e.scene.add(root);
    let i = 0;
    const put = (k: Kind, c: Course | null, f: number, ex: number, x = 0, z = 0) => {
      const h = hash01(i++, 7, 3);
      this.units.push({
        k,
        c,
        s: c ? f * c.len : 0,
        v: KINDS[k].v * (0.8 + 0.4 * h),
        ex,
        x,
        z,
        hx: 1,
        hz: 0,
        q: 0,
        tint: h,
      });
    };
    for (const [t, ex, p] of COURSES) put(t, course(p, 20), hash01(i, 5, 9), ex);
    for (const [k, p, f] of LANES) put(k, course(p, 40), f, 1);
    for (const [x, z] of ANCHORED)
      put(hash01(i, 1, 2) < 0.78 ? 'moored' : 'cruiser', null, 0, 0.15, x * 1000, z * 1000);
    const mat = kit.mover(
        'boat',
        (p, n) => {
          const s = this.pose();
          return { p: s.place(p), n: s.turn(n), keep: float(1), pull: float(0) };
        },
        () => vec3(0.8),
      ),
      cast = kit.moverShadow('boatShadow', (p) => ({ p: this.pose().place(p), keep: float(1) }));
    for (const k of Object.keys(KINDS) as Kind[])
      for (const lod of [0, 1]) {
        const big = KINDS[k].L > 100,
          b = new MeshBuf(1);
        b.frame(0, 0, 0);
        KINDS[k].make(b, lod);
        const g = StructureKit.geometry(b.done()),
          buf = this.buffer();
        const geo = Boats.instanced(g, buf),
          mesh = new THREE.Mesh(geo, mat);
        mesh.layers.set(LAYER.MAIN);
        if (KINDS[k].L > 18) mesh.layers.enable(LAYER.MIRROR);
        mesh.frustumCulled = false;
        mesh.name = 'boat-' + k;
        root.add(mesh);
        let c: THREE.Mesh | null = null;
        if (lod === 0 || big) {
          c = new THREE.Mesh(geo, cast);
          c.layers.set(LAYER.SHADOW_NEAR);
          c.layers.enable(LAYER.SHADOW_MID);
          if (big) c.layers.enable(LAYER.SHADOW_FAR);
          c.frustumCulled = false;
          root.add(c);
        }
        this.sets.push({ k, lod, buf, geo, mesh, cast: c, n: 0 });
      }
    // wakes: a grid that is finer near the boat, and a plain one for those far away
    const water = this.wakeMaterial();
    this.wakes = [
      [40, 10],
      [14, 4],
    ].map(([NU, NV]) => {
      const P: number[] = [],
        I: number[] = [];
      for (let u = 0; u <= NU; u++) for (let v = 0; v <= NV; v++) P.push(u / NU, (v / NV) * 2 - 1, 0);
      for (let u = 0; u < NU; u++)
        for (let v = 0; v < NV; v++) {
          const a = u * (NV + 1) + v;
          I.push(a, a + 1, a + NV + 2, a, a + NV + 2, a + NV + 1);
        }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
      g.setIndex(I);
      const buf = this.buffer(),
        geo = Boats.instanced(g, buf),
        mesh = new THREE.Mesh(geo, water);
      mesh.layers.set(LAYER.MAIN);
      mesh.frustumCulled = false;
      mesh.renderOrder = 32;
      mesh.name = 'wakes';
      root.add(mesh);
      return { buf, geo, mesh, n: 0 };
    });
    const L = new LightList();
    for (let k = 0; k < MAX * 2; k++) L.add(0, -100, 0, LC.white, 0);
    this.lamps = sprites.make(L.done(), 1e6, true);
    this.lamps.frustumCulled = false;
    root.add(this.lamps);
    const at = this.lamps.geometry.getAttribute('l0') as unknown as THREE.InterleavedBufferAttribute;
    this.lampAttr = at.data as THREE.InstancedInterleavedBuffer;
    this.lampBuf = this.lampAttr.array as Float32Array;
    w.onUpdate.push((c, dt) => this.update(c, dt));
  }
  private buffer() {
    const b = new THREE.InstancedInterleavedBuffer(new Float32Array(MAX * STRIDE), STRIDE, 1);
    return b;
  }
  /** b0: x, z, heading vector | b1: length, beam, speed, curvature | b2: openness of the sea, planing, phase, sailing */
  private static instanced(g: THREE.BufferGeometry, b: THREE.InstancedInterleavedBuffer) {
    const o = new THREE.InstancedBufferGeometry();
    for (const k of Object.keys(g.attributes)) o.setAttribute(k, g.getAttribute(k));
    o.setIndex(g.getIndex());
    for (let i = 0; i < 3; i++) o.setAttribute('b' + i, new THREE.InterleavedBufferAttribute(b, 4, i * 4));
    o.instanceCount = 0;
    return o;
  }
  /** Sea surface height and slope below a point, averaged over a length. */
  private sea(p: N, L: N, ex: N): { h: N; s: N } {
    const o = this.w.waves.out,
      F = this.w.deps.light.frame,
      W = p.add(F.originMod),
      g = [mix(float(0.05), float(1), ex.mul(ex)), mix(float(0.22), float(1), ex)],
      k = this.w.ocean.strength,
      l = [0, 1].map((i) => max(L.mul(256 / PATCH[i]).mul(0.5), 1).log2()),
      h = float(0).toVar(),
      s = vec2(0).toVar();
    for (const i of [0, 1]) {
      const uv = W.div(PATCH[i]),
        m = g[i].mul(k).mul(exp2(min(float(SEA_LEVELS - 1).sub(l[i]), 0)));
      h.addAssign(texture(o[i].textures[0], uv).level(l[i]).y.mul(m));
      s.addAssign(texture(o[i].textures[1], uv).level(l[i]).xy.mul(m));
    }
    return { h, s };
  }
  private pose() {
    const F = this.w.deps.light.frame,
      a = attribute('b0', 'vec4'),
      b = attribute('b1', 'vec4'),
      c = attribute('b2', 'vec4'),
      sea = this.sea(a.xy, b.x, c.x),
      fast = smoothstep(4, 14, b.z).mul(c.y).toVar(),
      dir = a.zw,
      sail = c.w,
      t = F.time,
      ph = c.z.mul(6.283),
      rock = sin(t.mul(1.1).add(ph))
        .mul(0.03)
        .mul(smoothstep(60, 12, b.x)),
      side = dir.x.mul(this.windH.y).sub(dir.y.mul(this.windH.x)),
      roll = sail
        .mul(side)
        .mul(0.24)
        .add(rock)
        .add(b.w.mul(b.z.mul(b.z)).mul(0.05))
        .toVar(),
      cr = cos(roll).toVar(),
      sr = sin(roll).toVar(),
      trim = fast.mul(0.055).add(
        sin(t.mul(1.7).add(ph.mul(3)))
          .mul(0.012)
          .mul(fast),
      );
    // bow towards local -z; the deck tilts with the water below it
    const place = (p: N) => {
      const q = vec3(
          p.x.mul(select(sail.mul(side).lessThan(0), float(1), float(-1)).mul(sail).add(sail.oneMinus())),
          p.y,
          p.z,
        ).toVar(),
        x = q.x.mul(cr).sub(q.y.mul(sr)),
        y = q.x.mul(sr).add(q.y.mul(cr)),
        d = vec2(dir.y.negate(), dir.x).mul(x).sub(dir.mul(q.z)).toVar();
      return vec3(
        a.x.add(d.x),
        y.add(sea.h).add(d.x.mul(sea.s.x)).add(d.y.mul(sea.s.y)).sub(q.z.mul(trim)).add(fast.mul(0.12)),
        a.y.add(d.y),
      );
    };
    return {
      place,
      turn: (n: N) => {
        const x = n.x.mul(cr).sub(n.y.mul(sr));
        return vec3(
          dir.y.negate().mul(x).sub(dir.x.mul(n.z)),
          n.x.mul(sr).add(n.y.mul(cr)),
          dir.x.mul(x).sub(dir.y.mul(n.z)),
        );
      },
    };
  }
  private wakeMaterial() {
    const { light, atm } = this.w.deps,
      F = light.frame,
      curve = makeCurve(F),
      vP = varyingProperty('vec3', 'kP'),
      vQ = varyingProperty('vec4', 'kQ'),
      vR = varyingProperty('vec4', 'kR');
    const spread = (s: N, B: N, L: N, pl: N) =>
      B.mul(0.5)
        .mul(saturate(s.div(L.mul(0.3))))
        .add(max(s.sub(L.mul(0.3)), 0).mul(mix(float(0.33), float(0.17), pl)));
    const vertex = Fn(() => {
      const a = attribute('b0', 'vec4'),
        b = attribute('b1', 'vec4'),
        c = attribute('b2', 'vec4'),
        q = attribute('position', 'vec3'),
        L = b.x,
        B = b.y,
        len = L.add(b.z.mul(mix(float(26), float(16), c.y))).toVar(),
        s = q.x.mul(q.x).mul(len).toVar(),
        dir = a.zw,
        rt = vec2(dir.y.negate(), dir.x),
        hw = spread(s, B, L, c.y).add(B.mul(0.5)).add(s.mul(0.03)).add(1),
        y = q.y.mul(hw).toVar(),
        k = b.w.clamp(-0.02, 0.02);
      const p = a.xy
          .add(dir.mul(L.mul(0.5).sub(s)))
          .add(rt.mul(y.add(s.mul(s).mul(0.5).mul(k))))
          .toVar(),
        h = this.sea(p, max(s.mul(0.02), 2), c.x).h,
        w = vec3(p.x, h.add(0.05), p.y).toVar();
      vP.assign(w);
      vQ.assign(vec4(s, y, L, B));
      vR.assign(vec4(b.z, c.y, len, c.z));
      return toClipNear(curve(w), 0.004);
    })();
    const fragment = Fn(() => {
      const s = vQ.x,
        y = vQ.y,
        L = vQ.z,
        B = vQ.w,
        v = vR.x,
        V = F.camPos.sub(vP).toVar(),
        dist = length(V),
        px = dist.mul(F.pixel).mul(1.5),
        W = vP.xz.add(F.originMod),
        tex = texture(this.w.ocean.foamTex, W.mul(341 / 4096)),
        tx2 = texture(this.w.ocean.foamTex, W.yx.mul(83 / 4096)),
        fall = saturate(s.div(vR.z).oneMinus()).toVar(),
        aft = max(s.sub(L.mul(0.86)), 0).toVar();
      const arm = spread(s, B, L, vR.y),
        wa = B.mul(0.09).add(s.mul(0.013)).add(px.mul(0.35)).toVar(),
        d = abs(y).sub(arm).div(wa),
        crest = exp(d.mul(d).negate())
          .mul(exp(s.div(v.mul(3.2).add(L.mul(0.8))).negate()))
          .mul(0.62)
          .mul(smoothstep(0, L.mul(0.12), s)),
        churnW = B.mul(0.4).add(aft.mul(0.035)).add(px.mul(0.3)),
        cd = y.div(churnW),
        churn = exp(cd.mul(cd).negate())
          .mul(exp(aft.div(v.mul(6).add(4)).negate()))
          .mul(step(L.mul(0.8), s));
      const trans = sin(
          s
            .mul(9.81)
            .div(max(v.mul(v), 4))
            .add(vR.w),
        )
          .mul(0.5)
          .add(0.5)
          .mul(smoothstep(arm, arm.mul(0.7), abs(y)))
          .mul(0.1),
        brk = tex.a.mul(0.7).add(tx2.a.mul(0.6)),
        amt = crest
          .mul(1.05)
          .add(churn.mul(1.25))
          .mul(sqrt(fall))
          .mul(smoothstep(1, 6, v)),
        far = smoothstep(60, 900, dist),
        foam = mix(saturate(amt.mul(1.9).sub(brk.oneMinus().mul(1.1))), amt.mul(0.62), far),
        A = saturate(foam.add(trans.mul(sqrt(fall)).mul(amt.add(0.15)))).mul(smoothstep(0, 0.06, fall));
      const up = vec3(0, 1, 0),
        sh = groundLight(this.w.deps, vP, up),
        lit = vec3(0.8, 0.83, 0.83).mul(
          light.lightAt(vP.y).mul(sh).mul(saturate(light.dir.y)).div(Math.PI).add(light.skyOn(up, vP.y)),
        );
      return vec4(atm.aerial(lit, dist, screenUV), A);
    })();
    return rawMaterial('wake', vertex, fragment, { transparent: true, side: THREE.DoubleSide, depthWrite: false });
  }
  private setOf(k: Unit['k'], lod: number) {
    let i = 0;
    while (this.sets[i].k !== k || this.sets[i].lod !== lod) i++;
    return this.sets[i];
  }
  private record(a: Float32Array, n: number, u: Unit, o: V3) {
    const e = n * STRIDE,
      K = KINDS[u.k];
    a[e] = u.x - o[0];
    a[e + 1] = u.z - o[2];
    a[e + 2] = u.hx;
    a[e + 3] = u.hz;
    a[e + 4] = K.L;
    a[e + 5] = K.B;
    a[e + 6] = u.c ? u.v : 0;
    a[e + 7] = u.q;
    a[e + 8] = u.ex;
    a[e + 9] = K.plane;
    a[e + 10] = u.tint;
    a[e + 11] = u.k === 'sail' ? 1 : 0;
  }
  private update(c: V3, dt: number) {
    const o = this.w.e.origin,
      night = (this.w.e.frame.night.value as number) > 0.02,
      wd = this.w.waves.state.dir;
    this.windH.value.set(Math.cos(wd), Math.sin(wd));
    let nl = 0;
    for (const s of this.sets) s.n = 0;
    for (const s of this.wakes) s.n = 0;
    this.count = 0;
    for (const u of this.units) {
      const K = KINDS[u.k];
      if (u.c) {
        const C = u.c;
        u.s = (u.s + u.v * dt) % C.len;
        const f = (u.s / C.len) * C.n,
          i = Math.floor(f) % C.n,
          j = (i + 1) % C.n,
          t = f - Math.floor(f);
        u.x = C.x[i] + (C.x[j] - C.x[i]) * t;
        u.z = C.z[i] + (C.z[j] - C.z[i]) * t;
        const hx = C.hx[i] + (C.hx[j] - C.hx[i]) * t,
          hz = C.hz[i] + (C.hz[j] - C.hz[i]) * t,
          l = hyp(hx, hz) || 1;
        u.hx = hx / l;
        u.hz = hz / l;
        u.q = C.k[i] + (C.k[j] - C.k[i]) * t;
      } else {
        const a = wd + Math.PI + (u.tint - 0.5) * 0.5;
        u.hx = Math.cos(a);
        u.hz = Math.sin(a);
      }
      const dx = u.x - c[0],
        dz = u.z - c[2],
        d = hyp3(dx, c[1], dz);
      if (d > K.far * (K.L > 100 ? 1 : this.detail)) continue;
      this.count++;
      const S = this.setOf(u.k, d < K.near ? 0 : 1);
      if (S.n < MAX) this.record(S.buf.array as Float32Array, S.n++, u, o);
      const W = this.wakes[d < WAKES ? 0 : 1];
      if (u.c && d < 14000 && W.n < MAX) this.record(W.buf.array as Float32Array, W.n++, u, o);
      if (night && nl < MAX * 2 - 2) {
        const H = K.L > 100 ? 44 : 1.5 + K.L * 0.22,
          port = -dx * u.hz + dz * u.hx > 0;
        for (const [y, col, cd] of [
          [H, LC.white, K.L > 100 ? 1500 : 160],
          [H * 0.6, port ? LC.red : LC.green, 60],
        ] as const) {
          const e = nl++ * LIGHT_STRIDE,
            a = this.lampBuf;
          a[e] = u.x - o[0];
          a[e + 1] = y;
          a[e + 2] = u.z - o[2];
          a[e + 3] = col[0];
          a[e + 4] = col[1];
          a[e + 5] = col[2];
          a[e + 6] = cd;
          a[e + 7] = 0;
          a[e + 11] = 0;
        }
      }
    }
    const send = (b: THREE.InstancedInterleavedBuffer, n: number, st: number) => {
      b.clearUpdateRanges();
      b.addUpdateRange(0, n * st);
      b.needsUpdate = true;
    };
    for (const s of this.sets) {
      s.geo.instanceCount = s.n;
      s.mesh.visible = s.n > 0;
      if (s.cast) s.cast.visible = s.n > 0;
      if (s.n) send(s.buf, s.n, STRIDE);
    }
    for (const s of this.wakes) {
      s.geo.instanceCount = s.n;
      s.mesh.visible = s.n > 0;
      if (s.n) send(s.buf, s.n, STRIDE);
    }
    this.lamps.visible = night && nl > 0;
    if (nl) {
      (this.lamps.geometry as THREE.InstancedBufferGeometry).instanceCount = nl;
      send(this.lampAttr, nl, LIGHT_STRIDE);
    }
  }
}
