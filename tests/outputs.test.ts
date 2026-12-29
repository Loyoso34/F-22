/** What a shader with two outputs works out for the second one alone has to reach the graphics card. */
import * as THREE from 'three/webgpu';
import { expect, it } from 'vitest';
import { Break, If, Loop, float, int, twoOutputs, uv, vec3, vec4 } from '../src/render/tsl';

/** The fragment shader three.js writes for a node; needs no graphics card. */
function wgsl(node: unknown): string {
  const canvas = { style: {}, addEventListener() {}, removeEventListener() {} },
    r = new THREE.WebGPURenderer({ canvas: canvas as never }) as unknown as {
      backend: { createNodeBuilder(o: THREE.Object3D, r: unknown): Record<string, any> };
    },
    m = new THREE.NodeMaterial();
  m.vertexNode = vec4(0, 0, 0, 1) as never;
  m.fragmentNode = node as never;
  const b = r.backend.createNodeBuilder(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), m), r);
  b.scene = new THREE.Scene();
  b.camera = new THREE.PerspectiveCamera();
  b.material = b.context.material = m;
  b.build();
  return b.fragmentShader;
}

it('keeps what is assigned for the second output inside of loops and branches', () => {
  const code = wgsl(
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
