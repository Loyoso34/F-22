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
  uniform, uniformArray, texture, texture3D, textureLoad, textureSize, attribute, instancedBufferAttribute, instancedDynamicBufferAttribute, varying, varyingProperty,
  abs, acos, asin, atan, ceil, clamp, cos, cross, degrees, distance, dot, exp, exp2, floor, fract, inverseSqrt, length, log, log2, max, min, mix, mod, normalize, oneMinus,
  pow, radians, reflect, refract, round, saturate, sign, sin, smoothstep, sqrt, step, tan, transpose, trunc, dFdx, dFdy, fwidth,
  positionGeometry, normalGeometry, uv, vertexIndex, instanceIndex, screenUV, screenCoordinate, screenSize, frontFacing, depth, viewportCoordinate,
  cameraPosition, cameraViewMatrix, cameraProjectionMatrix, cameraWorldMatrix, modelViewMatrix, modelWorldMatrix,
  interleavedGradientNoise, floatBitsToUint, uintBitsToFloat, mrt, PI,
} = t;
/** Define a shader function with loosely typed arguments. */
export const fn = (f: (a: N[]) => N): ((...a: N[]) => N) => Fn(f as never) as never;
