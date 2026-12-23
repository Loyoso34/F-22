import { Synth } from './dsp/synth';
import type { AudioMessage } from './dsp/params';

declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, c: unknown): void;

/** Audio-thread shell around the synthesiser: output 0 is the stereo mix, output 1 feeds the reverberation. */
class RaptorProcessor extends AudioWorkletProcessor {
  private readonly synth = new Synth(sampleRate);
  private live = true;
  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent<AudioMessage | 'stop'>) => {
      if (e.data === 'stop') this.live = false;
      else this.synth.message(e.data);
    };
  }
  process(_in: Float32Array[][], out: Float32Array[][]) {
    const [m, s] = out;
    if (m?.length) this.synth.process(m[0], m[1] ?? m[0], s?.[0] ?? null, m[0].length);
    return this.live;
  }
}
registerProcessor('raptor', RaptorProcessor);
