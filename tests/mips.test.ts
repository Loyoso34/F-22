import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { Pass, createRenderer, makeTarget } from '../src/render/gpu';
import { smaller } from '../src/render/mips';
import { uv, vec4 } from '../src/render/tsl';
import { fakeGpu } from './fakegpu';

describe('smaller levels of pictures', () => {
  it('are made of the level before, four pictures at once', async () => {
    const { record, canvas } = fakeGpu(),
      { renderer: r } = await createRenderer(canvas),
      targets = ['a', 'b', 'c'].map((name) => makeTarget(16, 16, { name, count: 2, mip: 4 })),
      all = targets.flatMap((t) => t.textures);
    for (const t of targets) {
      for (const x of t.textures) x.mipmapsAutoUpdate = false;
      new Pass(vec4(uv(), 0, 1), 'fill', t).render(r);
    }
    for (let again = 0; again < 2; again++) {
      record.length = 0;
      smaller(r, all);
      expect(record.length).toBe(2 * 3); // six pictures in two lots, three levels each
      const ready = new Set(all.map((t) => `${t.name} 0`));
      for (const d of record) {
        const lines = d.split('\n'),
          to = lines.find((l) => l.includes(' draw '))!.match(/\w+ \d+ 0/g)!,
          from = lines.flatMap((l) => l.match(/^0\.[1-9] (\w+ \d+) 0$/)?.[1] ?? []);
        expect(to.length).toBe(from.length);
        to.map((x) => x.slice(0, -2)).forEach((x, i) => {
          const [name, level] = from[i].split(' ');
          expect(ready.has(from[i])).toBe(true);
          expect(x).toBe(`${name} ${+level + 1}`);
          ready.add(x);
        });
      }
      expect(ready.size).toBe(all.length * 4);
    }
  });
  it('follow a target that has changed size', async () => {
    const { record, canvas } = fakeGpu(),
      { renderer: r } = await createRenderer(canvas),
      t = makeTarget(16, 16, { name: 'a', mip: true }),
      fill = new Pass(vec4(uv(), 0, 1), 'fill', t),
      draws = () => {
        record.length = 0;
        fill.render(r);
        return record.length;
      };
    draws(); // three.js draws it the first time
    expect(draws()).toBe(5);
    t.setSize(64, 64);
    draws();
    expect(draws()).toBe(7);
    expect(t.texture.type).toBe(THREE.HalfFloatType);
  });
});
