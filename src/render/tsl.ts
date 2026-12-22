/**
 * TSL re-export with loose node types. Shader graphs are dynamically typed at build time by Three.js, and
 * validated by the WGSL/GLSL compilers, so static node types would only add noise here.
 */
import * as T from 'three/tsl';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type N = any;
const t = T as unknown as Record<string, N>;
export const {
  Fn, If, Loop, Break, Continue, Discard, Return, select, array, struct, outputStruct,
  float, int, uint, bool, vec2, vec3, vec4, ivec2, ivec3, uvec2, mat3, mat4,
  uniform, uniformArray, texture, texture3D, textureLoad, textureSize, attribute, instancedBufferAttribute, instancedDynamicBufferAttribute, varying, varyingProperty, property,
  abs, acos, asin, atan, ceil, clamp, cos, cross, degrees, distance, dot, exp, exp2, floor, fract, inverseSqrt, length, log, log2, max, min, mix, mod, normalize, oneMinus,
  pow, radians, reflect, refract, round, saturate, sign, sin, sqrt, step, tan, transpose, trunc, dFdx, dFdy, fwidth,
  positionGeometry, normalGeometry, uv, vertexIndex, instanceIndex, screenUV, screenCoordinate, screenSize, frontFacing, depth, viewportCoordinate,
  cameraPosition, cameraViewMatrix, cameraProjectionMatrix, cameraWorldMatrix, modelViewMatrix, modelWorldMatrix,
  interleavedGradientNoise, floatBitsToUint, uintBitsToFloat, mrt, PI,
} = t;
/** Define a shader function with loosely typed arguments. */
export const fn = (f: (a: N[]) => N): ((...a: N[]) => N) => Fn(f as never) as never;

/** Two colour outputs from one shader function: the body returns [first, second]. Must be used directly as a fragment node. */
export function twoOutputs(body: () => [N, N]): N {
  const b = property('vec4', 'secondOutput');
  const a = Fn((() => { const [x, y] = body(); b.assign(y); return x; }) as never)();
  return outputStruct(a, b);
}

/** Hermite step written out explicitly: the built-in is undefined for descending edges on some GPUs. */
export const smoothstep = (a: N, b: N, x: N): N => {
  const X = typeof x === 'number' ? float(x) : x;
  const t = typeof a === 'number' && typeof b === 'number' ? saturate(X.sub(a).mul(1 / (b - a))) : saturate(X.sub(a).div(typeof b === 'number' ? float(b).sub(a) : b.sub(a)));
  return t.mul(t).mul(t.mul(-2).add(3));
};
