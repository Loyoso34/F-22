import * as THREE from 'three/webgpu';
import { smooth, hyp } from '../core/math';
import { StructureKit } from '../city/material';
import { MAT, MeshBuf } from '../city/mesh';
import { LAYER } from '../render/shadows';
import { cos, float, modelWorldMatrix, normalize, sin, smoothstep, uniform, vec3, vec4 } from '../render/tsl';
import type { N } from '../render/tsl';
import type { FrameUniforms } from '../render/lighting';

const LEN = 3.7,
  HOLD = 0.7;
/** Orange and white windsocks on lit masts. The fabric lifts, turns and flutters with the actual surface wind. */
export class Windsocks {
  private readonly wind = uniform(new THREE.Vector4(1, 0, 0.5, 0));
  private readonly mast;
  private readonly sock;
  private readonly mat: THREE.NodeMaterial;
  constructor(
    private readonly kit: StructureKit,
    F: FrameUniforms,
  ) {
    const m = new MeshBuf(1);
    m.frame(0, 0, 0);
    m.use(MAT.STEEL, 0, 1);
    m.cyl(0, 0, 0.11, 0.07, 0, 6.2, 8);
    m.use(MAT.CONCRETE, 2, 1);
    m.cyl(0, 0, 0.7, 0.7, -0.2, 0.12, 12);
    m.use(MAT.STEEL, 27, 1);
    for (const y of [1.6, 3.2, 4.8]) m.cyl(0, 0, 0.115, 0.115, y, y + 0.8, 8, false);
    m.use(MAT.LAMP, 0, 1, 90);
    m.box(0, 0, 0.5, 0.16, 6.95, 7.02, true, true);
    m.use(MAT.STEEL, 7, 1);
    m.beam([0, 6.2, 0], [0, 6.95, 0], 0.05);
    this.mast = m.done();
    const b = new MeshBuf(1),
      n = 15,
      k = 12,
      ring = (i: number) => {
        const t = i / n,
          r = 0.46 - 0.24 * t;
        return Array.from({ length: k + 1 }, (_, j) => {
          const a = (j / k) * 2 * Math.PI;
          return [t * LEN, Math.cos(a) * r, Math.sin(a) * r, Math.cos(a), Math.sin(a)];
        });
      };
    b.frame(0, 0, 0);
    for (let i = 0; i < n; i++) {
      b.use(MAT.WOOD, Math.floor(i / 3) & 1 ? 0 : 27, 1);
      b.use(MAT.GLOSS, Math.floor(i / 3) & 1 ? 0 : 27, 1);
      const A = ring(i),
        B = ring(i + 1);
      for (const inn of [1, -1]) {
        const f = b.nv;
        for (const q of [A, B])
          for (const p of q)
            b.v(p[0], p[1] * (inn > 0 ? 1 : 0.98), p[2] * (inn > 0 ? 1 : 0.98), 0, p[3] * inn, p[4] * inn, p[0], p[1]);
        for (let j = 0; j < k; j++) {
          const a = f + j,
            c = f + k + 1 + j;
          if (inn > 0) {
            b.tri(a, a + 1, c + 1);
            b.tri(a, c + 1, c);
          } else {
            b.tri(a, c + 1, a + 1);
            b.tri(a, c, c + 1);
          }
        }
      }
    }
    this.sock = b.done();
    const W = this.wind;
    this.mat = kit.mover(
      'windsock',
      (p: N, nn: N) => {
        // held open by a hoop near the mast, then hanging at an angle set by the wind speed
        const th = float(1)
            .sub(W.z)
            .mul(1.42)
            .mul(smoothstep(HOLD, HOLD + 0.9, p.x))
            .toVar(),
          s = p.x.sub(HOLD).max(0).toVar(),
          x0 = p.x.min(HOLD),
          wob = sin(p.x.mul(2.3).sub(F.time.mul(11)))
            .mul(W.z.mul(0.13))
            .mul(s.div(LEN))
            .toVar(),
          c = cos(th),
          q = sin(th);
        const l = vec3(
            x0.add(s.mul(c)).add(p.y.mul(q)),
            p.y.mul(c).sub(s.mul(q)).add(wob),
            p.z.add(
              sin(p.x.mul(1.7).sub(F.time.mul(7.3)))
                .mul(W.z.mul(0.1))
                .mul(s.div(LEN)),
            ),
          ).toVar(),
          ln = vec3(nn.x.mul(c).add(nn.y.mul(q)), nn.y.mul(c).sub(nn.x.mul(q)), nn.z),
          turn = (v: N) => vec3(v.x.mul(W.x).sub(v.z.mul(W.y)), v.y, v.x.mul(W.y).add(v.z.mul(W.x)));
        return {
          p: modelWorldMatrix.mul(vec4(turn(l).add(vec3(0, 6.35, 0)), 1)).xyz,
          n: normalize(turn(ln)),
          keep: float(1),
          pull: float(0),
        };
      },
      () => vec3(1),
    );
  }
  /** wind speed in m/s and the direction it comes from in degrees */
  set(speed: number, from: number) {
    const a = ((from + 180) * Math.PI) / 180,
      w = this.wind.value as THREE.Vector4;
    w.x += (Math.sin(a) - w.x) * 0.02;
    w.y += (-Math.cos(a) - w.y) * 0.02;
    const l = hyp(w.x, w.y) || 1;
    w.x /= l;
    w.y /= l;
    w.z = smooth(0.2, 8, speed);
  }
  make(): THREE.Object3D {
    const g = new THREE.Group(),
      s = new THREE.Mesh(StructureKit.geometry(this.sock), this.mat);
    s.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 6, 0), 5);
    s.layers.set(LAYER.MAIN);
    g.add(this.kit.make(this.mast, 1, 'sock mast', 10), s);
    return g;
  }
}
