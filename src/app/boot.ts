import { clamp } from '../core/math';
import { pct, t } from './i18n';
import type { Key } from './i18n';

const $ = (id: string) => document.getElementById(id)!;
/** Relative cost of each loading stage; bytes and tiles move within their own share as they really arrive. */
const STAGES = {
  gpu: 0.05,
  assets: 0.45,
  world: 0.1,
  aircraft: 0.06,
  fields: 0.04,
  shaders: 0.18,
  stream: 0.12,
} as const;
export type Stage = keyof typeof STAGES;
const ORDER = Object.keys(STAGES) as Stage[];

/** Drives the loading screen that is already on the page before any script runs. */
export class BootScreen {
  private readonly part: Record<Stage, number> = {
    gpu: 0,
    assets: 0,
    world: 0,
    aircraft: 0,
    fields: 0,
    shaders: 0,
    stream: 0,
  };
  private shown = 0;
  private closed = false;
  /** when anything last moved, ms */
  moved = performance.now();
  private readonly root = $('boot');
  constructor() {
    this.text();
  }
  text(k: Key = 'st.boot') {
    $('st').textContent = t(k);
  }
  /** Report a stage as `f` complete. */
  set(s: Stage, f: number) {
    if (f > this.part[s]) this.moved = performance.now();
    this.part[s] = Math.max(this.part[s], clamp(f, 0, 1));
    let sum = 0;
    for (const k of ORDER) sum += STAGES[k] * this.part[k];
    this.shown = Math.max(this.shown, Math.min(sum + 1e-9, 1)); // the shares add up to 0.9999999999999999
    $('pc').textContent = pct(Math.floor(this.shown * 100) / 100);
    $('pb').style.transform = `scaleX(${this.shown})`;
    const cur = this.waiting;
    this.text(cur ? (('st.' + cur) as Key) : 'st.ready');
  }
  get waiting(): Stage | undefined {
    return ORDER.find((k) => this.part[k] < 1);
  }
  /** Browsers only allow sound after a tap, so the last step belongs to the player. */
  ready(): Promise<void> {
    $('tp').textContent = t('tapstart');
    this.root.classList.add('ready');
    return new Promise((r) =>
      (this.root.querySelector('.tap') as HTMLElement).addEventListener('click', () => r(), { once: true }),
    );
  }
  close() {
    this.closed = true;
    this.root.classList.add('done');
    setTimeout(() => this.root.classList.contains('done') && this.root.remove(), 1400);
  }
  /** Also in the middle of a flight, long after the loading screen has gone. */
  fail(detail: string) {
    if (!this.root.isConnected) document.body.append(this.root);
    $('fh').textContent = t(this.closed ? 'stopped' : 'failed');
    $('fp').textContent = detail;
    const b = $('fb');
    b.textContent = t('reload');
    b.onclick = () => location.reload();
    this.root.classList.remove('done', 'ready');
    this.root.classList.add('failed');
  }
}
