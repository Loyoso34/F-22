import { cameraProjectionMatrix, cameraViewMatrix, dot, fn, min, select, uniform, vec3, vec4 } from './tsl';
import type { N } from './tsl';
import type { FrameUniforms } from './lighting';

/** 1 while the mirror image for the water is being drawn. */
export const mirrored = uniform(0);
/** Height of the reflecting plane: sea level, or the pavement of a wet airfield. */
export const mirrorY = uniform(0);
/** Drop caused by the curvature of the Earth at a horizontal distance from the camera, as a position offset. */
const drop = (f: FrameUniforms, p: N): N => { const d = p.xz.sub(f.camPos.xz); return dot(d, d).mul(1 / (2 * 6.371e6)); };
export const makeCurve = (f: FrameUniforms) => { frame = f; return fn(([p]) => vec3(p.x, p.y.sub(drop(f, p).mul(mirrored.mul(-2).add(1))), p.z)); };
let frame: FrameUniforms;
export const depthMode = { reversed: true };
/**
 * Clip position of a point already bent by curvature. While mirroring, depth measures height above the water per
 * unit of distance instead: it still sorts correctly along every ray and clips away everything below the surface.
 */
export const toClip = (p: N): N => {
  const c = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(p, 1))).toVar(), h = p.y.sub(drop(frame, p)).sub(mirrorY).mul(0.5);
  return vec4(c.xy, select(mirrored.greaterThan(0.5), depthMode.reversed ? c.w.sub(h) : h.mul(2).sub(c.w), c.z), c.w);
};
/** Clip position pulled towards the camera by a fraction of its distance: keeps decals and pavement in front of the ground they lie on. */
export const toClipNear = (p: N, k: number | N): N => {
  const c = toClip(p).toVar(), near = depthMode.reversed ? c.z.mul(typeof k === 'number' ? 1 + k : k.add(1)) : c.z.sub(c.w.sub(c.z).mul(k)), m = depthMode.reversed ? min(c.z.add(c.w.mul(5e-4)), c.w) : c.z.sub(c.w.mul(5e-4)).max(c.w.negate());
  return vec4(c.xy, select(mirrored.greaterThan(0.5), m, near), c.w);
};
