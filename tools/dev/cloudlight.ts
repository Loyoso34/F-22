/**
 * Compares the light in the clouds with a reference. A cumulus of the simulator's own shape is lit by a low and a high sun, by
 * the sky and by the country. The reference follows light backwards through tens or hundreds of scatterings (nothing is lost in
 * a droplet, asymmetry 0.85); the formula is that of `march` in src/weather/clouds.ts and has to be changed along with it.
 * Printed for every side of the cloud: radiance per unit of sunlight at four heights of the sun, then the shares of sky and
 * country, which add up to one, each as formula/reference; last the mean factor between the two for sunlight.
 * usage: node tools/dev/run.mjs tools/dev/cloudlight.ts [extinction of the reference per metre, 0.3] [paths per ray, 150]
 */
type V3 = [number, number, number];
const REF = +(process.argv[2] ?? 0.3),
  PATHS = +(process.argv[3] ?? 150),
  SUNS = [4, 10, 25, 50].map((a) => (a * Math.PI) / 180),
  sat = (x: number) => Math.min(1, Math.max(0, x)),
  smooth = (a: number, b: number, x: number) => sat((x - a) / (b - a)) ** 2 * (3 - 2 * sat((x - a) / (b - a)));

let seed = 1;
const rnd = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** Billows 220 m wide: squared distance to the nearest of random points, one per cell, repeating every 880 m. */
const N = 48,
  billows = new Float32Array(N ** 3);
{
  const p = Array.from({ length: 64 }, (): V3 => [rnd(), rnd(), rnd()]);
  for (let i = 0; i < N ** 3; i++) {
    const x = [i % N, ((i / N) | 0) % N, (i / N / N) | 0].map((v) => (v * 4) / N);
    let m = 9;
    for (let k = 0; k < 27; k++) {
      const c = [(k % 3) - 1, (((k / 3) | 0) % 3) - 1, ((k / 9) | 0) - 1].map((v, a) => Math.floor(x[a]) + v),
        q = p[(c[0] & 3) + 4 * (c[1] & 3) + 16 * (c[2] & 3)];
      m = Math.min(m, (c[0] + q[0] - x[0]) ** 2 + (c[1] + q[1] - x[1]) ** 2 + (c[2] + q[2] - x[2]) ** 2);
    }
    billows[i] = Math.min(m * 1.15, 1.2);
  }
}
const billow = (x: number, y: number, z: number) => {
  const k = N / 880,
    f = [x * k, y * k, z * k],
    i = f.map(Math.floor),
    w = f.map((v, a) => v - i[a]),
    m = (v: number) => ((v % N) + N) % N;
  let s = 0;
  for (let c = 0; c < 8; c++) {
    const o = [c & 1, (c >> 1) & 1, c >> 2];
    s +=
      billows[m(i[0] + o[0]) + N * (m(i[1] + o[1]) + N * m(i[2] + o[2]))] *
      (o[0] ? w[0] : 1 - w[0]) *
      (o[1] ? w[1] : 1 - w[1]) *
      (o[2] ? w[2] : 1 - w[2]);
  }
  return s;
};

/** The shape of `depth` and `dense` in clouds.ts for one round cloud with its foot at height 0; lumps count with their mean. */
class Cloud {
  constructor(
    readonly rim: number,
    readonly height: number,
  ) {}
  /** metres below the surface, crease, metres per unit of depth across the surface */
  at(x: number, y: number, z: number): [number, number, number] {
    const H = this.height,
      u = 1 - Math.min(1, Math.max(-1, (this.rim - Math.hypot(x, y)) / (H * 0.8))),
      h = z / H - 0.16,
      v = h > 0 ? h / 0.84 : (h * -0.7) / 0.16,
      dome = ((1.2 - Math.hypot(u, v)) * 0.85 - 0.17) * H,
      soft = sat(z / Math.min(H * 0.35, 240)) * 0.88 + 0.12,
      k = billow(x, y, z);
    return [
      Math.min(dome, z * 2.4) - k * soft * Math.min(H * 0.3, 110),
      Math.min(k, 1) * soft,
      z * 2.4 < dome ? 1 / 2.4 : 1,
    ];
  }
  dense = (d: number, z: number, edge: number) => sat(d / edge) * (sat(z / 1550) * 0.9 + 0.5);
  /** distance to the box around the cloud, or -1 */
  enter(p: V3, d: V3) {
    const r = this.rim * 1.35,
      lo = [-r, -r, 0],
      hi = [r, r, this.height * 1.2];
    let a = 0,
      b = 1e30;
    for (let i = 0; i < 3; i++) {
      const s = (lo[i] - p[i]) / (d[i] || 1e-12),
        t = (hi[i] - p[i]) / (d[i] || 1e-12);
      a = Math.max(a, Math.min(s, t));
      b = Math.min(b, Math.max(s, t));
    }
    return a > b ? -1 : a;
  }
  inside = (p: V3) =>
    Math.abs(p[0]) <= this.rim * 1.35 && Math.abs(p[1]) <= this.rim * 1.35 && p[2] >= 0 && p[2] <= this.height * 1.2;
}
const go = (p: V3, d: V3, t: number): V3 => [p[0] + d[0] * t, p[1] + d[1] * t, p[2] + d[2] * t];
/** Result of a ray: four suns, sky, country, share of light that passes without touching a droplet. */
type Light = number[];

