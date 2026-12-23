/**
 * Occlusion by terrain. A worker sweeps sight lines around the camera and records how high the land stands along each
 * of them. Terrain patches, city cells and woods that lie wholly below that skyline are left out of the draw lists.
 * Loading is not affected, so everything is in place when it comes into view.
 */
import type { V3 } from '../core/math';
import type { WorkerPool } from './pool';
import type { WorldShape } from './shape';
import { hyp, hyp3 } from '../core/math';

const RAYS = 160,
  RINGS = 48,
  FIRST = 700,
  STEP = 1.1,
  TURN = (2 * Math.PI) / RAYS,
  CURVE = 2 * 6.371e6;
/** How far the eye may be from the point a sweep was made for: sideways, and upwards. */
const SLACK = 130,
  LIFT = 80;

/**
 * For every direction and distance, the tangent of the elevation below which everything farther away is hidden, valid for
 * any eye within the slack. Always errs on the low side: ridges count as a little lower than they are, by a share that
 * grows with distance because the rays spread, and as low as their lowest part within reach of a sideways step.
 */
export function skyline(S: Pick<WorldShape, 'at'>, x: number, y: number, z: number): Float32Array {
  const T = new Float32Array(RAYS * RINGS),
    row = new Float32Array(RAYS);
  for (let k = 0, r = FIRST; k < RINGS; k++, r *= STEP) {
    for (let a = 0; a < RAYS; a++) {
      const e =
        S.at(x + Math.cos(a * TURN) * r, z + Math.sin(a * TURN) * r) - (r * r) / CURVE - y - LIFT - 15 - r * 0.009;
      row[a] = e > 0 ? e / (r + SLACK) : e / (r - SLACK);
    }
    const w = Math.ceil(SLACK / r / TURN);
    for (let a = 0; a < RAYS; a++) {
      let m = 1e9;
      for (let b = -w; b <= w; b++) m = Math.min(m, row[(a + b + RAYS) % RAYS]);
      T[k * RAYS + a] = k ? Math.max(T[(k - 1) * RAYS + a], m) : m;
    }
  }
  return T;
}

export class Horizon {
  private table: Float32Array | null = null;
  private readonly from: V3 = [0, 0, 0];
  private readonly eye: V3 = [0, 0, 0];
  private readonly last: V3 = [1e12, 0, 0];
  private busy = false;
  private usable = false;
  /** objects left out since the last sweep began, for the diagnostics overlay */
  hidden = 0;
  private yield = 1;
  enabled = true;
  constructor(private readonly pool: WorkerPool | null) {}
  /** Use a finished sweep directly. */
  adopt(t: Float32Array, from: V3) {
    this.table = t;
    for (let i = 0; i < 3; i++) this.from[i] = from[i];
  }
  look(eye: V3) {
    const f = this.from;
    for (let i = 0; i < 3; i++) this.eye[i] = eye[i];
    this.usable =
      this.enabled && this.table !== null && hyp(eye[0] - f[0], eye[2] - f[2]) < SLACK && eye[1] - f[1] < LIFT;
  }
  /** Keep the sweep up to date. `lead` is the distance flown while one is being made. */
  update(eye: V3, lead: V3) {
    // sweep again well before the slack is used up; rarely where nothing was hidden last time
    const l = this.last,
      moved = hyp3(eye[0] - l[0], eye[1] - l[1], eye[2] - l[2]);
    if (!this.pool || !this.enabled || this.busy || eye[1] > 4200 || moved < (this.yield ? 45 : 400)) return;
    this.busy = true;
    for (let i = 0; i < 3; i++) l[i] = eye[i];
    const p: V3 = [eye[0] + lead[0], eye[1] + lead[1], eye[2] + lead[2]];
    this.pool.run<{ t: Float32Array }>(
      { kind: 'skyline', x: p[0], y: p[1], z: p[2] } as never,
      () => 4e5,
      (r) => {
        this.busy = false;
        this.adopt(r.t, p);
        this.yield = this.hidden;
        this.hidden = 0;
      },
      () => {
        this.busy = false;
      },
    );
  }
  /** Is a square column, up to height `top` above the sea, out of sight behind terrain? */
  hides(x0: number, z0: number, s: number, top: number): boolean {
    if (!this.usable) return false;
    const c = this.eye,
      dx = Math.max(x0 - c[0], 0, c[0] - x0 - s),
      dz = Math.max(z0 - c[2], 0, c[2] - z0 - s),
      d = hyp(dx, dz);
    if (d < FIRST + SLACK) return false;
    const mx = x0 + s / 2 - c[0],
      mz = z0 + s / 2 - c[2],
      D = hyp(mx, mz),
      half = s * 0.7072,
      e = top - (d * d) / CURVE - c[1],
      t = e > 0 ? e / d : e / (D + half);
    const k = Math.min(RINGS - 1, Math.floor(Math.log((d - SLACK) / FIRST) / Math.log(STEP))),
      mid = Math.atan2(mz, mx),
      w = Math.asin(Math.min(1, half / D)),
      T = this.table!;
    for (let a = Math.floor((mid - w) / TURN), b = Math.ceil((mid + w) / TURN); a <= b; a++)
      if (T[k * RAYS + (((a % RAYS) + RAYS) % RAYS)] <= t) return false;
    this.hidden++;
    return true;
  }
}
