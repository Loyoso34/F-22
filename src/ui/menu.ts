import { pct, t } from '../app/i18n';
import type { Key } from '../app/i18n';
import { PRESETS } from '../app/presets';
import type { Preset, PresetId } from '../app/presets';
import type { StartOptions } from '../app/session';
import type { SettingsStore } from '../app/settings';
import type { WeatherId } from '../weather/environment';
import { h, show } from './dom';
import { icon } from './icons';
import { label, segments, slider } from './widgets';

/** Preview of a flight: on the cards, and the same view in full size for the screen shown while the flight loads. */
export const thumb = (p: Preset) => `assets/ui/presets/${p.id}.webp`;
export const wide = (p: Preset) => {
  const i = new Image();
  i.src = `assets/ui/presets/${p.id}-wide.webp`;
  return i;
};
export const clock = (h0: number) => {
  const m = Math.round(h0 * 60) % 1440;
  return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
};
const WX: WeatherId[] = ['clear', 'fair', 'broken', 'overcast', 'rain', 'haze'];

/** Main menu, flight selection and the about page, laid over the live scene. */
export class MenuUi {
  readonly main: HTMLElement;
  readonly fly: HTMLElement;
  readonly about: HTMLElement;
  onStart?: (id: PresetId, o: StartOptions) => void;
  onSettings?: () => void;
  private readonly info = h('div', { class: 'menu-info' });
  private readonly cards = h('div', { class: 'cards' });
  private readonly name = h('h3');
  private readonly text = h('p');
  private sel: Preset = PRESETS[1];
  private time = 0;
  private wx: WeatherId = 'fair';
  private fuel = 1;
  private readonly timeOut = h('output');
  private readonly fuelOut = h('output');
  private readonly timeSl = slider(
    0,
    23.75,
    0.25,
    12,
    (v) => {
      this.time = v;
      this.timeOut.textContent = clock(v);
    },
    'sky',
  );
  private readonly fuelSl = slider(0.1, 1, 0.05, 1, (v) => {
    this.fuel = v;
    this.fuelOut.textContent = pct(v);
  });
  private readonly wxSeg = segments(
    WX.map((w) => [w, ('w.' + w) as Key] as const),
    'fair' as WeatherId,
    (v) => (this.wx = v),
  );

  constructor(set: SettingsStore) {
    this.main = h(
      'section',
      { class: 'layer menu' },
      h(
        'div',
        { class: 'menu-main' },
        h('div', { class: 'brand' }, h('span', null, 'PROJECT'), h('h1', null, 'RAPTOR'), label('subtitle', 'p')),
        h(
          'nav',
          { class: 'nav' },
          h('button', { 'data-t': 'fly', onclick: () => this.open('fly') }, t('fly')),
          h('button', { 'data-t': 'settings', onclick: () => this.onSettings?.() }, t('settings')),
          h('button', { 'data-t': 'about', onclick: () => this.open('about') }, t('about')),
        ),
      ),
      this.info,
    );
    this.fly = h(
      'section',
      { class: 'layer sheet' },
      this.head('choose'),
      this.cards,
      h(
        'div',
        { class: 'brief' },
        h('div', null, this.name, this.text),
        h(
          'div',
          { class: 'cond' },
          h('div', { class: 'field' }, label('time'), this.timeSl.el, this.timeOut),
          h('div', { class: 'field wide' }, label('weather'), this.wxSeg.el),
          h('div', { class: 'field' }, label('fuel'), this.fuelSl.el, this.fuelOut),
        ),
        h(
          'button',
          {
            class: 'go',
            'data-t': 'start',
            onclick: () => this.onStart?.(this.sel.id, { time: this.time, weather: this.wx, fuel: this.fuel }),
          },
          t('start'),
        ),
      ),
    );
    this.about = h(
      'section',
      { class: 'layer sheet' },
      this.head('about'),
      h(
        'div',
        { class: 'rows prose', style: 'left:calc(var(--sl) + 58px)' },
        label('abouttext', 'p'),
        label('notaffil', 'p'),
        h(
          'p',
          null,
          'Saira, B612, B612 Mono \u2014 SIL Open Font License \u00b7 three.js, meshoptimizer \u2014 MIT \u00b7 ',
          h('a', { href: './licenses.txt', target: '_blank', rel: 'noopener', 'data-t': 'licenses' }, t('licenses')),
        ),
      ),
    );
    for (const p of PRESETS)
      this.cards.append(
        h(
          'button',
          {
            class: 'card',
            'data-id': p.id,
            onclick: () => {
              this.pick(p);
              wide(p);
            },
          },
          h('img', { src: thumb(p), alt: '', decoding: 'async', loading: 'lazy' }),
          label(('p.' + p.id) as Key, 'b'),
        ),
      );
    this.pick(this.sel, false);
    set.on((_, k) => {
      if (k === 'lang' || k === null) {
        this.pick(this.sel, false);
      }
    });
  }
  private head(k: Key) {
    return h(
      'header',
      null,
      h('button', { class: 'round', onclick: () => this.open('main') }, icon('back')),
      label(k, 'h2'),
    );
  }
  private pick(p: Preset, reset = true) {
    const change = reset || this.time === 0;
    this.sel = p;
    for (const c of this.cards.children) c.classList.toggle('sel', (c as HTMLElement).dataset.id === p.id);
    this.name.textContent = t(('p.' + p.id) as Key);
    this.text.textContent = t(('d.' + p.id) as Key);
    if (change) {
      this.time = Math.round(p.time * 4) / 4;
      this.wx = p.weather;
      this.fuel = p.fuel;
    }
    this.timeSl.set(this.time);
    this.timeOut.textContent = clock(this.time);
    this.wxSeg.set(this.wx);
    this.fuelSl.set(this.fuel);
    this.fuelOut.textContent = pct(this.fuel);
  }
  open(w: 'main' | 'fly' | 'about' | 'none') {
    if (w === 'fly') wide(this.sel);
    show(this.main, w === 'main');
    show(this.fly, w === 'fly');
    show(this.about, w === 'about');
  }
  /** Live conditions at the field, in the style of an airfield weather line. */
  setInfo(place: string, line: string) {
    this.info.replaceChildren(h('b', null, place), line);
  }
}
