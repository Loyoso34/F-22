import * as THREE from 'three/webgpu';
import { Fn, Loop, abs, attribute, cameraProjectionMatrix, cameraViewMatrix, exp, float, floor, fract, instanceIndex, int, length, max, min, mix, modelWorldMatrix, normalize, pow, saturate, screenCoordinate, dot, smoothstep, step, texture, uniform, uniformArray, varyingProperty, vec2, vec3, vec4 } from '../render/tsl';
import type { N } from '../render/tsl';
import { clamp, lerp, sat, smooth } from '../core/math';
import { draw, rawMaterial } from '../render/gpu';
import type { RenderEngine } from '../render/engine';
import { LC, LIGHT_STRIDE, LightList } from '../render/lights';
import type { LightSprites } from '../render/lights';
import { LAYER } from '../render/shadows';
import { makeCurve } from '../render/space';
import { NIT } from '../city/material';
import { CH } from '../sim/snapshot';
import type { Snapshot } from '../sim/snapshot';
import type { AircraftVisual } from '../aircraft/visual';

const HALF_W = 0.49;
/** Exhaust of both engines: a glowing volume with shock cells when the afterburner burns, and refracting hot air always. */
export class Plumes {
  readonly root = new THREE.Group(); readonly haze = new THREE.Scene(); private readonly hazeMesh: THREE.Mesh; private readonly solid: THREE.Mesh; private readonly mesh: THREE.Mesh; private readonly halo: THREE.Mesh; private readonly haloBuf: THREE.InstancedInterleavedBuffer;
  /** per engine: origin and length | axis and half height | up and shock cell length | lateral and fire | camera in local axes and heat */
  private readonly d = Array.from({ length: 10 }, () => new THREE.Vector4()); private readonly u = uniformArray(this.d, 'vec4'); private readonly cam = uniform(new THREE.Vector3());
  private readonly flick = uniform(new THREE.Vector4(1, 1, 0, 0)); private t = 0; private hot = 0; private shown = false;
  constructor(private readonly e: RenderEngine, private readonly ac: AircraftVisual, sprites: LightSprites) {
    const box = new THREE.BoxGeometry(2, 2, 1).translate(0, 0, 0.5), g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', box.getAttribute('position')); g.setIndex(box.getIndex()); g.instanceCount = 2;
    this.mesh = new THREE.Mesh(g, this.fire()); this.mesh.name = 'plume'; this.mesh.renderOrder = 44; this.hazeMesh = new THREE.Mesh(g, this.shimmer()); this.hazeMesh.name = 'shimmer'; this.haze.matrixWorldAutoUpdate = false; this.solid = this.cutout(); this.haze.add(this.hazeMesh, this.solid); e.extras.push({ scene: this.haze, target: e.distortion, camera: e.camera });
    for (const m of [this.mesh, this.hazeMesh, this.solid]) { m.frustumCulled = false; m.layers.set(LAYER.MAIN); m.matrixAutoUpdate = false; } const L = new LightList(); L.add(0, 0, 0, LC.sodium, 0); L.add(0, 0, 0, LC.sodium, 0);
    this.halo = sprites.make(L.done(), 60, true); this.haloBuf = (this.halo.geometry.getAttribute('l0') as unknown as THREE.InterleavedBufferAttribute).data as THREE.InstancedInterleavedBuffer; this.halo.frustumCulled = false;
    this.root.add(this.mesh, this.halo); this.root.name = 'exhaust'; e.scene.add(this.root); this.mesh.visible = this.halo.visible = false;
  }
  private row(k: number): N { return this.u.element(instanceIndex.mul(5).add(k)); }
  /** Box around the exhaust, `grow` times as long and wide, and the ray through it in local axes (x across, y up, z aft). */
  private hull(grow: number, wide: number) {
    const vL = varyingProperty('vec3', 'jL'), F = this.e.frame, curve = makeCurve(F), vI = varyingProperty('float', 'jI'), vE = varyingProperty('float', 'jE');
    const vertex = Fn(() => { const p = attribute('position', 'vec3'), o = this.row(0), ax = this.row(1), up = this.row(2), rt = this.row(3), L = o.w.mul(grow), q = vec3(p.x.mul(p.z.mul(0.45 * wide).add(0.62 * wide)), p.y.mul(p.z.mul(0.55 * wide).add(ax.w.add(0.10).mul(wide))), p.z.mul(L)).toVar(); vL.assign(q); vI.assign(float(instanceIndex)); vE.assign(grow > 1 ? float(1) : this.e.post.exposure); const w = this.cam.add(o.xyz).add(rt.xyz.mul(q.x)).add(up.xyz.mul(q.y)).add(ax.xyz.mul(q.z)); return cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(curve(w), 1))); })();
    const ray = () => {
      const i = int(vI.add(0.5)).mul(5).toVar(), A = this.u.element(i).toVar(), B = this.u.element(i.add(1)).toVar(), C = this.u.element(i.add(2)).toVar(), D = this.u.element(i.add(3)).toVar(), E = this.u.element(i.add(4)).toVar(), L = A.w.mul(grow).toVar(), o = E.xyz.toVar(), d = normalize(vL.sub(o)).toVar();
      const hw = float(1.07 * wide), hh = B.w.add(0.65).mul(wide), inv = vec3(1).div(d.add(vec3(1e-5))), a = vec3(hw.negate(), hh.negate(), 0).sub(o).mul(inv), b = vec3(hw, hh, L).sub(o).mul(inv), lo = min(a, b), hi = max(a, b), t0 = max(max(lo.x, lo.y), max(lo.z, 0)).toVar(), t1 = min(min(hi.x, hi.y), hi.z).toVar(); return { o, d, t0, t1, L, half: B.w, cell: C.w, fire: D.w, heat: E.w, i };
    };
    return { vertex, ray, exposure: vE };
  }
  private fire() {
    const { vertex, ray, exposure } = this.hull(1, 1), F = this.e.frame, nz = this.e.noise, STEPS = 20;
    const fragment = Fn(() => {
      const r = ray(), dt = max(r.t1.sub(r.t0), 0).div(STEPS).toVar(), ig = fract(fract(dot(floor(screenCoordinate.xy), vec2(0.06711056, 0.00583715))).mul(52.9829189)), t = r.t0.add(dt.mul(ig)).toVar(), sum = vec3(0).toVar(), hot = vec3(0).toVar(), seed = float(r.i).mul(0.37), T = F.time.toVar();
      Loop({ start: int(0), end: int(STEPS), type: 'int', condition: '<' }, () => {
        const p = r.o.add(r.d.mul(t)).toVar(), s = p.z.div(r.L).toVar(), k = saturate(p.z.div(2.6)).toVar();
        // cross section: the flat nozzle opening, rounding off downstream; its edge is torn by turbulence that grows with distance
        const w = mix(float(HALF_W * 0.95), float(0.50), k).mul(s.mul(-0.25).add(1)), h = mix(r.half.mul(0.92), float(0.36), k).mul(s.mul(-0.2).add(1)), q = abs(vec2(p.x.div(w), p.y.div(h))).toVar(), n = texture(nz, vec2(p.z.mul(0.026).sub(T.mul(1.6)).add(seed), p.x.mul(0.27).add(p.y.mul(0.37)).add(seed))).level(0).rg.sub(0.5).mul(0.55).add(texture(nz, vec2(p.z.mul(0.062).sub(T.mul(3.3)).add(seed), p.x.mul(0.9).sub(p.y.mul(1.15)).sub(seed))).level(0).gr.sub(0.5).mul(0.42)).add(texture(nz, vec2(p.z.mul(0.13).sub(T.mul(6.1)).sub(seed), p.x.mul(2.3).add(p.y.mul(2.9)).add(seed))).level(0).rg.sub(0.5).mul(0.34)).toVar();
        const tube = mix(max(q.x, q.y), length(q), k.mul(0.8).add(0.2)).toVar(), rho = tube.add(n.x.mul(s.mul(0.42).add(0.03))).toVar();
        // shock cells: bright diamonds that touch at their tips, fading as mixing destroys them. They sit in the core, which turbulence reaches last: their outline stays crisp
        const c = p.z.div(r.cell).add(0.12).toVar(), ph = fract(c).sub(0.5).toVar(), cells = exp(c.mul(-0.26)).mul(smoothstep(0, 0.5, c)).mul(smoothstep(0.92, 0.45, s)).toVar(), rod = tube.add(n.x.mul(s.mul(0.13).add(0.01))).toVar(), dia = smoothstep(1.0, 0.45, rod.mul(1.02).add(abs(ph).mul(1.85))).toVar(), disk = exp(ph.mul(ph).mul(-260)).mul(smoothstep(0.55, 0.1, rod)).toVar();
        const body = smoothstep(1.05, 0.15, rho).mul(pow(saturate(s.oneMinus()), 1.6)).toVar(), wave = n.y.mul(s.mul(0.9).add(0.22)).add(1).max(0);
        const core = mix(vec3(1.0, 0.40, 0.095), vec3(0.95, 0.20, 0.045), smoothstep(0.10, 0.70, s)), col = core.mul(body.mul(wave).mul(cells.mul(0.45).add(0.95))).toVar(); hot.addAssign(vec3(1.0, 0.54, 0.19).mul(dia.mul(cells).mul(2.3)).add(vec3(1.0, 0.70, 0.36).mul(disk.mul(cells).mul(3.6))));
        // blue-violet edge where fresh fuel meets the shear layer near the nozzle
        col.addAssign(vec3(0.42, 0.20, 0.55).mul(smoothstep(1.25, 0.95, rho).mul(smoothstep(0.55, 0.95, rho)).mul(exp(p.z.mul(-1.0))).mul(0.16))); sum.addAssign(col); t.addAssign(dt);
      });
      // brightness is held against the current exposure so that flame keeps its colour however dark the scene is
      const k = dt.mul(r.fire.mul(this.flick.x)).mul(min(F.pre.mul(NIT * 17000), mix(float(0.72), float(1.05), F.night).div(exposure))), keep = (c: N, top: number) => { const x = c.mul(k).toVar(); return x.div(dot(x, vec3(0.3, 0.6, 0.1)).mul(exposure).div(top).add(1)); };
      // the densest part of the flame hides a little of what is behind it: orange stays orange in front of a blue sky
      const glow = keep(sum, 0.62).add(keep(hot, 1.8)).toVar(); return vec4(glow, saturate(dot(glow, vec3(0.45, 0.5, 0.05)).mul(exposure).mul(0.85)).mul(0.62));
    })();
    const m = rawMaterial('plume', vertex, fragment, { transparent: true, blending: THREE.CustomBlending, depthWrite: false }); m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor; m.blendEquation = THREE.AddEquation; return m;
  }
  /** Screen-space displacement from density differences in the hot jet. */
  private shimmer() {
    const { vertex, ray } = this.hull(2.4, 1.5), nz = this.e.noise, T = this.e.frame.time;
    const fragment = Fn(() => {
      const r = ray(), m = r.t0.add(r.t1).mul(0.5).toVar(), p = r.o.add(r.d.mul(m)).toVar(), s = saturate(p.z.div(r.L)).toVar(), thick = saturate(r.t1.sub(r.t0).div(1.2)), rho = length(vec2(p.x.div(s.mul(0.8).add(0.75)), p.y.div(s.mul(0.8).add(0.55)))).toVar();
      const u = vec2(p.z.mul(0.42).sub(T.mul(6.1)), p.x.mul(0.85).add(p.y.mul(1.15))), a = texture(nz, u).level(0).rg.sub(0.5), b = texture(nz, u.mul(2.3).add(0.31)).level(0).gr.sub(0.5), calm = saturate(r.fire).mul(smoothstep(0.42, 0.30, s)).mul(smoothstep(1.25, 0.75, rho)), k = smoothstep(1.15, 0.2, rho).mul(smoothstep(0, 0.10, p.z)).mul(pow(s.oneMinus(), 1.2)).mul(thick).mul(calm.mul(-0.88).add(1));        // hot air bends what is seen through it, not the flame inside it
      // a few hundredths of a metre at the jet, whatever the distance
      return vec4(a.add(b.mul(0.6)).mul(k.mul(r.heat)).mul(float(0.085).div(max(m, 4))), 0, 1);
    })();
    const m = rawMaterial('shimmer', vertex, fragment, { transparent: true, blending: THREE.CustomBlending, depthWrite: false, depthTest: false }); m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneFactor; m.blendEquation = THREE.AddEquation; return m;
  }
  /** Marks where the airframe stands in front of the jet, so that the shimmer does not bend its edges. */
  private cutout() {
    return this.ac.outline((clip, local) => {
      const fragment = Fn(() => {
        const p = modelWorldMatrix.mul(vec4(local, 1)).xyz.sub(this.cam).toVar(), behind = float(0).toVar();
        for (let i = 0; i < 2; i++) {
          const [A, B, C, D, E] = [0, 1, 2, 3, 4].map((k) => this.u.element(int(i * 5 + k))), v = p.sub(A.xyz), eye = E.xyz, inv = vec3(1).div(vec3(dot(v, D.xyz), dot(v, C.xyz), dot(v, B.xyz)).sub(eye).add(vec3(1e-5))).toVar();
          const a = vec3(-0.75, -0.55, 0).sub(eye).mul(inv), b = vec3(0.75, 0.55, A.w.mul(2.4)).sub(eye).mul(inv), lo = min(a, b).toVar(), hi = max(a, b).toVar();
          behind.assign(max(behind, step(max(max(lo.x, lo.y), max(lo.z, 0)), min(min(hi.x, hi.y), min(hi.z, 1)))));
        }
        return vec4(0, 0, behind.oneMinus(), 0);
      })();
      const m = rawMaterial('cutout', clip, fragment, { transparent: true, blending: THREE.CustomBlending, depthWrite: false, depthTest: false }); m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneFactor; m.blendEquation = THREE.AddEquation; return m;
    });
  }

  update(v: Snapshot, pos: THREE.Vector3, rot: THREE.Quaternion, dt: number) {
    this.t += dt; const { ac, e, d } = this, N0 = ac.man.nozzle, cam = e.camera.position, pre = e.frame.pre.value as number, ab = [v[CH.abL], v[CH.abR]], kick = [v[CH.kickL], v[CH.kickR]], tv = [v[CH.tvL], v[CH.tvR]], nz = [v[CH.nozL], v[CH.nozR]], n2 = [v[CH.n2L], v[CH.n2R]], npr = [v[CH.nprL], v[CH.nprR]];
    const thin = clamp((101325 / Math.max(9000, v[CH.press])) ** 0.28, 1, 1.7), ap = this.haloBuf.array as Float32Array, air = clamp((v[CH.press] / 101325) ** 0.3, 0.4, 1); let glow = 0, lit = 0, heat = 0; (this.cam.value as THREE.Vector3).copy(cam);
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1, c = Math.cos(tv[i]), n = Math.sin(tv[i]), L = N0.exit[2] - N0.hinge[2] - 0.10, X = _r.set(1, 0, 0).applyQuaternion(rot), Z = _z.set(0, -n, c).applyQuaternion(rot), Y = _y.set(0, c, n).applyQuaternion(rot), O = _o.set(s * N0.exit[0], N0.hinge[1] - n * L, N0.hinge[2] + c * L).applyQuaternion(rot).add(pos).sub(cam), k = i * 5;
      const M = Math.sqrt(Math.max(1.02, (npr[i] ** 0.2308 - 1) * 6.67)), half = lerp(0.15, 0.30, nz[i]), cell = clamp(1.32 * 2 * Math.sqrt(half * HALF_W) * Math.sqrt(Math.max(0.12, M * M - 1)), 0.45, 1.9) * thin, fire = ab[i] ** 0.8 * (1 + 1.6 * kick[i]) * air, h = sat((n2[i] - 0.45) * 2.2) * (0.35 + 0.65 * sat(v[CH.thrustL + i] / 90000)) + ab[i] * 0.5;
      d[k].set(O.x, O.y, O.z, lerp(4.2, 8.6, ab[i]) * (1 + 0.35 * kick[i]) * (0.75 + 0.25 * thin)); d[k + 1].set(Z.x, Z.y, Z.z, half); d[k + 2].set(Y.x, Y.y, Y.z, cell); d[k + 3].set(X.x, X.y, X.z, fire); const q = O.clone().negate();
      // hidden behind the aircraft when seen from ahead: no shimmer drawn over the airframe
      const front = clamp((q.dot(Z) / Math.max(1, q.length()) + 0.75) / 0.6, 0, 1); d[k + 4].set(q.dot(X), q.dot(Y), q.dot(Z), h * front); glow += fire; lit = Math.max(lit, fire); heat = Math.max(heat, h);
      const o = i * LIGHT_STRIDE; ap[o] = O.x + Z.x * 1.5; ap[o + 1] = O.y + Z.y * 1.5; ap[o + 2] = O.z + Z.z * 1.5; ap[o + 6] = fire * 42000 * smooth(120, 600, O.length());        // from afar, where the volume is smaller than a pixel, a point of light takes over
      if (!i) { const g = e.light.glowPos.value as THREE.Vector3; g.copy(O).addScaledVector(Z, 2.2).addScaledVector(X, N0.exit[0]).add(cam); }
    }
    const f = 1 + 0.10 * Math.sin(this.t * 71) * Math.sin(this.t * 43.7) + 0.06 * Math.sin(this.t * 133); this.flick.value.set(f, f, 0, 0); this.hot = heat; this.mesh.visible = lit > 0.004; this.halo.visible = lit > 0.004; if (this.halo.visible) { this.haloBuf.needsUpdate = true; this.halo.position.copy(cam); }
    // light thrown on the ground, the tail and anything nearby: a luminous intensity of about 22,000 cd per engine
    const c = glow * f * 22000 * NIT * Math.min(pre, 20); (e.light.glowE.value as THREE.Color).setRGB(c, c * 0.46, c * 0.13); (ac.spill.value as THREE.Color).setRGB(c, c * 0.46, c * 0.13);
  }
  /** Draw the refraction offsets that the final image uses. Runs before the main pass. */
  distort(r: THREE.WebGPURenderer) { const on = this.hot > 0.02; if (on || this.shown) { this.hazeMesh.visible = this.solid.visible = on; this.solid.matrixWorld.copy(this.ac.root.matrixWorld); r.setClearColor(0x000000, 0); draw(r, this.e.distortion, this.haze, this.e.camera); } this.shown = on; }
  /** The jet's shimmer is subtle next to its glare. */ get heat() { return this.hot; }
}
const _r = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3(), _o = new THREE.Vector3();
