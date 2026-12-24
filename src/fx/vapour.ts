import * as THREE from 'three/webgpu';
import {
  Fn,
  abs,
  attribute,
  cameraProjectionMatrix,
  cameraViewMatrix,
  cross,
  dFdx,
  dFdy,
  dot,
  exp,
  float,
  length,
  log,
  max,
  min,
  mix,
  modelWorldMatrix,
  normalize,
  pow,
  saturate,
  screenUV,
  sin,
  smoothstep,
  texture,
  uniform,
  varyingProperty,
  vec2,
  vec3,
  vec4,
} from '../render/tsl';
import type { N } from '../render/tsl';
import { rawMaterial } from '../render/gpu';
import type { RenderEngine } from '../render/engine';
import { LAYER } from '../render/shadows';
import type { AircraftVisual } from '../aircraft/visual';

const LAYERS = 8;
/** Leading and trailing edge of the wing in model axes at a distance from the centre line. */
const LE = -3.98,
  TE = 5.87;
/** Root of the tail fins' leading edge in model axes, cosine and sine of their cant, sweep per metre of height (airframe.py). */
const FIN = { x: 1.52, y: 0.37, z: 2.65, c: 0.8846, s: 0.4664, sweep: 0.4225 };
/**
 * Condensation that belongs to the airframe: a sheet over the wing in tight turns, cores of the vortices shed at
 * the wing root, and the brief cloud around the body near Mach 1. Drawn as layered shells so the airframe hides
 * and is hidden by them correctly.
 */
