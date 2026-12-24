import * as THREE from 'three/webgpu';
import {
  Discard,
  Fn,
  If,
  abs,
  attribute,
  dot,
  float,
  floor,
  fwidth,
  length,
  max,
  min,
  mix,
  mod,
  normalize,
  saturate,
  select,
  smoothstep,
  step,
  texture,
  uniform,
  uniformArray,
  varying,
  varyingProperty,
  vec2,
  vec3,
  vec4,
} from '../render/tsl';
import type { N } from '../render/tsl';
import { dataTexture, rawMaterial } from '../render/gpu';
import type { Rdt } from '../core/rdt';

const STRIDE = 12;
/** Atlas cell and font metrics, in pixels of the distance field (see tools/ui/font.py). */
const CW = 36,
  CH = 48,
  BASE = 39,
  EM = 40,
  ADV = 26,
  RANGE = 5;
/** Height of a capital letter relative to the em square. */
export const CAP = 0.735;
export const CHAR_W = ADV / EM / CAP;
/** Opacity of the dark rim around collimated strokes and letters. */
const RIM = 0.34;
/** Share of a full character cell: points and commas sit close to their digits. */
const wide = (c: number) => (c === 46 || c === 44 ? 0.68 : c === 58 ? 0.75 : 1);

/**
 * Vector graphics for flight displays: anti-aliased strokes and distance-field text in one instanced draw.
 * Coordinates are whatever the material maps them to: angles for the HUD, display units for panels.
 */
