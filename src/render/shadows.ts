import * as THREE from 'three/webgpu';
import { abs, clamp, cos, dot, float, fn, fract, max, min, mix, saturate, screenCoordinate, sin, smoothstep, step, texture, uniform, vec2, vec3 } from './tsl';
import type { N } from './tsl';

/** Object layers: what the main camera draws and which shadow maps an object is drawn into. */
export const LAYER = { MAIN: 0, SHADOW_AIR: 1, SHADOW_NEAR: 2, SHADOW_MID: 3, SHADOW_FAR: 4 } as const;

/** One orthographic shadow map around a moving centre. */
class ShadowMap {
  readonly depth: THREE.DepthTexture; readonly rt: THREE.RenderTarget;
  readonly cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  readonly center = uniform(new THREE.Vector3());
  readonly right = uniform(new THREE.Vector3(1, 0, 0)); readonly up = uniform(new THREE.Vector3(0, 1, 0)); readonly to = uniform(new THREE.Vector3(0, 0, 1));
  readonly radius = uniform(1); readonly range = uniform(1);
  valid = uniform(0);
  constructor(readonly size: number, layer: number, readonly reversed: boolean, name: string) {
    this.depth = new THREE.DepthTexture(size, size, THREE.FloatType);
    this.depth.compareFunction = reversed ? THREE.GreaterEqualCompare : THREE.LessEqualCompare;
    this.depth.minFilter = this.depth.magFilter = THREE.LinearFilter; this.depth.name = name;
    this.rt = new THREE.RenderTarget(size, size, { depthTexture: this.depth, depthBuffer: true, generateMipmaps: false, format: THREE.RedFormat, type: THREE.UnsignedByteType, colorSpace: THREE.NoColorSpace });
    this.rt.texture.name = name + 'c';
    this.cam.layers.set(layer); this.cam.matrixAutoUpdate = false;
  }
  /** Fit to a sphere; the centre is snapped to texels so static shadows do not crawl. */
  fit(c: THREE.Vector3, r: number, range: number, dir: THREE.Vector3, snap: boolean) {
    const R = this.right.value.set(dir.z, 0, -dir.x); if (R.lengthSq() < 1e-6) R.set(1, 0, 0); R.normalize();
    const U = this.up.value.crossVectors(dir, R).normalize(); this.to.value.copy(dir);
    const p = this.center.value.copy(c);
    if (snap) { const t = (2 * r) / this.size, x = p.dot(R), y = p.dot(U); p.addScaledVector(R, Math.round(x / t) * t - x).addScaledVector(U, Math.round(y / t) * t - y); }
    this.radius.value = r; this.range.value = range;
    const cam = this.cam; cam.left = -r; cam.right = r; cam.top = r; cam.bottom = -r; cam.near = 0; cam.far = 2 * range; cam.updateProjectionMatrix();
    const m = cam.matrix, q = _v.copy(p).addScaledVector(dir, range);
    m.makeBasis(R, U, dir); m.setPosition(q); cam.matrixWorld.copy(m); cam.matrixWorldInverse.copy(m).invert(); cam.matrixWorldNeedsUpdate = false;
  }
  /** Light-space coordinates: xy in texture space, z as stored depth. */
  coords(p: N, bias: N): N {
    const d = p.sub(this.center), r = this.radius;
    const z = dot(d, this.to).add(bias).div(this.range.mul(2)).add(0.5);
    return vec3(dot(d, this.right).div(r).mul(0.5).add(0.5), dot(d, this.up).div(r).mul(-0.5).add(0.5), this.reversed ? z : z.oneMinus());
  }
}
const _v = new THREE.Vector3();

