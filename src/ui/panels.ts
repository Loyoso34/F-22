import { pct, t } from '../app/i18n';
import type { Key } from '../app/i18n';
import type { Preset } from '../app/presets';
import type { Session } from '../app/session';
import { clamp } from '../core/math';
import type { CrashReason } from '../sim/aircraft';
import { h, show } from './dom';
import { icon } from './icons';
import type { Icon } from './icons';
import { thumb, wide } from './menu';
import { label, slider } from './widgets';

const act = (i: Icon, k: Key, f: () => void, main = false) =>
  h('button', { class: main ? 'main' : '', onclick: f }, icon(i), label(k));
export interface PanelHooks {
  resume(): void;
  restart(): void;
  replay(): void;
  settings(): void;
  menu(): void;
  exitReplay(): void;
  camera(): void;
  hud(): void;
  gear(): void;
}

/** Pause, aircraft-lost, replay, systems and travel screens shown during a flight. */
export class Panels {
  readonly pause: HTMLElement;
  readonly lost: HTMLElement;
  readonly rep: HTMLElement;
  readonly side: HTMLElement;
  readonly travel: HTMLElement;
  readonly curtain = h('div', { class: 'layer curtain' });
  readonly hintEl = h('div', { class: 'hint', 'aria-live': 'polite' });
  readonly toastEl = h('div', { class: 'toast', 'aria-live': 'polite' });
  private readonly why = h('p');
  private readonly scrub = slider(0, 1, 0.001, 0, (v) => {
    this.s.seek(v);
    this.s.replay.paused = true;
  });
  private readonly time = h('output');
  private readonly rate = h('button', { class: 'rate' }, '1\u00d7');
  private readonly play = h('button', { class: 'round' }, icon('pause'));
  private readonly tImg = h('img', { alt: '' });
  private readonly tName = h('h2');
  private readonly tStage = h('span');
  private readonly tPart = h('span');
  private readonly tText = h('p');
  private readonly tBar = h('i');
  private readonly tiles = new Map<string, { el: HTMLElement; sub: HTMLElement; state: () => [boolean, string] }>();
  private hintT = 0;
  private toastT = 0;
  private wasPaused = false;
  private engineLine: HTMLElement;

