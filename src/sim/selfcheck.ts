import { SURF } from './gear';
import type { SimWorld } from './gear';
import { Aircraft, newInput } from './aircraft';
import { Wind } from './wind';
import { hyp3 } from '../core/math';

/** Endpoint of the scripted flight below: east, up, north-south position in metres, airspeed in m/s, fuel in kg. Kept current by tests/selfcheck.test.ts. */
export const REFERENCE = [1974.44989, 2415.73176, 5556.79194, 325.25271, 3383.01679];
export interface SelfCheck {
  ok: boolean;
  /** distance from the reference endpoint in metres */
  off: number;
  end: number[];
  /** mean time of one 120 Hz step in ms */
  stepMs: number;
}

/**
 * Flies one minute of take-off, climb and hard turns with fixed inputs and compares the endpoint with the one recorded
 * under test. Browsers differ in the last digits of their mathematics; a sound flight model must not amplify that into metres.
 */
export function selfCheck(): SelfCheck {
  const ac = new Aircraft(),
    u = newInput(),
    wind = new Wind(),
    world: SimWorld = {
      ground: (_x, _z, o) => {
        o.h = 0;
        o.nx = 0;
        o.ny = 1;
        o.nz = 0;
        o.surf = SURF.CONCRETE;
        return o;
      },
      solid: () => false,
    },
    N = 60 * 120,
    t0 = performance.now();
  wind.settings = { speed: 0, from: 0, turbulence: 0, gust: 0 };
  ac.init({ pos: [0, 1.81, 0], heading: 0.7, speed: 0, fuel: 0.5 });
  ac.sys.sw.pbrake = false;
  u.gearDown = true;
  u.thrL = u.thrR = 1;
  for (let i = 0; i < N; i++) {
    const t = i / 120;
    u.pitch = t < 7 ? 0 : t < 13 ? 0.3 : t < 24 ? 0 : t < 34 ? 0.5 : t < 46 ? 0 : 0.35;
    u.roll = t > 20 && t < 21 ? 0.35 : t > 34 && t < 35 ? -0.35 : t > 46 && t < 47 ? 0.3 : 0;
    if (t > 12) u.gearDown = false;
    if (t > 40) u.thrL = u.thrR = 0.7;
    ac.step(1 / 120, u, world, wind);
    ac.events.length = 0;
  }
  const stepMs = (performance.now() - t0) / N,
    end = [...ac.pos, ac.tas, ac.fuel],
    off = hyp3(end[0] - REFERENCE[0], end[1] - REFERENCE[1], end[2] - REFERENCE[2]);
  return { ok: off < 1 && !ac.crashed, off, end, stepMs };
}
