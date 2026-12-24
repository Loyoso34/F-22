import { clamp, hyp } from '../core/math';
import type { Snapshot } from '../sim/snapshot';
import { CH } from '../sim/snapshot';
import type { Settings } from '../app/settings';
import { h } from '../ui/dom';
import { icon } from '../ui/icons';
import type { Icon } from '../ui/icons';
import { t } from '../app/i18n';
import { throttleToTravel, throttleZone, travelToThrottle } from './pilot';
import type { PilotControls } from './pilot';
import { TouchRouter } from './touch';
import type { Finger, TouchControl } from './touch';

export type DeckButton = 'pause' | 'camera' | 'gear' | 'airbrake' | 'systems' | 'autopilot';
const T = (e: HTMLElement, s: string) => {
  if (e.style.transform !== s) e.style.transform = s;
};

/** Everything the thumbs touch in flight. Moves only through transforms, so it costs no layout while flying. */
export class Deck {
  readonly root: HTMLElement;
  readonly router: TouchRouter;
  onButton?: (b: DeckButton) => void;
  onTap?: (x: number, y: number) => void;
  onLook?: (dx: number, dy: number) => void;
  onLookHeld?: (held: boolean) => void;
  onPinch?: (k: number) => void;
  onDoubleTap?: () => void;
  /** the lever reached a stop or a gate */
  onDetent?: () => void;
  private readonly thumb: HTMLElement;
  private readonly fill: HTMLElement;
  private readonly thrText: HTMLElement;
  private readonly thrBox: HTMLElement;
  private readonly base: HTMLElement;
  private readonly knob: HTMLElement;
  private readonly rud: HTMLElement;
  private readonly rudBox: HTMLElement;
  private readonly brk: HTMLElement;
  private readonly buttons = new Map<DeckButton, HTMLElement>();
  private travel = 0;
  private thrHeld = false;
  private home = { x: 0, y: 0 };
  private readonly origin = { x: 0, y: 0 };
  private R = 62;
  private H = 220;
  private lastTap = 0;
  private lastText = '';
  private shown = '';
  private armed = false;

  constructor(
    parent: HTMLElement,
    private readonly c: PilotControls,
    private readonly set: Settings,
  ) {
    const B = (id: DeckButton, i: Icon, cls = '') => {
      const e = h('div', { class: 'btn ' + cls, 'data-id': id, role: 'button' }, icon(i));
      this.buttons.set(id, e);
      return e;
    };
    this.root = h(
      'div',
      { class: 'deck', inert: true },
      h('div', { class: 'look' }),
      (this.thrBox = h(
        'div',
        { class: 'thr' },
        h('div', { class: 'thr-rail' }, (this.fill = h('div', { class: 'thr-fill' }))),
        h('i', { class: 'tick idle' }),
        h('i', { class: 'tick mil' }),
        h('i', { class: 'tick max' }),
        h('span', { class: 'lab mil' }, 'MIL'),
        h('span', { class: 'lab max' }, 'MAX'),
        (this.thumb = h('div', { class: 'thr-thumb' })),
        (this.thrText = h('b', { class: 'thr-val' })),
      )),
      (this.rudBox = h('div', { class: 'rud' }, h('i'), (this.rud = h('div', { class: 'rud-thumb' })))),
      (this.brk = h('div', { class: 'btn brake' }, icon('brake'))),
      B('airbrake', 'airbrake', 'airbrake'),
      h('div', { class: 'stick-zone' }),
      (this.base = h(
        'div',
        { class: 'stick' },
        h('i', { class: 'x' }),
        h('i', { class: 'y' }),
        (this.knob = h('div', { class: 'knob' })),
      )),
      h('div', { class: 'bar left' }, B('systems', 'systems'), B('autopilot', 'autopilot')),
      h('div', { class: 'bar right' }, B('gear', 'gear'), B('camera', 'camera'), B('pause', 'pause')),
    );
    parent.append(this.root);
    this.router = new TouchRouter(this.root);
    const q = (s: string) => this.root.querySelector(s) as HTMLElement;
    this.router.add(this.look(q('.look')));
    this.router.add(this.throttle());
    this.router.add(this.rudder());
    this.router.add(this.brake());
    this.router.add(this.stick(q('.stick-zone')));
    for (const [id, el] of this.buttons) this.router.add(this.button(id, el));
  }
  /** `flight` shows every control, `look` leaves only the camera gestures for replays, `off` hides the deck. */
  mode(m: 'flight' | 'look' | 'off') {
    const v = m !== 'off';
    this.router.releaseAll();
    this.c.release();
    this.root.classList.toggle('on', v);
    this.root.classList.toggle('bare', m === 'look');
    this.root.toggleAttribute('inert', !v);
    this.router.enabled = v;
    if (m === 'flight') this.layout();
  }
  /** Measure after the deck becomes visible, on rotation, and when the size setting changes. */
  layout() {
    this.root.style.setProperty('--k', String(this.set.size));
    this.root.classList.toggle('fixed', this.set.stick === 'fixed');
    const m = this.base.style.transform;
    this.base.style.transform = '';
    const b = this.base.getBoundingClientRect();
    this.base.style.transform = m;
    this.home.x = b.left + b.width / 2;
    this.home.y = b.top + b.height / 2;
    this.R = b.width / 2 - 14;
    this.H = this.thrBox.clientHeight - 26;
    this.place(0, 0, 0, 0);
  }

