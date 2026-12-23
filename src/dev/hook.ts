/** Automation interface, loaded only with `?dev`. Lets tests fly the shipped build and read back its state. */
import type { Game } from '../app/game';
import type { StartOptions } from '../app/session';
import type { PresetId } from '../app/presets';
import type { CamMode } from '../camera/rig';
import type { PilotInput } from '../sim/aircraft';
import { CH } from '../sim/snapshot';
import type { Channel } from '../sim/snapshot';

export type Step = { t: number } & Partial<PilotInput>;
export function install(g: Game) {
  const s = g.s,
    v = (c: Channel) => s.view[CH[c]],
    pause = () => new Promise<void>((r) => setTimeout(r, 0));
  const state = () => ({
    state: g.state,
    x: v('x'),
    y: v('y'),
    z: v('z'),
    agl: v('agl'),
    kias: v('cas') / 0.514444,
    mach: v('mach'),
    nz: v('nz'),
    alpha: v('alpha') * 57.29578,
    beta: v('beta') * 57.29578,
    hdg: s.data.hdg,
    pitch: s.data.pitch * 57.29578,
    roll: s.data.roll * 57.29578,
    vs: v('vs'),
    fuel: v('fuel'),
    n2: [v('n2L'), v('n2R')],
    ab: [v('abL'), v('abR')],
    lever: v('levL'),
    gear: [v('legN'), v('legL'), v('legR')],
    wow: v('wow'),
    crashed: v('crashed'),
    alerts: s.data.alerts.map((a) => a.id),
    cam: s.rig.mode,
    input: { ...s.sim.input },
    draws: s.e.renderer.info.render.drawCalls,
    tris: s.e.renderer.info.render.triangles,
  });
  /** Fly a control script without drawing. Inputs hold until the next entry. */
  const fly = async (sec: number, script: Step[] = [], dt = 1 / 60) => {
    g.manual = true;
    let i = 0;
    for (let t = 0; t < sec; t += dt) {
      while (i < script.length && script[i].t <= t) {
        const { t: _t, ...u } = script[i++];
        Object.assign(s.sim.input, u);
        if (u.thrL !== undefined) g.controls.throttle = u.thrL;
      }
      s.frame(dt, false);
      if (Math.round(t / dt) % 90 === 0) await pause();
    }
    return state();
  };
  /** Let streaming finish with time stopped, then draw a few frames. */
  const settle = async (frames = 4, limit = 20000) => {
    g.manual = true;
    const p = s.paused,
      keep = s.w.uploadsPerFrame;
    s.paused = true;
    s.w.uploadsPerFrame = 1000;
    const t0 = performance.now();
    let q = 0;
    while (q < 3 && performance.now() - t0 < limit) {
      s.w.update(0.016, s.time);
      q = s.w.tree.loading === 0 && s.w.pool.pending === 0 ? q + 1 : 0;
      await new Promise((r) => setTimeout(r, 15));
    }
    s.paused = p;
    s.e.cut();
    for (let i = 0; i < frames; i++) {
      g.step(1 / 60);
      await new Promise((r) => requestAnimationFrame(r));
    }
    s.w.uploadsPerFrame = keep;
    await (s.e.renderer.backend as unknown as { device?: GPUDevice }).device?.queue.onSubmittedWorkDone();
    return state();
  };
  Object.assign(window, {
    raptor: {
      g,
      s,
      state,
      fly,
      settle,
      start: (id: PresetId, o?: StartOptions) => g.start(id, o),
      camera: (m: CamMode) => {
        s.rig.set(m, true);
        s.e.cut();
      },
      manual: (on: boolean) => {
        g.manual = on;
      },
    },
  });
}
