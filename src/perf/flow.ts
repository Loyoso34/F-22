/**
 * Milliseconds a picture may be under way before the next but one has to wait for it. A phone takes up to two refreshes for one although it
 * finishes one per refresh: a process of the browser checks and translates the commands while the graphics processor works on the picture before.
 */
const PATIENCE = 40,
  /** Refreshes in a row after which an interface that never reports anything is no longer waited for. */
  GIVE_UP = 900;

/** What the graphics processor has been given to do. */
export interface Work {
  /** Calls back when everything handed over so far is finished. */
  after(done: () => void): void;
  /** The interface has to be asked before it calls back, so it cannot tell when exactly the work was finished. */
  ask?(): void;
}
/**
 * Pictures on their way through the graphics processor. Some browsers go on asking for new ones at the pace of the display, however far
 * behind the graphics processor is. Then work and the memory it needs pile up, everything on the screen is late, frame times look perfect
 * all the while, and in the end the system takes the graphics processor away from the page. So no picture is begun while two older ones
 * are unfinished and the first of them has been under way for more than two refreshes. The interval to the next one then shows the truth.
 */
export class Flow {
  private readonly out: { at: number }[] = [];
  private last = 0;
  private held = 0;
  /** told how long the graphics processor has been busy with a picture, in ms, if that can be known */
  onDone?: (ms: number) => void;
  /** pictures left out so far */
  skipped = 0;
  constructor(
    private readonly work: Work,
    private readonly clock = () => performance.now(),
  ) {}
  /** unfinished pictures */
  get depth() {
    return this.out.length;
  }
  /** A picture has been handed over. */
  push() {
    const p = { at: this.clock() };
    this.out.push(p);
    this.work.after(() => {
      const n = this.out.indexOf(p) + 1;
      if (!n) return;
      this.out.splice(0, n); // whatever was handed over before is finished as well
      const t = this.clock();
      if (!this.work.ask) this.onDone?.(t - Math.max(p.at, this.last));
      this.last = t;
    });
  }
  /** Is there no point in beginning another picture yet? */
  full(): boolean {
    this.work.ask?.();
    if (this.held > GIVE_UP) return false;
    if (this.out.length < 2 || this.clock() - this.out[0].at < PATIENCE) {
      this.held = 0;
      return false;
    }
    this.held++;
    this.skipped++;
    return true;
  }
  /** Forget what is under way, after a pause of the page for example. */
  clear() {
    this.out.length = this.held = 0;
  }
}

export function workOf(renderer: unknown): Work {
  const { device, gl } = (renderer as { backend: { device?: GPUDevice; gl?: WebGL2RenderingContext } }).backend;
  if (device) return { after: (done) => void device.queue.onSubmittedWorkDone().then(done, done) };
  if (!gl) return { after: (done) => done() };
  const open: { fence: WebGLSync; done: () => void }[] = [];
  return {
    after(done) {
      const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (!fence) return done();
      open.push({ fence, done });
      gl.flush();
    },
    ask() {
      while (open.length && gl.getSyncParameter(open[0].fence, gl.SYNC_STATUS) === gl.SIGNALED) {
        const { fence, done } = open.shift()!;
        gl.deleteSync(fence);
        done();
      }
    },
  };
}
