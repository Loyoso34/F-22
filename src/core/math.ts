/** Small double-precision math kit shared by the simulation and the world code. No allocations in hot paths. */
export type V3 = [number, number, number];
export type Q4 = [number, number, number, number]; // x y z w

export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;
export const TAU = Math.PI * 2;
export const FT = 0.3048;
export const KT = 0.514444;
export const G0 = 9.80665;

export const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
export const sat = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const mix = lerp;
export const smooth = (a: number, b: number, x: number) => {
  const t = sat((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const remap = (x: number, a: number, b: number, c: number, d: number) => c + (d - c) * sat((x - a) / (b - a));
export const sign = (x: number) => (x < 0 ? -1 : 1);
/** Length of a vector. `Math.hypot` guards against overflow, which costs several times as much and is not needed here. */
export const hyp = (x: number, y: number) => Math.sqrt(x * x + y * y);
export const hyp3 = (x: number, y: number, z: number) => Math.sqrt(x * x + y * y + z * z);
/** Frame-rate independent exponential approach. */
export const damp = (cur: number, target: number, rate: number, dt: number) =>
  target + (cur - target) * Math.exp(-rate * dt);
/** Move toward a target with a maximum rate. */
export const slew = (cur: number, target: number, rate: number, dt: number) => {
  const d = target - cur;
  const m = rate * dt;
  return Math.abs(d) <= m ? target : cur + (d < 0 ? -m : m);
};
export const wrapPi = (a: number) => a - TAU * Math.floor((a + Math.PI) / TAU);
export const wrap360 = (d: number) => ((d % 360) + 360) % 360;

/** Piecewise-linear lookup table with clamped ends. */
export function table(xs: readonly number[], ys: readonly number[]): (x: number) => number {
  const n = xs.length;
  return (x: number) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 1;
    while (xs[i] < x) i++;
    const t = (x - xs[i - 1]) / (xs[i] - xs[i - 1]);
    return ys[i - 1] + (ys[i] - ys[i - 1]) * t;
  };
}

export const v3 = (x = 0, y = 0, z = 0): V3 => [x, y, z];
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const len = (a: V3) => Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
export function cross(out: V3, a: V3, b: V3): V3 {
  const x = a[1] * b[2] - a[2] * b[1];
  const y = a[2] * b[0] - a[0] * b[2];
  const z = a[0] * b[1] - a[1] * b[0];
  out[0] = x;
  out[1] = y;
  out[2] = z;
  return out;
}
export function addScaled(out: V3, a: V3, b: V3, s: number): V3 {
  out[0] = a[0] + b[0] * s;
  out[1] = a[1] + b[1] * s;
  out[2] = a[2] + b[2] * s;
  return out;
}
export function normalize(a: V3): V3 {
  const l = len(a) || 1;
  a[0] /= l;
  a[1] /= l;
  a[2] /= l;
  return a;
}

/** out = q * v * q^-1 */
export function rotate(out: V3, q: Q4, v: V3): V3 {
  const [x, y, z, w] = q;
  const vx = v[0],
    vy = v[1],
    vz = v[2];
  const tx = 2 * (y * vz - z * vy),
    ty = 2 * (z * vx - x * vz),
    tz = 2 * (x * vy - y * vx);
  out[0] = vx + w * tx + y * tz - z * ty;
  out[1] = vy + w * ty + z * tx - x * tz;
  out[2] = vz + w * tz + x * ty - y * tx;
  return out;
}
/** out = q^-1 * v * q */
export function unrotate(out: V3, q: Q4, v: V3): V3 {
  const x = -q[0],
    y = -q[1],
    z = -q[2],
    w = q[3];
  const vx = v[0],
    vy = v[1],
    vz = v[2];
  const tx = 2 * (y * vz - z * vy),
    ty = 2 * (z * vx - x * vz),
    tz = 2 * (x * vy - y * vx);
  out[0] = vx + w * tx + y * tz - z * ty;
  out[1] = vy + w * ty + z * tx - x * tz;
  out[2] = vz + w * tz + x * ty - y * tx;
  return out;
}
export function qmul(out: Q4, a: Q4, b: Q4): Q4 {
  const ax = a[0],
    ay = a[1],
    az = a[2],
    aw = a[3],
    bx = b[0],
    by = b[1],
    bz = b[2],
    bw = b[3];
  out[0] = aw * bx + ax * bw + ay * bz - az * by;
  out[1] = aw * by - ax * bz + ay * bw + az * bx;
  out[2] = aw * bz + ax * by - ay * bx + az * bw;
  out[3] = aw * bw - ax * bx - ay * by - az * bz;
  return out;
}
export function qnormalize(q: Q4): Q4 {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  q[0] /= l;
  q[1] /= l;
  q[2] /= l;
  q[3] /= l;
  return q;
}
/** Integrate a body-frame angular velocity (model axes) over dt with the exact exponential map. */
export function qintegrate(q: Q4, wx: number, wy: number, wz: number, dt: number): Q4 {
  const m = Math.sqrt(wx * wx + wy * wy + wz * wz);
  const h = 0.5 * m * dt;
  const s = m > 1e-9 ? Math.sin(h) / m : 0.5 * dt;
  const d: Q4 = _qd;
  d[0] = wx * s;
  d[1] = wy * s;
  d[2] = wz * s;
  d[3] = Math.cos(h);
  return qnormalize(qmul(q, q, d));
}
const _qd: Q4 = [0, 0, 0, 1];
export function qslerp(out: Q4, a: Q4, b: Q4, t: number): Q4 {
  let c = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const s = c < 0 ? -1 : 1;
  c *= s;
  let ka = 1 - t,
    kb = t * s;
  if (c < 0.9995) {
    const th = Math.acos(c),
      sn = Math.sin(th);
    ka = Math.sin((1 - t) * th) / sn;
    kb = (Math.sin(t * th) / sn) * s;
  }
  out[0] = a[0] * ka + b[0] * kb;
  out[1] = a[1] * ka + b[1] * kb;
  out[2] = a[2] * ka + b[2] * kb;
  out[3] = a[3] * ka + b[3] * kb;
  return qnormalize(out);
}
/**
 * Attitude from heading (rad, 0 = north = -Z, clockwise), pitch (nose up +) and roll (right wing down +).
 * Model axes: X right, Y up, Z aft. World axes: X east, Y up, Z south.
 */
export function qfromEuler(out: Q4, heading: number, pitch: number, roll: number): Q4 {
  const y: Q4 = [0, Math.sin(-heading / 2), 0, Math.cos(-heading / 2)];
  const p: Q4 = [Math.sin(pitch / 2), 0, 0, Math.cos(pitch / 2)];
  const r: Q4 = [0, 0, Math.sin(-roll / 2), Math.cos(-roll / 2)];
  qmul(out, y, p);
  return qnormalize(qmul(out, out, r));
}
export function eulerOf(q: Q4): { heading: number; pitch: number; roll: number } {
  const f = rotate(_f, q, _fw),
    u = rotate(_u, q, _up),
    r = rotate(_r, q, _rt);
  const pitch = Math.asin(clamp(f[1], -1, 1));
  let heading = Math.atan2(f[0], -f[2]);
  if (heading < 0) heading += TAU;
  const roll = Math.atan2(-r[1], u[1]);
  return { heading, pitch, roll };
}
const _f: V3 = [0, 0, 0],
  _u: V3 = [0, 0, 0],
  _r: V3 = [0, 0, 0];
const _fw: V3 = [0, 0, -1],
  _up: V3 = [0, 1, 0],
  _rt: V3 = [1, 0, 0];
