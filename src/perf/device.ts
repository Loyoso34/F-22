import type { Game } from '../app/game';
import type { Key } from '../app/i18n';
import { t } from '../app/i18n';
import { faults, verdict } from '../app/gpuwatch';
import type { PresetId } from '../app/presets';
import type { StartOptions } from '../app/session';
import type { CamMode } from '../camera/rig';
import { selfCheck } from '../sim/selfcheck';
import { h, show, wait } from '../ui/dom';
import { icon } from '../ui/icons';
import { label } from '../ui/widgets';

/** Demanding moments of the simulator, each flown by the autopilot. */
const SCENES: { id: PresetId; cam: CamMode; o?: StartOptions }[] = [
  { id: 'takeoff', cam: 'chase' },
  { id: 'skyline', cam: 'chase' },
  { id: 'sunset', cam: 'cockpit' },
  { id: 'islands', cam: 'chase' },
  { id: 'coastal', cam: 'far' },
  { id: 'free', cam: 'chase', o: { weather: 'broken' } },
  { id: 'night', cam: 'chase' },
  { id: 'high', cam: 'cockpit' },
];
interface Row {
  scene: PresetId;
  at: number;
  fps: number;
  low1: number;
  avg: number;
  p99: number;
  worst: number;
  missed: number;
  gpu: number | null;
  cpu: number;
  physics: number;
  draws: number;
  tris: number;
  w: number;
  h: number;
  level: number;
  /** pictures a second that were aimed at: 30 in low-power mode */
  aim: number;
}
const r2 = (v: number) => Math.round(v * 100) / 100;

/**
 * Device test: measures on the phone itself what nobody can know in advance, and keeps every number it shows as measured.
 * The long version repeats the scenes for twenty minutes, which shows whether the frame rate survives a warm phone.
 */
