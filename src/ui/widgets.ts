import { clamp } from '../core/math';
import type { Key } from '../app/i18n';
import { t } from '../app/i18n';
import { h } from './dom';

export interface Slider {
  el: HTMLElement;
  set(v: number): void;
}
export function slider(
  min: number,
  max: number,
  step: number,
  value: number,
  input: (v: number) => void,
  cls = '',
): Slider {
  const fill = h('i'),
    knob = h('b'),
    el = h('div', { class: 'sl ' + cls, role: 'slider' }, fill, knob);
  let v = value,
    W = 0;
  const draw = () => {
    const f = (v - min) / (max - min);
    fill.style.transform = `scaleX(${f})`;
    knob.style.left = `calc(${f * 100}% - 11px)`;
    el.setAttribute('aria-valuenow', String(v));
  };
  const at = (e: PointerEvent, r: DOMRect) => {
    const n = clamp(min + Math.round((clamp((e.clientX - r.left) / W, 0, 1) * (max - min)) / step) * step, min, max);
    if (n !== v) {
      v = n;
      draw();
      input(v);
    }
  };
  let rect: DOMRect;
  el.addEventListener('pointerdown', (e) => {
    el.setPointerCapture(e.pointerId);
    rect = el.getBoundingClientRect();
    W = rect.width;
    at(e, rect);
  });
  el.addEventListener('pointermove', (e) => {
    if (el.hasPointerCapture(e.pointerId)) at(e, rect);
  });
  draw();
  return {
    el,
    set: (n) => {
      v = n;
      draw();
    },
  };
}
export function toggle(value: boolean, input: (v: boolean) => void) {
  const el = h('button', {
    class: 'tg' + (value ? ' sel' : ''),
    role: 'switch',
    'aria-checked': String(value),
    onclick: () => {
      const v = !el.classList.contains('sel');
      el.classList.toggle('sel', v);
      el.setAttribute('aria-checked', String(v));
      input(v);
    },
  });
  return el;
}
export function segments<T extends string>(
  items: readonly (readonly [T, Key | null, string?])[],
  value: T,
  input: (v: T) => void,
) {
  const el = h('div', { class: 'seg', role: 'radiogroup' }),
    set = (v: T) => {
      for (const b of el.children) b.classList.toggle('sel', (b as HTMLElement).dataset.v === v);
    };
  for (const [v, k, s] of items)
    el.append(
      h(
        'button',
        {
          'data-v': v,
          'data-t': k,
          onclick: () => {
            set(v);
            input(v);
          },
        },
        k ? t(k) : (s ?? v),
      ),
    );
  set(value);
  return { el, set };
}
export const label = (k: Key, tag: 'span' | 'h2' | 'h3' | 'p' | 'small' | 'b' = 'span') =>
  h(tag, { 'data-t': k }, t(k));
