import './ui/ui.css';
import { AssetLoader, LoadError } from './core/assets';
import { BootScreen } from './app/boot';
import { Game, RESTORE_KEY } from './app/game';
import { attachFollowers } from './app/followers';
import { faults, leaveWebGpu, onStorm, wanted } from './app/gpuwatch';
import { AudioEngine } from './audio/engine';
import { setLang, t } from './app/i18n';
import { Session } from './app/session';
import { SettingsStore } from './app/settings';
import { icon } from './ui/icons';
import { label } from './ui/widgets';
import type { StartOptions } from './app/session';
import type { PresetId } from './app/presets';

declare const __ASSET_SIZES__: Record<string, number>;
const query = new URLSearchParams(location.search);

async function main() {
  const settings = new SettingsStore();
  settings.on((v, k) => {
    if (k === null || k === 'lang') setLang(v.lang);
  });
  const boot = new BootScreen();
  document.getElementById('turn')!.append(icon('phone'), label('rotate'));
  const supported = 'gpu' in navigator || !!document.createElement('canvas').getContext('webgl2');
  if (!supported) {
    boot.fail(t('nogpu'));
    return;
  }
  const force = query.has('gl') ? 'webgl2' : wanted(settings.v);
  /** WebGPU is in use and WebGL 2 may still take over */
  let trial = !force && 'gpu' in navigator && settings.v.api === 'auto';
  const leave = (why: string) => {
    clearInterval(dog);
    leaveWebGpu(why);
  };
  // No need to load to the end once a shader has been refused; and building them can also end in silence. Seconds are counted
  // here and not read off a clock, which goes on while the system holds a page in the background.
  let still = 0,
    moves = -1;
  const dog = setInterval(() => {
    if (trial && faults.length) leave(faults[0]);
    else if (document.hidden || boot.waiting === 'assets' || boot.moves !== moves) still = 0;
    else if (trial && ++still > 60) leave('no answer while loading: ' + boot.waiting);
    moves = boot.moves;
  }, 1000);
  try {
    const canvas = document.getElementById('view') as HTMLCanvasElement,
      loader = new AssetLoader();
    loader.expect(__ASSET_SIZES__);
    loader.onProgress = (f) => boot.set('assets', f);
    const session = await Session.create(
      canvas,
      loader,
      { shadowAir: 2048, shadowWorld: 1536, samples: 4, force },
      (id) => {
        if (id === 'gpu' || id === 'assets' || id === 'world' || id === 'aircraft') boot.set(id, 1);
      },
    );
    trial &&= session.e.info.api === 'webgpu';
    await Promise.all([attachFollowers(session), session.fields.load((f) => boot.set('fields', f))]);
    session.build();
    const game = new Game(session, settings, document.getElementById('ui')!);
    game.sound = new AudioEngine(session, settings);
    game.resize();
    watchGpu(session, boot, game, trial);
    game.blind = query.has('blind');
    game.onStream = (f) => boot.set('stream', f);
    const menu = game.toMenu(true);
    game.hold = true;
    game.run();
    if (!game.blind || query.has('warm')) await session.warmup((f) => boot.set('shaders', f * 0.95));
    await menu;
    await game.firstFrames((f) => boot.set('shaders', 0.95 + f * 0.04));
    if (trial && !game.blind) {
      const lit = await session.e.lit();
      if (faults.length || lit < 0.5) return leave(faults[0] ?? `empty picture (${lit.toFixed(2)})`);
    }
    clearInterval(dog);
    boot.set('shaders', 1);
    boot.set('stream', 1);
    game.onStream = undefined;
    if (query.has('dev')) (await import('./dev/hook')).install(game);
    const back = restore();
    await boot.ready();
    game.sound?.unlock();
    boot.close();
    if (back) {
      await game.start(back.preset, back.o);
      game.panels.toast(t('restored'));
    }
  } catch (e) {
    console.error(e);
    clearInterval(dog);
    const why = e instanceof Error ? e.message : String(e);
    if (trial && !(e instanceof LoadError)) leave(why);
    else boot.fail(why);
  }
}

/** iOS may take the GPU away from a page in the background. The page then reloads itself into the same flight. */
function watchGpu(s: Session, boot: BootScreen, game: Game, trial: boolean) {
  const lost = (why: string) => {
    game.goOn = true;
    game.saveState();
    if (document.hidden) {
      document.addEventListener('visibilitychange', () => location.reload(), { once: true });
      return;
    }
    // in the foreground it should not happen at all
    const now = Date.now(),
      n = JSON.parse(sessionStorage.getItem('raptor.lost') ?? '[]').filter((x: number) => now - x < 90000) as number[];
    n.push(now);
    sessionStorage.setItem('raptor.lost', JSON.stringify(n));
    if (n.length > 2) boot.fail(why);
    else if (n.length > 1 && trial) leaveWebGpu(why);
    else location.reload();
  };
  // the reason tells little: Safari calls it `destroyed`, as if the page had done it, also when the system has taken the device away
  const d = (s.e.renderer.backend as unknown as { device?: GPUDevice }).device;
  if (d?.lost)
    void d.lost.then((i) => {
      if (!game.leaving) lost(i.message || 'GPU device lost');
    });
  s.e.renderer.domElement.addEventListener('webglcontextlost', () => lost('WebGL context lost'));
  // drawing has stopped for good: go on with the other interface, or say so
  game.onBroken = (why) => {
    onStorm(null);
    game.goOn = true;
    game.saveState();
    if (trial) leaveWebGpu(why);
    else boot.fail(why);
  };
  if (trial) onStorm(game.onBroken);
}
/** The flight to go on with: after a lost GPU, or when the system closed the page while it was in the background. A reload by the player starts at the menu. */
function restore(): { preset: PresetId; o: StartOptions } | null {
  try {
    const r = JSON.parse(sessionStorage.getItem(RESTORE_KEY) ?? 'null') as {
      preset: PresetId;
      o: StartOptions;
      resume: boolean;
    } | null;
    sessionStorage.removeItem(RESTORE_KEY);
    return r?.resume ? r : null;
  } catch {
    return null;
  }
}
void main();
