/** What three.js makes of our shaders. */
import * as THREE from 'three/webgpu';
import { expect, it } from 'vitest';
import {
  Break,
  If,
  Loop,
  float,
  int,
  modelWorldMatrix,
  texture,
  twoOutputs,
  uniform,
  uv,
  vec3,
  vec4,
} from '../src/render/tsl';

/** What three.js writes for the colour of something; needs no graphics card. */
function built(node: unknown) {
  const canvas = { style: {}, addEventListener() {}, removeEventListener() {} },
    r = new THREE.WebGPURenderer({ canvas: canvas as never }) as unknown as {
      backend: { createNodeBuilder(o: THREE.Object3D, r: unknown): Record<string, any> };
    },
    m = new THREE.NodeMaterial();
  m.vertexNode = vec4(0, 0, 0, 1) as never;
  m.fragmentNode = node as never;
  Object.assign(r, { _bindings: undefined }); // where the graphics card would come in
  const b = r.backend.createNodeBuilder(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), m), r);
  b.scene = new THREE.Scene();
  b.camera = new THREE.PerspectiveCamera();
  b.material = b.context.material = m;
  b.build();
  return b as { fragmentShader: string; getBindings(): { bindings: Record<string, any>[] }[] };
}

// What a shader with two outputs works out for the second one alone has to reach the graphics card.
it('keeps what is assigned for the second output inside of loops and branches', () => {
  const { fragmentShader: code } = built(
    twoOutputs(() => {
      const sum = float(0).toVar(),
        last = float(0).toVar(),
        found = vec3(0).toVar();
      Loop({ start: int(0), end: int(8), type: 'int', condition: '<' }, () => {
        sum.addAssign(uv().x);
        last.assign(sum.mul(2.625));
        If(sum.greaterThan(3), () => {
          found.assign(vec3(7.25, 0, 0));
          Break();
        });
      });
      return [vec4(sum), vec4(found, last)];
    }),
  );
  expect(code).toMatch(/output\.m0 = /);
  expect(code).toMatch(/output\.m1 = /);
  expect(code).toMatch(/nodeVar\d+ = \( nodeVar\d+ \* 2\.625 \);/);
  expect(code).toMatch(/nodeVar\d+ = vec3<f32>\( 7\.25, 0\.0, 0\.0 \);/);
});

it('leaves nothing to a single object but where it stands', () => {
  const image = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  image.minFilter = image.magFilter = THREE.LinearFilter;
  const map = texture(image, uv()),
    groups = built(
      map
        .add(map.level(float(2)))
        .add(texture(map, uv().mul(3)))
        .mul(uniform(0.5))
        .add(modelWorldMatrix.mul(vec4(1))),
    ).getBindings(),
    names = groups.map((g) => [g.bindings[0].groupNode.shared, g.bindings.map((x) => x.constructor.name).sort()]);
  expect(names).toEqual([
    [true, ['NodeSampledTexture', 'NodeSampler', 'NodeUniformsGroup']],
    [false, ['NodeUniformsGroup']],
  ]);
});
