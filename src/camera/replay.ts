import { SNAP_N, blend, newSnapshot } from '../sim/snapshot';
import type { Snapshot } from '../sim/snapshot';

const HZ = 30,
  SECONDS = 300,
  N = HZ * SECONDS;
export interface TimedEvent<T> {
  t: number;
  e: T;
}
/** Flight recorder: a ring of snapshots plus events, played back through the same presentation code as live flight. */
export class Replay<E> {
  private readonly d = new Float32Array(N * SNAP_N);
  private readonly hi = new Float64Array(N * 4); // position and time keep full precision
  private head = 0;
  count = 0;
  private acc = 0;
  readonly events: TimedEvent<E>[] = [];
  private readonly a = newSnapshot();
  private readonly b = newSnapshot();
  playing = false;
  paused = false;
  rate = 1;
  t = 0;
  private clock = 0;
  private last = 0;
  get start() {
    return this.count ? this.hi[this.idx(0) * 4 + 3] : 0;
  }
  get end() {
    return this.count ? this.hi[this.idx(this.count - 1) * 4 + 3] : 0;
  }
  get length() {
    return this.end - this.start;
  }
  private idx(i: number) {
    return (this.head - this.count + i + N * 2) % N;
  }
  clear() {
    this.head = this.count = 0;
    this.acc = 0;
    this.clock = 0;
    this.events.length = 0;
    this.playing = false;
  }
  record(v: Snapshot, dt: number) {
    this.clock += dt;
    this.acc += dt;
    if (this.acc < 1 / HZ && this.count) return;
    this.acc = this.count ? this.acc - 1 / HZ : 0;
    if (this.acc > 0.2) this.acc = 0;
    const i = this.head,
      o = i * SNAP_N;
    for (let k = 0; k < SNAP_N; k++) this.d[o + k] = v[k];
    this.hi[i * 4] = v[0];
    this.hi[i * 4 + 1] = v[1];
    this.hi[i * 4 + 2] = v[2];
    this.hi[i * 4 + 3] = this.clock;
    this.head = (i + 1) % N;
    this.count = Math.min(N, this.count + 1);
    while (this.events.length && this.events[0].t < this.start) this.events.shift();
  }
  event(e: E) {
    this.events.push({ t: this.clock, e });
  }
  private load(i: number, o: Snapshot) {
    const k = this.idx(i);
    for (let c = 0; c < SNAP_N; c++) o[c] = this.d[k * SNAP_N + c];
    for (let c = 0; c < 3; c++) o[c] = this.hi[k * 4 + c];
    return this.hi[k * 4 + 3];
  }
  begin(from = 0) {
    this.playing = this.count > 2;
    this.paused = false;
    this.rate = 1;
    this.t = this.start + from;
    this.last = this.t;
  }
  seek(f: number) {
    this.t = this.start + f * this.length;
    this.last = this.t;
  }
  /** Advance playback and write the interpolated state. Returns the events passed since the last call. */
  play(dt: number, o: Snapshot): E[] {
    if (!this.paused) this.t += dt * this.rate;
    if (this.t > this.end) {
      this.t = this.end;
      this.paused = true;
    }
    let lo = 0,
      hi = this.count - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (this.hi[this.idx(m) * 4 + 3] <= this.t) lo = m;
      else hi = m;
    }
    const t0 = this.load(lo, this.a),
      t1 = this.load(hi, this.b);
    blend(o, this.a, this.b, t1 > t0 ? Math.min(1, Math.max(0, (this.t - t0) / (t1 - t0))) : 0);
    const ev = this.t >= this.last ? this.events.filter((x) => x.t > this.last && x.t <= this.t).map((x) => x.e) : [];
    this.last = this.t;
    return ev;
  }
}
