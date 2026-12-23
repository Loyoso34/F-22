import { Aircraft, newInput } from './aircraft';
import type { PilotInput, SimEvent } from './aircraft';
import { Autopilot } from './autopilot';
import type { SimWorld } from './gear';
import { blend, capture, newSnapshot } from './snapshot';
import type { Snapshot } from './snapshot';
import { Wind } from './wind';

export const STEP = 1 / 120;
const MAX_STEPS = 12;

/** Fixed-rate simulation host with interpolated output. */
export class Simulator {
  readonly ac = new Aircraft();
  readonly wind = new Wind();
  readonly ap = new Autopilot();
  readonly input: PilotInput = newInput();
  /** interpolated state for presentation */
  readonly view: Snapshot = newSnapshot();
  private prev: Snapshot = newSnapshot();
  private cur: Snapshot = newSnapshot();
  private acc = 0;
  /** time scale for replays and photo pauses; simulation step size never changes */
  rate = 1;
  steps = 0;
  lastSteps = 0;
  stepMs = 0;
  onStep?: (dt: number) => void;
  onEvent?: (e: SimEvent) => void;
  constructor(public world: SimWorld) {}

  /** Call after placing the aircraft so the first frame shows a settled state. */
  sync() {
    this.acc = 0;
    this.ac.measureGround(this.world);
    capture(this.ac, this.input, this.cur);
    this.prev.set(this.cur);
    this.view.set(this.cur);
  }
  advance(frameDt: number) {
    this.acc += Math.min(frameDt, 0.1) * this.rate;
    let n = 0;
    const t0 = performance.now();
    while (this.acc >= STEP && n < MAX_STEPS) {
      const sw = this.cur;
      this.cur = this.prev;
      this.prev = sw;
      this.onStep?.(STEP);
      const u = this.input,
        a = this.ac;
      this.ap.update(a, Math.max(Math.abs(u.pitch), Math.abs(u.roll)));
      a.step(STEP, u, this.world, this.wind);
      a.updateReaction(STEP);
      capture(a, u, this.cur);
      if (a.events.length) {
        for (const e of a.events) this.onEvent?.(e);
        a.events.length = 0;
      }
      this.acc -= STEP;
      n++;
      this.steps++;
    }
    if (n >= MAX_STEPS) this.acc = 0;
    this.lastSteps = n;
    if (n) this.stepMs = (performance.now() - t0) / n;
    blend(this.view, this.prev, this.cur, this.acc / STEP);
  }
}
