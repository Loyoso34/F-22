import type { SettingsStore } from '../app/settings';
import type { Session } from '../app/session';
import type { Sound } from '../app/game';
import { Director } from './director';
import type { AudioMessage } from './dsp/params';
import { Synth } from './dsp/synth';
import workletUrl from './worklet.ts?worker&url';

/** Echo of open country and distant walls: noise that darkens as it dies away, with two late slaps. */
function echo(ctx: BaseAudioContext): AudioBuffer {
  const n = Math.floor(ctx.sampleRate * 2.6),
    b = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    let y = 0,
      s = 7 + c * 12;
    for (let i = 0; i < n; i++) {
      const t = i / ctx.sampleRate;
      s = (s * 48271) % 2147483647;
      const w =
        (s / 1073741823.5 - 1) *
        (Math.exp(-t / 0.42) +
          0.5 * Math.exp(-(((t - 0.31 - c * 0.04) / 0.03) ** 2)) +
          0.3 * Math.exp(-(((t - 0.74 + c * 0.05) / 0.05) ** 2))) *
        Math.min(1, t / 0.012);
      y += (w - y) * (0.5 * Math.exp(-t / 0.5) + 0.04);
      d[i] = y * 0.05;
    }
  }
  return b;
}

/** Owns the audio context. Nothing exists before the first tap, as Safari demands; every later tap revives a context the system has paused. */
export class AudioEngine implements Sound {
  readonly director = new Director();
  ctx: AudioContext | null = null;
  error = '';
  private want = true;
  constructor(s: Session, set: SettingsStore) {
    set.on((v) => {
      const V = this.director.volume;
      V.master = v.master;
      V.engine = v.engine;
      V.systems = v.systems;
      V.ambience = v.ambience;
    });
    s.followers.push(this.director);
    const wake = () => {
      if (this.ctx && this.want && this.ctx.state !== 'running') void this.ctx.resume().catch(() => {});
    };
    for (const e of ['pointerdown', 'pointerup', 'touchend', 'click'])
      addEventListener(e, wake, { passive: true, capture: true });
  }
  unlock() {
    if (this.ctx) return;
    const AC = globalThis.AudioContext;
    if (!AC) return;
    // play even when the ring switch is off: the player has just asked for sound
    try {
      const s = (navigator as unknown as { audioSession?: { type: string } }).audioSession;
      if (s) s.type = 'playback';
    } catch {
      /* not offered by this browser */
    }
    const ctx = (this.ctx = new AC({ latencyHint: 'interactive' }));
    void ctx.resume().catch(() => {});
    this.build(ctx).catch((e) => {
      this.error = String(e);
      console.warn('audio', e);
    });
  }
  private async build(ctx: AudioContext) {
    const out = ctx.createGain(),
      wet = ctx.createConvolver();
    wet.normalize = false;
    wet.buffer = echo(ctx);
    out.gain.value = 0;
    out.connect(ctx.destination);
    wet.connect(out);
    out.gain.setTargetAtTime(1, ctx.currentTime + 0.1, 0.25);
    if (ctx.audioWorklet) {
      await ctx.audioWorklet.addModule(workletUrl);
      const n = new AudioWorkletNode(ctx, 'raptor', {
        numberOfInputs: 0,
        numberOfOutputs: 2,
        outputChannelCount: [2, 1],
      });
      n.connect(out, 0);
      n.connect(wet, 1);
      n.onprocessorerror = () => {
        this.error = 'processor stopped';
      };
      this.director.send = (m: AudioMessage) => n.port.postMessage(m);
    } else {
      // no worklet outside secure pages: run the same synthesiser on the main thread
      const syn = new Synth(ctx.sampleRate),
        n = ctx.createScriptProcessor(2048, 0, 2);
      n.onaudioprocess = (e) => syn.process(e.outputBuffer.getChannelData(0), e.outputBuffer.getChannelData(1), null);
      n.connect(out);
      this.director.send = (m) => syn.message(m);
    }
  }
  /** Pause with the page: suspends the audio hardware and saves power. */
  active(on: boolean) {
    this.want = on;
    if (!this.ctx) return;
    void (on ? this.ctx.resume() : this.ctx.suspend()).catch(() => {});
  }
  tick(kind: 'tap' | 'switch' | 'detent') {
    this.director.shot(kind, kind === 'tap' ? 0.5 : 0.8);
  }
}