  private place(bx: number, by: number, kx: number, ky: number) {
    T(this.base, `translate3d(${bx.toFixed(1)}px,${by.toFixed(1)}px,0)`);
    T(this.knob, `translate3d(${kx.toFixed(1)}px,${ky.toFixed(1)}px,0)`);
  }
  private stick(el: HTMLElement): TouchControl {
    const upd = (f: Finger) => {
      const c = this.c,
        R = this.R,
        o = this.origin;
      let dx = f.x - o.x,
        dy = f.y - o.y;
      const d = hyp(dx, dy);
      if (this.set.stick === 'float' && d > R * 1.4) {
        const k = 1 - (R * 1.4) / d;
        o.x += dx * k;
        o.y += dy * k;
        dx = f.x - o.x;
        dy = f.y - o.y;
      }
      const m = Math.max(1, hyp(dx, dy) / R);
      dx /= m;
      dy /= m;
      c.stickX = dx / R;
      c.stickY = dy / R;
      this.place(o.x - this.home.x, o.y - this.home.y, dx, dy);
    };
    return {
      el,
      begin: (f) => {
        if (this.c.stickHeld) return;
        this.c.stickHeld = true;
        this.stickId = f.id;
        const fl = this.set.stick === 'float';
        this.origin.x = fl ? clamp(f.x, this.R, innerWidth - this.R * 0.6) : this.home.x;
        this.origin.y = fl ? clamp(f.y, this.R, innerHeight - this.R * 0.6) : this.home.y;
        this.base.classList.add('held');
        upd(f);
      },
      move: (f) => {
        if (f.id === this.stickId) upd(f);
      },
      end: (f, lost) => {
        if (f.id !== this.stickId) return;
        this.stickId = NaN;
        this.c.stickHeld = false;
        this.c.stickX = this.c.stickY = 0;
        this.base.classList.remove('held');
        this.place(0, 0, 0, 0);
        if (!lost && f.travel < 7 && performance.now() - f.t0 < 220) this.onTap?.(f.x, f.y);
      },
    };
  }
  private stickId = NaN;
  /** Moves the lever; reaching the idle stop, the military gate, the burner range or the maximum stop clicks. */
  private lever(s: number) {
    const was = throttleZone(this.travel),
      now = throttleZone(s);
    this.travel = s;
    this.c.throttle = travelToThrottle(s);
    if (now !== was && now !== 1) this.onDetent?.();
  }
  private throttle(): TouchControl {
    return {
      el: this.thrBox,
      begin: () => {
        this.thrHeld = true;
        this.travel = this.shownTravel();
        this.thrBox.classList.add('held');
      },
      move: (f, _dx, dy) => {
        const r = this.thrBox.getBoundingClientRect(),
          away = Math.max(0, f.x - (r.right + 26)),
          gain = 1 - 0.78 * clamp(away / 110, 0, 1);
        this.thrBox.classList.toggle('fine', gain < 0.7);
        this.lever(clamp(this.travel - (dy / this.H) * gain, 0, 1));
      },
      end: (f, lost) => {
        this.thrHeld = false;
        this.thrBox.classList.remove('held', 'fine');
        if (lost || f.travel > 7) return;
        const r = this.thrBox.getBoundingClientRect(),
          s = clamp((r.bottom - 13 - f.y) / this.H, 0, 1);
        this.lever(s < 0.07 ? 0 : Math.abs(s - 0.7) < 0.055 ? 0.7 : s > 0.93 ? 1 : s);
      },
    };
  }
  private shownTravel() {
    const a = throttleToTravel(this.c.throttle);
    return this.thrHeld || Math.abs(travelToThrottle(this.travel) - this.c.throttle) < 1e-3 ? this.travel : a;
  }
  private rudder(): TouchControl {
    const W = () => this.rudBox.clientWidth / 2 - 18;
    let x0 = 0;
    return {
      el: this.rudBox,
      begin: (f) => {
        this.c.rudderHeld = true;
        x0 = f.x;
        this.rudBox.classList.add('held');
      },
      move: (f) => {
        this.c.rudder = clamp((f.x - x0) / W(), -1, 1);
      },
      end: () => {
        this.c.rudderHeld = false;
        this.c.rudder = 0;
        this.rudBox.classList.remove('held');
      },
    };
  }
  private brake(): TouchControl {
    return {
      el: this.brk,
      begin: () => {
        this.c.brakeHeld = true;
        this.brk.classList.add('held');
      },
      move: () => {},
      end: () => {
        this.c.brakeHeld = false;
        this.brk.classList.remove('held');
      },
    };
  }
  private button(id: DeckButton, el: HTMLElement): TouchControl {
    return {
      el,
      begin: () => el.classList.add('held'),
      move: (f) => el.classList.toggle('held', f.travel < 34),
      end: (f, lost) => {
        el.classList.remove('held');
        if (!lost && f.travel < 34) this.onButton?.(id);
      },
    };
  }
  private look(el: HTMLElement): TouchControl {
    const F: Finger[] = [];
    let span = 0;
    const spread = () => hyp(F[0].x - F[1].x, F[0].y - F[1].y);
    return {
      el,
      begin: (f) => {
        if (F.length < 2) F.push(f);
        if (F.length === 2) span = spread();
        this.onLookHeld?.(true);
      },
      move: (f, dx, dy) => {
        if (!F.includes(f)) return;
        if (F.length === 2) {
          const s = spread();
          if (span > 10 && s > 10) this.onPinch?.(s / span);
          span = s;
        } else if (f.travel > 6) this.onLook?.(dx, dy);
      },
      end: (f, lost) => {
        const i = F.indexOf(f);
        if (i >= 0) F.splice(i, 1);
        if (!F.length) this.onLookHeld?.(false);
        if (lost || f.travel > 9 || performance.now() - f.t0 > 320) return;
        const now = performance.now();
        if (now - this.lastTap < 320) {
          this.lastTap = 0;
          this.onDoubleTap?.();
        } else {
          this.lastTap = now;
          this.onTap?.(f.x, f.y);
        }
      },
    };
  }

