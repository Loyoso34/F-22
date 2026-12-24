import * as THREE from 'three/webgpu';
import {
  Fn,
  attribute,
  cameraProjectionMatrix,
  cameraViewMatrix,
  dot,
  float,
  frontFacing,
  int,
  length,
  max,
  min,
  mix,
  normalize,
  saturate,
  screenUV,
  select,
  smoothstep,
  texture,
  uniform,
  uniformArray,
  varying,
  vec2,
  vec3,
  vec4,
} from '../render/tsl';
import type { AircraftVisual } from '../aircraft/visual';
import { Rng } from '../core/rng';
import { hyp, hyp3 } from '../core/math';
import type { V3 } from '../core/math';
import { rawMaterial } from '../render/gpu';
import type { RenderEngine } from '../render/engine';
import { LAYER } from '../render/shadows';
import { makeCurve, toned } from '../render/space';
import { SURF } from '../sim/gear';
import type { GroundHit, SimWorld } from '../sim/gear';

const PIECES = 44,
  G = 9.80665,
  _q = new THREE.Quaternion(),
  _m = new THREE.Matrix4(),
  _v = new THREE.Vector3();
interface Piece {
  /** centre in airframe axes and size */
  c: V3;
  r: number;
  p: V3;
  v: V3;
  q: THREE.Quaternion;
  axis: THREE.Vector3;
  spin: number;
  drag: number;
  rest: boolean;
  wet: boolean;
  /** seconds it keeps burning */
  fire: number;
}

/**
 * What is left of the airframe after a hard impact: its own surface torn into pieces that tumble, bounce and come to rest.
 * The pieces are cut once from a coarse level of the aircraft mesh; each is a rigid body moved on the CPU.
 */
