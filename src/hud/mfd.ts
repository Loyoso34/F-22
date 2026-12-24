import * as THREE from 'three/webgpu';
import { DEG, RAD, clamp, sat, wrap360 } from '../core/math';
import { CH } from '../sim/snapshot';
import type { Snapshot } from '../sim/snapshot';
import { AIRFIELDS, ROADS, TOWNS } from '../world/design';
import { CHARTS } from '../world/chart';
import { LAYER } from '../render/shadows';
import {
  Discard,
  Fn,
  abs,
  max,
  mix,
  positionGeometry,
  smoothstep,
  step,
  texture,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
} from '../render/tsl';
import { dataTexture, draw, makeTarget, rawMaterial } from '../render/gpu';
import type { FlightData } from './data';
import { group, mmss, pad } from './data';
import { VectorBatch, panelMaterial } from './vector';

const W = 1024,
  H = 768;
/** Atlas rectangles, in the order the aircraft material expects. */
const REG = [
  { x: 0, y: 0, w: 0.5, h: 2 / 3, aspect: 1 },
  { x: 0.5, y: 0, w: 0.25, h: 1 / 3, aspect: 1 },
  { x: 0.75, y: 0, w: 0.25, h: 1 / 3, aspect: 1 },
  { x: 0.5, y: 1 / 3, w: 0.25, h: 1 / 3, aspect: 1 },
  { x: 0.75, y: 1 / 3, w: 0.25, h: 0.25, aspect: 4 / 3 },
  { x: 0.75, y: 1 / 3 + 0.25, w: 0.25, h: 0.25, aspect: 4 / 3 },
];
type RGB = [number, number, number];
const GREEN: RGB = [0.18, 0.95, 0.42],
  CYAN: RGB = [0.3, 0.85, 1.0],
  WHITE: RGB = [0.92, 0.96, 1.0],
  DIM: RGB = [0.36, 0.46, 0.5],
  AMBER: RGB = [1.0, 0.7, 0.12],
  RED: RGB = [1.0, 0.16, 0.1],
  MAGENTA: RGB = [1.0, 0.35, 0.95];
export const RANGES = [5, 10, 20, 40, 80, 160];
export type Page = 'ENG' | 'FCS' | 'SYS' | 'PERF';
const PAGES: Page[] = ['ENG', 'FCS', 'SYS', 'PERF'];