  /** Mirror the aircraft's real state on the controls once per frame. */
  update(v: Snapshot, power: string, ap: boolean) {
    const s = this.shownTravel();
    this.travel = s;
    T(this.thumb, `translate3d(0,${(-s * this.H).toFixed(1)}px,0)`);
    T(this.fill, `scaleY(${s.toFixed(3)})`);
    if (power !== this.lastText) {
      this.lastText = power;
      this.thrText.textContent = power;
      this.thrBox.classList.toggle('ab', power.startsWith('AB'));
    }
    if (this.c.rudderHeld || this.armed) {
      T(this.rud, `translate3d(${(this.c.rudder * (this.rudBox.clientWidth / 2 - 18)).toFixed(1)}px,0,0)`);
      this.armed = this.c.rudderHeld;
    }
    const dn = v[CH.gearCmd] > 0.5,
      moving = v[CH.legN] > 0.01 && v[CH.legN] < 0.99,
      key = `${dn ? 1 : 0}${moving ? 1 : 0}${this.c.airbrake ? 1 : 0}${ap ? 1 : 0}${v[CH.legN] > 0.5 ? 1 : 0}`;
    if (key === this.shown) return;
    this.shown = key;
    const cl = (b: DeckButton, k: string, on: boolean) => this.buttons.get(b)!.classList.toggle(k, on);
    cl('gear', 'act', dn && !moving);
    cl('gear', 'busy', moving);
    cl('airbrake', 'act', this.c.airbrake);
    cl('autopilot', 'act', ap);
    this.brk.classList.toggle('on', v[CH.legN] > 0.5);
  }
  relabel() {
    for (const [id, e] of this.buttons)
      e.setAttribute(
        'aria-label',
        t(
          (
            {
              pause: 'paused',
              camera: 'camera',
              gear: 'gear',
              airbrake: 'airbrake',
              systems: 'more',
              autopilot: 'autopilot',
            } as const
          )[id],
        ),
      );
    this.brk.setAttribute('aria-label', t('brake'));
  }
}