function reference(c: Cloud, p0: V3, d0: V3): Light {
  const o = [0, 0, 0, 0, 0, 0, 0],
    most = REF * 1.4,
    cone = Math.cos((17 * Math.PI) / 180),
    g = 0.85,
    t0 = c.enter(p0, d0);
  for (let i = 0; i < PATHS; i++) {
    let p = go(p0, d0, Math.max(t0, 0) + 1e-6),
      d: V3 = d0,
      hit = false;
    while (t0 >= 0) {
      p = go(p, d, -Math.log(1 - rnd()) / most);
      if (!c.inside(p)) break;
      const [depth] = c.at(...p);
      if (depth <= 0 || rnd() * most >= REF * c.dense(depth, p[2], 16)) continue;
      hit = true;
      const q = (1 - g * g) / (1 - g + 2 * g * rnd()),
        cs = (1 + g * g - q * q) / (2 * g),
        sn = Math.sqrt(Math.max(0, 1 - cs * cs)),
        a = 2 * Math.PI * rnd(),
        [u, v, w] = Math.abs(d[2]) < 0.99999 ? d : [0.0045, 0, Math.sign(d[2]) * 0.99999],
        s = Math.sqrt(1 - w * w),
        cx = (sn * Math.cos(a)) / s,
        cy = (sn * Math.sin(a)) / s;
      d = [cx * u * w - cy * v + u * cs, cx * v * w + cy * u + v * cs, -cx * s * s + w * cs];
    }
    if (!hit) o[6]++;
    else {
      o[d[2] > 0 ? 4 : 5]++;
      SUNS.forEach((e, k) => {
        if (d[0] * Math.cos(e) + d[2] * Math.sin(e) > cone) o[k] += 1 / (2 * Math.PI * (1 - cone));
      });
    }
  }
  return o.map((v) => v / PATHS);
}

const hg = (g: number, c: number) => (1 - g * g) / (4 * Math.PI) / Math.max(1 + g * g - 2 * g * c, 1e-3) ** 1.5;
function formula(c: Cloud, p0: V3, d: V3): Light {
  const o = [0, 0, 0, 0, 0, 0, 0],
    sigma = 0.075,
    H = c.height,
    t0 = c.enter(p0, d);
  let T = 1;
  for (let p = go(p0, d, Math.max(t0, 0) + 1e-6); t0 >= 0 && c.inside(p) && T > 0.01; p = go(p, d, 6)) {
    const [under, crease, slope] = c.at(...p),
      den = c.dense(under, p[2], 16);
    if (den <= 0) continue;
    const st = Math.exp(-den * sigma * 6),
      w = T * (1 - st);
    SUNS.forEach((e, k) => {
      const sx = Math.cos(e),
        sz = Math.sin(e),
        cs = d[0] * sx + d[2] * sz;
      let tau = 0,
        face = 0,
        far = 0;
      const q: V3 = [...p];
      [0.4, 0.1, 0.3, 0.2, 0].forEach((lean, i) => {
        const l = 22 * 1.85 ** i;
        q[0] += sx * l;
        q[2] += sz * l;
        far += l;
        const g = c.at(...q)[0];
        tau += c.dense(g, q[2], 32) * l;
        face += lean * Math.min(1.2, Math.max(-1, ((under - g) * slope) / far));
        if (i === 4 && g >= 0)
          tau +=
            0.8 *
            Math.min(
              Math.max(c.rim - Math.hypot(q[0], q[1]), 0) / Math.max(sx, 0.15),
              Math.max(H - q[2], 0) / Math.max(sz, 0.05),
            );
      });
      tau *= sigma;
      const P0 = hg(0.82, cs) * 0.5 + hg(0.4, cs) * 0.28 + hg(-0.25, cs) * 0.22,
        P1 = hg(0.42, cs) * 0.14 + hg(-0.1, cs) * 0.06,
        lit = sat(face + 0.105),
        high = smooth(0.04, 1.2, sz),
        left = Math.exp((-33 * tau) / H) * (1 - high) + high / (1 + 0.045 * tau);
      o[k] +=
        w *
        (P0 * Math.exp(-tau) +
          P1 * Math.exp(-0.27 * tau) +
          left *
            ((lit * (0.16 * lit + 0.11) * H * sigma) / (H * sigma + 57) + 0.00048 * Math.min(under, 300) + 0.0096));
    });
    const down = (1 - sat(p[2] / H)) ** 1.6 * 0.68 + 0.145,
      open = 1.08 - 0.25 * crease;
    o[4] += w * (1 - down) * open;
    o[5] += w * down * open;
    T *= st;
  }
  o[6] = T;
  return o;
}