  constructor(
    private readonly s: Session,
    x: PanelHooks,
  ) {
    this.pause = h(
      'section',
      { class: 'layer dim' },
      h(
        'div',
        { class: 'pane' },
        label('paused', 'h2'),
        h(
          'div',
          { class: 'acts' },
          act('play', 'resume', x.resume, true),
          act('restart', 'restart', x.restart),
          act('replay', 'replay', x.replay),
          act('settings', 'settings', x.settings),
          act('camera', 'camera', x.camera),
          act('home', 'menu', x.menu),
        ),
      ),
    );
    this.lost = h(
      'section',
      { class: 'layer dim' },
      h(
        'div',
        { class: 'pane' },
        label('crashed', 'h2'),
        this.why,
        h(
          'div',
          { class: 'acts' },
          act('restart', 'restart', x.restart, true),
          act('replay', 'replay', x.replay),
          act('home', 'menu', x.menu),
        ),
      ),
    );
    const rates = [1, 2, 0.25, 0.5];
    this.rate.addEventListener('click', () => {
      const r = s.replay,
        n = rates[(rates.indexOf(r.rate) + 1) % 4];
      r.rate = n;
      this.rate.textContent = (n < 1 ? (n === 0.5 ? '\u00bd' : '\u00bc') : n) + '\u00d7';
    });
    this.play.addEventListener('click', () => {
      const r = s.replay;
      if (r.t >= r.end - 0.01) s.seek(0);
      r.paused = !r.paused;
    });
    this.rep = h(
      'section',
      { class: 'layer', style: 'pointer-events:none' },
      h(
        'div',
        { class: 'rbar', style: 'pointer-events:auto' },
        this.play,
        this.rate,
        this.scrub.el,
        this.time,
        h('button', { class: 'round', onclick: x.camera }, icon('camera')),
        h('button', { class: 'round', onclick: x.exitReplay }, icon('close')),
      ),
    );
    this.travel = h(
      'section',
      { class: 'layer travel' },
      this.tImg,
      h(
        'div',
        null,
        this.tName,
        this.tText,
        h('footer', null, this.tStage, this.tPart),
        h('div', { class: 'line' }, this.tBar),
      ),
    );
    // --- systems sheet: the same switches as in the cockpit, within thumb reach
    const { sim, data, hud } = s,
      sys = sim.ac.sys,
      ap = sim.ap,
      ac = sim.ac,
      on = (b: boolean): [boolean, string] => [b, t(b ? 'on' : 'off')];
    const T = (id: string, k: Key | string, f: () => void, st: () => [boolean, string], cls = '') => {
      const sub = h('small'),
        el = h(
          'button',
          {
            class: 'tile ' + cls,
            onclick: () => {
              f();
              this.refresh();
            },
          },
          k in LABELS ? label(LABELS[k as keyof typeof LABELS]) : label(k as Key),
          sub,
        );
      this.tiles.set(id, { el, sub, state: st });
      return el;
    };
    const running = () => ac.eng[0].running || ac.eng[1].running;
    this.engineLine = T(
      'eng',
      'startup',
      () => {
        if (sys.auto >= 0) return;
        if (running()) {
          if (ac.wow) sys.autoShutdown();
        } else sys.autoStart();
      },
      () => [
        running(),
        sys.auto >= 0
          ? steps(sys.auto, sys.stopping)
          : running()
            ? `N2 ${Math.round(ac.eng[0].n2 * 100)} / ${Math.round(ac.eng[1].n2 * 100)}`
            : t('off'),
      ],
      'big',
    );
    this.side = h(
      'div',
      { class: 'side' },
      h(
        'div',
        { class: 'tiles' },
        this.engineLine,
        T(
          'alt',
          'altitude',
          () => {
            if (ap.on || ap.engage(ac)) ap.toggleAlt(ac);
          },
          () => [
            ap.on && !Number.isNaN(ap.alt),
            Number.isNaN(ap.alt) ? t('off') : Math.round(ap.alt / 0.3048 / 10) * 10 + ' ft',
          ],
        ),
        T(
          'hdg',
          'heading',
          () => {
            if (ap.on || ap.engage(ac)) ap.toggleHdg(ac);
          },
          () => [
            ap.on && !Number.isNaN(ap.hdg),
            Number.isNaN(ap.hdg)
              ? t('off')
              : String(Math.round(((ap.hdg * 180) / Math.PI + 360) % 360)).padStart(3, '0') + '\u00b0',
          ],
        ),
        T(
          'spd',
          'speed',
          () => {
            if (ap.on || ap.engage(ac)) ap.speed = Number.isNaN(ap.speed) ? ac.cas : NaN;
          },
          () => [
            ap.on && !Number.isNaN(ap.speed),
            Number.isNaN(ap.speed) ? t('off') : Math.round(ap.speed / 0.514444) + ' kt',
          ],
        ),
        T(
          'pb',
          'parkbrake',
          () => (sys.sw.pbrake = !sys.sw.pbrake),
          () => on(sys.sw.pbrake),
        ),
        T(
          'can',
          'canopy',
          () => {
            if (ac.cas < 30) sys.sw.canopy = !sys.sw.canopy;
          },
          () => on(sys.sw.canopy),
        ),
        T(
          'ldg',
          'landinglt',
          () => (sys.sw.ldg_lt = !sys.sw.ldg_lt),
          () => on(sys.sw.ldg_lt),
        ),
        T(
          'lts',
          'lights',
          () => {
            const v = !sys.sw.nav_lt;
            sys.sw.nav_lt = sys.sw.strobe = sys.sw.form_lt = v;
          },
          () => on(sys.sw.nav_lt),
        ),
        T(
          'tvc',
          'tvc',
          () => (sys.sw.tvc = !sys.sw.tvc),
          () => on(sys.sw.tvc),
        ),
        T('hud', 'hud', x.hud, () => [s.showHud, ['3/3', '2/3', '1/3'][hud.declutter]]),
        T(
          'wp',
          'nextwp',
          () => data.step(1),
          () => [false, data.route[data.leg]?.name ?? ''],
          'long',
        ),
      ),
    );
  }
  attach(root: HTMLElement) {
    root.append(this.side, this.hintEl, this.rep, this.pause, this.lost, this.travel, this.curtain, this.toastEl);
    for (const e of [this.pause, this.lost, this.rep, this.travel, this.side, this.curtain])
      e.toggleAttribute('inert', true);
  }
  get sideOpen() {
    return this.side.classList.contains('on');
  }
  toggleSide(on = !this.sideOpen) {
    show(this.side, on);
    if (on) this.refresh();
  }
  refresh() {
    const s = this.s,
      run = s.sim.ac.eng[0].running || s.sim.ac.eng[1].running;
    const w = this.engineLine.firstElementChild as HTMLElement,
      k: Key = run ? 'shutdown' : 'startup';
    if (w.dataset.t !== k) {
      w.dataset.t = k;
      w.textContent = t(k);
    }
    for (const x of this.tiles.values()) {
      const [on, txt] = x.state();
      x.el.classList.toggle('sel', on && x.el !== this.engineLine);
      if (x.sub.textContent !== txt) x.sub.textContent = txt;
    }
  }
  crash(r: CrashReason) {
    this.why.textContent = t(('c.' + r) as Key);
    show(this.lost, true);
  }
  startTravel(p: Preset) {
    const small = (this.tImg.src = thumb(p)),
      full = wide(p);
    full.decode().then(
      () => {
        if (this.tImg.getAttribute('src') === small) this.tImg.src = full.src;
      },
      () => {},
    );
    this.tName.textContent = t(('p.' + p.id) as Key);
    this.tText.textContent = t(('d.' + p.id) as Key);
    this.travelProgress(0, 'terrain');
    show(this.travel, true);
  }
  /** `stage` is what the surroundings still wait for. */
  travelProgress(f: number, stage: Session['stage']) {
    const p = pct(Math.floor(clamp(f, 0, 1) * 100) / 100),
      s = stage ? t(('ld.' + stage) as Key) : '';
    if (this.tPart.textContent !== p) {
      this.tPart.textContent = p;
      this.tBar.style.transform = `scaleX(${clamp(f, 0, 1)})`;
    }
    if (s && this.tStage.textContent !== s) this.tStage.textContent = s;
  }
  hint(s: string, sec = 7) {
    clearTimeout(this.hintT);
    if (!s) {
      this.hintEl.classList.remove('on');
      return;
    }
    this.hintEl.textContent = s;
    this.hintEl.classList.add('on');
    this.hintT = window.setTimeout(() => this.hintEl.classList.remove('on'), sec * 1000);
  }
  toast(s: string) {
    clearTimeout(this.toastT);
    this.toastEl.textContent = s;
    this.toastEl.classList.add('on');
    this.toastT = window.setTimeout(() => this.toastEl.classList.remove('on'), 1500);
  }
  updateReplay() {
    const r = this.s.replay;
    this.scrub.set(r.length > 0 ? (r.t - r.start) / r.length : 0);
    const f = (x: number) => Math.floor(x / 60) + ':' + String(Math.floor(x % 60)).padStart(2, '0'),
      s = f(r.t - r.start) + ' / ' + f(r.length);
    if (this.time.textContent !== s) this.time.textContent = s;
    if (r.paused !== this.wasPaused) {
      this.wasPaused = r.paused;
      this.play.replaceChildren(icon(r.paused ? 'play' : 'pause'));
    }
  }
}
const LABELS = { altitude: 'altitude', heading: 'heading', speed: 'speed' } as const satisfies Record<string, Key>;
/** Names of the automatic start and shutdown steps, as they would be called on the checklist. */
const steps = (i: number, off: boolean) =>
  (off
    ? ['PARK BRAKE', 'ENGINE R OFF', 'ENGINE L OFF', 'CANOPY', 'GENERATORS OFF', 'BATTERY OFF']
    : ['BATTERY', 'APU START', 'GENERATORS, CANOPY', 'ENGINE L START', 'ENGINE R START', 'APU OFF, SYSTEMS'])[i] ?? '';
