/** Every tree species photographed from 16 directions at start-up, for drawing distant trees as single cards. */
import * as THREE from 'three/webgpu';
import {
  Discard,
  Fn,
  If,
  attribute,
  cos,
  float,
  floor,
  max,
  mix,
  mod,
  normalize,
  sin,
  sqrt,
  step,
  texture,
  uv,
  varyingProperty,
  vec2,
  vec3,
  vec4,
  instanceIndex,
} from '../render/tsl';
import type { N } from '../render/tsl';
import { Pass, dataTexture, draw, makeTarget, rawMaterial } from '../render/gpu';
import { LEAF_N } from './leaves';
import { SIZE, SPECIES, makeSpecies } from './species';
import type { TreeGeo } from './species';
import { depthMode } from '../render/space';

const V = 96,
  W = V * 16,
  H = V * 8; // species in 4 x 2 blocks of 4 x 4 views
/** Elevations of the view rows in radians. */
export const ELEV = [0.02, 0.42, 0.85, 1.35];

export class TreeAtlas {
  readonly leaves: THREE.DataTexture;
  readonly geo: THREE.BufferGeometry[][];
  readonly color = makeTarget(W, H, { mip: true, type: THREE.UnsignedByteType, name: 'treeColor' });
  readonly shape = makeTarget(W, H, { mip: true, type: THREE.UnsignedByteType, name: 'treeShape' });
  constructor(leaves: Uint8Array) {
    this.leaves = dataTexture(leaves, LEAF_N, LEAF_N, THREE.RGBAFormat, THREE.UnsignedByteType, {
      once: true,
      mip: true,
      aniso: 4,
    });
    this.geo = [0, 1].map((l) => makeSpecies(l).map(geometry));
    this.color.texture.anisotropy = this.shape.texture.anisotropy = 2;
  }
  /** Draw all views once. Each instance of a tree is one view, placed in its cell of the atlas by the vertex shader. */
  render(r: THREE.WebGPURenderer) {
    const big = [0, 1].map((k) =>
        makeTarget(W * 2, H * 2, { mip: true, type: THREE.UnsignedByteType, depth: true, name: 'treeBig' + k }),
      ),
      scene = new THREE.Scene(),
      cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1),
      made: { dispose(): void }[] = [];
    const material = (mode: number, s: number) => {
      const vN = varyingProperty('vec3', 'aN'),
        vU = varyingProperty('vec2', 'aU'),
        vC = varyingProperty('vec4', 'aC'),
        [h, rad] = SIZE[s];
      const vertex = Fn(() => {
        const i = float(instanceIndex),
          az = mod(i, 4).mul(Math.PI / 2),
          row = floor(i.div(4).add(0.01)),
          el = row
            .lessThan(0.5)
            .select(ELEV[0], row.lessThan(1.5).select(ELEV[1], row.lessThan(2.5).select(ELEV[2], ELEV[3])));
        const D = vec3(sin(az).mul(cos(el)), sin(el), cos(az).mul(cos(el))),
          R = vec3(cos(az), 0, sin(az).negate()),
          U = vec3(sin(az).mul(sin(el)).negate(), cos(el), cos(az).mul(sin(el)).negate()),
          p = attribute('position', 'vec3')
            .sub(vec3(0, h / 2, 0))
            .div(rad),
          n = attribute('normal', 'vec3');
        vN.assign(vec3(n.dot(R), n.dot(U), n.dot(D)));
        vU.assign(attribute('uv', 'vec2'));
        vC.assign(attribute('color', 'vec4'));
        const cx = (s % 4) * 4,
          cy = Math.floor(s / 4) * 4,
          q = vec2(p.dot(R), p.dot(U)).mul(0.98),
          X = q.x.mul(0.5).add(0.5).add(mod(i, 4)).add(cx).div(16),
          Y = q.y.mul(-0.5).add(0.5).add(row).add(cy).div(8),
          z = p.dot(D).mul(0.45).add(0.5);
        return vec4(X.mul(2).sub(1), Y.mul(-2).add(1), depthMode.reversed ? z : z.oneMinus(), 1);
      })();
      const fragment = Fn(() => {
        const wood = step(1.5, vU.x).toVar(),
          t = texture(this.leaves, vU).level(0),
          a = mix(t.a, float(1), wood);
        If(a.lessThan(0.45), () => {
          Discard();
        });
        const c = leafColour(vC.rgb, t, wood);
        if (mode === 0) return vec4(sqrt(c.mul(2)), 1);
        const n = normalize(vN).toVar();
        return vec4(n.xy.mul(0.5).add(0.5), vC.a, 1);
      })();
      return rawMaterial('treeView' + mode + s, vertex, fragment, { side: THREE.DoubleSide });
    };
    for (const mode of [0, 1]) {
      const T = big[mode];
      for (let s = 0; s < SPECIES; s++) {
        const g = new THREE.InstancedBufferGeometry();
        for (const k of ['position', 'normal', 'uv', 'color']) g.setAttribute(k, this.geo[0][s].getAttribute(k));
        g.setIndex(this.geo[0][s].getIndex());
        g.instanceCount = 16;
        const m = material(mode, s),
          o = new THREE.Mesh(g, m);
        o.frustumCulled = false;
        scene.add(o);
        made.push(m);
      }
      r.setClearColor(0x000000, 0);
      draw(r, T, scene, cam);
      scene.clear();
      // averaging down; empty texels take the colour of their surroundings so filtered edges do not darken
      const p = new Pass(
        Fn(() => {
          const q = uv(),
            t = (l: number) => texture(T.texture, q).level(l),
            a = t(1).toVar(),
            b = t(3),
            c = t(5),
            f = a.a.toVar();
          let v: N = a.rgb.div(max(a.a, 0.01));
          v = mix(b.rgb.div(max(b.a, 0.01)), v, step(0.02, a.a));
          v = mix(c.rgb.div(max(c.a, 0.01)), v, step(0.02, max(a.a, b.a)));
          return vec4(v, mode ? 1 : f);
        })(),
        'treeDown' + mode,
      );
      p.render(r, mode ? this.shape : this.color);
      made.push(p.material);
    }
    r.setRenderTarget(null);
    for (const m of made) m.dispose();
    for (const b of big) b.dispose();
  }
  dispose() {
    this.leaves.dispose();
    this.color.dispose();
    this.shape.dispose();
    for (const l of this.geo) for (const g of l) g.dispose();
  }
}
/** Leaf texture tint: r shade, g warmth. */
export const leafColour = (base: N, t: N, wood: N): N =>
  mix(base.mul(t.r.mul(1.5).add(0.12)).mul(mix(vec3(0.9, 1.02, 0.95), vec3(1.22, 1.0, 0.72), t.g)), base, wood);
function geometry(t: TreeGeo): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(t.pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(t.nrm, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(t.uv, 2));
  g.setAttribute('color', new THREE.BufferAttribute(t.col, 4));
  g.setIndex(new THREE.BufferAttribute(t.idx, 1));
  return g;
}