/** The six cockpit displays, drawn into one texture atlas at a reduced rate. */
export class Displays {
  readonly target = makeTarget(W, H, { name: 'displays', type: THREE.UnsignedByteType });
  readonly batch = new VectorBatch(4200);
  readonly scene = new THREE.Scene();
  readonly cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly mapMesh: THREE.Mesh;
  range = 2;
  page: [Page, Page, Page] = ['ENG', 'FCS', 'SYS'];
  private t = 0;
  private blink = 0;
  private readonly center = uniform(new THREE.Vector2());
  private readonly rot = uniform(new THREE.Vector2(1, 0));
  private readonly half = uniform(20000);
  private readonly near = uniform(0);
  private readonly far = uniform(0);
  private readonly charts: THREE.DataTexture[];
  constructor() {
    this.charts = CHARTS.map((c) =>
      dataTexture(new Uint8Array(c.n * c.n * 4), c.n, c.n, THREE.RGBAFormat, THREE.UnsignedByteType, {
        mip: true,
        aniso: 2,
      }),
    );
    const g = new THREE.PlaneGeometry(2, 2),
      m = new THREE.Mesh(this.batch.geometry, panelMaterial(REG, H));
    m.frustumCulled = false;
    m.renderOrder = 2;
    this.mapMesh = new THREE.Mesh(g, this.mapMaterial());
    this.mapMesh.frustumCulled = false;
    this.mapMesh.renderOrder = 1;
    for (const o of [m, this.mapMesh]) o.layers.set(LAYER.MAIN);
    this.scene.add(this.mapMesh, m);
    this.scene.matrixWorldAutoUpdate = false;
    this.cam.layers.set(LAYER.MAIN);
  }
  setChart(k: number, img: Uint8Array) {
    (this.charts[k].image as { data: Uint8Array }).data = img;
    this.charts[k].needsUpdate = true;
    (k ? this.far : this.near).value = 1;
  }
  private mapMaterial() {
    const vP = varying(positionGeometry.xy, 'mapP'),
      r = REG[0],
      vertex = Fn(() => {
        const p = positionGeometry.xy;
        return vec4(
          p.x.mul(0.5).add(0.5).mul(r.w).add(r.x).mul(2).sub(1),
          p.y.mul(-0.5).add(0.5).mul(r.h).add(r.y).mul(-2).add(1),
          0.5,
          1,
        );
      })();
    const fragment = Fn(() => {
      // aircraft sits 40 % up from the bottom, heading up
      const q = vP.sub(vec2(0, -0.2)).mul(this.half),
        w = this.center
          .add(vec2(q.x.mul(this.rot.x).add(q.y.mul(this.rot.y)), q.x.mul(this.rot.y).sub(q.y.mul(this.rot.x))))
          .toVar(),
        at = (k: number) => {
          const c = CHARTS[k];
          return w.sub(vec2(c.x0, c.z0)).div(c.size);
        };
      const u0 = at(0),
        u1 = at(1),
        e0 = max(abs(u0.x.sub(0.5)), abs(u0.y.sub(0.5))),
        e1 = max(abs(u1.x.sub(0.5)), abs(u1.y.sub(0.5))),
        k0 = smoothstep(0.48, 0.46, e0).mul(this.near).toVar(),
        k1 = step(e1, 0.5).mul(this.far);
      const c = mix(mix(vec4(0, 0.5, 0, 1), texture(this.charts[1], u1), k1), texture(this.charts[0], u0), k0).toVar(),
        e = c.b.mul(c.b).mul(4000);
      const land = mix(
          mix(vec3(0.045, 0.085, 0.06), vec3(0.12, 0.105, 0.06), smoothstep(50, 900, e)),
          vec3(0.22, 0.2, 0.17),
          smoothstep(900, 2600, e),
        ).mul(c.g.mul(1.5).add(0.25)),
        sea = mix(vec3(0.012, 0.045, 0.08), vec3(0.004, 0.012, 0.03), c.a);
      const coast = smoothstep(0.5, 0, abs(c.r.sub(0.5)).div(max(c.r.fwidth(), 0.02))).mul(0.5);
      Discard(vP.x.greaterThan(2));
      return vec4(mix(sea, land, c.r).add(vec3(0.1, 0.34, 0.36).mul(coast)), 1);
    })();
    return rawMaterial('map', vertex, fragment, { depthTest: false, depthWrite: false });
  }
  /** Draw at about 20 Hz. Returns true when the atlas was updated. */
  update(
    r: THREE.WebGPURenderer,
    v: Snapshot,
    f: FlightData,
    dt: number,
    sys: { battery: number; auto: number; tvc: boolean; units?: string },
    force = false,
  ) {
    this.t += dt;
    this.blink = (this.blink + dt) % 1;
    if (this.t < 0.05 && !force) return false;
    this.t = 0;
    const b = this.batch.begin(),
      ess = v[CH.ess] > 0.5,
      main = v[CH.main] > 0.5;
    this.mapMesh.visible = main;
    if (main) {
      b.region(0);
      this.nav(b, f);
      b.region(1);
      this.draw(this.page[0], b, f, v, sys);
      b.region(2);
      this.draw(this.page[1], b, f, v, sys);
    }
    if (ess) {
      b.region(3);
      this.draw(this.page[2], b, f, v, sys);
      b.region(4);
      this.icaws(b, f);
      b.region(5);
      this.standby(b, f);
    }
    b.end();
    const old = r.getRenderTarget();
    draw(r, this.target, this.scene, this.cam);
    r.setRenderTarget(old);
    return true;
  }
  cycle(i: 0 | 1 | 2) {
    const k = PAGES.indexOf(this.page[i]);
    this.page[i] = PAGES[(k + 1) % PAGES.length];
  }
  zoom(d: number) {
    this.range = clamp(this.range + d, 0, RANGES.length - 1);
  }

