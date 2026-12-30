import { clamp } from '../core/math';

/** What the renderer may trade for speed. Aircraft, cockpit, physics and nearby terrain are never on this list. */
export interface Quality {
  /** internal resolution relative to the screen */
  scale: number;
  /** cloud ray steps, 0..1 */
  clouds: number;
  /** the wide shadow maps and the water mirror are redrawn every n-th frame */
  every: number;
  /** view distances of buildings, traffic and boats */
  city: number;
  /** and of trees */
  trees: number;
}
const L = (scale: number, clouds: number, every: number, city: number, trees: number): Quality => ({
  scale,
  clouds,
  every,
  city,
  trees,
});
export const LEVELS: Quality[] = [
  L(0.4, 0.45, 4, 0.7, 0.55),
  L(0.46, 0.55, 3, 0.8, 0.7),
  L(0.52, 0.7, 3, 0.9, 0.85),
  L(0.58, 0.85, 2, 1, 1),
  L(0.64, 1, 2, 1, 1),
  L(0.7, 1, 2, 1, 1),
  L(0.77, 1, 1, 1.1, 1.15),
];
const RANGE = { auto: [0, 6, 3], high: [4, 6, 5], balanced: [1, 5, 3], performance: [0, 2, 1] } as const;

const FAST = 1000 / 60,
  SLOW = 1000 / 30;

/**
 * Watches real frame times and moves between quality levels. It steps down quickly when frames are missed and
 * back up slowly, only when the GPU has shown clear headroom, so quality does not oscillate.
 *
 * Phones in low-power mode show 30 pictures a second however little there is to do. Then, and where even the lowest level
 * needs two refreshes, 1/30 s becomes the target and the picture gets its quality back.
 */
export class Governor {
  level = 3;
  private lo = 0;
  private hi = 6;
  private start = 3;
  private bad = 0;
  private good = 0;
  /** pictures that came a refresh late, those of the last seconds counting most */
  private late = 0;
  private hold = 2;
  private failed = new Array<number>(LEVELS.length).fill(0);
  private t = 0;
  onChange?: (q: Quality, level: number) => void;
  /** smoothed time the graphics processor is busy with a picture in ms, NaN when the browser cannot tell */
  gpu = NaN;
  /** time per picture that is aimed at, ms */
  target = FAST;
  /** share of recent frames that took two refreshes, and that took one */
  private twice = 0;
  private once = 0;
  get q() {
    return LEVELS[this.level];
  }
  mode(m: keyof typeof RANGE) {
    const [a, b, s] = RANGE[m];
    this.lo = a;
    this.hi = b;
    this.start = s;
    this.failed.fill(0);
    this.to(clamp(m === 'auto' ? s : clamp(this.level, a, b), a, b));
  }
  private to(n: number) {
    n = clamp(n, this.lo, this.hi);
    this.bad = this.good = this.late = 0;
    this.hold = 1.5;
    if (n === this.level) {
      this.onChange?.(this.q, n);
      return;
    }
    this.level = n;
    this.onChange?.(this.q, n);
  }
  gpuSample(ms: number) {
    this.gpu = Number.isNaN(this.gpu) ? ms : this.gpu + (ms - this.gpu) * 0.02;
  }
  private aim(ms: number) {
    this.target = ms;
    this.twice = this.once = 0;
    this.failed.fill(0);
    this.bad = this.good = 0;
    if (ms === SLOW && this.level < this.start) this.to(this.start);
  }
  /** `ms` is the time between displayed frames, `cpu` the part of it spent in scripts. */
  frame(ms: number, cpu = 0) {
    this.t += ms / 1000;
    if (ms > 250) return;
    const { target } = this,
      idle = this.gpu < 13 && cpu < 10; // neither processor needs a second refresh
    this.twice += ((Math.abs(ms - SLOW) < 2.5 ? 1 : 0) - this.twice) * 0.02;
    this.once += ((ms < 20 ? 1 : 0) - this.once) * 0.04;
    if (target === FAST ? this.twice > 0.9 && (idle || this.level === this.lo) : this.once > 0.85) {
      this.aim(target === FAST ? SLOW : FAST);
      return;
    }
    if (this.hold > 0) {
      this.hold -= ms / 1000;
      return;
    }
    // a level that is only just too much misses a refresh now and then, which is seen as a jerk each time
    this.late *= Math.exp(-ms / 6000);
    if (ms > target * 1.5 && !idle) this.late++;
    if (ms > target * 1.17) {
      if (!idle) this.bad += ms > target * 1.8 ? 2 : 1;
      this.good = 0;
    } else {
      this.bad = Math.max(0, this.bad - 0.12);
      this.good += ms / 1000;
    }
    if ((this.bad > 9 || this.late > 4.5) && this.level > this.lo) {
      this.failed[this.level] = this.t;
      this.to(this.level - 1);
      return;
    }
    // a level that failed recently is not retried for two minutes: keeps the picture steady and the phone cool
    const room = Number.isNaN(this.gpu) ? 14 : this.gpu < target * 0.63 ? 5 : 1e9;
    if (
      this.good > room &&
      this.level < this.hi &&
      (this.failed[this.level + 1] === 0 || this.t - this.failed[this.level + 1] > 120)
    )
      this.to(this.level + 1);
  }
}

/** Frame-time statistics over a sliding window. */
export class FrameStats {
  private readonly ring = new Float32Array(600);
  private n = 0;
  private i = 0;
  cpu = 0;
  add(ms: number, cpu: number) {
    this.ring[this.i] = ms;
    this.i = (this.i + 1) % 600;
    this.n = Math.min(600, this.n + 1);
    this.cpu += (cpu - this.cpu) * 0.05;
  }
  reset() {
    this.n = this.i = 0;
  }
  read() {
    const a = Array.from(this.ring.subarray(0, this.n)).sort((x, y) => x - y),
      n = a.length;
    if (!n) return { fps: 0, avg: 0, p99: 0, low1: 0, worst: 0, missed: 0 };
    const avg = a.reduce((x, y) => x + y, 0) / n,
      k = Math.max(1, Math.round(n * 0.01)),
      w = a.slice(-k).reduce((x, y) => x + y, 0) / k;
    return {
      fps: 1000 / avg,
      avg,
      p99: a[Math.min(n - 1, Math.floor(n * 0.99))],
      low1: 1000 / w,
      worst: a[n - 1],
      missed: a.filter((x) => x > 25).length / n,
    };
  }
}
