import { hyp } from '../core/math';
/** One finger, owned by a single control from touch-down to lift-off. */
export interface Finger {
  readonly id: number;
  x: number;
  y: number;
  readonly x0: number;
  readonly y0: number;
  readonly t0: number;
  travel: number;
  owner: TouchControl;
}
export interface TouchControl {
  readonly el: HTMLElement;
  begin(f: Finger): void;
  move(f: Finger, dx: number, dy: number): void;
  /** `lost` is true when the system took the finger away; controls must then return to a safe state */
  end(f: Finger, lost: boolean): void;
}

/**
 * Routes every finger to the control it landed on. All state is reconciled against the browser's own list of
 * touches on each event, so a missed lift-off can never leave a control stuck.
 */
export class TouchRouter {
  private readonly fingers = new Map<number, Finger>();
  private readonly controls: TouchControl[] = [];
  enabled = true;
  constructor(readonly root: HTMLElement) {
    const o = { passive: false } as const,
      on = (n: string, f: (e: TouchEvent) => void) =>
        root.addEventListener(
          n,
          (e) => {
            if (e.cancelable) e.preventDefault();
            f(e as TouchEvent);
          },
          o,
        );
    on('touchstart', (e) => {
      this.reconcile(e.touches);
      if (this.enabled)
        for (const t of e.changedTouches)
          this.down(t.identifier, t.clientX, t.clientY, t.target as Element, e.timeStamp);
    });
    on('touchmove', (e) => {
      for (const t of e.changedTouches) this.moved(t.identifier, t.clientX, t.clientY);
    });
    on('touchend', (e) => {
      for (const t of e.changedTouches) this.up(t.identifier, false);
      this.reconcile(e.touches);
    });
    on('touchcancel', (e) => {
      for (const t of e.changedTouches) this.up(t.identifier, true);
      this.reconcile(e.touches);
    });
    // a mouse acts as one finger, which is enough to look at the simulator on a desk
    root.addEventListener('mousedown', (e) => {
      if (this.enabled) this.down(-1, e.clientX, e.clientY, e.target as Element, e.timeStamp);
    });
    addEventListener('mousemove', (e) => {
      if (this.fingers.has(-1)) this.moved(-1, e.clientX, e.clientY);
    });
    addEventListener('mouseup', () => this.up(-1, false));
    for (const n of ['gesturestart', 'gesturechange', 'contextmenu', 'selectstart', 'dragstart'])
      document.addEventListener(n, (e) => e.preventDefault(), o);
    addEventListener('blur', () => this.releaseAll());
    addEventListener('orientationchange', () => this.releaseAll());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.releaseAll();
    });
  }
  add(c: TouchControl) {
    this.controls.push(c);
    return c;
  }
  get count() {
    return this.fingers.size;
  }
  releaseAll() {
    for (const id of [...this.fingers.keys()]) this.up(id, true);
  }

  private down(id: number, x: number, y: number, target: Element, t0: number) {
    this.up(id, true);
    for (let el: Element | null = target; el && el !== this.root.parentElement; el = el.parentElement) {
      const owner = this.controls.find((c) => c.el === el);
      if (owner) {
        const f: Finger = { id, x, y, x0: x, y0: y, t0, travel: 0, owner };
        this.fingers.set(id, f);
        owner.begin(f);
        return;
      }
    }
  }
  private moved(id: number, x: number, y: number) {
    const f = this.fingers.get(id);
    if (!f) return;
    const dx = x - f.x,
      dy = y - f.y;
    f.x = x;
    f.y = y;
    f.travel = Math.max(f.travel, hyp(x - f.x0, y - f.y0));
    f.owner.move(f, dx, dy);
  }
  private up(id: number, lost: boolean) {
    const f = this.fingers.get(id);
    if (!f) return;
    this.fingers.delete(id);
    f.owner.end(f, lost);
  }
  private reconcile(list: TouchList) {
    if (!this.fingers.size) return;
    const live = new Set<number>();
    for (const t of list) live.add(t.identifier);
    for (const id of [...this.fingers.keys()]) if (id >= 0 && !live.has(id)) this.up(id, true);
  }
}
