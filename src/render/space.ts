import { cameraProjectionMatrix, cameraViewMatrix, dot, fn, vec3, vec4 } from './tsl';
import type { N } from './tsl';
import type { FrameUniforms } from './lighting';

/** Drop caused by the curvature of the Earth at a horizontal distance from the camera, as a position offset. */
export const makeCurve = (f: FrameUniforms) => fn(([p]) => { const d = p.xz.sub(f.camPos.xz); return vec3(p.x, p.y.sub(dot(d, d).mul(1 / (2 * 6.371e6))), p.z); });
/** Clip position of a point already bent by curvature. */
export const toClip = (p: N): N => cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(p, 1)));

export const depthMode = { reversed: true };
/** Clip position pulled towards the camera by a fraction of its distance: keeps decals and pavement in front of the ground they lie on. */
export const toClipNear = (p: N, k: number | N): N => { const c = toClip(p).toVar(); return depthMode.reversed ? vec4(c.xy, c.z.mul(typeof k === 'number' ? 1 + k : k.add(1)), c.w) : vec4(c.xy, c.z.sub(c.w.sub(c.z).mul(k)), c.w); };
