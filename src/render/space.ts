import { cameraProjectionMatrix, cameraViewMatrix, dot, fn, max, min, select, uniform, vec3, vec4 } from './tsl';
import type { N } from './tsl';
import type { FrameUniforms } from './lighting';

/** Pattern coordinates in shaders, a position plus `originMod`, start again every so many metres, so that they stay small. */
export const WRAP = 4096;
/** Repeats per metre of a pattern of about `m` metres, chosen so that it fits into WRAP a whole number of times. Any other pattern jumps while flying over the place where the coordinates start again. */
export const repeats = (m: number) => Math.round(WRAP / m) / WRAP;
/** The same for things scattered on a grid with cells of `m` metres, which draw lots from the noise picture: after how many cells the lots have to repeat. */
export const lattice = (m: number) => {
  let n = 256;
  while (Math.round(WRAP / m) % n) n /= 2;
  return n;
};
/** 1 while the mirror image for the water is being drawn. */
export const mirrored = uniform(0);
/** Height of the reflecting plane: sea level, or the pavement of a wet airfield. */
export const mirrorY = uniform(0);
/** How strongly samples are weighted in the multisample resolve; 0 in passes that need plain colour. */
export const toneWeight = uniform(1.5);
/** Largest value a surface may have: far above white in the main picture, but the small mirror image has no antialiasing, and a sun glint on a wet hull would spread over the water as yellow blocks. */
export const toneCap = uniform(6000);
/**
 * Colour of an opaque surface for the main picture. A pixel on an edge is the mean of four samples, and one sample of a sky fifty
 * times brighter than the aircraft in front of it would win the vote: edges against the light come out as stairs. So every sample
 * counts by what the tone curve leaves of it, and the picture is rgb / a. Surfaces blended on top may keep their usual output.
 */
export const toned = (c: N): N => {
  const k = min(c, vec3(toneCap)).toVar(),
    w = max(k.r, max(k.g, k.b)).mul(toneWeight).add(1).reciprocal().toVar();
  return vec4(k.mul(w), w);
};
/** Drop caused by the curvature of the Earth at a horizontal distance from the camera, as a position offset. */
const drop = (f: FrameUniforms, p: N): N => {
  const d = p.xz.sub(f.camPos.xz);
  return dot(d, d).mul(1 / (2 * 6.371e6));
};
export const makeCurve = (f: FrameUniforms) => {
  frame = f;
  return fn(([p]) => vec3(p.x, p.y.sub(drop(f, p).mul(mirrored.mul(-2).add(1))), p.z));
};
let frame: FrameUniforms;
export const depthMode = { reversed: true };
/**
 * Clip position of a point already bent by curvature. While mirroring, depth measures height above the water per
 * unit of distance instead: it still sorts correctly along every ray and clips away everything below the surface.
 */
export const toClip = (p: N): N => {
  const c = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(p, 1))).toVar(),
    h = p.y.sub(drop(frame, p)).sub(mirrorY).mul(0.5);
  return vec4(c.xy, select(mirrored.greaterThan(0.5), depthMode.reversed ? c.w.sub(h) : h.mul(2).sub(c.w), c.z), c.w);
};
/** Clip position pulled towards the camera by a fraction of its distance: keeps decals and pavement in front of the ground they lie on. */
export const toClipNear = (p: N, k: number | N): N => {
  const c = toClip(p).toVar(),
    near = depthMode.reversed ? c.z.mul(typeof k === 'number' ? 1 + k : k.add(1)) : c.z.sub(c.w.sub(c.z).mul(k)),
    m = depthMode.reversed ? min(c.z.add(c.w.mul(5e-4)), c.w) : c.z.sub(c.w.mul(5e-4)).max(c.w.negate());
  return vec4(c.xy, select(mirrored.greaterThan(0.5), m, near), c.w);
};
