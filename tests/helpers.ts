import { Aircraft, newInput } from '../src/sim/aircraft';
import { SURF } from '../src/sim/gear';
import type { SimWorld } from '../src/sim/gear';
import { Wind } from '../src/sim/wind';
import { isa } from '../src/sim/isa';

export const flat = (h = 0): SimWorld => ({
  ground(_x, _z, o) {
    o.h = h;
    o.nx = 0;
    o.ny = 1;
    o.nz = 0;
    o.surf = SURF.CONCRETE;
    return o;
  },
  solid: () => false,
});
export function rig(
  o: {
    alt?: number;
    mach?: number;
    kcas?: number;
    fuel?: number;
    throttle?: number;
    heading?: number;
    gearDown?: boolean;
    bank?: number;
    ground?: boolean;
    running?: boolean;
    wind?: number;
  } = {},
) {
  const ac = new Aircraft(),
    u = newInput(),
    w = new Wind(),
    world = flat(0);
  w.settings = { speed: o.wind ?? 0, from: 90, turbulence: 0, gust: 0 };
  if ((o.wind ?? 0) === 0)
    w.meanAt = (_a, _b, out) => {
      out[0] = out[1] = out[2] = 0;
      return out;
    };
  const alt = o.ground ? 1.81 : (o.alt ?? 3000);
  const V = o.ground ? 0 : (o.mach ?? 0.7) * isa(alt).a;
  ac.init({
    pos: [0, alt, 0],
    heading: o.heading ?? 0,
    speed: V,
    fuel: o.fuel ?? 0.6,
    throttle: o.throttle,
    gearDown: o.gearDown,
    bank: o.bank,
    running: o.running,
  });
  u.thrL = u.thrR = o.throttle ?? ac.thr[0];
  u.gearDown = ac.gear.down;
  if (o.ground) ac.sys.sw.pbrake = false;
  const run = (sec: number, f?: (t: number) => void, dt = 1 / 120) => {
    const n = Math.round(sec / dt);
    for (let i = 0; i < n; i++) {
      f?.(i * dt);
      ac.step(dt, u, world, w);
      ac.events.length = Math.min(ac.events.length, 40);
    }
  };
  return { ac, u, w, world, run };
}