  // ---------------------------------------------------------------- navigation map
  private nav(b: VectorBatch, f: FlightData) {
    const R = RANGES[this.range],
      S = (R * 1852) / 0.92,
      h = f.hdg * DEG,
      c = Math.cos(h),
      s = Math.sin(h),
      px = f.pos[0],
      pz = f.pos[2],
      cy = -0.2,
      w = 0.006;
    (this.center.value as THREE.Vector2).set(px, pz);
    (this.rot.value as THREE.Vector2).set(c, s);
    this.half.value = S;
    const P = (x: number, z: number): [number, number] => {
        const dx = (x - px) / S,
          dz = (z - pz) / S;
        return [dx * c + dz * s, cy + dx * s - dz * c];
      },
      seen = (p: number[], m = 0.2) => Math.abs(p[0]) < 1 + m && Math.abs(p[1]) < 1 + m;
    // roads and towns
    if (R <= 40) {
      b.color(0.42, 0.42, 0.38, 0.75);
      for (const r of ROADS)
        if (r.kind !== 'rural' || R <= 20)
          for (let i = 1; i < r.pts.length; i++) {
            const p = P(r.pts[i - 1][0] * 1000, r.pts[i - 1][1] * 1000),
              q = P(r.pts[i][0] * 1000, r.pts[i][1] * 1000);
            if (seen(p, 1) || seen(q, 1)) b.line(p[0], p[1], q[0], q[1], r.kind === 'freeway' ? 0.009 : 0.005);
          }
    }
    b.color(...DIM);
    for (const t of TOWNS) {
      const p = P(t.x * 1000, t.z * 1000);
      if (seen(p, 0)) {
        b.circle(p[0], p[1], 0.012, 0.005, 6);
        if (R <= 80) b.text(t.name.toUpperCase(), p[0] + 0.025, p[1], 0.026, -1);
      }
    }
    b.color(...WHITE).text('SOLANA', ...P(0, 0), 0.034);
    // range rings and compass rose
    b.color(0.3, 0.55, 0.62, 0.9).circle(0, cy, 0.46, w * 0.7, 40);
    const r1 = 0.92;
    for (let a = 0; a < 360; a += 10) {
      const t = a * DEG - h,
        sx = Math.sin(t),
        sy = Math.cos(t),
        l = a % 30 === 0 ? 0.045 : 0.022,
        X = sx * r1,
        Y = cy + sy * r1;
      if (Math.abs(X) > 1 || Math.abs(Y) > 0.9) continue;
      b.line(X, Y, X - sx * l, Y - sy * l, w);
      if (a % 30 === 0)
        b.text(
          a === 0 ? 'N' : a === 90 ? 'E' : a === 180 ? 'S' : a === 270 ? 'W' : pad(a / 10, 2),
          sx * (r1 - 0.085),
          cy + sy * (r1 - 0.085),
          0.04,
        );
    }
    b.color(0.3, 0.55, 0.62, 0.9).text(String(R / 2), 0.335, cy - 0.34, 0.032);
    // airfields with runway direction
    for (const a of AIRFIELDS) {
      const r = a.runways[0],
        p = P(r.x * 1000, r.z * 1000);
      if (!seen(p, 0.05)) continue;
      b.color(...CYAN);
      for (const q of a.runways) {
        const t = q.hdg * DEG,
          L = Math.max((q.len / 2) * 1, 0.03 * S),
          A = P(q.x * 1000 - Math.sin(t) * L, q.z * 1000 + Math.cos(t) * L),
          B = P(q.x * 1000 + Math.sin(t) * L, q.z * 1000 - Math.cos(t) * L);
        b.line(A[0], A[1], B[0], B[1], 0.01);
      }
      b.circle(p[0], p[1], Math.max(0.03, 1500 / S), w, 14).text(
        a.icao,
        p[0],
        p[1] - Math.max(0.03, 1500 / S) - 0.035,
        0.034,
      );
    }
    // route
    b.color(...MAGENTA);
    f.route.forEach((q, i) => {
      const p = P(q.x, q.z),
        n = f.route[i + 1];
      if (n) {
        const e = P(n.x, n.z);
        if (seen(p, 2) || seen(e, 2)) b.line(p[0], p[1], e[0], e[1], w);
      }
      if (seen(p, 0)) {
        if (i === f.leg) b.fill(p[0] - 0.014, p[1] - 0.014, p[0] + 0.014, p[1] + 0.014);
        b.path([p[0], p[1] + 0.028, p[0] + 0.028, p[1], p[0], p[1] - 0.028, p[0] - 0.028, p[1]], w, true).text(
          String(i + 1),
          p[0] + 0.05,
          p[1] + 0.03,
          0.032,
          -1,
        );
      }
    });
    // own aircraft and track line
    const tr = (f.track - f.hdg) * DEG;
    b.color(...WHITE).dash(0, cy, Math.sin(tr) * 0.9, cy + Math.cos(tr) * 0.9, w * 0.7, 14);
    b.path(
      [
        0,
        cy + 0.05,
        0.012,
        cy + 0.012,
        0.045,
        cy - 0.022,
        0.014,
        cy - 0.022,
        0.022,
        cy - 0.044,
        0,
        cy - 0.036,
        -0.022,
        cy - 0.044,
        -0.014,
        cy - 0.022,
        -0.045,
        cy - 0.022,
        -0.012,
        cy + 0.012,
      ],
      0.008,
      true,
    );
    // data blocks
    b.color(0, 0, 0, 0.72).fill(-1, 0.86, 1, 1).fill(-1, -1, 1, -0.86);
    b.color(...GREEN)
      .text('GS ' + pad(f.gs, 3), -0.95, 0.93, 0.052, -1)
      .text('TAS ' + pad(f.tas, 3), -0.42, 0.93, 0.052, -1);
    b.color(...WHITE).text(pad(wrap360(Math.round(f.hdg)) || 360, 3) + '\u00b0', 0.1, 0.93, 0.062);
    b.color(...CYAN).text(R + ' NM', 0.95, 0.93, 0.052, 1);
    const wp = f.route[f.leg];
    if (wp)
      b.color(...MAGENTA)
        .text(f.leg + 1 + ' ' + wp.name.toUpperCase().slice(0, 13), -0.95, -0.93, 0.05, -1)
        .text(pad(f.wpBrg, 3) + '\u00b0 ' + f.wpDist.toFixed(1), 0.42, -0.93, 0.05, 0)
        .text(mmss(f.wpTtg), 0.95, -0.93, 0.05, 1);
    else b.color(...DIM).text('NO STEERPOINT', 0, -0.93, 0.046);
    // wind arrow
    if (f.windKt > 0.5) {
      const t = f.windDir * DEG - h + Math.PI,
        X = 0.82,
        Y = 0.7,
        sx = Math.sin(t) * 0.07,
        sy = Math.cos(t) * 0.07;
      b.color(...WHITE)
        .line(X - sx, Y - sy, X + sx, Y + sy, w)
        .line(X + sx, Y + sy, X + sx * 0.4 - sy * 0.4, Y + sy * 0.4 + sx * 0.4, w)
        .line(X + sx, Y + sy, X + sx * 0.4 + sy * 0.4, Y + sy * 0.4 - sx * 0.4, w)
        .text(String(Math.round(f.windKt)), X, Y - 0.12, 0.04);
    }
  }

