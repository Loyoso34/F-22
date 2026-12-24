/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { WEATHER } from '../src/weather/environment';
import { Country } from '../src/world/country';
import { AIRFIELDS, TOWNS } from '../src/world/design';
import { WORLD_FILES, decodeWorld } from '../src/world/protocol';
import { WorldShape } from '../src/world/shape';

let S: WorldShape, C: Country;
beforeAll(async () => {
  const f: Record<string, Uint8Array> = {};
  for (const n of WORLD_FILES)
    f[n] = new Uint8Array(readFileSync(new URL('../public/assets/world/' + n, import.meta.url)));
  S = new WorldShape(await decodeWorld(f));
  C = new Country(S);
});

describe('clouds over high country', () => {
  it('leave room above every runway and every town in every weather', () => {
    const places = [...AIRFIELDS.map((a) => [a.runways[0].x, a.runways[0].z]), ...TOWNS.map((t) => [t.x, t.z])];
    for (const w of Object.values(WEATHER))
      for (const [x, z] of places) {
        const room = C.at(x * 1000, z * 1000)[0] + w.base - Math.max(0, S.at(x * 1000, z * 1000));
        expect(room, `${x} ${z}`).toBeGreaterThan(w.base * 0.75);
      }
  });
  it('are where they always were along the coast', () => {
    const places = [
      [14, -14.6],
      [0, 0],
      [-11.2, -3.7],
      [24, 3.5],
      [40, 40],
    ];
    for (const [x, z] of places) expect(C.at(x * 1000, z * 1000)[0]).toBeLessThan(15);
  });
  it('rise and sink slowly on the way from the sea across the mountains into the desert', () => {
    let steepest = 0,
      kink = 0,
      last = C.at(40000, -20000)[0],
      slope = 0;
    for (let x = 39900; x > -230000; x -= 100) {
      const h = C.at(x, -20000)[0],
        s = (h - last) / 100;
      steepest = Math.max(steepest, Math.abs(s));
      kink = Math.max(kink, Math.abs(s - slope));
      last = h;
      slope = s;
    }
    expect(steepest).toBeLessThan(0.12); // metres per metre: 36 m/s at 300 m/s
    expect(steepest).toBeGreaterThan(0.02);
    expect(kink).toBeLessThan(0.004);
  });
  it('take the colour of the ground: dark blue at sea, dark green over woods, red in the canyons, bright over the dry lake', () => {
    const at = (x: number, z: number) => [...C.at(x * 1000, z * 1000)].slice(1),
      [sea, woods, canyon, lake] = [at(60, 20), at(-45, -20), at(-180, 4), at(-168, 52)];
    expect(sea[2]).toBeGreaterThan(sea[0] * 2);
    expect(woods[1]).toBeGreaterThan(Math.max(woods[0], woods[2]) * 1.4);
    expect(canyon[0]).toBeGreaterThan(canyon[2] * 2.5);
    expect(lake[1]).toBeGreaterThan(sea[1] * 4);
    for (const c of [sea, woods, canyon, lake].flat()) expect(c > 0.01 && c < 0.6).toBe(true);
  });
});
