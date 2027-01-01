import { dot, fn, floor, fract, max, min, mix, saturate, smoothstep, vec3 } from '../render/tsl';
import type { N } from '../render/tsl';

// ---------------------------------------------------------------- filtered patterns
/** Coverage of a periodic stripe: x in periods, duty w, filter width f. Exact box filter; where pixels get too coarse for the pattern it is replaced by its mean, or it would draw false patterns that crawl. */
export const stripe = fn(([x, w, f]) => {
  const I = (v: N) =>
      floor(v)
        .mul(w)
        .add(min(fract(v), w)),
    g = max(f, 1e-4);
  return mix(
    saturate(
      I(x.add(g.mul(0.5)))
        .sub(I(x.sub(g.mul(0.5))))
        .div(g),
    ),
    w,
    smoothstep(0.5, 1, f),
  );
});
/** Single soft-edged band between a and b. */
export const bandAA = fn(([x, a, b, f]) => {
  const g = max(f, 1e-4);
  return saturate(
    min(x.add(g.mul(0.5)), b)
      .sub(max(x.sub(g.mul(0.5)), a))
      .div(g),
  );
});
export const hash21 = fn(([p]) => {
  const q = fract(vec3(p.x, p.y, p.x).mul(vec3(0.1031, 0.103, 0.0973))).toVar();
  q.addAssign(dot(q, q.yzx.add(33.33)));
  return fract(q.x.add(q.y).mul(q.z));
});
