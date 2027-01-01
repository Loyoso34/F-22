/** Drawing from notes instead of through three.js has to come to the same thing. */
import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { Pass, createRenderer, dataTexture, draw, makeTarget, rawMaterial, squares } from '../src/render/gpu';
import {
  attribute,
  cameraProjectionMatrix,
  cameraViewMatrix,
  modelViewMatrix,
  modelWorldMatrix,
  objectUniform,
  table,
  texture,
  uniform,
  uniformArray,
  uv,
  vec4,
} from '../src/render/tsl';
import { Submission } from '../src/render/thrift';
import { fakeGpu } from './fakegpu';

/**
 * A little world in which everything changes that may change, drawn into two targets. `plain`: by three.js alone, `held`: from notes, and all
 * of a picture in one piece.
 */
async function film(way: 'plain' | 'notes' | 'held', pictures: number) {
  const { record, canvas } = fakeGpu(),
    { renderer: r } = await createRenderer(canvas),
    plain = way === 'plain',
    list = way === 'held' ? new Submission(r) : null;
  if (plain) r.setRenderObjectFunction(null as never);
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647,
    time = uniform(0),
    tint = uniform(new THREE.Color()),
    list4 = uniformArray([new THREE.Vector4(), new THREE.Vector4(1, 2, 3, 4)], 'vec4'),
    // sent only once from notes, for every pass by three.js: the graphics processor must have the same in both cases
    fixed = (plain ? uniformArray : table)([new THREE.Vector3(5, 6, 7), new THREE.Vector3(8, 9, 1)], 'vec3'),
    maps = [1, 2].map((v) => dataTexture(new Uint8Array([v, v, v, v]), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType)),
    map = texture(maps[0], uv()),
    place = cameraProjectionMatrix.mul(cameraViewMatrix).mul(modelWorldMatrix),
    p = attribute('position', 'vec3'),
    own = objectUniform(0).onObjectUpdate(({ object }: { object: THREE.Object3D }) => object.userData.own);
  const solid = rawMaterial('solid', place.mul(vec4(p, 1)), map.mul(time).add(list4.element(0))),
    lit = rawMaterial(
      'lit',
      cameraProjectionMatrix.mul(modelViewMatrix).mul(vec4(p, 1)),
      vec4(tint.add(fixed.element(1)), own),
      {
        side: THREE.DoubleSide,
      },
    ),
    many = rawMaterial('many', place.mul(vec4(p.add(attribute('at', 'vec4').xyz), 1)), vec4(time), {
      transparent: true,
    }),
    glass = rawMaterial('glass', place.mul(vec4(p, 1)), vec4(tint.mul(fixed.element(0)), 0.5), {
      transparent: true,
      twoPass: true,
    });
  if (plain)
    for (const m of [solid, lit, many, glass])
      (m as unknown as { setupObserver: unknown }).setupObserver = THREE.NodeMaterial.prototype.setupObserver;
  const scene = new THREE.Scene(),
    box = () => new THREE.BoxGeometry(1 + rnd(), 1, 1),
    meshes = [solid, lit, solid, lit, solid, glass].map((m) => new THREE.Mesh(box(), m)),
    crowd = [0, 1].map(() => {
      const g = squares();
      g.setAttribute('at', new THREE.InstancedBufferAttribute(new Float32Array(32), 4));
      g.instanceCount = 3;
      return new THREE.Mesh(g, many);
    }),
    flat = new THREE.Mesh(new THREE.BufferGeometry(), lit);
  flat.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(27), 3));
  for (const m of [...meshes, ...crowd, flat]) {
    m.frustumCulled = false;
    m.userData.own = 1;
    scene.add(m);
  }
  const eyes = [0, 1].map(() => new THREE.PerspectiveCamera(50, 2, 1, 100)),
    to = [makeTarget(8, 8, { name: 'one', depth: true }), makeTarget(16, 8, { name: 'two', depth: true })],
    end = new Pass(texture(to[0].texture, uv()).mul(time), 'end', makeTarget(4, 4, { name: 'three' })),
    out: string[][] = [];
  for (let i = 0; i < pictures; i++) {
    record.length = 0;
    time.value = i;
    if (rnd() < 0.3) tint.value.setRGB(rnd(), rnd(), rnd());
    if (rnd() < 0.3) list4.array[0].set(rnd(), rnd(), rnd(), rnd());
    if (rnd() < 0.2) map.value = maps[Math.floor(rnd() * 2)];
    for (const m of [...meshes, ...crowd, flat]) {
      if (rnd() < 0.3) m.position.set(rnd(), rnd(), rnd());
      if (rnd() < 0.2) m.rotation.set(rnd(), rnd(), rnd());
      if (rnd() < 0.2) m.visible = !m.visible;
      if (rnd() < 0.2) m.userData.own = rnd();
    }
    for (const m of meshes) {
      if (rnd() < 0.2) m.geometry.setDrawRange(3 * Math.floor(rnd() * 5), 3 * Math.floor(rnd() * 14));
      if (rnd() < 0.1) m.geometry = box();
      if (rnd() < 0.1) (m as { count?: number }).count = 1 + Math.floor(rnd() * 4);
    }
    for (const m of crowd) {
      const a = m.geometry.getAttribute('at') as THREE.InstancedBufferAttribute;
      if (rnd() < 0.4) (m.geometry as THREE.InstancedBufferGeometry).instanceCount = Math.floor(rnd() * 8);
      if (rnd() < 0.4) {
        for (let k = 0; k < 32; k++) a.array[k] = rnd();
        a.needsUpdate = true;
      }
      if (rnd() < 0.2) {
        const n = 4 * Math.floor(rnd() * 8);
        a.array[n] = rnd();
        a.addUpdateRange(n, 4);
        a.needsUpdate = true;
      }
    }
    if (rnd() < 0.1) {
      // one goes, another one comes
      const gone = meshes.splice(1, 1)[0],
        m = new THREE.Mesh(box(), gone.material);
      gone.removeFromParent();
      gone.dispatchEvent({ type: 'dispose' } as never);
      gone.geometry.dispose();
      m.frustumCulled = false;
      m.userData.own = 2;
      scene.add(m);
      meshes.push(m);
    }
    list?.hold();
    eyes.forEach((e, k) => {
      if (rnd() < 0.5) e.position.z = 5 + rnd();
      e.updateMatrixWorld();
      if (k) list?.send(); // both targets are of the same kind, so three.js keeps the parameters of both views in the same place
      if (k && rnd() < 0.3) time.value += 0.5;
      draw(r, to[k], scene, e);
    });
    end.render(r);
    list?.release();
    out.push([...record]);
  }
  return out;
}

describe('drawing from notes', () => {
  it('sends the same as three.js, picture by picture', async () => {
    await film('plain', 1); // makes what all shaders share, so that it comes before what is their own every time
    const theirs = await film('plain', 300);
    for (const way of ['notes', 'held'] as const) {
      const ours = await film(way, 300);
      let n = 0;
      for (let i = 0; i < theirs.length; i++) {
        expect(ours[i].length, `${way}: draws of picture ${i}`).toBe(theirs[i].length);
        ours[i].forEach((d, k) => expect(d, `${way}: draw ${k} of picture ${i}`).toBe(theirs[i][k]));
        n += ours[i].length;
      }
      expect(n).toBeGreaterThan(2500);
    }
  });
});
