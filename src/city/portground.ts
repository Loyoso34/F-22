/** Ground of the container port, evaluated per pixel: quay aprons with crane rails, yard lanes, truck courts, car lots and roads. */
import {
  abs,
  dot,
  float,
  floor,
  fract,
  max,
  min,
  mix,
  mod,
  select,
  smoothstep,
  step,
  vec2,
  vec3,
  vec4,
} from '../render/tsl';
import type { N } from '../render/tsl';
import { bandAA, hash21 } from './material';
import { EAST, EAST_LINE, QUAYS, SHORES, YARD, ZONE } from './port';

/** Cars parked bumper to bumper in blocks of `rows`, with an aisle behind each block: colour and coverage. `free` decides for the middle of each car whether it may stand there. */
function cars(
  x: N,
  y: N,
  fx: N,
  fy: N,
  rows: number,
  aisle: number,
  share: number,
  batch: number,
  free?: (x: N, y: N) => N,
): N {
  const P = rows * 4.95 + aisle,
    b = floor(y.div(P)),
    yy = y.sub(b.mul(P)).toVar(),
    row = floor(yy.div(4.95)).toVar(),
    sy = yy.sub(row.mul(4.95)).toVar(),
    i = floor(x.div(2.5)).toVar(),
    sx = x.sub(i.mul(2.5)).toVar(),
    h = hash21(vec2(i, row.add(b.mul(7)))).toVar(),
    g = mix(
      h,
      hash21(vec2(floor(i.div(batch)), b.mul(3).add(batch > 1 ? floor(row.div(2)) : row))),
      batch > 1 ? step(h, 0.8) : float(0),
    ).toVar();
  const body = mix(
      vec3(0.62),
      mix(
        vec3(0.32, 0.33, 0.35),
        mix(vec3(0.025), mix(vec3(0.03, 0.08, 0.24), vec3(0.32, 0.02, 0.02), step(0.92, g)), step(0.8, g)),
        step(0.58, g),
      ),
      step(0.36, g),
    ),
    glass = bandAA(sy, float(1.35), float(2.05), fy).add(bandAA(sy, float(3.55), float(4.05), fy));
  const may = free ? free(i.add(0.5).mul(2.5), b.mul(P).add(row.add(0.5).mul(4.95))).toVar() : float(1),
    there = step(row, rows - 0.5)
      .mul(step(h, share))
      .mul(may),
    block = mix(bandAA(yy, float(0), float(rows * 4.95), fy), float((rows * 4.95) / P), smoothstep(9, 22, fy)),
    at = (q: number) =>
      bandAA(sx, float(0.36 - q), float(2.16 + q), fx)
        .mul(bandAA(sy, float(0.25 - q), float(4.7 + q), fy))
        .mul(there),
    car = at(0).toVar(),
    far = smoothstep(1.4, 4, max(fx, fy));
  // up close the shade between the cars, from afar rows and aisles, and the colour of a batch or the average of a mixed lot
  return vec4(
    mix(
      mix(vec3(0.03), mix(body, vec3(0.02, 0.022, 0.026), glass.mul(0.9)), car),
      batch > 1 ? mix(body.mul(0.62).add(0.04), vec3(0.23), smoothstep(8, 26, max(fx, fy))) : vec3(0.23),
      far,
    ),
    mix(max(car, at(0.22).mul(0.6)), block.mul(share).mul(may), far),
  );
}

