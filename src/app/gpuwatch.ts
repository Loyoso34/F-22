import { setConsoleFunction } from 'three/webgpu';
import type { Settings } from './settings';

/**
 * WebGPU comes first and WebGL 2 draws the same picture. Whether the WebGPU of a browser really works only shows once the
 * shaders have been built and there is a picture. Until then it is on probation, and it is left, until browser or game
 * change, when it fails: a shader it does not take, an empty picture, refused commands, no answer at all.
 */
const KEY = 'raptor.webgpu';
/** The verdict holds for this version of the browser and this build of the game. */
const here = () => `${navigator.userAgent} ${import.meta.url.replace(/^.*\/|\?.*$/g, '')}`;

/** What three.js and the browser had to say about shaders, pipelines and commands, oldest first. */
export const faults: string[] = [];
let recent: number[] = [];
/** Called when refused commands go on: each takes its whole frame with it, so the picture stands still. */
let storm: ((why: string) => void) | null = null;
export const onStorm = (f: typeof storm) => (storm = f);

setConsoleFunction((type, message, ...more) => {
  const trace = more[0] as { isStackTrace?: boolean; getError(m: string): Error } | undefined;
  if (trace?.isStackTrace) console[type](trace.getError(message));
  else console[type](message, ...more);
  if (type !== 'error' || /device lost/i.test(message)) return;
  if (faults.length < 12) faults.push(message.slice(0, 600));
  const now = performance.now();
  recent = recent.filter((t) => now - t < 3000);
  if (recent.push(now) >= 12) storm?.(message);
});

/** Why WebGPU was left on this device, or null. */
export function verdict(): string | null {
  try {
    const r = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { here: string; why: string } | null;
    return r?.here === here() ? r.why : null;
  } catch {
    return null;
  }
}
/** The interface to ask for; undefined leaves it to the renderer, which takes WebGPU where there is one. */
export const wanted = (s: Settings): 'webgl2' | undefined =>
  s.api === 'webgl2' || (s.api === 'auto' && verdict() !== null) ? 'webgl2' : undefined;
/** Load the page again and draw with WebGL 2 from now on. */
export function leaveWebGpu(why: string) {
  console.warn('WebGPU given up:', why);
  try {
    localStorage.setItem(KEY, JSON.stringify({ here: here(), why: why.slice(0, 600) }));
    if (verdict() !== null) return location.reload();
  } catch {
    /* without storage the address has to remember it */
  }
  const u = new URL(location.href);
  u.searchParams.set('gl', '');
  location.replace(u);
}
