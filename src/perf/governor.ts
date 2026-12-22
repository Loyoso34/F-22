import { clamp } from '../core/math';

/** What the renderer may trade for speed. Aircraft, cockpit, physics and nearby terrain are never on this list. */
export interface Quality { /** internal resolution relative to the screen */ scale: number; /** cloud ray steps, 0..1 */ clouds: number; /** the wide shadow maps and the water mirror are redrawn every n-th frame */ every: number; /** view distances of buildings, traffic and boats */ city: number; /** and of trees */ trees: number; }
const L = (scale: number, clouds: number, every: number, city: number, trees: number): Quality => ({ scale, clouds, every, city, trees });
export const LEVELS: Quality[] = [L(0.40, 0.45, 4, 0.70, 0.55), L(0.46, 0.55, 3, 0.80, 0.7), L(0.52, 0.7, 3, 0.9, 0.85), L(0.58, 0.85, 2, 1, 1), L(0.64, 1, 2, 1, 1), L(0.70, 1, 2, 1, 1), L(0.77, 1, 1, 1.1, 1.15)];
const RANGE = { auto: [0, 6, 3], high: [4, 6, 5], balanced: [1, 5, 3], performance: [0, 2, 1] } as const;

/**
 * Watches real frame times and moves between quality levels. It steps down quickly when frames are missed and
 * back up slowly, only when the GPU has shown clear headroom, so quality does not oscillate.
 */
export class Governor {
  level = 3; private lo = 0; private hi = 6; private bad = 0; private good = 0; private hold = 2; private failed = new Array<number>(LEVELS.length).fill(0); private t = 0; onChange?: (q: Quality, level: number) => void;
  /** smoothed GPU completion time in ms, NaN when the browser cannot tell */
  gpu = NaN;
  get q() { return LEVELS[this.level]; }
  mode(m: keyof typeof RANGE) { const [a, b, s] = RANGE[m]; this.lo = a; this.hi = b; this.failed.fill(0); this.to(clamp(m === 'auto' ? s : clamp(this.level, a, b), a, b)); }
  private to(n: number) { n = clamp(n, this.lo, this.hi); this.bad = this.good = 0; this.hold = 1.5; if (n === this.level) { this.onChange?.(this.q, n); return; } this.level = n; this.onChange?.(this.q, n); }
  gpuSample(ms: number) { this.gpu = Number.isNaN(this.gpu) ? ms : this.gpu + (ms - this.gpu) * 0.08; }
  /** `ms` is the time between displayed frames. */
  frame(ms: number) {
    this.t += ms / 1000; if (this.hold > 0) { this.hold -= ms / 1000; return; } if (ms > 250) return;
    if (ms > 19.5) { this.bad += ms > 30 ? 2 : 1; this.good = 0; } else { this.bad = Math.max(0, this.bad - 0.12); this.good += ms / 1000; }
    if (this.bad > 9 && this.level > this.lo) { this.failed[this.level] = this.t; this.to(this.level - 1); return; }
    // a level that failed recently is not retried for two minutes: keeps the picture steady and the phone cool
    const room = Number.isNaN(this.gpu) ? 14 : this.gpu < 10.5 ? 5 : 1e9; if (this.good > room && this.level < this.hi && (this.failed[this.level + 1] === 0 || this.t - this.failed[this.level + 1] > 120)) this.to(this.level + 1);
  }
}

/** Frame-time statistics over a sliding window. */
export class FrameStats {
  private readonly ring = new Float32Array(600); private n = 0; private i = 0; cpu = 0;
  add(ms: number, cpu: number) { this.ring[this.i] = ms; this.i = (this.i + 1) % 600; this.n = Math.min(600, this.n + 1); this.cpu += (cpu - this.cpu) * 0.05; }
  reset() { this.n = this.i = 0; }
  read() { const a = Array.from(this.ring.subarray(0, this.n)).sort((x, y) => x - y), n = a.length; if (!n) return { fps: 0, avg: 0, p99: 0, low1: 0, worst: 0, missed: 0 }; const avg = a.reduce((x, y) => x + y, 0) / n, k = Math.max(1, Math.round(n * 0.01)), w = a.slice(-k).reduce((x, y) => x + y, 0) / k; return { fps: 1000 / avg, avg, p99: a[Math.min(n - 1, Math.floor(n * 0.99))], low1: 1000 / w, worst: a[n - 1], missed: a.filter((x) => x > 25).length / n }; }
}
