import './ui/ui.css';
import { AssetLoader } from './core/assets';
import { BootScreen } from './app/boot';
import { Game, RESTORE_KEY } from './app/game';
import { attachFollowers } from './app/followers';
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
  try {
    const canvas = document.getElementById('view') as HTMLCanvasElement,
      loader = new AssetLoader();
    loader.expect(__ASSET_SIZES__);
    loader.onProgress = (f) => boot.set('assets', f);
    const session = await Session.create(
      canvas,
      loader,
      { shadowAir: 2048, shadowWorld: 1536, samples: 4, force: query.has('gl') ? 'webgl2' : undefined },
      (id) => {
        if (id === 'gpu' || id === 'assets' || id === 'world' || id === 'aircraft') boot.set(id, 1);
      },
    );
    await Promise.all([attachFollowers(session), session.fields.load((f) => boot.set('fields', f))]);
    session.build();
    const game = new Game(session, settings, document.getElementById('ui')!);
    game.sound = new AudioEngine(session, settings);
    game.resize();
    watchGpu(session, boot, game);
    game.blind = query.has('blind');
    game.onStream = (f) => boot.set('stream', f);
    const menu = game.toMenu(true);
    game.hold = true;
    game.run();
    if (!game.blind || query.has('warm')) await session.warmup((f) => boot.set('shaders', f * 0.98));
    await menu;
    await game.firstFrames();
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
    boot.fail(e instanceof Error ? e.message : String(e));
  }
}

/** iOS may take the GPU away from a page in the background. The page then reloads itself into the same flight. */
function watchGpu(s: Session, boot: BootScreen, game: Game) {
  const lost = (why: string) => {
    game.saveState();
    const now = Date.now(),
      n = JSON.parse(sessionStorage.getItem('raptor.lost') ?? '[]').filter((x: number) => now - x < 90000) as number[];
    n.push(now);
    sessionStorage.setItem('raptor.lost', JSON.stringify(n));
    if (n.length > 2) boot.fail(why);
    else if (document.hidden) document.addEventListener('visibilitychange', () => location.reload(), { once: true });
    else location.reload();
  };
  const d = (s.e.renderer.backend as unknown as { device?: GPUDevice }).device;
  if (d?.lost)
    void d.lost.then((i) => {
      if (i.reason !== 'destroyed') lost(i.message || 'GPU device lost');
    });
  s.e.renderer.domElement.addEventListener('webglcontextlost', () => lost('WebGL context lost'));
}
/** The flight to go on with: after a lost GPU, or when the system closed the page while it was in the background. A reload by the player starts at the menu. */
function restore(): { preset: PresetId; o: StartOptions } | null {
  try {
    const r = JSON.parse(sessionStorage.getItem(RESTORE_KEY) ?? 'null') as {
        preset: PresetId;
        o: StartOptions;
        hidden: boolean;
      } | null,
      lost = JSON.parse(sessionStorage.getItem('raptor.lost') ?? '[]') as number[];
    sessionStorage.removeItem(RESTORE_KEY);
    return r && (r.hidden || (lost.length > 0 && Date.now() - lost[lost.length - 1] < 60000)) ? r : null;
  } catch {
    return null;
  }
}
void main();