export class Vapour {
  readonly wing = uniform(0);
  readonly core = uniform(0);
  readonly shock = uniform(0);
  private readonly alpha = uniform(0);
  private readonly slip = uniform(0);
  private readonly aft = uniform(0);
  private readonly meshes: THREE.Mesh[] = [];
  constructor(
    private readonly e: RenderEngine,
    private readonly ac: AircraftVisual,
  ) {
    const add = (g: THREE.BufferGeometry, v: N, d: N, name: string) => {
      const m = new THREE.Mesh(g, this.material(name, v, d));
      m.name = name;
      m.frustumCulled = false;
      m.renderOrder = 43;
      m.layers.set(LAYER.MAIN);
      m.matrixAutoUpdate = false;
      m.visible = false;
      ac.root.add(m);
      this.meshes.push(m);
    };
    add(...this.sheet());
    add(...this.cores());
    add(...this.collar());
  }
  private world(p: N): N {
    return modelWorldMatrix.mul(vec4(p, 1)).xyz;
  }
  /** Layers above the wing: position = (side * span fraction, chord fraction, layer). */
  private sheet(): [THREE.BufferGeometry, N, N, string] {
    const NU = 14,
      NV = 12,
      P: number[] = [],
      I: number[] = [];
    for (let l = 0; l < LAYERS; l++)
      for (const s of [-1, 1]) {
        const b = P.length / 3;
        for (let u = 0; u <= NU; u++)
          for (let v = 0; v <= NV; v++) P.push(s * (0.001 + u / NU), v / NV, (l + 0.5) / LAYERS);
        for (let u = 0; u < NU; u++)
          for (let v = 0; v < NV; v++) {
            const a = b + u * (NV + 1) + v;
            I.push(a, a + 1, a + NV + 2, a, a + NV + 2, a + NV + 1);
          }
      }
    const q = attribute('position', 'vec3'),
      w = varyingProperty('vec4', 'wQ'),
      fin = varyingProperty('vec2', 'wF'),
      nz = this.e.noise;
    const place = (): N => {
      const s = q.x.sign(),
        u = abs(q.x),
        x = u.mul(5.5).add(1.25),
        le = x.mul(0.9004).add(LE),
        te = x.mul(-0.3075).add(TE),
        c = te.sub(le),
        z = le.add(q.y.mul(c.add(1.8))).toVar(),
        t = saturate(z.sub(le).div(c)),
        top = u
          .mul(-0.36)
          .add(0.3)
          .add(t.mul(4).mul(t.oneMinus()).pow(0.6).mul(u.mul(-0.17).add(0.24)))
          .add(smoothstep(0.22, 0, u).mul(0.3));
      const thick = mix(float(0.1), float(0.95), smoothstep(0, 0.7, q.y))
        .mul(this.wing.mul(0.6).add(0.5))
        .mul(u.mul(-0.35).add(1));
      w.assign(vec4(x.mul(s), z, q.y, q.z));
      // distance outboard of the tail fin's plane and behind its leading edge
      const y = top.add(q.z.mul(thick)).add(0.02).toVar(),
        fx = x.sub(FIN.x).toVar(),
        fy = y.sub(FIN.y).toVar();
      fin.assign(
        vec2(fx.mul(FIN.c).sub(fy.mul(FIN.s)), z.sub(FIN.z).sub(fx.mul(FIN.s).add(fy.mul(FIN.c)).mul(FIN.sweep))),
      );
      return vec3(x.mul(s), y, z);
    };
    const density = (): N => {
      const u = abs(w.x).sub(1.25).div(5.5),
        v = w.z,
        h = w.w,
        flow = this.aft,
        a = texture(nz, vec2(w.x.mul(0.16), w.y.mul(0.045).sub(flow.mul(0.021)).add(h.mul(0.13))))
          .rg.sub(0.5)
          .toVar(),
        b = texture(nz, vec2(w.x.mul(0.53).add(0.4), w.y.mul(0.11).sub(flow.mul(0.047)))).g.sub(0.5);
      const front = smoothstep(0.0, 0.16, v.add(a.x.mul(0.1))),
        back = smoothstep(1.0, 0.52, v.add(a.y.mul(0.35))),
        span = smoothstep(1.0, 0.72, u.add(a.x.mul(0.2))).mul(u.mul(-0.55).add(1)),
        low = exp(h.mul(h).mul(-2.6));
      // thins out towards the fin, where each layer would end in a hard line
      const clear = mix(float(1), smoothstep(0.06, 0.48, fin.x), smoothstep(-0.5, 0.15, fin.y));
      return front
        .mul(back)
        .mul(span)
        .mul(low)
        .mul(clear)
        .mul(a.x.mul(2.9).add(b.mul(2.1)).add(0.7).max(0.02))
        .mul(this.wing)
        .mul(1.25);
    };
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
    g.setIndex(I);
    return [g, place, density, 'vapour'];
  }
  /** Vortex cores from the wing root: ribbons facing the camera, position = (side, metres along the core, across). */
  private cores(): [THREE.BufferGeometry, N, N, string] {
    const NS = 26,
      P: number[] = [],
      I: number[] = [];
    for (const s of [-1, 1]) {
      const b = P.length / 3;
      for (let i = 0; i <= NS; i++) {
        P.push(s, (i / NS) * 15, -1, s, (i / NS) * 15, 1);
        if (i) {
          const a = b + i * 2;
          I.push(a - 2, a - 1, a, a, a - 1, a + 1);
        }
      }
    }
    const q = attribute('position', 'vec3'),
      w = varyingProperty('vec4', 'cQ'),
      nz = this.e.noise,
      F = this.e.frame;
    const place = (): N => {
      const path = (s: N) =>
          vec3(
            q.x.mul(s.mul(0.085).add(1.42)).add(this.slip.mul(s).mul(-0.5)),
            s.mul(this.alpha.mul(0.55).sin()).add(0.42).sub(s.mul(s).mul(0.002)),
            s.sub(3.0),
          ),
        p = path(q.y).toVar(),
        ax = path(q.y.add(0.2)).sub(p),
        eye = modelWorldMatrix.transpose().mul(vec4(F.camPos.sub(modelWorldMatrix.element(3).xyz), 0)).xyz,
        side = normalize(cross(ax, eye.sub(p)).add(vec3(1e-5))),
        burst = smoothstep(12, 6, q.y.add(this.alpha.mul(9))),
        r = q.y
          .mul(0.045)
          .add(0.07)
          .mul(mix(float(2.6), float(1), burst));
      w.assign(vec4(q.z, q.y, burst, r));
      return p.add(side.mul(q.z.mul(r)));
    };
    const density = (): N => {
      // the core widens like a cone, so its billows are measured in core radii: length along the flow in radii, twice as long as wide and wound around the core
      const u = log(w.y.mul(0.64).add(1)).div(0.045).toVar(),
        turn = u.mul(0.012),
        n = texture(nz, vec2(u.mul(0.085).sub(this.aft.mul(0.035)), w.x.mul(0.19).add(turn)))
          .rg.sub(0.5)
          .toVar(),
        f = texture(nz, vec2(u.mul(0.27).add(w.x.mul(0.16)).sub(this.aft.mul(0.1)), w.x.mul(0.55).sub(turn))).rg.sub(
          0.5,
        );
      const rr = w.x
        .add(sin(w.y.mul(9).sub(this.aft.mul(3))).mul(0.14))
        .add(n.x.mul(0.9))
        .add(f.x.mul(0.35));
      return exp(rr.mul(rr).mul(-4))
        .mul(smoothstep(1, 0.6, abs(w.x)))
        .mul(smoothstep(0, 0.8, w.y))
        .mul(smoothstep(15, 5, w.y))
        .mul(mix(float(0.35), float(1), w.z))
        .mul(n.y.mul(1.7).add(f.y.mul(1.2)).add(1).max(0.08))
        .mul(this.core)
        .mul(1.9);
    };
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
    g.setIndex(I);
    return [g, place, density, 'vortex'];
  }
  /** Transonic cloud: nested bells that open towards the shock, position = (angle, along, shell). */
  private collar(): [THREE.BufferGeometry, N, N, string] {
    const NA = 44,
      NS = 9,
      P: number[] = [],
      I: number[] = [];
    for (let k = 0; k < 4; k++) {
      const b = P.length / 3;
      for (let a = 0; a <= NA; a++) for (let s = 0; s <= NS; s++) P.push((a / NA) * Math.PI * 2, s / NS, k / 3);
      for (let a = 0; a < NA; a++)
        for (let s = 0; s < NS; s++) {
          const i = b + a * (NS + 1) + s;
          I.push(i, i + 1, i + NS + 2, i, i + NS + 2, i + NS + 1);
        }
    }
    const q = attribute('position', 'vec3'),
      w = varyingProperty('vec3', 'kQ'),
      nz = this.e.noise;
    const place = (): N => {
      const s = q.y,
        r = s.pow(0.62).mul(4.6).add(1.15).mul(q.z.mul(-0.1).add(1)),
        c = q.x.cos(),
        y = q.x.sin();
      w.assign(vec3(q.x, s, q.z));
      return vec3(c.mul(r).mul(1.18), y.mul(r).mul(0.8).add(0.1), s.mul(4.9).sub(1.9).add(q.z.mul(0.25)));
    };
    const density = (): N => {
      const n = texture(nz, vec2(w.x.mul(0.318), w.y.mul(0.09).sub(this.aft.mul(0.012)).add(w.z.mul(0.2)))).rg.sub(0.5),
        f = texture(nz, vec2(w.x.mul(1.9), w.y.mul(0.16).sub(this.aft.mul(0.03)))).g.sub(0.5);
      return smoothstep(0.05, 0.85, w.y.add(n.x.mul(0.5)))
        .mul(smoothstep(1.0, 0.93, w.y.add(f.mul(0.1)).add(n.y.mul(0.1))))
        .mul(n.y.mul(1.7).add(f.mul(0.9)).add(0.8).max(0.05))
        .mul(this.shock)
        .mul(0.95);
    };
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
    g.setIndex(I);
    return [g, place, density, 'shock cloud'];
  }
  private material(name: string, place: () => N, density: () => N) {
    const { light, atm, frame: F } = this.e,
      vP = varyingProperty('vec3', name.replace(' ', '') + 'P');
    const vertex = Fn(() => {
      const p = this.world(place()).toVar();
      vP.assign(p);
      return cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(p, 1)));
    })();
    const fragment = Fn(() => {
      const d = vP.sub(F.camPos).toVar(),
        dist = length(d).toVar(),
        V = d.div(dist).toVar(),
        n = normalize(cross(dFdx(vP), dFdy(vP))),
        cs = max(abs(dot(n, V)), 0.16),
        tau = density().mul(name === 'vortex' ? float(1.6) : min(float(0.36).div(cs), 1.6)),
        a = saturate(
          exp(tau.negate())
            .oneMinus()
            .mul(smoothstep(0.5, 2.5, dist)),
        ).toVar();
      const c = dot(V, light.dir),
        hg = (g: number) =>
          float((1 - g * g) / (4 * Math.PI)).div(pow(max(float(1 + g * g).sub(c.mul(2 * g)), 1e-3), 1.5)),
        L = light.lightAt(vP.y).mul(this.ac.sunVis),
        col = L.mul(hg(0.55).mul(0.7).add(0.15))
          .add(light.skyDiffuse(vec3(0, 1, 0)).mul(0.62))
          .add(light.skyDiffuse(vec3(0, -1, 0)).mul(0.38))
          .add(light.local(vP, vec3(0, -1, 0)).mul(0.6));
      return vec4(atm.aerial(col, dist, screenUV).mul(a), a);
    })();
    const m = rawMaterial(name, vertex, fragment, {
      transparent: true,
      blending: THREE.CustomBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    m.blendSrc = THREE.OneFactor;
    m.blendDst = THREE.OneMinusSrcAlphaFactor;
    m.blendEquation = THREE.AddEquation;
    return m;
  }
  update(k: { wing: number; core: number; shock: number }, alpha: number, beta: number, speed: number, dt: number) {
    this.wing.value = k.wing;
    this.core.value = k.core;
    this.shock.value = k.shock;
    this.alpha.value = alpha;
    this.slip.value = beta;
    this.aft.value = ((this.aft.value as number) + Math.min(speed, 240) * dt * 0.35) % 4096;
    [k.wing, k.core, k.shock].forEach((x, i) => {
      this.meshes[i].visible = x > 0.015;
    });
  }
}