  private draw(
    p: Page,
    b: VectorBatch,
    f: FlightData,
    v: Snapshot,
    sys: { battery: number; auto: number; tvc: boolean },
  ) {
    b.reset()
      .color(...DIM)
      .text(
        p === 'ENG' ? 'ENGINE' : p === 'FCS' ? 'FLIGHT CONTROL' : p === 'SYS' ? 'SYSTEMS' : 'PERFORMANCE',
        0,
        0.9,
        0.066,
      )
      .line(-0.95, 0.83, 0.95, 0.83, 0.006);
    if (p === 'ENG') this.engine(b, f, v);
    else if (p === 'FCS') this.fcs(b, f, v, sys.tvc);
    else if (p === 'SYS') this.systems(b, f, v, sys);
    else this.perf(b, f, v);
  }
  // ---------------------------------------------------------------- engines and fuel
  private engine(b: VectorBatch, f: FlightData, v: Snapshot) {
    const g = (c: keyof typeof CH) => v[CH[c]];
    for (const s of [0, 1]) {
      const x = s ? 0.52 : -0.52,
        k = s ? 'R' : 'L',
        n2 = g(('n2' + k) as 'n2L'),
        n1 = g(('n1' + k) as 'n1L'),
        egt = g(('egt' + k) as 'egtL') - 273,
        ab = g(('ab' + k) as 'abL'),
        nz = g(('noz' + k) as 'nozL'),
        tv = g(('tv' + k) as 'tvL') * RAD,
        ff = g(('ff' + k) as 'ffL') * 2.2046 * 3600;
      const A = (q: number) => (-135 + 270 * sat(q / 1.1)) * DEG,
        y = 0.44;
      b.color(...DIM).arc(x, y, 0.3, A(0), A(1.1), 0.012, 22);
      b.color(...(n2 > 1.02 ? RED : GREEN)).arc(x, y, 0.3, A(0), A(n2), 0.035, 18);
      b.color(...AMBER).line(
        x + Math.sin(A(1)) * 0.26,
        y + Math.cos(A(1)) * 0.26,
        x + Math.sin(A(1)) * 0.35,
        y + Math.cos(A(1)) * 0.35,
        0.012,
      );
      b.color(...WHITE)
        .text((n2 * 100).toFixed(0), x, y + 0.02, 0.125)
        .color(...DIM)
        .text('N2 %', x, y - 0.12, 0.05)
        .text(k, x, y + 0.17, 0.06);
      const row = (i: number, n: string, val: string, c: RGB = GREEN) => {
        const yy = 0.02 - i * 0.115;
        b.color(...DIM)
          .text(n, x - 0.38, yy, 0.056, -1)
          .color(...c)
          .text(val, x + 0.38, yy, 0.068, 1);
      };
      row(0, 'N1', (n1 * 100).toFixed(0));
      row(1, 'EGT', egt.toFixed(0), egt > 1010 ? RED : egt > 940 ? AMBER : GREEN);
      row(2, 'FF', group(Math.round(ff / 50) * 50));
      row(3, 'NOZ', (nz * 100).toFixed(0));
      row(4, 'TV', (tv >= 0.5 ? 'D' : tv <= -0.5 ? 'U' : ' ') + Math.abs(tv).toFixed(0));
      for (let i = 0; i < 5; i++) {
        const yy = -0.6,
          x0 = x - 0.36 + i * 0.15;
        if (ab * 5 > i + 0.05) b.color(...AMBER).fill(x0, yy - 0.03, x0 + 0.12, yy + 0.03);
        else b.color(...DIM).rect(x0, yy - 0.03, x0 + 0.12, yy + 0.03, 0.006);
      }
    }
    b.color(...DIM)
      .line(0, 0.78, 0, -0.66, 0.005)
      .line(-0.95, -0.7, 0.95, -0.7, 0.006)
      .text('FUEL', -0.92, -0.83, 0.062, -1)
      .text('LB', 0.93, -0.83, 0.05, 1);
    b.color(...(f.fuel < f.bingo ? AMBER : WHITE))
      .text(group(Math.round(f.fuel / 10) * 10), -0.05, -0.83, 0.11, 0)
      .color(...DIM)
      .text(f.endurance > 0 ? Math.floor(f.endurance) + ' MIN' : '', 0.72, -0.83, 0.055, 1);
  }
  // ---------------------------------------------------------------- control surfaces
  private fcs(b: VectorBatch, f: FlightData, v: Snapshot, tvc: boolean) {
    const g = (c: keyof typeof CH) => v[CH[c]] * RAD;
    b.color(...DIM);
    const o = (p: number[]) => {
      b.path(p, 0.008);
      b.path(
        p.map((q, i) => (i % 2 ? q : -q)),
        0.008,
      );
    };
    o([
      0, 0.74, 0.06, 0.58, 0.12, 0.36, 0.6, -0.12, 0.6, -0.22, 0.2, -0.14, 0.24, -0.24, 0.46, -0.4, 0.46, -0.5, 0.22,
      -0.52, 0.17, -0.46, 0.0, -0.46,
    ]);
    const bar = (x: number, y: number, val: number, lim: number, n: string) => {
      const h = 0.11,
        q = clamp(val / lim, -1, 1);
      b.color(...DIM)
        .line(x, y - h, x, y + h, 0.006)
        .line(x - 0.02, y, x + 0.02, y, 0.006);
      b.color(...(Math.abs(q) > 0.97 ? AMBER : GREEN)).fill(x - 0.024, y - q * h - 0.014, x + 0.024, y - q * h + 0.014);
      b.text(Math.abs(val).toFixed(0), x, y - h - 0.05, 0.046)
        .color(...DIM)
        .text(n, x, y + h + 0.04, 0.036);
    };
    bar(-0.82, 0.18, g('ailL'), 25, 'AIL');
    bar(0.82, 0.18, g('ailR'), 25, 'AIL');
    bar(-0.34, 0.02, g('flapL'), 35, 'FLP');
    bar(0.34, 0.02, g('flapR'), 35, 'FLP');
    bar(-0.7, -0.42, g('stabL'), 25, 'STB');
    bar(0.7, -0.42, g('stabR'), 25, 'STB');
    bar(-0.13, -0.22, g('rudL'), 30, 'RUD');
    bar(0.13, -0.22, -g('rudR'), 30, 'RUD');
    bar(-0.6, 0.52, g('lef'), 35, 'LEF');
    bar(0.6, 0.52, g('lef'), 35, 'LEF');
    b.color(...(tvc ? GREEN : AMBER)).text(
      tvc ? 'TVC ' + ((g('tvL') + g('tvR')) / 2).toFixed(0) : 'TVC OFF',
      0,
      -0.62,
      0.056,
    );
    const mode = v[CH.wow] ? 'GROUND' : v[CH.gearCmd] > 0.5 ? 'TO/LDG' : f.aoa > 28 ? 'HI ALPHA' : 'UP&AWAY';
    b.color(...CYAN).text(mode, 0, -0.74, 0.056);
    b.color(...DIM)
      .text('G', -0.92, -0.88, 0.05, -1)
      .text('AOA', 0.3, -0.88, 0.05, -1)
      .color(...WHITE)
      .text(f.g.toFixed(1) + ' / ' + f.gMax.toFixed(1), -0.82, -0.88, 0.062, -1)
      .text(f.aoa.toFixed(1), 0.93, -0.88, 0.062, 1);
  }
  // ---------------------------------------------------------------- systems, or the start checklist while the engines are off
  private systems(b: VectorBatch, f: FlightData, v: Snapshot, sys: { battery: number; auto: number }) {
    const g = (c: keyof typeof CH) => v[CH[c]],
      both = g('n2L') > 0.55 && g('n2R') > 0.55;
    if (!both && g('wow') > 0) {
      const L: [string, boolean][] = [
        ['BATTERY ON', g('ess') > 0.5],
        ['APU RUN', g('apu') > 0.92 || g('n2L') > 0.5],
        ['GEN L R ON', g('main') > 0.5],
        ['CANOPY CLOSED', g('canopy') < 0.02],
        ['ENG L RUN', g('n2L') > 0.55],
        ['ENG R RUN', g('n2R') > 0.55],
        ['APU OFF', g('apu') < 0.1 && g('n2L') > 0.55],
        ['PARK BRK OFF', g('brake') < 0.5],
      ];
      b.color(...CYAN).text('ENGINE START', 0, 0.72, 0.062);
      const cur = L.findIndex((q) => !q[1]);
      L.forEach(([t, ok], i) => {
        const y = 0.54 - i * 0.155;
        b.color(...(ok ? GREEN : i === cur ? AMBER : DIM));
        b.rect(-0.9, y - 0.045, -0.81, y + 0.045, 0.008);
        if (ok) b.line(-0.89, y, -0.86, y - 0.035, 0.014).line(-0.86, y - 0.035, -0.8, y + 0.05, 0.014);
        b.text(i + 1 + ' ' + t, -0.72, y, 0.074, -1);
      });
      b.color(...DIM)
        .text('BATT ' + Math.round(sys.battery * 100) + '%', -0.9, -0.82, 0.055, -1)
        .text('APU ' + Math.round(g('apu') * 100) + '%', 0.9, -0.82, 0.055, 1);
      return;
    }
    const gear = (x: number, y: number, leg: number, door: number, n: string) => {
      const dn = leg > 0.99,
        up = leg < 0.01 && door < 0.01;
      b.color(...(dn ? GREEN : up ? DIM : AMBER));
      if (dn)
        b.fill(x - 0.07, y - 0.07, x + 0.07, y + 0.07)
          .color(0, 0, 0)
          .text(n, x, y, 0.07);
      else {
        b.rect(x - 0.07, y - 0.07, x + 0.07, y + 0.07, 0.01);
        if (!up)
          for (let i = -1; i <= 1; i++) b.line(x + i * 0.045 - 0.03, y - 0.06, x + i * 0.045 + 0.03, y + 0.06, 0.008);
        else b.text('UP', x, y, 0.05);
      }
    };
    b.color(...DIM).text('GEAR', -0.62, 0.7, 0.052);
    gear(-0.62, 0.52, g('legN'), g('doorN'), 'N');
    gear(-0.8, 0.28, g('legL'), g('doorL'), 'L');
    gear(-0.44, 0.28, g('legR'), g('doorR'), 'R');
    const row = (i: number, n: string, s: string, ok: boolean, warn = false) => {
      const y = 0.66 - i * 0.12;
      b.color(...DIM)
        .text(n, 0.02, y, 0.052, -1)
        .color(...(ok ? GREEN : warn ? RED : AMBER))
        .text(s, 0.92, y, 0.056, 1);
    };
    row(0, 'HYD', Math.round((g('hyd') * 4000) / 10) * 10 + '', g('hyd') > 0.8, true);
    row(1, 'GEN L', g('n2L') > 0.55 && g('main') > 0.5 ? 'ON' : 'OFF', g('n2L') > 0.55);
    row(2, 'GEN R', g('n2R') > 0.55 && g('main') > 0.5 ? 'ON' : 'OFF', g('n2R') > 0.55);
    row(3, 'BATT', Math.round(sys.battery * 100) + '%', sys.battery > 0.5);
    row(4, 'APU', g('apu') > 0.9 ? 'RUN' : g('apu') > 0.02 ? Math.round(g('apu') * 100) + '%' : 'OFF', true);
    row(5, 'CANOPY', g('canopy') < 0.02 ? 'LOCK' : 'OPEN', g('canopy') < 0.02);
    b.color(...DIM).line(-0.95, -0.06, 0.95, -0.06, 0.006);
    const T = g('temp') - 273.15,
      R2 = (i: number, n: string, s: string) => {
        const y = -0.18 - (i >> 1) * 0.135,
          x = i & 1 ? 0.04 : -0.92;
        b.color(...DIM)
          .text(n, x, y, 0.05, -1)
          .color(...WHITE)
          .text(s, x + 0.86, y, 0.056, 1);
      };
    R2(0, 'OAT', T.toFixed(0) + 'C');
    R2(1, 'BRAKE', Math.round(g('brake') * 100) + '%');
    R2(2, 'SPD BRK', Math.round(g('airbrake') * 100) + '%');
    R2(3, 'STEER', (g('steer') * RAD).toFixed(0));
    R2(4, 'NAV LT', g('nav') ? 'ON' : 'OFF');
    R2(5, 'STROBE', g('strobe') ? 'ON' : 'OFF');
    R2(6, 'FORM LT', g('form') ? 'ON' : 'OFF');
    R2(7, 'LDG LT', g('land') ? 'ON' : 'OFF');
    R2(8, 'WIND', pad(f.windDir, 3) + '/' + pad(f.windKt, 2));
    R2(9, 'TIME', mmss(f.time));
  }
  // ---------------------------------------------------------------- performance: energy and envelope
  private perf(b: VectorBatch, f: FlightData, v: Snapshot) {
    const x0 = -0.78,
      y0 = -0.42,
      X = (m: number) => x0 + (m / 2.4) * 1.65,
      Y = (a: number) => y0 + (a / 65000) * 1.18;
    b.color(...DIM)
      .line(x0, y0, x0 + 1.7, y0, 0.006)
      .line(x0, y0, x0, y0 + 1.2, 0.006);
    for (let m = 0.4; m < 2.5; m += 0.4)
      b.line(X(m), y0, X(m), y0 - 0.025, 0.006).text(m.toFixed(1), X(m), y0 - 0.07, 0.042);
    for (let a = 10000; a <= 60000; a += 10000)
      b.line(x0, Y(a), x0 - 0.025, Y(a), 0.006).text(String(a / 1000), x0 - 0.04, Y(a), 0.04, 1);
    // specific energy contours
    b.color(0.2, 0.3, 0.34);
    for (let E = 20000; E <= 120000; E += 20000) {
      const p: number[] = [];
      for (let m = 0; m <= 2.4; m += 0.15) {
        const a = E - (m * 968 * 1.68781) ** 2 / (2 * 32.174);
        if (a >= 0 && a <= 65000) p.push(X(m), Y(a));
      }
      if (p.length > 3) b.path(p, 0.004);
    }
    // published ceiling class and this simulation's speed limit
    b.color(...AMBER).path(
      [
        X(0.25),
        Y(0),
        X(0.42),
        Y(25000),
        X(0.72),
        Y(45000),
        X(1.0),
        Y(56000),
        X(1.7),
        Y(61000),
        X(2.25),
        Y(58000),
        X(2.25),
        Y(36000),
        X(1.6),
        Y(12000),
        X(1.24),
        Y(0),
      ],
      0.008,
    );
    b.color(...GREEN).circle(X(clamp(f.mach, 0, 2.4)), Y(clamp(f.alt, 0, 65000)), 0.03, 0.012, 12);
    const V = v[CH.tas],
      Ps = ((v[CH.nx] * 9.81 * V) / 9.81) * 196.85 - 0;
    b.color(...DIM)
      .text('PS FPM', -0.92, -0.66, 0.05, -1)
      .text('ENERGY FT', 0.04, -0.66, 0.05, -1)
      .color(...WHITE)
      .text((Ps >= 0 ? '+' : '-') + group(Math.abs(Math.round(Ps / 100) * 100)), -0.05, -0.76, 0.066, 1)
      .text(group(Math.round((f.alt + (V * 3.28084) ** 2 / 64.35) / 100) * 100), 0.92, -0.76, 0.066, 1);
    b.color(...DIM).text(
      'CAS ' + Math.round(f.ias) + '  M ' + f.mach.toFixed(2) + '  ALT ' + group(f.alt),
      0,
      -0.9,
      0.048,
    );
  }

