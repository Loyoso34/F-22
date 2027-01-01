/** What serves the aircraft at Meridian International keeps apart from them, from the bridges and from each other. */
import { describe, expect, it } from 'vitest';
import { MeshBuf } from '../src/city/mesh';
import { feet, wheels } from '../src/airfield/hub/bridge';
import * as gear from '../src/airfield/hub/gear';
import { NARROW, NOSE, STANDS, WIDE } from '../src/airfield/hub/plan';
import { between, rect, Room } from '../src/airfield/hub/room';
import type { Size } from '../src/airfield/hub/room';
import { ROAD, toRoad, WIDE as WIDTH } from '../src/airfield/hub/roads';
import { bridges, fixed, stands } from '../src/airfield/hub/stands';
import { LightList } from '../src/render/lights';

const { SIZE } = gear;
/** Metres to the left, the right, the front and the back that a thing reaches. */
function extent(make: (b: MeshBuf) => void) {
  const b = new MeshBuf(1);
  b.frame(0, 0, 0, 0);
  make(b);
  const { pos } = b.done(),
    e = [0, 0, 0, 0];
  for (let i = 0; i < pos.length; i += 4) {
    const x = pos[i] / 64,
      z = pos[i + 2] / 64;
    e[0] = Math.max(e[0], -x);
    e[1] = Math.max(e[1], x);
    e[2] = Math.max(e[2], -z);
    e[3] = Math.max(e[3], z);
  }
  return e;
}
describe('equipment on the aprons', () => {
  it('stays within the ground it claims', () => {
    const all: [keyof typeof SIZE | 'steps', (b: MeshBuf) => void, Size?][] = [
      ['tug', (b) => gear.tug(b, 28)],
      ['cart', (b) => gear.cart(b, 25, 3)],
      ['belt', (b) => gear.belt(b, 25, 2.7)],
      ['loader', (b) => gear.loader(b, 25, 2.9)],
      ['catering', (b) => gear.catering(b, 25, 5)],
      ['dolly', (b) => gear.dolly(b, 25, 2)],
      ['power', (b) => gear.power(b, 25)],
      ['pushback', (b) => gear.pushback(b, 60)],
      ['bus', (b) => gear.bus(b, 25)],
      ['dispenser', (b) => gear.dispenser(b, 24)],
      ['cone', (b) => gear.cone(b, 0, 0)],
      ['steps', (b) => gear.steps(b, 25, 3.35), gear.stepsSize(3.35)],
    ];
    expect(all.length).toBe(Object.keys(SIZE).length + 1);
    for (const [name, make, size = SIZE[name as keyof typeof SIZE]] of all) {
      const e = extent(make);
      size.forEach((s, i) => {
        // bars for towing reach under what is in front
        if (i === 2 && (name === 'cart' || name === 'dolly' || name === 'power')) return;
        expect(e[i], `${name} ${i}`).toBeLessThan(s + 0.02);
        expect(e[i], `${name} ${i}`).toBeGreaterThan(s - 0.35);
      });
    }
  });
  it('is measured rightly', () => {
    const box: Size = [1, 1, 2, 2];
    expect(between(rect(0, 0, 0, box), rect(5, 0, 0, box))).toBeCloseTo(3);
    expect(between(rect(0, 0, 0, box), rect(5, 0, Math.PI / 2, box))).toBeCloseTo(2);
    expect(between(rect(0, 0, 0.4, box), rect(0.5, 0.5, 1.4, box))).toBeLessThan(0);
    // 3 m to the front of something that looks east
    const p = rect(0, 0, Math.PI / 2, [1, 1, 3, 0]);
    expect([p.x, p.z]).toEqual([1.5, expect.closeTo(0)]);
    const room = new Room();
    room.take([rect(0, 0, 0, [2, 2, 40, 40])]);
    expect(room.free([rect(3.5, 38, 0, box)], 0.4)).toBe(true);
    expect(room.free([rect(3.5, 38, 0, box)], 0.6)).toBe(false);
  });
  it('leaves nothing standing in anything else', () => {
    const room = new Room();
    stands(
      (ox, oz, f) =>
        f({ b: new MeshBuf(1), far: new MeshBuf(1), skip: [], L: new LightList(), S: [], M: [], ox, oz, y: 0 }),
      [],
      room,
    );
    const l = room.all,
      first = STANDS.reduce((n, s) => n + fixed(s).length, 0);
    expect(l.length - first).toBeGreaterThan(900);
    for (let j = first; j < l.length; j++)
      for (let i = 0; i < j; i++)
        if (Math.abs(l[i].x - l[j].x) < 40 && Math.abs(l[i].z - l[j].z) < 40 && between(l[i], l[j]) < -0.01)
          throw new Error(`${l[i].x.toFixed(1)}, ${l[i].z.toFixed(1)} and ${l[j].x.toFixed(1)}, ${l[j].z.toFixed(1)}`);
  });
  it('has bridges beside the road along the walls, with wheels where the ground is painted', () => {
    for (const s of STANDS) {
      expect(bridges(s).length > 0).toBe(s.wall > 0);
      for (const [post, door, rest] of bridges(s)) {
        expect(post[1] - 1.3, s.name).toBeGreaterThan(ROAD + WIDTH / 2 - NOSE);
        // nor does a foot stand in the bend where a pier begins
        const [c, n] = [Math.cos(s.hdg), Math.sin(s.hdg)];
        expect(toRoad(s.x + post[0] * c - post[1] * n, s.z + post[0] * n + post[1] * c), s.name).toBeGreaterThan(
          WIDTH / 2 + 1.3,
        );
        // the cab stops short of the door, and waits clear of the engine of an aircraft that rolls in
        const [a, e] = [wheels(post, rest), wheels(post, door)],
          q = s.wide ? WIDE : NARROW,
          engine = rect(-5.87 * q.k, q.long * 0.34, 0, [1.2 * q.k, 1.2 * q.k, q.long * 0.34, 5 * q.k]);
        expect(Math.hypot(a[0] - e[0], a[1] - e[1])).toBeGreaterThan(5);
        for (const [x, z, turn, size] of feet(post, rest, 5))
          expect(between(engine, rect(x, z, turn, size)), s.name).toBeGreaterThan(2);
      }
    }
  });
});