/** Rays at every side of the cloud: 10 degrees upwards at its flanks, straight up at its foot, down on it, and from its inside. */
function views(c: Cloud): [string, [V3, V3][]][] {
  const { rim: R, height: H } = c,
    aim = (q: V3, d: V3): [V3, V3] => [go(q, d, -4 * R), d],
    side = (a: number) => {
      const x = Math.cos(a),
        y = Math.sin(a);
      return [0.12, 0.28, 0.44, 0.6, 0.76].flatMap((z) =>
        [-0.5, -0.3, -0.1, 0.1, 0.3, 0.5].map((t) =>
          aim(
            [(x * 0.3 - y * t) * R, (y * 0.3 + x * t) * R, z * H],
            [-x * Math.cos(0.18), -y * Math.cos(0.18), Math.sin(0.18)],
          ),
        ),
      );
    },
    grid = (xs: number[], ys: number[], z: number, d: V3) =>
      xs.flatMap((x) => ys.map((y) => aim([x * R, y * R, z * H], d)));
  return [
    ['sunny side', side(0)],
    ['across', side(Math.PI / 2)],
    ['shady side', side(Math.PI)],
    ['underside', grid([-0.7, -0.42, -0.14, 0.14, 0.42, 0.7], [-0.4, 0, 0.4], 0, [0, 0, 1])],
    ['from above', grid([-0.6, -0.3, 0, 0.3, 0.6], [-0.3, 0, 0.3], 0.75, [0, Math.cos(0.9), -Math.sin(0.9)])],
    [
      'inside',
      [-0.5, 0, 0.5].flatMap((x) =>
        [0.25, 0.5, 0.7].flatMap((z) =>
          (
            [
              [0, 0, 1],
              [1, 0, 0],
              [-1, 0, 0],
              [0, 1, 0],
            ] as V3[]
          ).map((d): [V3, V3] => [[x * R, 0, z * H], d]),
        ),
      ),
    ],
  ];
}
let sum = 0,
  n = 0;
for (const c of [new Cloud(420, 470), new Cloud(900, 925)]) {
  console.log(`cloud ${2 * c.rim} m wide, ${c.height} m high; sun at 4, 10, 25, 50 degrees | sky, country`);
  for (const [name, rays] of views(c)) {
    const a = [0, 0, 0, 0, 0, 0],
      b = [0, 0, 0, 0, 0, 0];
    let m = 0;
    for (const [p, d] of rays) {
      const f = formula(c, p, d),
        r = reference(c, p, d);
      if (r[6] > 0.5 || f[6] > 0.5) continue;
      m++;
      for (let i = 0; i < 6; i++) {
        a[i] += f[i];
        b[i] += r[i];
      }
    }
    for (let i = 0; i < 4; i++, n++) sum += Math.log((a[i] / m + 0.005) / (b[i] / m + 0.005)) ** 2;
    const cell = (i: number, k: number) => `${(a[i] / m).toFixed(k)}/${(b[i] / m).toFixed(k)}`;
    console.log(
      `  ${name.padEnd(12)}${[0, 1, 2, 3].map((i) => cell(i, 3)).join('  ')}  |  ${cell(4, 2)}  ${cell(5, 2)}`,
    );
  }
}
console.log(`sunlight differs by a factor of ${Math.exp(Math.sqrt(sum / n)).toFixed(2)} on average`);