export class Debris {
  readonly pieces: Piece[] = [];
  age = 1e9;
  private readonly solid: THREE.Mesh;
  private readonly cast: THREE.Mesh;
  private readonly rows = Array.from({ length: PIECES * 3 }, () => new THREE.Vector4());
  private readonly rng = new Rng(4711);
  private readonly ref: V3 = [0, 0, 0];
  private readonly shift = uniform(new THREE.Vector2());
  private readonly heat = uniform(0);
  private readonly hit: GroundHit = { h: 0, nx: 0, ny: 1, nz: 0, surf: 0 };
  constructor(
    private readonly e: RenderEngine,
    ac: AircraftVisual,
  ) {
    const g = this.cut(ac.assets.geo.get('air_lod3')!, ac.man.positionScale),
      { clip, colour } = this.shaders(ac.man.positionScale),
      cast = rawMaterial('debris-shadow', clip, vec4(0), { side: THREE.DoubleSide });
    cast.colorWrite = false;
    this.solid = new THREE.Mesh(g, rawMaterial('debris', clip, colour, { side: THREE.DoubleSide }));
    this.cast = new THREE.Mesh(g, cast);
    this.solid.layers.set(LAYER.MAIN);
    this.solid.renderOrder = -9;
    this.cast.layers.set(LAYER.SHADOW_NEAR);
    this.cast.layers.enable(LAYER.SHADOW_MID);
    for (const m of [this.solid, this.cast]) {
      m.name = 'debris';
      m.frustumCulled = false;
      m.visible = false;
      e.scene.add(m);
    }
  }
  /** Assign every triangle to the nearest of a few well spread centres; a little noise makes the tears ragged. */
  private cut(g: THREE.BufferGeometry, k: number) {
    const P = g.getAttribute('position'),
      Q = g.getAttribute('normal'),
      I = g.index!,
      n = I.count / 3,
      C = new Float32Array(n * 3),
      { rng } = this;
    for (let t = 0; t < n; t++)
      for (let j = 0; j < 3; j++) {
        const i = I.getX(t * 3 + j);
        C[t * 3] += (P.getX(i) * k) / 3;
        C[t * 3 + 1] += (P.getY(i) * k) / 3;
        C[t * 3 + 2] += (P.getZ(i) * k) / 3;
      }
    const own = new Uint8Array(n),
      near = new Float32Array(n).fill(1e9);
    let seed = rng.int(n);
    for (let s = 0; s < PIECES; s++) {
      let far = -1,
        next = 0;
      const x = C[seed * 3],
        y = C[seed * 3 + 1],
        z = C[seed * 3 + 2];
      for (let t = 0; t < n; t++) {
        const d = hyp3(C[t * 3] - x, (C[t * 3 + 1] - y) * 1.3, C[t * 3 + 2] - z) + rng.next() * 0.22;
        if (d < near[t]) {
          near[t] = d;
          own[t] = s;
        }
        const w = near[t] * (0.55 + 0.45 * rng.next());
        if (w > far) {
          far = w;
          next = t;
        }
      }
      seed = next;
    }
    const pos = new Float32Array(n * 9),
      nrm = new Float32Array(n * 9),
      id = new Float32Array(n * 3),
      sum = Array.from({ length: PIECES }, () => [0, 0, 0, 0, 0]);
    for (let t = 0; t < n; t++) {
      const s = sum[own[t]];
      s[0] += C[t * 3];
      s[1] += C[t * 3 + 1];
      s[2] += C[t * 3 + 2];
      s[3]++;
      for (let j = 0; j < 3; j++) {
        const i = I.getX(t * 3 + j),
          o = t * 9 + j * 3;
        pos.set([P.getX(i), P.getY(i), P.getZ(i)], o);
        nrm.set([Q.getX(i), Q.getY(i), Q.getZ(i)], o);
        id[t * 3 + j] = own[t];
      }
    }
    for (let t = 0; t < n; t++) {
      const s = sum[own[t]];
      s[4] = Math.max(s[4], hyp3(C[t * 3] - s[0] / s[3], C[t * 3 + 1] - s[1] / s[3], C[t * 3 + 2] - s[2] / s[3]));
    }
    for (const s of sum)
      this.pieces.push({
        c: s[3] ? [s[0] / s[3], s[1] / s[3], s[2] / s[3]] : [0, 0, 0],
        r: s[4],
        p: [0, 0, 0],
        v: [0, 0, 0],
        q: new THREE.Quaternion(),
        axis: new THREE.Vector3(0, 1, 0),
        spin: 0,
        drag: 0.5,
        rest: true,
        wet: false,
        fire: 0,
      });
    const o = new THREE.BufferGeometry();
    o.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    o.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    o.setAttribute('piece', new THREE.BufferAttribute(id, 1));
    return o;
  }
  private shaders(k: number) {
    const { light, atm, frame: F, noise } = this.e,
      rows = uniformArray(this.rows, 'vec4'),
      curve = makeCurve(F),
      at = int(attribute('piece', 'float').add(0.5)).mul(3),
      a = rows.element(at),
      b = rows.element(at.add(1)),
      c = rows.element(at.add(2)),
      raw = vec4(attribute('position', 'vec3').mul(k), 1),
      n = attribute('normal', 'vec3');
    const w = vec3(dot(a, raw).add(this.shift.x), dot(b, raw), dot(c, raw).add(this.shift.y)),
      P = varying(w, 'dP'),
      R = varying(raw.xyz, 'dR'),
      S = varying(vec3(dot(a.xyz, n), dot(b.xyz, n), dot(c.xyz, n)), 'dN'),
      clip = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(curve(w), 1)));
    const colour = Fn(() => {
      const d = P.sub(F.camPos).toVar(),
        dist = length(d).toVar(),
        N = normalize(S)
          .mul(select(frontFacing, float(1), float(-1)))
          .toVar(),
        g = texture(noise, R.xz.mul(0.21).add(R.y.mul(0.17))).toVar(),
        f = texture(noise, R.xz.mul(1.3).add(R.yy.mul(vec2(0.9, 0.7)))).g;
      // scorched paint outside, bare soot-covered structure inside, edges that glow until they cool
      const burnt = smoothstep(0.38, 0.62, g.r.add(f.sub(0.5).mul(0.5))),
        alb = mix(vec3(0.15, 0.156, 0.162), vec3(0.02, 0.018, 0.016), burnt)
          .mul(select(frontFacing, float(1), float(0.3)))
          .mul(f.mul(0.6).add(0.7)),
        E = light.lightAt(P.y).mul(light.occlusion(P));
      const c = alb
          .mul(
            E.mul(saturate(dot(N, light.dir)))
              .div(Math.PI)
              .add(light.skyDiffuse(N))
              .add(light.local(P, N)),
          )
          .toVar(),
        ember = smoothstep(0.56, 0.86, g.r.add(f.sub(0.5).mul(1.1))).mul(this.heat);
      c.addAssign(
        vec3(1, 0.21, 0.025)
          .mul(ember.mul(ember))
          .mul(min(F.pre.mul(6), float(1.5).div(max(this.e.post.exposure, 1e-4)))),
      );
      return toned(atm.aerial(c, dist, screenUV));
    })();
    return { clip, colour };
  }
  reset() {
    this.age = 1e9;
    this.solid.visible = this.cast.visible = false;
  }

  /** Tear the airframe apart at `pos` with attitude `q` while it moves with `vel`. */
  burst(pos: V3, q: THREE.Quaternion, vel: V3, sea: boolean) {
    const { rng, ref } = this,
      V = hyp3(...vel);
    this.age = 0;
    ref[0] = pos[0];
    ref[2] = pos[2];
    this.pieces.forEach((d, i) => {
      _v.set(...d.c).applyQuaternion(q);
      const l = Math.max(0.5, _v.length()),
        keep = (sea ? 0.1 : 0.16) + rng.next() ** 2 * 0.5,
        out = (0.03 + 0.09 * rng.next()) * V + 3,
        up = (0.03 + 0.17 * rng.next() ** 1.5) * V + 3 + rng.next() * 6;
      d.p[0] = pos[0] + _v.x;
      d.p[1] = pos[1] + Math.max(_v.y, 0.3);
      d.p[2] = pos[2] + _v.z;
      d.v[0] = vel[0] * keep + (_v.x / l) * out + rng.gauss() * 3;
      d.v[1] = up + Math.max(0, vel[1]) * keep;
      d.v[2] = vel[2] * keep + (_v.z / l) * out + rng.gauss() * 3;
      d.q.copy(q);
      d.axis.set(rng.gauss(), rng.gauss(), rng.gauss()).normalize();
      d.spin = (3 + 14 * rng.next()) / Math.max(0.6, d.r * 0.7);
      d.drag = 0.12 + (0.55 * rng.next()) / Math.max(0.7, d.r);
      d.rest = d.wet = false;
      d.fire = i % 5 === 0 ? 1.2 + rng.next() * 1.8 : 0;
    });
  }
  /** Move the pieces. `splash` reports one that drops into water, `trail` a burning one under way. */
  update(dt: number, shown: boolean, world: SimWorld, splash: (d: Piece) => void, trail: (d: Piece) => void) {
    const live = shown && this.age < 1e6;
    this.solid.visible = this.cast.visible = live;
    if (!live) return;
    const o = this.e.origin,
      { ref, hit } = this;
    (this.shift.value as THREE.Vector2).set(ref[0] - o[0], ref[2] - o[2]);
    this.heat.value = Math.exp(-this.age / 3.5);
    const n = Math.ceil(dt * 60),
      h = n ? dt / n : 0;
    this.age += dt;
    this.pieces.forEach((d, i) => {
      for (let s = 0; s < n && !d.rest; s++) {
        const { p, v } = d,
          k = 1 - Math.min(0.9, (d.wet ? 4 : d.drag) * h);
        v[1] -= G * h * (d.wet ? 0.25 : 1);
        v[0] *= k;
        v[1] *= k;
        v[2] *= k;
        p[0] += v[0] * h;
        p[1] += v[1] * h;
        p[2] += v[2] * h;
        d.q.premultiply(_q.setFromAxisAngle(d.axis, d.spin * h)).normalize();
        d.fire -= h;
        const g = world.ground(p[0], p[2], hit, p[1]),
          low = p[1] - g.h;
        if (g.surf === SURF.WATER) {
          if (low < 0 && !d.wet) {
            splash(d);
            d.wet = true;
            d.fire = 0;
            d.spin *= 0.3;
            v[0] *= 0.35;
            v[1] *= 0.3;
            v[2] *= 0.35;
          }
          if (low < -7) d.rest = true;
        } else if (low < d.r * 0.22) {
          p[1] = g.h + d.r * 0.22;
          v[1] = v[1] < -3 ? -v[1] * 0.24 : 0;
          v[0] *= 0.72;
          v[2] *= 0.72;
          d.spin *= 0.6;
          if (hyp(v[0], v[2]) < 0.8 && v[1] < 0.5) d.rest = true;
        } else if (hyp(v[0], v[2]) > 4 && world.solid(p[0], p[1], p[2])) {
          v[0] *= -0.2;
          v[2] *= -0.2;
          p[0] += v[0] * h * 3;
          p[2] += v[2] * h * 3;
        }
      }
      if (dt > 0 && d.fire > 0 && !d.rest) trail(d);
      const e = _m.makeRotationFromQuaternion(d.q).elements,
        c = d.c,
        R = this.rows,
        j = i * 3,
        x = d.p[0] - ref[0],
        y = d.p[1],
        z = d.p[2] - ref[2];
      R[j].set(e[0], e[4], e[8], x - e[0] * c[0] - e[4] * c[1] - e[8] * c[2]);
      R[j + 1].set(e[1], e[5], e[9], y - e[1] * c[0] - e[5] * c[1] - e[9] * c[2]);
      R[j + 2].set(e[2], e[6], e[10], z - e[2] * c[0] - e[6] * c[1] - e[10] * c[2]);
    });
  }
}
