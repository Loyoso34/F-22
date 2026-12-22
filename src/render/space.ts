import { cameraProjectionMatrix, cameraViewMatrix, dot, fn, vec3, vec4 } from './tsl';
import type { N } from './tsl';
import type { FrameUniforms } from './lighting';

/** Drop caused by the curvature of the Earth at a horizontal distance from the camera, as a position offset. */
export const makeCurve = (f: FrameUniforms) => fn(([p]) => { const d = p.xz.sub(f.camPos.xz); return vec3(p.x, p.y.sub(dot(d, d).mul(1 / (2 * 6.371e6))), p.z); });
/** Clip position of a point already bent by curvature. */
export const toClip = (p: N): N => cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(p, 1)));
