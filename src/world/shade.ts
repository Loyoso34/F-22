import * as THREE from 'three/webgpu';
import type { V3 } from '../core/math';
import { dataTexture } from '../render/gpu';
import { abs, float, fn, max, min, mix, saturate, smoothstep, step, texture, uniform, vec2 } from '../render/tsl';
import type { WorkerPool } from './pool';
import { hyp, hyp3 } from '../core/math';

const N = 512,
  SIZES: [number, number] = [24000, 260000];
/**
 * Long-range terrain shadows: a map of the height below which mountains hide the sun, swept along the light
 * direction by a worker. Ground, buildings, aircraft and clouds all look it up.
 */
export class TerrainShade {
  private readonly data = new Uint16Array(N * N * 2);
  private readonly tex: THREE.DataTexture;
  private readonly center = uniform(new THREE.Vector2());
  private readonly soft = uniform(4);
  private readonly on = uniform(0);
  private abs: [number, number] = [0, 0];
  private busy = false;
  private last = { x: 1e12, z: 1e12, dx: 9, dy: 9, dz: 9 };
  constructor(private readonly pool: WorkerPool) {
    this.tex = dataTexture(this.data, N, N * 2, THREE.RedFormat, THREE.HalfFloatType);
  }
  /** 1 lit .. 0 in the shadow of terrain. */
  readonly visibility = fn(([p]) => {
    const d = p.xz.sub(this.center),
      a = d.div(SIZES[0]),
      b = d.div(SIZES[1]),
      m = max(abs(a.x), abs(a.y)),
      q = max(abs(b.x), abs(b.y));
    const at = (u: any, lv: number) =>
      texture(
        this.tex,
        vec2(
          u.x.add(0.5),
          min(max(u.y.add(0.5), 0.5 / N), 1 - 0.5 / N)
            .add(lv)
            .mul(0.5),
        ),
      ).level(0).r;
    const near = smoothstep(at(a, 0).sub(this.soft), at(a, 0).add(this.soft), p.y),
      far = smoothstep(at(b, 1).sub(this.soft.mul(5)), at(b, 1).add(this.soft.mul(5)), p.y);
    const v = mix(near, far, smoothstep(0.42, 0.48, m));
    return mix(float(1), saturate(mix(v, float(1), step(0.49, q))), this.on);
  });
  private cpu: Float32Array | null = null;
  /** Same test on the CPU for a single point in absolute coordinates. */
  lit(p: V3): number {
    const d = this.cpu;
    if (!d || !this.on.value) return 1;
    for (const lv of [0, 1]) {
      const S = SIZES[lv],
        u = (p[0] - this.abs[0]) / S + 0.5,
        v = (p[2] - this.abs[1]) / S + 0.5;
      if (Math.max(Math.abs(u - 0.5), Math.abs(v - 0.5)) > 0.46) continue;
      const h = d[lv * N * N + Math.min(N - 1, Math.floor(v * N)) * N + Math.min(N - 1, Math.floor(u * N))],
        w = (this.soft.value as number) * (lv ? 5 : 1),
        t = Math.min(1, Math.max(0, (p[1] - h + w) / (2 * w)));
      return t * t * (3 - 2 * t);
    }
    return 1;
  }
  setOrigin(o: V3) {
    this.center.value.set(this.abs[0] - o[0], this.abs[1] - o[2]);
  }
  private outdated(cam: V3, dir: THREE.Vector3) {
    const l = this.last;
    return (
      dir.y <= 0.55 &&
      dir.y >= 0.002 &&
      (hyp(cam[0] - l.x, cam[2] - l.z) >= 3500 || hyp3(dir.x - l.dx, dir.y - l.dy, dir.z - l.dz) >= 0.0045)
    );
  }
  /** The shadows of this place and this sun are not there yet. */
  pending(cam: V3, dir: THREE.Vector3) {
    return this.busy || this.outdated(cam, dir);
  }
  update(cam: V3, dir: THREE.Vector3, origin: V3) {
    if (dir.y > 0.55) {
      this.on.value = 0;
      this.last.x = 1e12;
    }
    if (this.busy || !this.outdated(cam, dir)) return;
    this.busy = true;
    const c = SIZES[1] / N,
      cx = Math.round(cam[0] / c) * c,
      cz = Math.round(cam[2] / c) * c,
      hl = hyp(dir.x, dir.z) || 1e-6;
    this.last = { x: cam[0], z: cam[2], dx: dir.x, dy: dir.y, dz: dir.z };
    this.pool.run<{ data: Float32Array }>(
      { kind: 'shade', cx, cz, dx: dir.x / hl, dz: dir.z / hl, tan: dir.y / hl, sizes: SIZES } as never,
      () => 5e5,
      (r) => {
        for (let i = 0; i < r.data.length; i++)
          this.data[i] = THREE.DataUtils.toHalfFloat(Math.max(-2000, Math.min(9000, r.data[i])));
        this.cpu = r.data;
        this.tex.needsUpdate = true;
        this.abs = [cx, cz];
        this.setOrigin(origin);
        this.soft.value = 2 + 30 * (dir.y / hl);
        this.on.value = 1;
        this.busy = false;
      },
      () => {
        this.busy = false;
      },
    );
  }
}
