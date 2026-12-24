import type { Game } from '../app/game';
import { h } from '../ui/dom';

/** Developer read-out. Values the browser cannot supply are shown as n/a rather than estimated. */
export class Overlay {
  readonly el = h('div', { class: 'perf' });
  private t = 0;
  private on = false;
  constructor(private readonly g: Game) {}
  set visible(v: boolean) {
    this.on = v;
    this.el.classList.toggle('on', v);
  }
  update(dt: number) {
    if (!this.on || (this.t -= dt) > 0) return;
    this.t = 0.5;
    const { s, stats, governor } = this.g,
      r = stats.read(),
      i = s.e.renderer.info,
      m = i.memory as unknown as Record<string, number>,
      sim = s.sim,
      w = s.w;
    const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
    this.el.textContent = [
      `${s.e.info.api}  ${s.e.width}x${s.e.height}  L${governor.level}  aim ${Math.round(1000 / governor.target)}`,
      `fps ${r.fps.toFixed(1)}  1% ${r.low1.toFixed(1)}  avg ${r.avg.toFixed(2)} ms  p99 ${r.p99.toFixed(1)}`,
      `cpu ${stats.cpu.toFixed(2)} ms  gpu ${Number.isNaN(governor.gpu) ? 'n/a' : governor.gpu.toFixed(1) + ' ms'}  physics ${sim.stepMs.toFixed(3)} ms x${sim.lastSteps}`,
      `draws ${i.render.drawCalls}  tris ${(i.render.triangles / 1000).toFixed(0)}k`,
      `tiles ${w.tree.stats.drawn}  loading ${w.tree.loading}  jobs ${w.pool.pending}  ac LOD ${s.ac.currentLod}`,
      `geo ${m.geometries}  tex ${m.textures}  heap ${mem ? (mem.usedJSHeapSize / 1048576).toFixed(0) + ' MB' : 'n/a'}`,
    ].join('\n');
  }
}