/** `X`, `Z` world position, `dx`, `dy` its screen derivatives, `n(scale, amount)` world-space noise. Returns colour and the light level at night in lux. */
export function portGround(X: N, Z: N, dx: N, dy: N, n: (s: number, r: N) => N, lawn: N): { c: N; lux: N } {
  const [A, B] = QUAYS,
    inB = X.sub(B.x).mul(0.9984).add(Z.sub(B.z).mul(0.0573)).greaterThan(0).toVar(),
    u = select(inB, vec2(B.ux, B.uz), vec2(A.ux, A.uz)).toVar(),
    d = vec2(X, Z)
      .sub(select(inB, vec2(B.x, B.z), vec2(A.x, A.z)))
      .toVar(),
    v = vec2(u.y, u.x.negate()).toVar();
  const s = dot(d, u).toVar(),
    o = dot(d, v).toVar(),
    fs = abs(dot(dx, u))
      .add(abs(dot(dy, u)))
      .max(0.01)
      .toVar(),
    fo = abs(dot(dx, v))
      .add(abs(dot(dy, v)))
      .max(0.01)
      .toVar(),
    fp = max(fs, fo).toVar(),
    a = select(inB, float(0), float(1)).toVar();
  const across = (o0: number, o1: number) => bandAA(o, float(o0), float(o1), fo),
    box = (s0: number, s1: number, o0: number, o1: number) => bandAA(s, float(s0), float(s1), fs).mul(across(o0, o1)),
    dash = (t: N, f: N, l: number, on: number) => bandAA(fract(t.div(l)), float(0), float(on), f.div(l));
  const big = n(1 / 61, float(0.34)).toVar(),
    small = n(1 / 5.3, float(0.26)).toVar(),
    white = vec3(0.52),
    yellow = vec3(0.5, 0.33, 0.04);
  // concrete in 6 m slabs; asphalt with worn wheel paths
  const id = floor(vec2(s, o).div(6.2)),
    jt = max(
      bandAA(fract(s.div(6.2)), float(0), float(0.012), fs.div(6.2)),
      bandAA(fract(o.div(6.2)), float(0), float(0.012), fo.div(6.2)),
    ).mul(smoothstep(0.9, 0.2, fp));
  const concrete = vec3(0.3, 0.29, 0.268)
      .mul(big.add(small).add(1))
      .mul(
        hash21(id)
          .sub(0.5)
          .mul(0.13)
          .mul(smoothstep(9, 2, fp))
          .add(1),
      )
      .mul(jt.mul(-0.5).add(1))
      .toVar(),
    tar = vec3(0.108, 0.109, 0.111).mul(big.mul(1.2).add(small).add(1)).toVar(),
    c = vec3(concrete).toVar(),
    lux = float(22).toVar(),
    paint = (k: N, col: N) => c.assign(mix(c, col, k));
  // ---- quay: coping, crane rails, lanes under the cranes
  const wear = n(1 / 2.7, float(0.8))
    .add(0.75)
    .clamp(0.2, 1)
    .toVar();
  paint(across(-6, 1.3), vec3(0.4, 0.39, 0.365).mul(big.add(1)));
  paint(across(2.4, 2.75).mul(wear), yellow);
  for (const r of ZONE.rails) paint(across(r - 0.45, r + 0.45), vec3(0.16, 0.14, 0.12));
  for (let k = 0; k < 5; k++)
    paint(
      across(12 + k * 4.6, 12.18 + k * 4.6)
        .mul(dash(s, fs, 12, 0.5))
        .mul(wear),
      white,
    );
  // ---- container yard: lanes between the blocks
  const s0 = mix(float(YARD.s0[1]), float(YARD.s0[0]), a).toVar(),
    s1 = mix(float(YARD.s1[1]), float(YARD.s1[0]), a),
    yard = bandAA(s, s0.sub(14), s1.add(16), fs).mul(across(ZONE.yard[0], ZONE.yard[1])).toVar(),
    gap = abs(fract(s.sub(s0).add(6).div(YARD.pitch).add(0.5)).sub(0.5))
      .mul(YARD.pitch)
      .toVar();
  paint(max(bandAA(gap, float(-1), float(6.4), fs), across(154, 178)).mul(yard), tar);
  paint(
    max(bandAA(gap, float(-1), float(0.09), fs).mul(dash(o, fo, 9, 0.4)), across(165.9, 166.1).mul(dash(s, fs, 9, 0.4)))
      .mul(yard)
      .mul(wear),
    white,
  );
  for (let r = 0; r < 6; r++) {
    const m = 74 + r * 34 + (r > 2 ? 14 : 0);
    paint(
      bandAA(abs(o.sub(m)), float(14.3), float(14.55), fo)
        .mul(yard)
        .mul(wear),
      yellow,
    );
  }
  // ---- cruise terminal: forecourt and passenger parking
  const fc = box(20, 676, 86, 284).mul(a).toVar();
  paint(fc, tar);
  const lot1 = cars(s, o.sub(116), fs, fo, 2, 6.6, 0.7, 1),
    l1 = box(60, 640, 116, 266)
      .mul(a)
      .mul(step(5.5, mod(s, 63)))
      .toVar();
  paint(
    box(60, 640, 116, 266)
      .mul(a)
      .mul(step(mod(s, 63), 5.5)),
    lawn,
  );
  paint(l1.mul(lot1.w), lot1.xyz);
  // ---- courts for trucks, trailer parks and tank farm
  paint(across(ZONE.court[0], ZONE.court[1]), tar);
  const tp = mix(box(24, 512, 536, 668), box(428, 1392, 536, 668), a).toVar();
  paint(
    tp
      .mul(bandAA(fract(s.div(3.5)), float(0), float(0.035), fs.div(3.5)))
      .mul(step(mod(o.sub(536), 45), 26))
      .mul(wear),
    white,
  );
  const tf = box(18, 408, 494, 672).mul(a).toVar();
  paint(tf, vec3(0.32, 0.285, 0.225).mul(big.add(small).add(1)));
  paint(
    tf.mul(
      max(
        bandAA(abs(fract(s.sub(15).div(130)).sub(0.5)), float(0.494), float(0.5), fs.div(130)),
        max(across(494, 496), across(670, 672)),
      ),
    ),
    vec3(0.42, 0.41, 0.39),
  );
  lux.assign(mix(lux, float(9), tf));
  // ---- new cars waiting for shipment
  // ---- in the east the lot follows the quay of the car carriers and the planted shore
  const E = EAST_LINE,
    NE = SHORES[1],
    B1 = B,
    sh = {
      c: (B1.x - NE.x) * NE.nx + (B1.z - NE.z) * NE.nz,
      k: B1.ux * NE.nx + B1.uz * NE.nz,
      m: B1.uz * NE.nx - B1.ux * NE.nz,
    },
    free = (x: N, y: N) =>
      step(61, x.mul(E.k).add(y.mul(E.m)).add(E.c)).mul(step(40, x.mul(sh.k).add(y.mul(sh.m)).add(sh.c)));
  const lot2 = cars(s, o.sub(312), fs, fo, 6, 6.2, 0.95, 24, (x, y) => free(x, y.add(312))),
    l2 = box(548, 1372, 312, 676).mul(a.oneMinus()).toVar(),
    strip = step(mod(s.sub(548), 132), 9).toVar();
  paint(l2.mul(strip).mul(free(s, o)), lawn);
  paint(l2.mul(strip.oneMinus()).mul(lot2.w), lot2.xyz);
  // ---- trailers waiting between the last container block and the quay in the east
  const tw = box(1074, 1230, 98, 268).mul(a.oneMinus()).mul(free(s, o)).toVar();
  paint(
    tw
      .mul(bandAA(fract(s.sub(1074).div(3.5)), float(0), float(0.035), fs.div(3.5)))
      .mul(step(mod(o.sub(99.5), 45), 26.6))
      .mul(wear),
    white,
  );
  // ---- north of the main road: depot for empty containers, offices, logistics yard
  const north = smoothstep(-0.5, 0.5, o.sub(712).div(max(fo, 0.4))).toVar(),
    depot = north
      .mul(a)
      .mul(smoothstep(-0.5, 0.5, s.sub(318).div(max(fs, 0.4))))
      .toVar();
  paint(north, tar);
  paint(depot, concrete);
  paint(north.mul(a).mul(depot.oneMinus()), lawn);
  const lot3 = cars(s, o.sub(716), fs, fo, 2, 6.6, 0.66, 1),
    l3 = box(-70, 296, 716, 748).mul(a).toVar();
  paint(l3, tar);
  paint(l3.mul(lot3.w), lot3.xyz);
  // ---- roads with verges
  for (const [o0, o1] of [ZONE.road1, ZONE.road2]) {
    const m = (o0 + o1) / 2;
    paint(across(o0 - 6, o1 + 6).mul(o0 > 600 ? 1 : 0), lawn);
    paint(across(o0, o1), tar);
    paint(
      across(m - 0.08, m + 0.08)
        .mul(dash(s, fs, 12, 0.3))
        .mul(wear),
      white,
    );
    paint(max(across(o0 + 0.5, o0 + 0.65), across(o1 - 0.65, o1 - 0.5)).mul(wear), white);
  }
  // ---- planted shores with the perimeter road, and the car carrier berth in the east
  const e = SHORES.map((q) => X.sub(q.x).mul(q.nx).add(Z.sub(q.z).mul(q.nz)))
      .reduce((p, q) => min(p, q))
      .toVar(),
    ee = X.sub(EAST.x).mul(EAST.nx).add(Z.sub(EAST.z).mul(EAST.nz)).toVar();
  paint(smoothstep(46, 45, ee.sub(fp)), concrete);
  for (const q of [13, 21, 29, 37])
    paint(
      bandAA(ee, float(q), float(q + 0.2), fp)
        .mul(dash(s, fs, 12, q === 13 || q === 37 ? 1 : 0.5))
        .mul(wear)
        .mul(step(34, e)),
      q === 13 ? yellow : white,
    );
  paint(smoothstep(float(33).add(fp), float(33), e), tar);
  paint(bandAA(e, float(28.4), float(28.56), fp).mul(dash(s, fs, 12, 0.3)), white);
  paint(smoothstep(float(24).add(fp), float(24), e), lawn);
  lux.assign(mix(lux, float(3), smoothstep(34, 22, e)));
  return { c, lux };
}