/** Aircraft map plus three world cascades. */
export class Shadows {
  readonly air: ShadowMap; readonly cascades: ShadowMap[];
  private readonly radii = [55, 330, 2400]; private frame = 0;
  readonly strength = uniform(1);
  constructor(reversed: boolean, q: { air: number; world: number }) {
    this.air = new ShadowMap(q.air, LAYER.SHADOW_AIR, reversed, 'shAir');
    this.cascades = [new ShadowMap(q.world, LAYER.SHADOW_NEAR, reversed, 'sh0'), new ShadowMap(q.world, LAYER.SHADOW_MID, reversed, 'sh1'), new ShadowMap(q.world, LAYER.SHADOW_FAR, reversed, 'sh2')];
  }
  private taps(m: ShadowMap, c: N, radius: N, n: number): N {
    // interleaved gradient noise rotates a golden-angle disc; hardware comparison smooths each tap
    const ign = fract(float(52.9829189).mul(fract(dot(screenCoordinate.xy, vec2(0.06711056, 0.00583715))))).mul(6.2831853).toVar();
    let s: N = float(0);
    for (let i = 0; i < n; i++) {
      const a = ign.add(i * 2.399963), r = Math.sqrt((i + 0.5) / n);
      s = s.add(texture(m.depth, c.xy.add(vec2(cos(a), sin(a)).mul(radius.mul(r)))).compare(c.z));
    }
    return s.div(n);
  }
  /** Aircraft shadow on itself. `n` is the geometric normal in world orientation. */
  readonly onAircraft = fn(([p, n]) => {
    const nl = dot(n, this.air.to), slope = saturate(nl.oneMinus());
    const c = this.air.coords(p.add(n.mul(slope.mul(0.022).add(0.006))), float(0.004)).toVar();
    return mix(float(1), this.taps(this.air, c, float(0.0011), 8), this.strength);
  });
  /** Aircraft shadow on the world below, with a penumbra that widens with distance. */
  readonly fromAircraft = fn(([p]) => {
    const d = p.sub(this.air.center), along = dot(d, this.air.to).negate().toVar();
    const lat = max(abs(dot(d, this.air.right)), abs(dot(d, this.air.up))).div(this.air.radius);
    const c0 = this.air.coords(p, float(0)), z = this.air.reversed ? max(c0.z, 0.0005) : min(c0.z, 0.9995);
    const pen = clamp(max(along, 0).mul(0.0047).div(this.air.radius.mul(2)), 0.0010, 0.03);
    const s = this.taps(this.air, vec3(c0.xy, z), pen, 8);
    const inside = step(lat, 0.985).mul(step(-14, along)).mul(this.air.valid).mul(this.strength).mul(smoothstep(2600, 900, along));
    return mix(float(1), s, inside);
  });
  /** World shadows (buildings, trees, structures) at a point. */
  readonly world = fn(([p, n]) => {
    const [a, b, c] = this.cascades;
    const e = (m: ShadowMap) => { const d = p.sub(m.center); return max(abs(dot(d, m.right)), abs(dot(d, m.up))).div(m.radius); };
    const ea = e(a).toVar(), eb = e(b).toVar(), ec = e(c).toVar();
    const off = (k: number) => p.add(n.mul(k));
    const sa = this.taps(a, a.coords(off(0.05), float(0.03)), float(1.6 / a.size), 6), sb = this.taps(b, b.coords(off(0.3), float(0.2)), float(1.4 / b.size), 5), sc = this.taps(c, c.coords(off(2.0), float(1.5)), float(1.3 / c.size), 4);
    const far = mix(sc, float(1), smoothstep(0.86, 0.98, ec));
    const mid = mix(sb, far, smoothstep(0.86, 0.98, eb));
    const near = mix(sa, mid, smoothstep(0.86, 0.98, ea));
    return mix(float(1), near, a.valid.mul(this.strength));
  });

  update(r: THREE.WebGPURenderer, scene: THREE.Scene, o: { light: THREE.Vector3; cam: THREE.Vector3; fwd: THREE.Vector3; aircraft: THREE.Vector3 | null; world: boolean; force?: boolean }) {
    const f = this.frame++;
    if (o.light.y < -0.02) { this.air.valid.value = 0; for (const c of this.cascades) c.valid.value = 0; return; }
    if (o.aircraft) { this.air.fit(o.aircraft, 11.2, 13, o.light, false); this.draw(r, scene, this.air); this.air.valid.value = 1; } else this.air.valid.value = 0;
    if (!o.world) { for (const c of this.cascades) c.valid.value = 0; return; }
    this.cascades.forEach((c, i) => {
      const every = [1, 2, 4][i];
      if (!o.force && f % every !== (i === 0 ? 0 : i - 1) % every) return;
      const R = this.radii[i], ctr = _c.copy(o.cam).addScaledVector(_h.set(o.fwd.x, 0, o.fwd.z).normalize(), R * 0.62);
      ctr.y = Math.min(o.cam.y, [60, 260, 500][i]);
      c.fit(ctr, R, Math.max(R * 1.7, 700), o.light, true); this.draw(r, scene, c); c.valid.value = 1;
    });
  }
  private draw(r: THREE.WebGPURenderer, scene: THREE.Scene, m: ShadowMap) {
    r.setRenderTarget(m.rt); r.clear(true, true, false); r.render(scene, m.cam);
  }
  dispose() { for (const m of [this.air, ...this.cascades]) { m.rt.dispose(); m.depth.dispose(); } }
}
const _c = new THREE.Vector3(), _h = new THREE.Vector3();
