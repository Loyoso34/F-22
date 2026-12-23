/** Annunciator panel on the right of the cockpit: what each lamp stands for and when it lights. */
import { CH } from '../sim/snapshot';
import type { Snapshot } from '../sim/snapshot';

const GREEN = [0.015, 0.42, 0.09],
  AMBER = [0.62, 0.22, 0.003],
  OFF = [0, 0, 0];
export interface StatusInput {
  parkBrake: boolean;
  autopilot: boolean;
}

/** Colour of every lamp by part name. `blink` is 1 or 0 in turn; all lamps are dark without electrical power. */
export function statusLamps(
  v: Snapshot,
  s: StatusInput,
  blink: number,
  set: (part: string, c: readonly number[]) => void,
) {
  const on = v[CH.ess] > 0.5,
    lamp = (id: string, c: readonly number[]) => set('lamp_st_' + id, on ? c : OFF),
    warn = (bad: boolean) => (bad ? AMBER : OFF),
    apu = v[CH.apu];
  lamp('apu', apu > 0.92 ? GREEN : apu > 0.02 && blink ? AMBER : OFF);
  lamp('genl', warn(v[CH.n2L] < 0.55));
  lamp('genr', warn(v[CH.n2R] < 0.55));
  lamp('hyd', warn(v[CH.hyd] < 0.55));
  lamp('canopy', warn(v[CH.canopy] > 0.02));
  lamp('park', warn(s.parkBrake));
  lamp('nws', v[CH.wow] > 0.5 && v[CH.legN] > 0.98 && v[CH.hyd] > 0.2 ? GREEN : OFF);
  lamp('spd', warn(v[CH.airbrake] > 0.05));
  lamp('ap', s.autopilot ? GREEN : OFF);
}