export class VectorBatch {
  readonly data: Float32Array;
  n = 0;
  readonly geometry = new THREE.InstancedBufferGeometry();
  private readonly buf: THREE.InstancedInterleavedBuffer;
  private c = [0, 1, 0.3, 1];
  private reg = 0;
  private ox = 0;
  private oy = 0;
  private cs = 1;
  private sn = 0;
  private sc = 1;
  constructor(readonly max: number) {
    this.data = new Float32Array(max * STRIDE);
    const g = this.geometry;
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.buf = new THREE.InstancedInterleavedBuffer(this.data, STRIDE, 1);
    for (let i = 0; i < 3; i++) g.setAttribute('v' + i, new THREE.InterleavedBufferAttribute(this.buf, 4, i * 4));
    g.instanceCount = 0;
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e9);
  }
  begin() {
    this.n = 0;
    this.reg = 0;
    this.reset();
    return this;
  }
  end() {
    this.geometry.instanceCount = this.n;
    this.buf.clearUpdateRanges();
    this.buf.addUpdateRange(0, this.n * STRIDE);
    this.buf.needsUpdate = true;
  }
  color(r: number, g: number, b: number, a = 1) {
    this.c[0] = r;
    this.c[1] = g;
    this.c[2] = b;
    this.c[3] = a;
    return this;
  }
  region(r: number) {
    this.reg = r;
    return this;
  }
  /** local frame: rotate by `a` (counter-clockwise), scale, then move to (x, y) */
  frame(x: number, y: number, a = 0, s = 1) {
    this.ox = x;
    this.oy = y;
    this.cs = Math.cos(a) * s;
    this.sn = Math.sin(a) * s;
    this.sc = s;
    return this;
  }
  reset() {
    return this.frame(0, 0);
  }
  private put(x0: number, y0: number, x1: number, y1: number, w: number, kind: number, g: number) {
    if (this.n >= this.max) return;
    const d = this.data,
      o = this.n++ * STRIDE,
      { cs, sn, ox, oy, c } = this;
    d[o] = ox + x0 * cs - y0 * sn;
    d[o + 1] = oy + x0 * sn + y0 * cs;
    d[o + 2] = ox + x1 * cs - y1 * sn;
    d[o + 3] = oy + x1 * sn + y1 * cs;
    d[o + 4] = w * this.sc;
    d[o + 5] = kind;
    d[o + 6] = g;
    d[o + 7] = this.reg;
    d[o + 8] = c[0];
    d[o + 9] = c[1];
    d[o + 10] = c[2];
    d[o + 11] = c[3];
  }
  line(x0: number, y0: number, x1: number, y1: number, w: number) {
    this.put(x0, y0, x1, y1, w * 0.5, 0, 0);
    return this;
  }
  /** dashed line: `n` dashes */
  dash(x0: number, y0: number, x1: number, y1: number, w: number, n: number) {
    for (let i = 0; i < n; i++) {
      const a = i / n,
        b = (i + 0.56) / n;
      this.line(x0 + (x1 - x0) * a, y0 + (y1 - y0) * a, x0 + (x1 - x0) * b, y0 + (y1 - y0) * b, w);
    }
    return this;
  }
  path(p: readonly number[], w: number, close = false) {
    for (let i = 2; i < p.length; i += 2) this.line(p[i - 2], p[i - 1], p[i], p[i + 1], w);
    if (close) this.line(p[p.length - 2], p[p.length - 1], p[0], p[1], w);
    return this;
  }
  arc(x: number, y: number, r: number, a0: number, a1: number, w: number, n = 20) {
    let px = x + Math.sin(a0) * r,
      py = y + Math.cos(a0) * r;
    for (let i = 1; i <= n; i++) {
      const a = a0 + ((a1 - a0) * i) / n,
        qx = x + Math.sin(a) * r,
        qy = y + Math.cos(a) * r;
      this.line(px, py, qx, qy, w);
      px = qx;
      py = qy;
    }
    return this;
  }
  circle(x: number, y: number, r: number, w: number, n = 20) {
    return this.arc(x, y, r, 0, Math.PI * 2, w, n);
  }
  rect(x0: number, y0: number, x1: number, y1: number, w: number) {
    return this.path([x0, y0, x1, y0, x1, y1, x0, y1], w, true);
  }
  /** solid box */
  fill(x0: number, y0: number, x1: number, y1: number) {
    const m = (y0 + y1) / 2;
    this.put(x0, m, x1, m, Math.abs(y1 - y0) / 2, 2, 0);
    return this;
  }
  /** solid triangle fan drawn as strokes that taper: small pointers only */
  tri(x: number, y: number, s: number, dir: 0 | 1 | 2 | 3) {
    const d = [
      [0, 1],
      [1, 0],
      [0, -1],
      [-1, 0],
    ][dir];
    this.put(x, y, x - d[0] * s, y - d[1] * s, s * 0.6, 3, 0);
    return this;
  }
  /** soft dark ground behind writing, drawn before it: centre, half extents and opacity in the middle; for `HudMaterial` only */
  shade(x: number, y: number, hx: number, hy: number, dark: number) {
    const a = this.c[3];
    this.c[3] = dark / RIM;
    this.put(x - hx, y, x + hx, y, hy, 4, 0);
    this.c[3] = a;
    return this;
  }
  /** `h` is the height of capitals; align -1 left, 0 centre, 1 right; y is the vertical middle of the capitals */
  text(s: string, x: number, y: number, h: number, align = 0) {
    const em = h / CAP,
      adv = (ADV / EM) * em;
    let n = 0;
    for (let i = 0; i < s.length; i++) n += wide(s.charCodeAt(i));
    let px = x - ((align + 1) / 2) * adv * n;
    const by = y - h / 2;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i),
        w = wide(c) * adv;
      px += w;
      if (c === 32) continue;
      const g = c === 0xb0 ? 95 : c >= 32 && c < 127 ? c - 32 : 31;
      const x0 = px - (w + adv) / 2 - ((CW - ADV) / 2 / EM) * em;
      this.put(x0, by, x0 + (CW / EM) * em, by, (CH / EM) * em, 1, g);
    }
    return this;
  }
}

let fontTex: THREE.DataTexture | null = null;
export function setFont(r: Rdt) {
  fontTex = dataTexture(r.data, r.w, r.h, THREE.RedFormat, THREE.UnsignedByteType, { mip: false });
  (fontTex as THREE.Texture).unpackAlignment = 1;
}

