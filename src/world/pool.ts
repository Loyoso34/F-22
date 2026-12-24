import type { Job } from './protocol';

interface Pending {
  job: Job;
  prio: () => number;
  done: (r: never) => void;
  drop?: () => void;
}
/** Small worker pool. Jobs wait on the main thread so priorities can change until the moment they start. */
export class WorkerPool {
  private readonly workers: { w: Worker; busy: number }[] = [];
  private queue: Pending[] = [];
  private readonly live = new Map<number, { p: Pending; w: { busy: number } }>();
  private next = 1;
  /** busy milliseconds reported by workers, for the diagnostics overlay */
  busyMs = 0;
  jobs = 0;
  onError?: (e: string) => void;
  constructor(
    count: number,
    private readonly make: () => Worker,
  ) {
    for (let i = 0; i < count; i++) this.add();
  }
  private add() {
    const s = { w: this.make(), busy: 0 };
    s.w.onmessage = (e: MessageEvent) => {
      const d = e.data;
      if (d.kind === 'ready') {
        s.busy--;
        this.ready++;
        this.pump();
        return;
      }
      const l = this.live.get(d.id);
      s.busy--;
      if (l) {
        this.live.delete(d.id);
        this.busyMs += d.ms ?? 0;
        this.jobs++;
        if (d.error) {
          this.onError?.(d.error);
          l.p.drop?.();
        } else l.p.done(d as never);
      }
      this.pump();
    };
    s.w.onerror = (e) => {
      this.onError?.(e.message);
    };
    this.workers.push(s);
  }
  ready = 0;
  get size() {
    return this.workers.length;
  }
  get pending() {
    return this.queue.length + this.live.size;
  }
  init(files: Record<string, Uint8Array>) {
    for (const s of this.workers) {
      s.busy++;
      s.w.postMessage({ kind: 'init', files });
    }
  }
  run<R>(job: Omit<Job, 'id'>, prio: () => number, done: (r: R) => void, drop?: () => void) {
    this.queue.push({ job: { ...job, id: this.next++ } as Job, prio, done: done as never, drop });
    this.pump();
  }
  request<R>(job: Omit<Job, 'id'>, prio = 1e9): Promise<R> {
    return new Promise((res, rej) =>
      this.run<R>(
        job,
        () => prio,
        res,
        () => rej(new Error('world job failed')),
      ),
    );
  }
  /** Start the most important jobs. A negative priority cancels a job that has not started. */
  pump() {
    if (this.ready < 1) return;
    for (const s of this.workers)
      while (s.busy < 1 && this.queue.length) {
        let b = -1,
          bp = 0;
        const q = this.queue;
        for (let i = q.length - 1; i >= 0; i--) {
          const p = q[i].prio();
          if (p < 0) {
            q[i].drop?.();
            q[i] = q[q.length - 1];
            q.pop();
            if (b === q.length) b = i;
            continue;
          }
          if (b < 0 || p > bp) {
            b = i;
            bp = p;
          }
        }
        if (b < 0) return;
        const p = q[b];
        q[b] = q[q.length - 1];
        q.pop();
        s.busy++;
        this.live.set(p.job.id, { p, w: s });
        s.w.postMessage(p.job);
      }
  }
  dispose() {
    for (const s of this.workers) s.w.terminate();
    this.workers.length = 0;
    this.queue.length = 0;
  }
}
export const workerCount = () => Math.max(2, Math.min(4, (navigator.hardwareConcurrency || 4) - 2));
