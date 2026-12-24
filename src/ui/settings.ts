import type { Key } from '../app/i18n';
import { pct, t } from '../app/i18n';
import type { Settings, SettingsStore } from '../app/settings';
import { h } from './dom';
import { icon } from './icons';
import { label, segments, slider, toggle } from './widgets';

type Num = { [K in keyof Settings]: Settings[K] extends number ? K : never }[keyof Settings];
type Bool = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings];
/** Settings sheet. Everything applies immediately and is stored. */
export class SettingsSheet {
  readonly root: HTMLElement;
  private readonly rows = h('div', { class: 'rows' });
  private tab: Key = 'controls';
  private readonly tabs: HTMLElement;
  onBack?: () => void;
  onTilt?: (on: boolean) => Promise<boolean>;
  onRecentre?: () => void;
  onDiagnostics?: () => void;
  onNotice?: (k: Key) => void;
  /** `api` names the graphics interface in use. */
  constructor(
    private readonly s: SettingsStore,
    private readonly api: string,
  ) {
    this.tabs = h('div', { class: 'tabs' });
    for (const k of ['controls', 'graphics', 'audio', 'general'] as Key[])
      this.tabs.append(
        h(
          'button',
          {
            'data-t': k,
            'data-k': k,
            onclick: () => {
              this.tab = k;
              this.draw();
            },
          },
          t(k),
        ),
      );
    this.root = h(
      'section',
      { class: 'layer sheet' },
      h(
        'header',
        null,
        h('button', { class: 'round', onclick: () => this.onBack?.() }, icon('back')),
        label('settings', 'h2'),
      ),
      this.tabs,
      this.rows,
    );
    this.draw();
  }
  draw() {
    const s = this.s,
      v = s.v,
      R = this.rows;
    R.replaceChildren();
    R.scrollTop = 0;
    for (const b of this.tabs.children) b.classList.toggle('sel', (b as HTMLElement).dataset.k === this.tab);
    const num = (k: Num, key: Key, a: number, b: number, st: number, f: (x: number) => string) => {
        const o = h('output', null, f(v[k]));
        R.append(
          h(
            'div',
            { class: 'row' },
            label(key),
            slider(a, b, st, v[k], (x) => {
              s.set(k, x);
              o.textContent = f(x);
            }).el,
            o,
          ),
        );
      },
      bool = (k: Bool, key: Key) =>
        R.append(
          h(
            'div',
            { class: 'row two' },
            label(key),
            toggle(v[k], (x) => s.set(k, x)),
          ),
        );
    if (this.tab === 'controls') {
      num('sensitivity', 'sensitivity', 0.4, 1.6, 0.05, pct);
      num('deadzone', 'deadzone', 0, 0.25, 0.01, pct);
      num('curve', 'curve', 0, 1, 0.05, pct);
      R.append(
        h(
          'div',
          { class: 'row two' },
          label('stickmode'),
          segments(
            [
              ['float', 's.float'],
              ['fixed', 's.fixed'],
            ],
            v.stick,
            (x) => s.set('stick', x),
          ).el,
        ),
      );
      num('size', 'size', 0.8, 1.3, 0.05, pct);
      bool('invert', 'invert');
      bool('lookReturn', 'lookReturn');
      const g = toggle(v.tilt, async (x) => {
        const ok = await this.onTilt?.(x);
        if (x && !ok) {
          g.classList.remove('sel');
          s.set('tilt', false);
          this.onNotice?.('tiltDenied');
        } else s.set('tilt', x);
      });
      R.append(h('div', { class: 'row two' }, label('tilt'), g));
      num('tiltGain', 'tiltGain', 0.4, 1.8, 0.05, pct);
      R.append(
        h(
          'div',
          { class: 'row two' },
          h('span'),
          h('button', { class: 'text', 'data-t': 'recentre', onclick: () => this.onRecentre?.() }, t('recentre')),
        ),
      );
    } else if (this.tab === 'graphics') {
      R.append(
        h(
          'div',
          { class: 'row two' },
          label('quality'),
          segments(
            [
              ['auto', 'q.auto'],
              ['high', 'q.high'],
              ['balanced', 'q.balanced'],
              ['performance', 'q.performance'],
            ],
            v.quality,
            (x) => s.set('quality', x),
          ).el,
        ),
      );
      R.append(
        h(
          'div',
          { class: 'row two' },
          h('span', null, label('api'), ' ', h('small', null, this.api)),
          segments(
            [
              ['auto', 'q.auto'],
              ['webgpu', null, 'WebGPU'],
              ['webgl2', null, 'WebGL 2'],
            ],
            v.api,
            (x) => s.set('api', x),
          ).el,
        ),
      );
      num('fov', 'fov', 40, 80, 1, (x) => x + '\u00b0');
      num('hudBright', 'hudBright', 0.2, 1, 0.05, pct);
      num('shake', 'shake', 0, 1.5, 0.1, pct);
      bool('motionBlur', 'motionBlur');
      bool('strain', 'strain');
      bool('outsideHud', 'outsideHud');
      bool('overlay', 'overlay');
      R.append(
        h(
          'div',
          { class: 'row two' },
          h('span'),
          h(
            'button',
            { class: 'text', 'data-t': 'diagnostics', onclick: () => this.onDiagnostics?.() },
            t('diagnostics'),
          ),
        ),
      );
    } else if (this.tab === 'audio') {
      num('master', 'master', 0, 1, 0.05, pct);
      num('engine', 'engine', 0, 1, 0.05, pct);
      num('systems', 'systems', 0, 1, 0.05, pct);
      num('ambience', 'ambience', 0, 1, 0.05, pct);
    } else {
      R.append(
        h(
          'div',
          { class: 'row two' },
          label('language'),
          segments(
            [
              ['en', null, 'English'],
              ['tr', null, 'T\u00fcrk\u00e7e'],
            ],
            v.lang,
            (x) => s.set('lang', x),
          ).el,
        ),
      );
      bool('dynamicWeather', 'dynamicWeather');
      bool('timeFlow', 'timeFlow');
      R.append(
        h(
          'div',
          { class: 'row two' },
          h('span'),
          h(
            'button',
            {
              class: 'text',
              'data-t': 'defaults',
              onclick: () => {
                s.reset();
                this.draw();
              },
            },
            t('defaults'),
          ),
        ),
      );
    }
  }
}