  // ---------------------------------------------------------------- up-front displays
  private icaws(b: VectorBatch, f: FlightData) {
    b.color(...DIM)
      .text('ICAWS', -1.24, 0.86, 0.1, -1)
      .text(mmss(f.time), 1.24, 0.86, 0.1, 1)
      .line(-1.28, 0.74, 1.28, 0.74, 0.012);
    const A = f.alerts.slice(0, 8);
    if (!A.length) b.color(...GREEN).text('ALL SYS NORMAL', 0, 0.05, 0.14);
    A.forEach((a, i) => {
      const x = i & 1 ? 0.06 : -1.24,
        y = 0.55 - (i >> 1) * 0.3;
      b.color(...(a.sev === 'W' ? RED : a.sev === 'C' ? AMBER : CYAN));
      if (a.sev !== 'W' || this.blink < 0.6) b.text(a.text.slice(0, 10), x, y, 0.135, -1);
    });
    b.color(...DIM)
      .text('FUEL', -1.24, -0.84, 0.1, -1)
      .color(...WHITE)
      .text((f.fuel / 1000).toFixed(1), -0.55, -0.84, 0.13, -1)
      .color(...DIM)
      .text('PWR', 0.1, -0.84, 0.1, -1)
      .color(...WHITE)
      .text(f.power, 1.24, -0.84, 0.13, 1);
  }
  private standby(b: VectorBatch, f: FlightData) {
    const cy = 0.08,
      k = 0.028;
    b.frame(0, cy, f.roll);
    const p = f.pitch * RAD;
    b.color(0.1, 0.34, 0.62, 1);
    const yh = -p * k;
    // sky and ground as stacked bars, clipped to a circle
    for (let i = 0; i < 24; i++) {
      const y0 = -0.58 + (i * 1.16) / 24,
        y1 = y0 + 1.16 / 24,
        m = (y0 + y1) / 2,
        w = Math.sqrt(Math.max(0, 0.58 * 0.58 - m * m));
      if (y1 <= yh) b.color(0.28, 0.17, 0.08).fill(-w, y0, w, y1 + 0.004);
      else if (y0 >= yh) b.color(0.08, 0.28, 0.55).fill(-w, y0, w, y1 + 0.004);
      else {
        b.color(0.28, 0.17, 0.08).fill(-w, y0, w, yh);
        b.color(0.08, 0.28, 0.55).fill(-w, yh, w, y1 + 0.004);
      }
    }
    b.color(...WHITE);
    if (Math.abs(yh) < 0.57) {
      const w = Math.sqrt(0.58 * 0.58 - yh * yh);
      b.line(-w, yh, w, yh, 0.016);
    }
    for (let e = -90; e <= 90; e += 10) {
      const y = (e - p) * k;
      if (e && Math.abs(y) < 0.46) b.line(-0.14, y, 0.14, y, 0.01).text(String(Math.abs(e)), 0.22, y, 0.075);
    }
    b.reset()
      .color(...AMBER)
      .path([-0.34, cy, -0.12, cy, -0.06, cy - 0.07, 0, cy, 0.06, cy - 0.07, 0.12, cy, 0.34, cy], 0.022);
    b.color(...DIM).circle(0, cy, 0.59, 0.012, 28);
    b.color(...GREEN)
      .text(pad(f.ias, 3), -0.7, cy + 0.02, 0.17, 1)
      .text(group(Math.round(f.alt / 10) * 10), 1.29, cy + 0.02, 0.15, 1)
      .text(pad(wrap360(Math.round(f.hdg)) || 360, 3), 0, -0.8, 0.16)
      .color(...DIM)
      .text('KCAS', -0.7, cy - 0.2, 0.085, 1)
      .text('FT', 1.29, cy - 0.2, 0.085, 1)
      .text('M ' + f.mach.toFixed(2), -0.7, 0.62, 0.1, 1)
      .text((f.vs >= 0 ? '+' : '-') + (Math.abs(f.vs) / 1000).toFixed(1), 1.29, 0.62, 0.1, 1);
  }
}