export class DeviceTest {
  readonly root: HTMLElement;
  readonly bar: HTMLElement;
  private readonly body = h('div', { class: 'rows device' });
  private readonly now = h('span');
  private stop = true;
  onBack?: () => void;
  private report: Record<string, unknown> = {};
  private most = 0;
  running = false;
  constructor(private readonly g: Game) {
    this.root = h(
      'section',
      { class: 'layer sheet' },
      h(
        'header',
        null,
        h('button', { class: 'round', onclick: () => this.onBack?.() }, icon('back')),
        label('diagnostics', 'h2'),
      ),
      this.body,
    );
    this.bar = h(
      'div',
      { class: 'dtbar' },
      this.now,
      h(
        'button',
        {
          onclick: () => {
            this.stop = true;
          },
        },
        label('dt.stop'),
      ),
    );
  }
  open() {
    this.intro();
    show(this.root, true);
  }
  private intro() {
    const pad = h('div', { class: 'pad' }, label('dt.touch'), h('b', null, String(this.most))),
      down = new Set<number>(),
      n = pad.lastElementChild as HTMLElement;
    const f = (e: PointerEvent) => {
      if (e.type === 'pointerdown') down.add(e.pointerId);
      else down.delete(e.pointerId);
      this.most = Math.max(this.most, down.size);
      n.textContent = down.size ? `${down.size} / ${this.most}` : String(this.most);
    };
    for (const k of ['pointerdown', 'pointerup', 'pointercancel'] as const) pad.addEventListener(k, f);
    this.body.replaceChildren(
      label('dt.intro', 'p'),
      h(
        'div',
        { class: 'acts' },
        h('button', { class: 'main', onclick: () => void this.run(0) }, label('dt.quick')),
        h('button', { onclick: () => void this.run(20 * 60) }, label('dt.long')),
      ),
      pad,
    );
  }
  /** Flies the scenes once, or again and again until `limit` seconds have passed. */
  private async run(limit: number) {
    if (this.running) return;
    this.running = true;
    this.stop = false;
    show(this.root, false);
    show(this.bar, true);
    const { g } = this,
      { s } = g,
      rows: Row[] = [],
      t0 = performance.now(),
      at = () => (performance.now() - t0) / 1000;
    const check = selfCheck();
    this.report = {
      when: new Date().toISOString(),
      ...(await this.device()),
      flightModel: { ok: check.ok, metresOff: check.off, stepMs: r2(check.stepMs) },
      fingers: this.most,
      quality: g.set.v.quality,
      scenes: rows,
    };
    for (let i = 0; !this.stop && (limit ? at() < limit : i < SCENES.length); i++) {
      const c = SCENES[i % SCENES.length];
      this.now.textContent = `${limit ? Math.floor(at() / 60) + ' / ' + limit / 60 + ' min' : i + 1 + ' / ' + SCENES.length}  ${t(('p.' + c.id) as Key)}`;
      await g.start(c.id, c.o);
      if (this.stop) break;
      g.deck.mode('off');
      g.panels.hint('');
      s.rig.set(c.cam, true);
      const { ac, ap } = s.sim;
      if (c.id === 'takeoff') {
        g.controls.throttle = 1;
      } else if (ap.engage(ac)) {
        ap.toggleAlt(ac);
        ap.toggleHdg(ac);
        ap.speed = ac.cas;
      }
      await wait(2000);
      g.stats.reset();
      await wait(limit ? 14000 : 9000);
      if (this.stop || g.state !== 'flight') {
        if (!this.stop) continue;
        break;
      }
      const q = g.stats.read(),
        n = s.e.renderer.info.render;
      rows.push({
        scene: c.id,
        at: Math.round(at()),
        fps: r2(q.fps),
        low1: r2(q.low1),
        avg: r2(q.avg),
        p99: r2(q.p99),
        worst: r2(q.worst),
        missed: q.missed,
        gpu: Number.isNaN(g.governor.gpu) ? null : r2(g.governor.gpu),
        cpu: r2(g.stats.cpu),
        physics: r2(s.sim.stepMs * s.sim.lastSteps),
        draws: n.drawCalls,
        tris: n.triangles,
        w: s.e.width,
        h: s.e.height,
        level: g.governor.level,
        aim: Math.round(1000 / g.governor.target),
      });
    }
    show(this.bar, false);
    this.running = false;
    void g.toMenu();
    await wait(500);
    g.menu.open('none');
    this.results(rows);
    show(this.root, true);
  }
  /** What the browser says about itself. Anything it does not disclose is left out. */
  private async device() {
    const { g } = this,
      b = g.s.e.renderer.backend as unknown as {
        device?: GPUDevice & { adapterInfo?: GPUAdapterInfo };
        gl?: WebGL2RenderingContext;
      },
      d = b.device,
      L = d?.limits,
      probe = h('i', {
        style:
          'position:fixed;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)',
      });
    document.body.append(probe);
    const c = getComputedStyle(probe),
      safe = [c.paddingTop, c.paddingRight, c.paddingBottom, c.paddingLeft].map(parseFloat);
    probe.remove();
    const a = g.sound as unknown as { ctx?: AudioContext | null; error?: string } | null,
      k = a?.ctx,
      store = (() => {
        try {
          localStorage.setItem('raptor.t', '1');
          localStorage.removeItem('raptor.t');
          return true;
        } catch {
          return false;
        }
      })();
    return {
      browser: navigator.userAgent,
      installed: matchMedia('(display-mode: standalone)').matches,
      screen: { css: [innerWidth, innerHeight], ratio: devicePixelRatio, safe, orientation: screen.orientation?.type },
      touchPoints: navigator.maxTouchPoints,
      cores: navigator.hardwareConcurrency,
      gpu: {
        api: g.s.e.info.api,
        chosen: g.set.v.api,
        webgpuLeftBecause: verdict() ?? undefined,
        messages: faults.length ? faults : undefined,
        info: d?.adapterInfo
          ? { vendor: d.adapterInfo.vendor, architecture: d.adapterInfo.architecture, device: d.adapterInfo.device }
          : b.gl
            ? String(b.gl.getParameter(b.gl.RENDERER))
            : undefined,
        features: d ? [...d.features].sort() : undefined,
        limits: L
          ? {
              texture2D: L.maxTextureDimension2D,
              layers: L.maxTextureArrayLayers,
              sampled: L.maxSampledTexturesPerShaderStage,
              buffer: L.maxBufferSize,
              uniform: L.maxUniformBufferBindingSize,
            }
          : undefined,
      },
      audio: k
        ? {
            state: k.state,
            rate: k.sampleRate,
            latencyMs: r2((k.baseLatency + (k.outputLatency || 0)) * 1000),
            worklet: !!k.audioWorklet,
            error: a?.error || undefined,
          }
        : null,
      storage: store,
      wakeLock: 'wakeLock' in navigator,
      motionSensors: 'DeviceOrientationEvent' in globalThis,
    };
  }
  private results(rows: Row[]) {
    const n = (v: number | null, d = 1) => (v === null ? '\u2013' : v.toFixed(d)),
      cell = (v: string, tag: 'td' | 'th' = 'td') => h(tag, null, v),
      fm = this.report.flightModel as { ok: boolean; metresOff: number },
      au = this.report.audio as { state: string; rate: number } | null,
      gp = this.report.gpu as { api: string };
    const table = h(
      'table',
      null,
      h('tr', null, ...[t('dt.scene'), 'FPS', t('dt.low'), 'GPU ms', 'CPU ms', t('dt.res')].map((v) => cell(v, 'th'))),
      ...rows.map((r) =>
        h(
          'tr',
          null,
          cell(t(('p.' + r.scene) as Key)),
          cell(n(r.fps)),
          cell(n(r.low1)),
          cell(n(r.gpu)),
          cell(n(r.cpu)),
          cell(`${r.w}\u00d7${r.h}`),
        ),
      ),
    );
    const copy = h(
        'button',
        {
          class: 'main',
          onclick: async () => {
            const s = JSON.stringify(this.report, null, 1);
            try {
              await navigator.clipboard.writeText(s);
              this.g.panels.toast(t('copied'));
            } catch {
              text.value = s;
              text.hidden = false;
              text.select();
            }
          },
        },
        label('copy'),
      ),
      text = h('textarea', { readonly: true, hidden: true, rows: 6 });
    this.body.replaceChildren(
      h(
        'p',
        null,
        [
          gp.api,
          au ? `${t('audio')}: ${au.state}, ${au.rate / 1000} kHz` : '',
          `${t('dt.model')}: ${fm.ok ? 'OK' : '\u2717'} (${fm.metresOff.toExponential(1)} m)`,
          `${t('dt.fingers')}: ${this.most}`,
        ]
          .filter(Boolean)
          .join('  \u00b7  '),
      ),
      h('div', { class: 'acts' }, copy, h('button', { onclick: () => this.intro() }, label('back'))),
      text,
      rows.length ? table : label('dt.none', 'p'),
    );
  }
}
