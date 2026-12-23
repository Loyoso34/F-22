import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Tilt } from '../src/input/gyro';

/** A phone in the hand: the attitude is given by gravity in screen axes and reported the way a browser does. */
class Phone {
  private hear: ((e: { beta: number; gamma: number }) => void) | null = null;
  constructor(private readonly angle: number) {
    const g = globalThis as unknown as Record<string, unknown>;
    g.DeviceOrientationEvent = class {
      static requestPermission = async () => 'granted';
    };
    g.screen = { orientation: { angle } };
    g.addEventListener = (n: string, f: (e: { beta: number; gamma: number }) => void) => {
      if (n === 'deviceorientation') this.hear = f;
    };
    g.removeEventListener = () => {
      this.hear = null;
    };
  }
  /** `lean`: 0 upright, 90 flat on the table; `roll`: right side down; both in degrees. */
  hold(lean: number, roll: number, times = 30) {
    const D = Math.PI / 180,
      x = Math.sin(roll * D),
      r = Math.cos(roll * D),
      y = -r * Math.cos(lean * D),
      z = -r * Math.sin(lean * D),
      a = this.angle * D;
    // from screen axes back to the portrait axes of the phone, then to the angles of the sensor event
    const px = x * Math.cos(a) + y * Math.sin(a),
      py = -x * Math.sin(a) + y * Math.cos(a),
      beta = Math.asin(-py),
      gamma = Math.atan2(px, -z);
    for (let i = 0; i < times; i++) this.hear?.({ beta: beta / D, gamma: gamma / D });
  }
}

const names = ['DeviceOrientationEvent', 'screen', 'addEventListener', 'removeEventListener'],
  keep: Record<string, unknown> = {};
beforeEach(() => {
  for (const n of names) keep[n] = (globalThis as unknown as Record<string, unknown>)[n];
});
afterEach(() => {
  for (const n of names) (globalThis as unknown as Record<string, unknown>)[n] = keep[n];
});

describe.each([
  ['left', 90],
  ['right', 270],
] as const)('tilt control, phone turned to the %s', (_name, angle) => {
  it('takes the attitude at the start as neutral, from the very first reading', async () => {
    const p = new Phone(angle),
      t = new Tilt();
    expect(await t.enable()).toBe(true);
    p.hold(40, 3, 1);
    expect(Math.abs(t.x)).toBeLessThan(1e-6);
    expect(Math.abs(t.y)).toBeLessThan(1e-6);
    p.hold(40, 3);
    expect(Math.abs(t.x)).toBeLessThan(0.01);
    expect(Math.abs(t.y)).toBeLessThan(0.01);
  });
  it('rolls right when the right side goes down', async () => {
    const p = new Phone(angle),
      t = new Tilt();
    await t.enable();
    p.hold(45, 0);
    p.hold(45, 14);
    expect(t.x).toBeCloseTo(0.5, 1);
    expect(Math.abs(t.y)).toBeLessThan(0.1);
    p.hold(45, -28);
    expect(t.x).toBeCloseTo(-1, 1);
  });
  it('pulls when the upper edge comes towards the pilot and pushes when it goes away', async () => {
    const p = new Phone(angle),
      t = new Tilt();
    await t.enable();
    p.hold(45, 0);
    p.hold(33, 0);
    expect(t.y).toBeCloseTo(0.5, 1);
    expect(Math.abs(t.x)).toBeLessThan(0.02);
    p.hold(57, 0);
    expect(t.y).toBeCloseTo(-0.5, 1);
  });
  it('can be centred again', async () => {
    const p = new Phone(angle),
      t = new Tilt();
    await t.enable();
    p.hold(45, 0);
    p.hold(25, 10);
    t.recentre();
    p.hold(25, 10);
    expect(Math.abs(t.x) + Math.abs(t.y)).toBeLessThan(0.01);
  });
});

it('stays off when the player refuses', async () => {
  new Phone(90);
  (
    globalThis as unknown as { DeviceOrientationEvent: { requestPermission: () => Promise<string> } }
  ).DeviceOrientationEvent.requestPermission = async () => 'denied';
  const t = new Tilt();
  expect(await t.enable()).toBe(false);
  expect(t.on).toBe(false);
});