/** Coverage of the current stroke or glyph, given the filter width of one output pixel in local units. */
function coverage(vL: N, vK: N, bold: N) {
  // vL: along, across, length, half width. vK: kind, glyph
  const px = max(fwidth(vL.y), 1e-7),
    line = saturate(vL.w.sub(abs(vL.y)).div(px).add(0.5)).mul(
      saturate(min(vL.x, vL.z.sub(vL.x)).div(px).add(0.5).add(vL.w.div(px).mul(0.5))),
    );
  const g = floor(vK.y.add(0.5)).toVar(),
    cell = vec2(mod(g, 16), floor(g.div(16))),
    q = vec2(vL.x.div(vL.z), vL.y).clamp(0.02, 0.98),
    sd = texture(fontTex!, cell.add(vec2(q.x, q.y.oneMinus())).div(vec2(16, 6)))
      .level(0)
      .r.sub(0.5)
      .mul(2 * RANGE),
    sp = fwidth(vL.x).div(vL.z).mul(CW).max(1e-4);
  const rim = min(sp.mul(2.2), float(RANGE * 0.92).sub(bold)).toVar(),
    glyph = saturate(sd.add(bold).div(sp).add(0.5)),
    tri = saturate(vL.w.mul(vL.x.div(vL.z)).sub(abs(vL.y)).div(px).add(0.5)),
    soft = smoothstep(1, 0.3, abs(vL.x.div(vL.z).mul(2).sub(1))).mul(smoothstep(1, 0.1, abs(vL.y).div(vL.w)));
  return {
    a: select(
      vK.x.lessThan(0.5),
      line,
      select(
        vK.x.lessThan(1.5),
        glyph,
        select(
          vK.x.lessThan(2.5),
          saturate(vL.w.sub(abs(vL.y)).div(px).add(0.5)),
          select(vK.x.lessThan(3.5), tri, float(0)),
        ),
      ),
    ),
    halo: select(
      vK.x.lessThan(0.5),
      saturate(vL.w.add(px.mul(1.8)).sub(abs(vL.y)).div(px.mul(2.2))),
      select(
        vK.x.lessThan(1.5),
        saturate(
          sd
            .add(bold)
            .add(rim)
            .div(rim.add(sp.mul(0.4))),
        ),
        select(vK.x.lessThan(3.5), float(0), soft),
      ),
    ),
  };
}
/** Corner position of an instance quad in local units plus varyings for `coverage`. `pad` is the anti-aliasing margin in local units. */
function corner(pad: N, vL: N, vK: N) {
  const a = attribute('v0', 'vec4'),
    b = attribute('v1', 'vec4'),
    q = attribute('position', 'vec3'),
    dir = a.zw.sub(a.xy).toVar(),
    l = max(length(dir), 1e-6).toVar(),
    t = dir.div(l).toVar(),
    n = vec2(t.y.negate(), t.x),
    glyph = step(0.5, b.y).mul(step(b.y, 1.5)).toVar();
  const w = b.x,
    s = mix(
      q.x
        .mul(l.add(pad.mul(2)).add(w))
        .sub(pad)
        .sub(w.mul(0.5)),
      q.x.mul(l),
      glyph,
    ).toVar(),
    v = mix(q.y.mul(w.add(pad)), q.y.mul(0.5).add(0.5).mul(w), glyph).toVar();
  vL.assign(vec4(s, mix(v, q.y.mul(0.5).add(0.5), glyph), l, w));
  vK.assign(vec2(b.y, b.z));
  return a.xy.add(t.mul(s)).add(n.mul(mix(v, v.sub(w.mul((CH - BASE) / CH)), glyph)));
}

/** Displays sharing a texture atlas. Each region maps local coordinates [-aspect, aspect] x [-1, 1] to a rectangle. */
export function panelMaterial(
  regions: { x: number; y: number; w: number; h: number; aspect: number }[],
  atlasH: number,
) {
  const vL = varyingProperty('vec4', 'xL'),
    vK = varyingProperty('vec2', 'xK'),
    vP = varyingProperty('vec3', 'xP'),
    vC = varying(attribute('v2', 'vec4'), 'xC');
  const R = uniformArray(
      regions.map((r) => new THREE.Vector4(r.x, r.y, r.w, r.h)),
      'vec4',
    ),
    A = uniformArray(
      regions.map((r) => new THREE.Vector4(r.aspect, 2 / (r.h * atlasH), 0, 0)),
      'vec4',
    );
  const vertex = Fn(() => {
    const k = attribute('v1', 'vec4').w.toInt(),
      r = R.element(k),
      s = A.element(k),
      p = corner(s.y, vL, vK).toVar();
    vP.assign(vec3(p, s.x));
    const u = r.x.add(p.x.div(s.x).mul(0.5).add(0.5).mul(r.z)),
      v = r.y.add(p.y.mul(-0.5).add(0.5).mul(r.w));
    return vec4(u.mul(2).sub(1), v.mul(-2).add(1), 0.5, 1);
  })();
  const fragment = Fn(() => {
    Discard(abs(vP.x).greaterThan(vP.z).or(abs(vP.y).greaterThan(1)));
    return vec4(vC.rgb, coverage(vL, vK, float(0.35)).a.mul(vC.a));
  })();
  const m = rawMaterial('panels', vertex, fragment, { transparent: true, depthTest: false });
  return m;
}

