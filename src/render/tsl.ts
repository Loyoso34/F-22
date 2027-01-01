/**
 * TSL re-export with loose node types. Shader graphs are dynamically typed at build time by Three.js, and
 * validated by the WGSL/GLSL compilers, so static node types would only add noise here.
 */
import * as T from 'three/tsl';
import { TextureNode } from 'three/webgpu';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type N = any;
const t = T as unknown as Record<string, N>;
export const {
  Fn,
  If,
  Loop,
  Break,
  Continue,
  Discard,
  Return,
  select,
  array,
  struct,
  outputStruct,
  float,
  int,
  uint,
  bool,
  vec2,
  vec3,
  vec4,
  ivec2,
  ivec3,
  uvec2,
  uvec4,
  mat3,
  mat4,
  textureSize,
  attribute,
  instancedBufferAttribute,
  instancedDynamicBufferAttribute,
  varying,
  varyingProperty,
  property,
  abs,
  acos,
  asin,
  atan,
  ceil,
  clamp,
  cos,
  cross,
  degrees,
  distance,
  dot,
  exp,
  exp2,
  floor,
  fract,
  inverseSqrt,
  length,
  log,
  log2,
  max,
  min,
  mix,
  mod,
  normalize,
  oneMinus,
  pow,
  radians,
  reflect,
  refract,
  round,
  saturate,
  sign,
  sin,
  sqrt,
  step,
  tan,
  transpose,
  trunc,
  dFdx,
  dFdy,
  fwidth,
  positionGeometry,
  normalGeometry,
  uv,
  vertexIndex,
  instanceIndex,
  screenUV,
  screenCoordinate,
  screenSize,
  frontFacing,
  depth,
  viewportCoordinate,
  cameraPosition,
  cameraViewMatrix,
  cameraProjectionMatrix,
  cameraWorldMatrix,
  modelViewMatrix,
  modelWorldMatrix,
  interleavedGradientNoise,
  floatBitsToUint,
  unpackSnorm2x16,
  unpackSnorm4x8,
  unpackUnorm2x16,
  uintBitsToFloat,
  mrt,
  PI,
} = t;
/**
 * Parameters set from outside. They belong to the pass, not to the object: every object drawn with a material shares one buffer, uploaded once
 * per pass. three.js would by default keep a copy per object and compare and upload it for every single draw.
 */
export const uniform = (...a: unknown[]): N => t.uniform(...a).setGroup(t.renderGroup);
export const uniformArray = (...a: unknown[]): N => t.uniformArray(...a).setGroup(t.renderGroup);
/** A list of values that never change: other than those above it is not copied and compared again for every pass. */
export const table = (values: unknown[], type: string): N =>
  Object.assign(uniformArray(values, type), { updateType: 'none' });
/** So do textures. Otherwise each of the hundreds of cells of a view would have a list of its own of all the textures of its material. */
const ofPass =
  (make: N) =>
  (...a: unknown[]): N =>
    make(...a).setGroup(t.renderGroup);
export const texture = ofPass(t.texture),
  texture3D = ofPass(t.texture3D),
  textureLoad = ofPass(t.textureLoad);
const copy = TextureNode.prototype.clone;
TextureNode.prototype.clone = function () {
  return copy.call(this).setGroup(this.groupNode); // three.js forgets this
};
/** A parameter that differs between objects drawn with the same material. */
export const objectUniform = (...a: unknown[]): N => t.uniform(...a);
/** Define a shader function with loosely typed arguments. */
export const fn = (f: (a: N[]) => N): ((...a: N[]) => N) => Fn(f as never) as never;

/**
 * Two colour outputs from one shader function: the body returns [first, second]. Must be used directly as a fragment node.
 * three.js leaves out what nothing reads, and looks for readers in the order in which the parts are listed. The second output is
 * therefore listed first: otherwise whatever is assigned for it alone, inside a loop or a branch, would silently be dropped.
 */
export function twoOutputs(body: () => [N, N]): N {
  const b = property('vec4', 'secondOutput');
  const a = Fn((() => {
    const [x, y] = body();
    b.assign(y);
    return x;
  }) as never)();
  const out = outputStruct(a, b) as N;
  out.getChildren = () => [b, a];
  return out;
}

/** Hermite step written out explicitly: the built-in is undefined for descending edges on some GPUs. */
export const smoothstep = (a: N, b: N, x: N): N => {
  const X = typeof x === 'number' ? float(x) : x;
  const t =
    typeof a === 'number' && typeof b === 'number'
      ? saturate(X.sub(a).mul(1 / (b - a)))
      : saturate(X.sub(a).div(typeof b === 'number' ? float(b).sub(a) : b.sub(a)));
  return t.mul(t).mul(t.mul(-2).add(3));
};
