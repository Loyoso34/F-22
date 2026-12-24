import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { AtmosphereModel } from '../src/render/atmosphere/model';
import { Skylight } from '../src/render/skylight';
import type { SkyState, Surround } from '../src/render/skylight';
import { nearShare } from '../src/app/bounce';

const model = new AtmosphereModel({ mie: 7, fog: 0, fogH: 0.12 });
const state = (elevation: number, o: Partial<SkyState> = {}, deck: Partial<SkyState['deck']> = {}): SkyState => ({
  sun: new THREE.Vector3(Math.cos((elevation * Math.PI) / 180), Math.sin((elevation * Math.PI) / 180), 0),
  sunE: new THREE.Color(1, 0.985, 0.955),
  moon: new THREE.Vector3(0, -1, 0),
  moonE: new THREE.Color(0, 0, 0),
  glow: 1e-7,
  albedo: [0.1, 0.12, 0.08],
  town: 0,
  land: 0,
  ...o,
  deck: { base: 1, cover: 0, above: 0, cirrus: 0, closed: 0, gloom: 0, ...deck },
});
const at = (h: number, s: SkyState) => {
  const q = new Skylight(model);
  q.update(h, s);
  return q;
};
/** Light on a surface facing (x, y, z), as the shader works it out. */
const on = ({ sh }: Surround, [x, y, z]: number[]) => {
  const f = [1, y, z, x, x * y, y * z, 3 * z * z - 1, x * z, x * x - y * y];
  return [0, 1, 2].map((k) => sh.reduce((a, c, j) => a + c.getComponent(k) * f[j], 0));
};

describe('sky light', () => {
  it('reaches the country unchanged, however high the camera climbs', () => {
    for (const el of [5, 20, 60]) {
      const low = at(0.05, state(el)),
        high = at(12, state(el, {}, { above: 1 }));
      for (const n of [
        [0, 1, 0],
        [1, 0, 0],
        [0, -1, 0],
      ])
        on(high.country, n).forEach((v, k) => expect(v).toBeCloseTo(on(low.country, n)[k], 8));
    }
  });
  it('is several times weaker at 12 km than on the ground, red most of all', () => {
    const { country, camera } = at(12, state(40)),
      r = country.up.map((v, k) => v / camera.up[k]);
    expect(r[0]).toBeGreaterThan(6);
    expect(r[1]).toBeGreaterThan(4);
    expect(r[2]).toBeGreaterThan(2.5);
    expect(r[0]).toBeGreaterThan(r[2] * 1.4);
  });
  it('is the same for both close to the ground', () => {
    const { country, camera } = at(0.01, state(25, {}, { cover: 0.3, cirrus: 0.3 }));
    for (const n of [
      [0, 1, 0],
      [0.6, 0, 0.8],
    ])
      on(country, n).forEach((v, k) => expect(on(camera, n)[k] / v).toBeCloseTo(1, 1));
  });
  it('fades with height in the mountains as the atmosphere model says', () => {
    for (const el of [8, 30, 60]) {
      const s = state(el),
        q = at(0.05, s),
        sea = at(0.002, s).camera.up;
      for (const h of [0.7, 2.5, 4])
        at(h, s).camera.up.forEach((v, k) => expect(q.ratio(h, k) / (v / sea[k])).toBeCloseTo(1, 1));
    }
  });
  it('lights an aircraft from below with haze as well as ground', () => {
    const s = state(40),
      under = on(at(12, s).camera, [0, -1, 0]),
      bare = on(at(0.01, s).camera, [0, -1, 0]);
    // blue haze lies in front of the ground, and takes a little of its red
    expect(under[2]).toBeGreaterThan(1.3 * bare[2]);
    expect(under[2] / under[0]).toBeGreaterThan(1.3 * (bare[2] / bare[0]));
    under.forEach((v) => expect(v).toBeLessThan(0.12));
  });
  it('lights the underside of the clouds alike wherever the camera is, and leaves out the town below it', () => {
    const low = at(0.1, state(40)),
      same = [at(12, state(40, {}, { above: 1 })), at(0.1, state(40, { town: 0.4 }))];
    for (const q of same) q.under.forEach((v, k) => expect(v).toBeCloseTo(low.under[k], 8));
    // over dark woods much of it is haze, under a closed deck there is next to nothing
    const woods = at(0.1, state(40, { albedo: [0.03, 0.047, 0.018] }));
    expect(woods.under[2]).toBeGreaterThan(1.5 * woods.country.ground[2]);
    expect(at(0.1, state(40, {}, { cover: 1, closed: 1, gloom: 0.9 })).under[1]).toBeLessThan(0.3 * low.under[1]);
  });
  it('takes its colour from the ground right below only while that fills the view', () => {
    expect(nearShare(2)).toBeGreaterThan(0.99);
    expect(nearShare(300)).toBeGreaterThan(0.95);
    expect(nearShare(15000)).toBeLessThan(0.03);
    for (let h = 2; h < 18000; h *= 1.1) expect(nearShare(h * 1.1)).toBeLessThanOrEqual(nearShare(h));
  });
  it('gives sound figures at every hour, height and weather', () => {
    for (const el of [-90, -40, -19, -18, -8, -3, 0, 2, 12, 90])
      for (const moon of [-1, 0.6])
        for (const h of [0.002, 1.2, 4, 12, 18.5])
          for (const land of [0, 1.3])
            for (const [cover, closed, above] of [
              [0, 0, 1],
              [0.45, 0, 1],
              [0.9, 1, 0],
              [0.9, 1, 0.5],
            ]) {
              const day = el > -18.7,
                q = at(
                  Math.max(h, land),
                  state(
                    el,
                    {
                      // as `RenderEngine.lighting` does it: far below the horizon the sun goes out, and a night is exposed for longer
                      sunE: new THREE.Color(1, 0.985, 0.955).multiplyScalar(day ? 1 : 0),
                      moon: new THREE.Vector3(Math.sqrt(1 - moon * moon), moon, 0),
                      moonE: new THREE.Color(0.78, 0.88, 1).multiplyScalar(moon > 0 ? 2e-6 : 0),
                      land,
                    },
                    { cover, closed, above, gloom: closed * 0.8, cirrus: 0.3 },
                  ),
                ),
                what = `sun ${el}, moon ${moon}, ${h} km over ${land}, clouds ${cover} ${closed} ${above}`;
              for (const v of [...q.camera.up, ...q.country.up, ...q.country.ground, ...q.country.wall, ...q.cloud])
                expect(v > 0 && Number.isFinite(v), what).toBe(true);
              for (const v of q.camera.ground) expect(v >= 0 && Number.isFinite(v), what).toBe(true);
              for (const v of [...q.camera.sh, ...q.country.sh, ...q.height])
                expect(v.toArray().every(Number.isFinite), what).toBe(true);
              for (const v of q.cloud) expect(v, what).toBeLessThan(12);
            }
  });
  it('keeps the gloom below a closed deck when the camera is above it', () => {
    const deck = { cover: 0.9, closed: 1, gloom: 0.8 },
      below = at(0.3, state(40, {}, deck)),
      above = at(6, state(40, {}, { ...deck, above: 1 }));
    above.country.up.forEach((v, k) => expect(v).toBeCloseTo(below.country.up[k], 8));
    // and clouds seen from high above get the light of their own height
    expect(above.cloud[0]).toBeGreaterThan(1.2);
    expect(below.cloud).toEqual([1, 1, 1]);
  });
});