/** Collimated symbology: local coordinates are tangents of angles from the aircraft boresight. */
export class HudMaterial {
  /** clip matrix for directions in the aircraft frame */
  readonly clip = uniform(new THREE.Matrix4());
  readonly pixel = uniform(0.001);
  readonly gain = uniform(1);
  readonly bold = uniform(0.5);
  /** combiner glass seen from the eye: centre (relative to the eye), half size, and whether the symbology is confined to it */
  readonly center = uniform(new THREE.Vector3(0, -0.064, -0.656));
  readonly half = uniform(new THREE.Vector2(0.172, 0.134));
  readonly confine = uniform(1);
  /** screen-space mode: local units are fractions of half the screen height */
  readonly flat = uniform(0);
  readonly aspect = uniform(2);
  /** the pilot's vision under load: x grey-out, y red-out; the eye loses the colour of the symbols as well */
  readonly veil = uniform(new THREE.Vector2());
  readonly material: THREE.NodeMaterial;
  constructor() {
    const vL = varyingProperty('vec4', 'hL'),
      vK = varyingProperty('vec2', 'hK'),
      vP = varyingProperty('vec2', 'hP'),
      vC = varying(attribute('v2', 'vec4'), 'hC'),
      n = vec3(0, -0.605, 0.796),
      up = vec3(0, 0.796, 0.605);
    const vertex = Fn(() => {
      const p = corner(this.pixel.mul(2.4), vL, vK).toVar();
      vP.assign(p);
      const c = this.clip.mul(vec4(p, -1, 0)).toVar();
      return select(this.flat.greaterThan(0.5), vec4(p.x.div(this.aspect), p.y, 0.5, 1), vec4(c.xy, c.w.mul(0.5), c.w));
    })();
    const fragment = Fn(() => {
      const d = vec3(vP, -1),
        t = dot(this.center, n).div(dot(d, n)),
        h = d.mul(t).sub(this.center),
        q = abs(vec2(h.x, dot(h, up))).sub(this.half.sub(0.028)),
        sd = length(max(q, 0))
          .add(min(max(q.x, q.y), 0))
          .sub(0.028),
        inside = select(this.confine.greaterThan(0.5), saturate(sd.div(-0.0022)), float(1)).toVar();
      Discard(inside.lessThan(0.01));
      const c = coverage(vL, vK, this.bold),
        a = c.a.mul(vC.a).mul(inside).toVar(),
        hl = c.halo.mul(vC.a).mul(inside);
      // the darker rim keeps strokes readable against cloud and sunlit sea
      const dull = mix(vC.rgb, vec3(dot(vC.rgb, vec3(0.2126, 0.7152, 0.0722))), saturate(this.veil.x.mul(1.6))),
        seen = mix(dull, dull.mul(vec3(1.5, 0.35, 0.3)), this.veil.y).mul(
          saturate(this.veil.x.sub(0.5).mul(2)).oneMinus(),
        );
      return vec4(seen.mul(a).mul(this.gain), max(a.mul(0.78), hl.mul(RIM)));
    })();
    const m = rawMaterial('hud', vertex, fragment, {
      transparent: true,
      depthTest: false,
      blending: THREE.CustomBlending,
    });
    m.blendSrc = THREE.OneFactor;
    m.blendDst = THREE.OneMinusSrcAlphaFactor;
    m.blendEquation = THREE.AddEquation;
    m.blendSrcAlpha = THREE.OneFactor;
    m.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
    this.material = m;
  }
}
void [If, normalize];
