/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ALL_KEYS, both, pct, setLang, t } from '../src/app/i18n';
import type { Key } from '../src/app/i18n';
import { PRESETS } from '../src/app/presets';
import { CAMERAS } from '../src/camera/rig';

const has = (k: string) => ALL_KEYS.includes(k as Key);

describe('English and Turkish', () => {
  it('every text exists in both languages, with the same placeholders', () => {
    for (const k of ALL_KEYS) {
      const [en, tr] = both(k),
        holes = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
      expect(en.trim(), k).not.toBe('');
      expect(tr.trim(), k).not.toBe('');
      expect(holes(tr), k).toBe(holes(en));
    }
  });
  it('nothing was left untranslated', () => {
    expect(ALL_KEYS.filter((k) => both(k)[0] === both(k)[1])).toEqual(['hud']);
  });
  it('texts that are put together at run time exist', () => {
    const stages = ['terrain', 'city', 'woods', 'shade'].map((x) => 'ld.' + x),
      boot = ['boot', 'gpu', 'assets', 'world', 'aircraft', 'fields', 'shaders', 'stream', 'audio', 'ready'].map(
        (x) => 'st.' + x,
      ),
      sky = ['clear', 'fair', 'broken', 'overcast', 'rain', 'haze'].map((x) => 'w.' + x),
      lost = ['terrain', 'water', 'structure', 'hardlanding'].map((x) => 'c.' + x);
    for (const k of [
      ...stages,
      ...boot,
      ...sky,
      ...lost,
      ...PRESETS.flatMap((p) => ['p.' + p.id, 'd.' + p.id]),
      ...CAMERAS.map((c) => 'cam.' + c),
    ])
      expect(has(k), k).toBe(true);
  });
  it('every text is used', () => {
    const files = import.meta.glob('../src/**/*.ts', { query: '?raw', import: 'default', eager: true }) as Record<
        string,
        string
      >,
      code =
        Object.entries(files)
          .filter(([f]) => !f.endsWith('i18n.ts'))
          .map(([, s]) => s)
          .join('\n') + readFileSync('index.html', 'utf8');
    const loose = ALL_KEYS.filter(
      (k) => !/^(p|d|w|c|cam|ld|st)\./.test(k) && !code.includes(`'${k}'`) && !code.includes(`"${k}"`),
    );
    expect(loose).toEqual([]);
  });
  it('writes per cent the way each language does', () => {
    setLangQuiet('tr');
    expect(pct(0.426)).toBe('%43');
    expect(t('st.ready')).toBe('Haz\u0131r');
    setLangQuiet('en');
    expect(pct(0.426)).toBe('43%');
  });
});

function setLangQuiet(l: 'en' | 'tr') {
  (globalThis as { document?: unknown }).document ??= { documentElement: {}, querySelectorAll: () => [] };
  setLang(l);
}
