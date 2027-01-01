import * as THREE from 'three/webgpu';
import {
  Fn,
  If,
  abs,
  atan,
  attribute,
  cameraProjectionMatrix,
  clamp,
  cross,
  dFdx,
  dFdy,
  dot,
  float,
  floor,
  fract,
  fwidth,
  int,
  ivec2,
  length,
  max,
  min,
  mix,
  modelViewMatrix,
  modelWorldMatrix,
  normalize,
  objectUniform,
  normalGeometry,
  positionGeometry,
  pow,
  reflect,
  saturate,
  screenUV,
  select,
  sign,
  sin,
  smoothstep,
  sqrt,
  step,
  texture,
  textureLoad,
  uniform,
  uniformArray,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from '../render/tsl';
import type { N } from '../render/tsl';
import type { AssetLoader } from '../core/assets';
import { readGlb } from '../core/assets';
import { dataTexture, rawMaterial } from '../render/gpu';
import type { FrameUniforms, Lighting } from '../render/lighting';
import type { Shadows } from '../render/shadows';
import { LAYER } from '../render/shadows';
import type { Atmosphere } from '../render/atmosphere/sky';
import { CH } from '../sim/snapshot';
import { hyp3, sat, smooth } from '../core/math';
import type { Snapshot } from '../sim/snapshot';
import { depthMode, makeCurve, mirrorY, mirrored, toClip, toneWeight, toned } from '../render/space';
import { NIT } from '../render/units';
import { groundLight } from '../world/terrain';
import type { SurfaceDeps } from '../world/terrain';
import { KIND, SURFACES } from './materials';
import type { Surf } from './materials';
import { PartRig } from './parts';
import type { CockpitPose, Manifest } from './parts';

const _one = new THREE.Vector3(1, 1, 1);
/** What the coated canopy lets through, seen from outside on its near and its far side. */
const TINT = { outer: vec3(0.76, 0.68, 0.54), inner: vec3(0.965, 0.955, 0.93) };
const SKIN_PX = 4096,
  SKIN_DENS = 245;

export interface AircraftAssets {
  man: Manifest;
  geo: Map<string, THREE.BufferGeometry>;
  lines: THREE.DataTexture;
  mask: THREE.DataTexture;
  atlas: THREE.DataTexture;
}
export async function loadAircraft(a: AssetLoader): Promise<AircraftAssets> {
  const [man, glb, l, m, c] = await Promise.all([
    a.json<Manifest>('aircraft/f22.json'),
    a.bytes('aircraft/f22.glb'),
    a.rdt('aircraft/skin_lines.rdt'),
    a.rdt('aircraft/skin_mask.rdt'),
    a.rdt('aircraft/cockpit_atlas.rdt'),
  ]);
  const geo = await readGlb(glb);
  const o = { mip: true, aniso: 8, once: true };
  return {
    man,
    geo,
    lines: dataTexture(l.data, l.w, l.h, THREE.RedFormat, THREE.UnsignedByteType, o),
    mask: dataTexture(m.data, m.w, m.h, THREE.RGBAFormat, THREE.UnsignedByteType, o),
    atlas: dataTexture(c.data, c.w, c.h, THREE.RGFormat, THREE.UnsignedByteType, o),
  };
}

/** How a copy of the model stands in the world: turns a vector, gives the place of a point relative to the camera and its altitude. */
export interface Stand {
  turn(v: N): N;
  rel(local: N, turned: N): N;
  alt(rel: N): N;
  /** set for parked aircraft */
  deps?: SurfaceDeps;
  /** 1 inside a lit hangar */
  indoor?: N;
}
export interface AircraftContext {
  frame: FrameUniforms;
  light: Lighting;
  shadows: Shadows;
  atm: Atmosphere;
  noise: THREE.Texture;
  displays: THREE.Texture;
}

/** The F-22A: rigid-skinned groups with shared part matrices, one draw per group and LOD. */
export class AircraftVisual {
  readonly root = new THREE.Group();
  readonly rig: PartRig;
  readonly man: Manifest;
  protected readonly rows: N;
  protected readonly rowData: THREE.Vector4[];
  /** per-part glow used for lamps, position lights and heated metal */
  protected readonly glow: N;
  protected readonly glowData: THREE.Vector4[];
  readonly rel = uniform(new THREE.Vector3()); // aircraft CG relative to the camera
  readonly rot = uniform(new THREE.Matrix3());
  readonly altitude = uniform(0);
  readonly heat = uniform(new THREE.Vector4(0, 0, 0, 0)); // glow of hot metal L/R, afterburner L/R
  readonly formation = uniform(0);
  readonly landing = uniform(0);
  readonly panelLight = uniform(0);
  readonly flood = uniform(0);
  readonly displayGain = uniform(1);
  readonly wetness = uniform(0);
  protected readonly lods = new Map<string, THREE.Mesh[]>();
  protected lod = 0;
  showPilotHead = true;
  showCockpit = true;
  readonly glassMaterial: THREE.NodeMaterial;
  /** rain on the canopy: amount, distance streamed aft (m), streak length 0..1, seconds */
  readonly drops = uniform(new THREE.Vector4(0, 0, 0, 0));

  constructor(
    readonly assets: AircraftAssets,
    readonly ctx: AircraftContext,
  ) {
    this.man = assets.man;
    this.rig = this.makeRig();
    const n = this.rig.n;
    this.rowData = Array.from({ length: n * 3 }, () => new THREE.Vector4(0, 0, 0, 0));
    this.rows = uniformArray(this.rowData, 'vec4');
    this.glowData = Array.from({ length: n }, () => new THREE.Vector4(0, 0, 0, 0));
    this.glow = uniformArray(this.glowData, 'vec4');
    const vtx = this.vertex();
    const ext = rawMaterial('aircraft', vtx.clip, this.exterior(vtx)),
      ck = rawMaterial('cockpit', vtx.clip, this.interior(vtx));
    this.glassMaterial = rawMaterial('canopy', vtx.clip, this.canopyGlass(vtx), {
      transparent: true,
      blending: THREE.CustomBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
      twoPass: true,
    });
    const gm = this.glassMaterial;
    gm.blendSrc = THREE.OneFactor;
    gm.blendDst = THREE.SrcAlphaFactor;
    gm.blendEquation = THREE.AddEquation;
    gm.blendSrcAlpha = THREE.ZeroFactor;
    gm.blendDstAlpha = THREE.OneFactor;
    const tint = rawMaterial('canopy-tint', vtx.clip, this.canopyTint(vtx), {
      transparent: true,
      blending: THREE.CustomBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    tint.blendSrc = tint.blendSrcAlpha = THREE.ZeroFactor;
    tint.blendDst = THREE.SrcColorFactor;
    tint.blendDstAlpha = THREE.OneFactor;
    const shadow = rawMaterial('aircraft-shadow', vtx.clip, vec4(0), { side: THREE.DoubleSide });
    shadow.colorWrite = false;
    for (const g of ['air', 'gear', 'cockpit', 'screens', 'pilot', 'head', 'glass', 'hudglass']) {
      const L: THREE.Mesh[] = [];
      for (let k = 0; ; k++) {
        const geo = assets.geo.get(`${g}_lod${k}`);
        if (!geo) break;
        const mat = g === 'air' || g === 'gear' ? ext : g === 'glass' || g === 'hudglass' ? gm : ck;
        const m = new THREE.Mesh(geo, mat);
        m.name = geo.name;
        m.frustumCulled = false;
        m.renderOrder = mat === gm ? 60 : -10;
        m.visible = false;
        m.matrixAutoUpdate = false;
        this.root.add(m);
        L.push(m);
        if (g === 'glass') {
          const t = new THREE.Mesh(geo, tint);
          t.frustumCulled = false;
          t.renderOrder = 59;
          t.visible = false;
          t.name = geo.name + '-tint';
          t.matrixAutoUpdate = false;
          this.root.add(t);
          m.userData.tint = t;
        }
        if (mat !== gm && g !== 'screens') {
          const s = new THREE.Mesh(geo, shadow);
          s.frustumCulled = false;
          s.layers.set(LAYER.SHADOW_AIR);
          s.visible = false;
          s.name = geo.name + '-shadow';
          s.matrixAutoUpdate = false;
          this.root.add(s);
          m.userData.shadow = s;
        }
      }
      this.lods.set(g, L);
    }
    this.root.matrixAutoUpdate = false;
  }

  // ---------------------------------------------------------------- what differs between aircraft
  protected makeRig() {
    return new PartRig(this.man);
  }
  protected get surfaces(): Record<string, Surf> {
    return SURFACES;
  }
  /** pixels per metre of the line map */
  protected get density() {
    return SKIN_DENS;
  }
  /** What the canopy lets through, and the colour of its coating in reflection, for the cosine of the angle of view. */
  protected get tint(): { outer: N; inner: N } {
    return TINT;
  }
  protected film(nv: N): N {
    return mix(vec3(1.0, 0.8, 0.47), vec3(1.0, 0.95, 0.86), pow(nv.oneMinus(), 3));
  }

  // ---------------------------------------------------------------- vertex stage
  /** The flown aircraft: its own uniforms, exact to the last bit close to the eye. */
  protected readonly flown: Stand = {
    turn: (v) => this.rot.mul(v),
    rel: (_, turned) => turned.add(this.rel),
    alt: (rel) => this.altitude.add(rel.y).sub(this.rel.y),
  };
  /** Material for further aircraft standing in the world: the same paint and markings, one fixed pose, placed by the object's matrix. */
  standing(pose: Float32Array, deps: SurfaceDeps) {
    const rows = uniformArray(
        Array.from({ length: pose.length / 4 }, (_, i) => new THREE.Vector4(...pose.subarray(i * 4, i * 4 + 4))),
        'vec4',
      ),
      F = this.ctx.frame,
      curve = makeCurve(F),
      place = (l: N) => modelWorldMatrix.mul(vec4(l, 1)).xyz;
    const st: Stand = {
      turn: (v) => modelWorldMatrix.mul(vec4(v, 0)).xyz,
      rel: (l) => place(l).sub(F.camPos),
      alt: (rel) => F.camAlt.add(rel.y),
      deps,
      indoor: objectUniform(0).onObjectUpdate(({ object }: { object: THREE.Object3D }) => object.userData.indoor ?? 0),
    };
    const vtx = this.vertex(rows, vec2(1)),
      clip = Fn(() => toClip(curve(place(vtx.local))))(),
      shadow = rawMaterial('standing-shadow', clip, vec4(0), { side: THREE.DoubleSide });
    shadow.colorWrite = false;
    return {
      skin: rawMaterial('standing', clip, this.exterior(vtx, st)),
      glass: rawMaterial('standing-glass', clip, this.goldGlass(vtx, st)),
      shadow,
    };
  }
  protected vertex(rows: N = this.rows, gear: N = this.gearOpen, shift?: N) {
    const ids = attribute('ids', 'uvec4'),
      pid = int(ids.x),
      at = pid.mul(3);
    const r0 = rows.element(at),
      r1 = rows.element(at.add(1)),
      r2 = rows.element(at.add(2));
    const p = vec4(positionGeometry.xyz.mul(this.man.positionScale), 1),
      lp = vec3(dot(r0, p), dot(r1, p), dot(r2, p));
    const nn = normalGeometry.xyz,
      ln = vec3(dot(r0.xyz, nn), dot(r1.xyz, nn), dot(r2.xyz, nn));
    // in the water mirror depth follows the same rule as everything else there, see toClip
    const c0 = cameraProjectionMatrix.mul(modelViewMatrix.mul(vec4(lp, 1))),
      c = shift ? vec4(c0.xy.add(c0.w.mul(shift)), c0.zw) : c0,
      h = this.rot.mul(lp).y.add(this.altitude).sub(mirrorY).mul(0.5);
    return {
      clip: vec4(
        c.xy,
        select(mirrored.greaterThan(0.5), depthMode.reversed ? c.w.sub(h) : h.mul(2).sub(c.w), c.z),
        c.w,
      ),
      local: varying(lp, 'vLocal'),
      normal: varying(ln, 'vLn'),
      raw: varying(p.xyz, 'vRaw'),
      mat: varying(float(ids.y), 'vMat').setInterpolation('flat'),
      pid: varying(float(ids.x), 'vPid').setInterpolation('flat'),
      ao: varying(mix(float(ids.w), float(ids.z), select(lp.z.lessThan(-3.6), gear.x, gear.y)).div(255), 'vAo'),
      uv: varying(uv(), 'vUv'),
      uv1: varying(attribute('uv1', 'vec2'), 'vUv1'),
    };
  }
  protected readonly matA = uniformArray([] as THREE.Vector4[], 'vec4');
  protected readonly matB = uniformArray([] as THREE.Vector4[], 'vec4');
  protected table() {
    const a = (this.matA as N).array as THREE.Vector4[],
      b = (this.matB as N).array as THREE.Vector4[];
    if (a.length) return;
    for (const name of this.man.materials) {
      const s = this.surfaces[name];
      if (!s) throw new Error('no surface for ' + name);
      a.push(new THREE.Vector4(...s.c, s.r));
      b.push(new THREE.Vector4(s.m, s.k, s.x ?? 0, 0));
    }
  }
  /** Shared fragment inputs in world orientation. */
  protected surface(v: ReturnType<AircraftVisual['vertex']>, st: Stand = this.flown) {
    this.table();
    const mi = int(v.mat.add(0.5)),
      A = this.matA.element(mi),
      B = this.matB.element(mi);
    const pw = st.turn(v.local).toVar(),
      rel = st.rel(v.local, pw).toVar(),
      dist = length(rel).toVar(),
      V = rel.div(dist).negate().toVar();
    const n0 = normalize(st.turn(v.normal)).toVar(),
      Nn = select(dot(n0, V).lessThan(-0.12), n0.negate(), n0).toVar();
    return { A, B, pw, rel, dist, V, N: Nn, alt: st.alt(rel) };
  }
  protected finish(c: N, dist: N) {
    return toned(this.ctx.atm.aerial(c, dist, screenUV));
  }

  // ---------------------------------------------------------------- airframe and landing gear
  /**
   * The line map holds unsigned distances. Filtered, they never reach zero where a line runs between two texels, and thin
   * lines would break into dashes. The line is rebuilt from the four texels around instead: of all ways to give them signs,
   * the one that comes closest to the distance from a straight line counts.
   */
  protected trace(d: N, at: N, w: N) {
    If(w.lessThan(24).and(d.lessThan(w.mul(0.6).add(10))), () => {
      const P = at.mul(SKIN_PX).sub(0.5).toVar(),
        I = ivec2(floor(P)).toVar(),
        f = fract(P).toVar(),
        mm = 1000 / this.density;
      const t = [
          [0, 0],
          [1, 0],
          [0, 1],
          [1, 1],
        ].map(([x, y]) =>
          textureLoad(this.assets.lines, I.add(ivec2(x, y)))
            .r.mul(24 / mm)
            .toVar(),
        ),
        best = float(9).toVar();
      for (const s of [
        [1, 1, 1, 1],
        [-1, 1, 1, 1],
        [1, -1, 1, 1],
        [1, 1, -1, 1],
        [1, 1, 1, -1],
        [-1, -1, 1, 1],
        [-1, 1, -1, 1],
      ]) {
        const [a, b, c, e] = t.map((q, i) => (s[i] < 0 ? q.negate() : q));
        const off = abs(a.add(e).sub(b).sub(c))
          .add(
            abs(
              length(vec2(b.add(e).sub(a).sub(c), c.add(e).sub(a).sub(b)))
                .mul(0.5)
                .sub(1),
            ),
          )
          .toVar();
        If(off.lessThan(best), () => {
          best.assign(off);
          d.assign(abs(mix(mix(a, b, f.x), mix(c, e, f.x), f.y)).mul(mm));
        });
      }
    });
  }
  protected exterior(v: ReturnType<AircraftVisual['vertex']>, st: Stand = this.flown) {
    const { light, shadows, noise } = this.ctx;
    return Fn(() => {
      const s = this.surface(v, st),
        kind = s.B.y.toVar();
      const alb = s.A.rgb.toVar(),
        rough = s.A.w.toVar(),
        metal = s.B.x.toVar(),
        emis = vec3(0).toVar(),
        ao = v.ao.mul(v.ao).toVar(),
        n = s.N.toVar();
      const nTex = texture(noise, v.raw.xz.mul(0.31).add(v.raw.y.mul(0.17))).toVar();
      const nFine = texture(noise, v.raw.xz.mul(2.7).add(v.raw.yy.mul(vec2(1.9, 1.3)))).toVar();
      // --- painted skin: two-tone scheme, seams, fillers, fasteners, soiling and markings
      const px = v.uv.mul(SKIN_PX),
        w = max(length(vec2(length(dFdx(px)), length(dFdy(px)))).mul(1000 / SKIN_DENS / 1.41), 0.35).toVar();
      const d = texture(this.assets.lines, v.uv).r.mul(24).toVar(),
        mk = texture(this.assets.mask, v.uv).toVar();
      this.trace(d, v.uv, w);
      const cover = saturate(mk.a.mul(1.8)),
        soft = clamp(w.mul(0.09), 0.1, 0.5),
        recess = smoothstep(soft.negate().add(0.5), soft.add(0.5), cover).mul(max(mk.a, 0.55)).toVar();
      const dec = texture(this.assets.lines, v.uv1).r.toVar(),
        dw = max(fwidth(dec), 0.02);
      const isSkin = step(abs(kind.sub(KIND.SKIN)), 0.5).toVar(),
        isNoz = step(abs(kind.sub(KIND.NOZZLE)), 0.5).toVar(),
        painted = max(isSkin, isNoz);
      // seams between fixed panels are 1 mm wide, gaps 3 mm; the band of filler in the mask tells which. Hinge gaps are 7 mm wide and open; once the skin has closed over them (see `seal`) their line covers as much
      const isHinge = smoothstep(0.86, 0.97, mk.g).toVar(),
        half = mix(smoothstep(0.6, 0.72, mk.g).add(0.5), (st.deps ? float(1) : this.sealed).mul(5.8).add(3.5), isHinge);
      const seam = saturate(half.add(w.mul(0.5)).sub(d).div(w))
        .mul(saturate(isHinge.mul(3.6).add(3.4).div(w)))
        .mul(painted)
        .toVar();
      const lip = smoothstep(9, 2, d)
        .mul(saturate(float(9).div(w)))
        .mul(painted);
      const tone = mk.r.add(nTex.r.sub(0.5).mul(0.1)).toVar();
      const paint = mix(vec3(0.232, 0.242, 0.252), vec3(0.104, 0.11, 0.117), tone).toVar();
      paint.mulAssign(nFine.g.sub(0.5).mul(0.1).add(1));
      paint.mulAssign(min(mk.g, 0.8).mul(0.1625).add(0.97)); // filler bands read slightly lighter
      paint.assign(mix(paint, vec3(0.07, 0.066, 0.06), mk.b.mul(0.42).mul(nFine.r.mul(0.7).add(0.5))));
      const mark = smoothstep(dw.negate().add(0.5), dw.add(0.5), dec).mul(isSkin);
      paint.assign(mix(paint, vec3(0.05, 0.053, 0.057), mark.mul(0.82).mul(nFine.r.mul(0.35).add(0.75))));
      paint.assign(mix(paint, vec3(0.012), recess.mul(0.9)));
      alb.assign(mix(alb, paint, isSkin));
      // exhaust-stained nozzle flaps with tempering colours toward the exit
      const nz = saturate(v.raw.z.sub(5.35).div(0.95));
      const temper = mix(
        vec3(0.3, 0.285, 0.265),
        vec3(0.21, 0.165, 0.135),
        smoothstep(0.1, 0.8, nz.add(nTex.g.sub(0.5).mul(0.5))),
      ).mul(nFine.r.mul(0.4).add(0.75));
      alb.assign(mix(alb, temper, isNoz));
      alb.mulAssign(seam.mul(0.86).oneMinus());
      alb.mulAssign(lip.mul(0.1).oneMinus());
      metal.assign(mix(metal, metal.mul(mk.b.mul(-0.55).add(1)), isSkin).mul(seam.oneMinus()));
      rough.assign(rough.add(mk.b.mul(0.2).add(nTex.g.sub(0.5).mul(0.16)).add(mark.mul(0.14)).mul(isSkin)));
      rough.assign(mix(rough, float(1), seam.mul(0.5)));
      rough.assign(
        mix(
          rough,
          float(0.24),
          (st.deps ? this.ctx.frame.wet.mul((st.indoor as N).oneMinus()) : this.wetness).mul(painted).mul(0.7),
        ),
      );
      // gentle oil-canning keeps long reflections from looking machined
      const wv = texture(noise, v.raw.xz.mul(0.83).add(v.raw.y.mul(0.6)))
        .rg.sub(0.5)
        .mul(isSkin.mul(0.02));
      n.assign(normalize(n.add(st.turn(vec3(wv.x, 0, wv.y)))));
      ao.mulAssign(recess.mul(isSkin).mul(0.7).oneMinus());
      // neither sun nor sky reaches into a hinge gap and to the rounded nose of the control surface in it, until a deflection brings that out
      const is = (name: string) => step(abs(v.mat.sub(this.man.materials.indexOf(name))), 0.5),
        shut = max(seam.mul(isHinge).mul(isSkin), is('nose').mul(smoothstep(0.02, 0.004, length(v.local.sub(v.raw)))))
          .oneMinus()
          .toVar();
      ao.mulAssign(shut.mul(0.8).add(0.2));
      shut.mulAssign(smoothstep(0.005, 0.015, s.dist.mul(this.ctx.frame.pixel)).mul(is('edge')).mul(0.6).oneMinus()); // sunlit trailing edges, 10 mm thick, would break up into bright dots from afar
      if (st.deps) {
        // cold and dark: no glow, no lamps, light of the place it stands in
        const r = light.filterRough(rough, n).toVar(),
          P = s.rel.add(this.ctx.frame.camPos).toVar(),
          hall = st.indoor as N,
          open = hall.mul(-0.85).add(1),
          below = this.fromBelow(n, s.V, r, vec4(3.6, 2.45, 1.9, 1), float(1)),
          lamps = alb
            .mul(vec3(1, 0.82, 0.58))
            .mul(n.y.mul(0.35).add(0.65))
            .mul(ao)
            .mul(hall.mul(330 * NIT))
            .mul(this.ctx.frame.pre);
        return toned(
          this.ctx.atm.aerial(
            light
              .shade({
                albedo: alb,
                N: n,
                V: s.V,
                rough: r,
                metal,
                ao,
                shadow: groundLight(st.deps, P, s.N).mul(hall.oneMinus()).mul(shut),
                light: light.lightAt(s.alt).mul(this.key),
                bounce: below.bounce,
                env: below.env,
                envScale: open,
              })
              .mul(open)
              .add(lamps)
              .add(alb.mul(light.local(P, n))),
            s.dist,
            screenUV,
          ),
        );
      }
      // --- heated metal inside the exhaust
      const isHot = step(abs(kind.sub(KIND.HOT)), 0.5),
        side = step(0, v.raw.x);
      const hq = mix(this.heat.x, this.heat.y, side),
        ab = mix(this.heat.z, this.heat.w, side),
        depthIn = saturate(float(6.4).sub(v.raw.z).div(2.4));
      emis.addAssign(
        vec3(1.0, 0.19, 0.015)
          .mul(hq)
          .mul(depthIn.mul(depthIn))
          .add(vec3(1.0, 0.47, 0.17).mul(ab.mul(1.5)).mul(depthIn.mul(0.8).add(0.2)).mul(nTex.r.mul(0.9).add(0.55)))
          .mul(isHot),
      );
      // --- lights
      emis.addAssign(
        vec3(0.33, 1.0, 0.42)
          .mul(this.formation)
          .mul(step(abs(kind.sub(KIND.FORM)), 0.5)),
      );
      const isNav = step(abs(kind.sub(KIND.NAV)), 0.5),
        isLens = step(abs(kind.sub(KIND.LENS)), 0.5);
      const navC = select(
        v.raw.x.greaterThan(3),
        this.nav.element(1),
        select(
          v.raw.x.lessThan(-3),
          this.nav.element(0),
          select(v.raw.z.greaterThan(5), this.nav.element(2), this.nav.element(3)),
        ),
      );
      emis.addAssign(navC.mul(isNav));
      emis.addAssign(vec3(1, 0.93, 0.82).mul(this.landing).mul(isLens));
      // --- shade
      const r = light.filterRough(rough, n).toVar(),
        L = light.lightAt(s.alt).mul(this.key),
        below = this.fromBelow(n, s.V, r, this.under, this.sunVis.mul(0.7).add(0.3));
      const sh = shadows.onAircraft(s.pw.add(shadows.air.center), s.N).mul(this.sunVis).mul(shut);
      // light spilled by the plume on the tail surfaces
      const c = light
        .shade({
          albedo: alb,
          N: n,
          V: s.V,
          rough: r,
          metal,
          ao,
          shadow: sh,
          light: L,
          bounce: below.bounce,
          env: below.env,
        })
        .toVar();
      c.addAssign(emis);
      c.addAssign(this.plumeSpill(v, n, alb));
      return this.finish(c, s.dist);
    })();
  }
  /** position light radiance: left, right, tail, beacon */
  readonly navData = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  protected readonly nav: N = uniformArray(this.navData, 'vec3');
  /** cloud and terrain shading of the direct light at the aircraft, 0..1 */
  readonly sunVis = uniform(1);
  /** moonlight on the aircraft compared with the rest of the scene: a little more than its share, so that its shape still reads at night */
  readonly key = uniform(1);
  /** how far the nose and main gear doors are open: the shading of the belly was measured for both states */
  readonly gearOpen: N = uniform(new THREE.Vector2(1, 1));
  /** Ground or water near the aircraft compared with the average surface the ambient light assumes: colour factor minus one; w = 1 when it stands so low that it shades that ground itself. */
  readonly under = uniform(new THREE.Vector4(0, 0, 0, 0));
  /** Light coming up from there: diffuse part and what a glossy surface mirrors. */
  protected fromBelow(n: N, V: N, rough: N, under: N, lit: N) {
    const L = this.ctx.light.ground.mul(under.xyz).mul(lit),
      R = reflect(V.negate(), n),
      own = (y: N) => saturate(y.negate()).mul(under.w).mul(0.6).oneMinus();
    return {
      bounce: L.mul(n.y.mul(-0.5).add(0.5)).mul(own(n.y)),
      env: this.ctx.light
        .env(R, rough)
        .add(L.mul(smoothstep(rough.mul(0.45), rough.mul(-0.7).sub(0.03), R.y)).mul(own(R.y))),
    };
  }
  readonly spill = uniform(new THREE.Color());
  /**
   * Light of the afterburners on the airframe. Both flames together count as an evenly glowing line of four metres behind the
   * nozzles; summed up along it, the light makes a vector: bright at the foot of the fins, fading towards their tips.
   */
  protected plumeSpill(v: ReturnType<AircraftVisual['vertex']>, n: N, alb: N) {
    const a = vec2(sign(v.local.x).mul(0.4), 0.05).sub(v.local.xy).toVar(),
      q = dot(a, a).add(0.3).toVar(),
      z0 = float(8.3).sub(v.local.z).toVar(),
      z1 = z0.add(4),
      r0 = sqrt(q.add(z0.mul(z0))).toVar(),
      r1 = sqrt(q.add(z1.mul(z1))).toVar(),
      g = vec3(a.mul(z1.div(r1).sub(z0.div(r0)).div(q)), r0.reciprocal().sub(r1.reciprocal()))
        .div(4)
        .toVar();
    return alb
      .mul(this.spill)
      .mul(dot(this.rot.mul(g), n).max(0).add(length(g).mul(0.04)))
      .div(Math.PI);
  }

  // ---------------------------------------------------------------- cockpit interior, displays and pilot
  protected interior(v: ReturnType<AircraftVisual['vertex']>) {
    const { light, shadows, noise, displays, frame } = this.ctx;
    return Fn(() => {
      const s = this.surface(v),
        kind = s.B.y.toVar(),
        alb = s.A.rgb.toVar(),
        rough = s.A.w.toVar(),
        emis = vec3(0).toVar(),
        ao = v.ao.toVar(),
        n = s.N.toVar();
      const is = (k: number) => step(abs(kind.sub(k)), 0.5);
      const isPanel = is(KIND.PANEL).toVar(),
        isScr = is(KIND.SCREEN).toVar(),
        isFab = is(KIND.FABRIC).toVar(),
        isLamp = is(KIND.LAMP).toVar(),
        isGloss = is(KIND.GLOSS).toVar();
      const nz = texture(noise, v.raw.xz.mul(3.1).add(v.raw.yy.mul(vec2(2.3, 2.9)))).toVar();
      const at = texture(this.assets.atlas, v.uv).toVar();
      alb.assign(
        mix(alb, vec3(pow(at.r, 1.9).mul(0.88).add(at.r.mul(0.06)).add(0.014)).mul(vec3(0.97, 1, 1.03)), isPanel),
      ); // matt dark grey enamel, never black
      alb.mulAssign(nz.g.sub(0.5).mul(0.1).add(1));
      rough.assign(clamp(rough.add(nz.r.sub(0.5).mul(0.06)), 0.05, 1));
      // woven cloth: thread-scale normal variation that fades out before it can alias
      const thread = vec2(sin(v.raw.y.mul(5200).add(v.raw.z.mul(3300))), sin(v.raw.x.mul(5200).sub(v.raw.z.mul(4100)))),
        tf = smoothstep(0.0004, 0.00012, s.dist.mul(frame.pixel));
      alb.mulAssign(thread.x.mul(thread.y).mul(0.16).mul(isFab).mul(tf).add(1));
      alb.mulAssign(
        texture(noise, v.raw.zy.mul(1.1).add(v.raw.xx.mul(vec2(0.9, 0.7))))
          .level(1.5)
          .r.sub(0.5)
          .mul(0.34)
          .mul(isFab)
          .add(1),
      ); // washed and worn unevenly
      const g = this.glow.element(int(v.pid.add(0.5)));
      emis.addAssign(vec3(0.36, 0.8, 0.55).mul(at.g).mul(isPanel).mul(this.panelLight));
      emis.addAssign(g.rgb.mul(isLamp));
      emis.addAssign(texture(displays, this.displayUv(v)).rgb.mul(isScr).mul(this.displayGain));
      // daylight thrown back by the pilot, the seat and the consoles, and an eye that adapts to the shade under the hood: the panel stays readable against a bright sky
      const floodL = this.flood.mul(vec3(0.42, 0.75, 0.6)).mul(ao),
        raw = light
          .skyDiffuse(n)
          .mul(1.7)
          .add(light.skyDiffuse(vec3(0, 1, 0)).mul(1.0)),
        bounce = mix(raw, vec3(dot(raw, vec3(0.2126, 0.7152, 0.0722))), 0.62); // light that has bounced around between dark panels, suit and seat: most of the blue of the sky is gone
      const c = light.shade({
        albedo: alb,
        N: n,
        V: s.V,
        rough: light.filterRough(rough, n),
        metal: s.B.x,
        ao: ao.mul(0.68).add(0.32),
        shadow: shadows.onAircraft(s.pw.add(shadows.air.center), s.N).mul(0.88).mul(this.sunVis),
        light: light.lightAt(s.alt).mul(this.key),
        bounce: floodL.mul(saturate(n.y.mul(0.5).add(0.6))).add(bounce),
        coat: isGloss.mul(0.9).add(isScr.mul(0.55)),
        envScale: mix(ao, float(0.55), isScr),
      });
      return this.finish(c.add(emis), s.dist);
    })();
  }
  /** Displays share one atlas: a 1024 px square plus five smaller areas. */
  protected displayUv(v: ReturnType<AircraftVisual['vertex']>) {
    const base = this.man.materials.indexOf('scr_pmfd'),
      k = v.mat.sub(base),
      q = v.uv;
    const c = (x: number, y: number, w: number, h: number) => vec2(q.x.mul(w).add(x), q.y.mul(h).add(y));
    return select(
      k.lessThan(0.5),
      c(0, 0, 0.5, 1 / 1.5),
      select(
        k.lessThan(1.5),
        c(0.5, 0, 0.25, 1 / 3),
        select(
          k.lessThan(2.5),
          c(0.75, 0, 0.25, 1 / 3),
          select(
            k.lessThan(3.5),
            c(0.5, 1 / 3, 0.25, 1 / 3),
            select(k.lessThan(4.5), c(0.75, 1 / 3, 0.25, 0.25), c(0.75, 1 / 3 + 0.25, 0.25, 0.25)),
          ),
        ),
      ),
    );
  }

  // ---------------------------------------------------------------- canopy and HUD glass
  /** Canopy of a standing aircraft: opaque, because nobody can look inside from where it is seen. */
  private goldGlass(v: ReturnType<AircraftVisual['vertex']>, st: Stand) {
    const { light, frame } = this.ctx;
    return Fn(() => {
      const s = this.surface(v, st),
        n = s.N,
        nv = saturate(dot(n, s.V)).toVar(),
        F = pow(nv.oneMinus(), 5).mul(0.9).add(0.1),
        open = (st.indoor as N).mul(-0.85).add(1),
        P = s.rel.add(frame.camPos),
        sh = groundLight(st.deps!, P, n),
        E = light.lightAt(s.alt).mul(this.key).mul(sh);
      const H = normalize(s.V.add(light.dir)),
        nh = saturate(dot(n, H)),
        q = nh
          .mul(nh)
          .mul(0.0009 - 1)
          .add(1),
        spec = min(float(0.0009 / Math.PI).div(q.mul(q)), 500)
          .mul(0.25)
          .mul(saturate(dot(n, light.dir)));
      const film = mix(vec3(1.0, 0.76, 0.4), vec3(1.0, 0.95, 0.86), pow(nv.oneMinus(), 3)),
        c = light
          .env(s.V.negate().sub(n.mul(dot(s.V.negate(), n).mul(2))), float(0.05))
          .mul(F.add(0.1))
          .mul(film)
          .add(light.skyDiffuse(n).mul(vec3(0.045, 0.036, 0.022)))
          .add(
            E.mul(spec)
              .mul(F)
              .mul((st.indoor as N).oneMinus()),
          );
      return toned(this.ctx.atm.aerial(c.mul(open), s.dist, screenUV));
    })();
  }
  /**
   * Seen from outside the canopy colours what lies behind it: a golden smoke, twice as deep where the sky shows through both sides.
   * Blending has only one value per pixel for how much passes, so the colour is multiplied in just before the glass itself. The
   * pilot's eyes are used to it: from inside only the loss of light remains. Cloud in front of the canopy keeps its own colour.
   */
  protected canopyTint(v: ReturnType<AircraftVisual['vertex']>) {
    return Fn(() => {
      const at = this.rot.mul(v.local).add(this.rel).toVar(),
        tint = mix(this.tint.outer, this.tint.inner, step(0, dot(this.rot.mul(v.normal), at)));
      return vec4(mix(vec3(1), tint, this.ctx.atm.veil(length(at), screenUV).T.g), 1);
    })();
  }
  /** 1 while `canopyTint` is being drawn. */
  protected readonly tinted = uniform(0);
  protected canopyGlass(v: ReturnType<AircraftVisual['vertex']>) {
    const { light, shadows, noise } = this.ctx,
      hud = this.man.materials.indexOf('hud_glass');
    return Fn(() => {
      const s = this.surface(v),
        n = s.N,
        nv = saturate(abs(dot(n, s.V))).toVar(),
        isHud = step(hud - 0.5, v.mat).toVar(),
        rim = step(hud + 0.5, v.mat).toVar();
      const front = step(0, dot(normalize(this.rot.mul(v.normal)), s.V)).toVar();
      const F = pow(nv.oneMinus(), 5).mul(0.93).add(0.07).toVar();
      const R = s.V.negate().sub(n.mul(dot(s.V.negate(), n).mul(2)));
      const E = light
        .lightAt(s.alt)
        .mul(this.key)
        .mul(shadows.onAircraft(s.pw.add(shadows.air.center), n))
        .mul(this.sunVis);
      const H = normalize(s.V.add(light.dir)),
        nh = saturate(dot(n, H)),
        q = nh
          .mul(nh)
          .mul(0.00025 - 1)
          .add(1),
        spec = min(float(0.00025 / Math.PI).div(q.mul(q)), 1400)
          .mul(0.25)
          .mul(saturate(dot(n, light.dir)));
      // indium-tin film: warm gold in reflection; what it does to the light passing through is up to `canopyTint` in the views from outside
      const film = this.film(nv);
      const outer = light.env(R, float(0.03)).mul(F.add(0.085)).mul(film).add(E.mul(spec).mul(F));
      const smudge = texture(noise, v.raw.xz.mul(0.9).add(v.raw.y)).b.mul(0.0045);
      const inner = light.env(R, float(0.12)).mul(F.mul(0.2)).add(E.mul(smudge).mul(0.1));
      const cCan = mix(inner, outer, front),
        tCan = mix(mix(this.tint.inner, this.tint.outer, front), vec3(1), this.tinted).mul(F.oneMinus());
      const cHud = light
          .env(R, float(0.03))
          .mul(F.mul(0.2))
          .mul(vec3(0.6, 1, 0.7)),
        tHud = vec3(0.8); // the coated combiner takes a fifth of the outside light, which keeps symbology readable over cloud
      const cR = light.skyDiffuse(n).mul(0.02);
      const c = mix(mix(cCan, cHud, isHud), cR, rim).toVar(),
        t = mix(mix(tCan, tHud, isHud), vec3(0), rim).toVar();
      If(this.drops.x.greaterThan(0.02).and(isHud.add(rim).add(front).lessThan(0.5)), () => {
        const D = this.drops,
          aft = this.rot.mul(vec3(0, 0, 1)),
          lat = normalize(cross(n, aft)),
          arc = atan(v.raw.x, v.raw.y.sub(0.72)).mul(0.6).toVar(),
          look = s.V.negate();
        for (const [cw, cl, sp, sd] of [
          [0.017, 0.02, 1, 0],
          [0.034, 0.04, 0.75, 0.37],
        ]) {
          // each cell of the canopy holds at most one bead with its own size, place and lifetime; a bead shows the scene upside down.
          // The airflow draws it out into a thin rivulet, which bends light only sideways
          const p = vec2(arc.div(cw), v.raw.z.sub(D.y.mul(sp)).div(mix(float(cl), float(cl * 5), D.z)))
              .add(sd * 31)
              .toVar(),
            id = floor(p),
            f = fract(p).sub(0.5),
            h = texture(noise, id.add(0.5).div(256)).level(0).a.toVar(),
            h2 = fract(h.mul(91.7)),
            h3 = fract(h.mul(57.3)),
            ph = fract(h2.mul(7).add(D.w.mul(mix(float(0.1), float(0.42), h3))));
          const r = mix(float(0.12), float(0.4), h3.mul(h3))
              .mul(smoothstep(0, 0.1, ph))
              .mul(smoothstep(1, 0.75, ph))
              .mul(step(D.x.mul(0.62).oneMinus(), h)),
            q2 = f
              .sub(vec2(h2, h3).sub(0.5).mul(0.3))
              .div(max(r, 0.001).mul(vec2(D.z.mul(-0.8).add(1), D.z.mul(0.35).add(1))))
              .toVar(),
            m = smoothstep(1, mix(float(0.72), float(0.25), D.z), length(q2)).toVar();
          const dir = normalize(
              look.mul(0.55).sub(
                lat
                  .mul(q2.x)
                  .add(aft.mul(q2.y.mul(D.z.oneMinus())))
                  .mul(1.15),
              ),
            ),
            bead = light
              .env(dir, D.z.mul(0.16).add(0.02))
              .mul(mix(q2.dot(q2), q2.x.mul(q2.x), D.z).mul(0.45).oneMinus().max(0.2));
          const o = m.mul(D.z.mul(-0.4).add(0.82));
          c.assign(mix(c, bead, o));
          t.mulAssign(o.oneMinus());
        }
      });
      // the picture behind keeps its weights (see `toned`), so the light added here has to carry about the same: sky from inside, cockpit from outside
      const behind = mix(light.env(s.V.negate(), float(0.05)), vec3(0.15), front).toVar();
      // Haze and cloud in front of the glass also lie in front of what is seen through it: the picture behind already has their light, so only
      // the share that the glass holds back is added again. The pilot's own canopy is too close for any of it.
      If(s.dist.greaterThan(4), () => {
        const v = this.ctx.atm.veil(s.dist, screenUV);
        c.assign(c.mul(v.T).add(v.L.mul(t.g.oneMinus())));
        behind.assign(behind.mul(v.T).add(v.L));
      });
      return vec4(c.div(max(behind.r, max(behind.g, behind.b)).mul(toneWeight).add(1)), t.g);
    })();
  }

  // ---------------------------------------------------------------- per-frame update
  /** Copy the snapshot pose. `rel` is the CG position relative to the camera, in world axes. */
  update(v: Snapshot, ck: CockpitPose, dt: number) {
    this.rig.update(v, ck, dt);
    (this.gearOpen.value as THREE.Vector2).set(v[CH.doorN], Math.max(v[CH.doorL], v[CH.doorR]));
    const m = this.rig.m;
    for (let i = 0; i < this.rowData.length; i++)
      this.rowData[i].set(m[i * 4], m[i * 4 + 1], m[i * 4 + 2], m[i * 4 + 3]);
    this.altitude.value = v[CH.y];
  }
  setLamp(part: string, r: number, g: number, b: number) {
    this.glowData[this.man.parts[part].id].set(r, g, b, 0);
  }

  place(pos: THREE.Vector3, q: THREE.Quaternion, cam: THREE.Vector3) {
    this.root.matrix.compose(pos, q, _one);
    this.root.matrixWorldNeedsUpdate = true;
    this.rel.value.copy(pos).sub(cam);
    this.rot.value.setFromMatrix4(this.root.matrix);
  }
  /** Airframe, canopy and landing gear once more, for a pass that only has to know where they are. Several slightly shifted copies keep edges from slipping between its pixels. */
  outline(copies: number, shift: N, material: (clip: N, local: N) => THREE.NodeMaterial) {
    const v = this.vertex(this.rows, this.gearOpen, shift),
      mat = material(v.clip, v.local);
    return ['air', 'glass', 'gear'].map((g) => {
      const L = this.lods.get(g)!,
        m = new THREE.Mesh(L[Math.min(2, L.length - 1)].geometry, mat);
      m.frustumCulled = false;
      m.matrixAutoUpdate = false;
      m.name = g + '-outline';
      m.count = copies;
      return m;
    });
  }
  /** Airframe and canopy once more in every level of detail, for something thin right in front of them, each with the mesh it goes with. */
  skins(material: (clip: N, local: N) => THREE.NodeMaterial) {
    const v = this.vertex(),
      mat = material(v.clip, v.local),
      all = (g: string) => this.lods.get(g)!.map((of) => ({ mesh: new THREE.Mesh(of.geometry, mat), of }));
    return { air: all('air'), glass: all('glass') };
  }
  get gearShown() {
    return this.lods.get('gear')!.some((m) => m.visible);
  }
  private ghosts: THREE.Mesh[] | null = null;
  /** Show the aircraft in the mirror image: only worth drawing when it is low over water or on wet pavement. */
  reflect(on: boolean) {
    this.ghosts ??= ['air', 'gear'].map((k) => {
      const L = this.lods.get(k)!,
        m = L[Math.min(k === 'air' ? 1 : 2, L.length - 1)],
        o = new THREE.Mesh(m.geometry, m.material);
      o.layers.set(LAYER.MIRROR);
      o.frustumCulled = false;
      o.matrixAutoUpdate = false;
      o.name = 'reflection';
      this.root.add(o);
      return o;
    });
    for (const g of this.ghosts) g.visible = on;
  }
  /** Close the hinge gaps when they fall below the size of a pixel. `scale` is pixels per metre at a distance of 1 m; the hinge next to the camera decides. */
  seal(scale: number) {
    const m = (this.rot.value as THREE.Matrix3).elements,
      r = this.rel.value as THREE.Vector3,
      p = [
        Math.abs(m[0] * r.x + m[1] * r.y + m[2] * r.z),
        -(m[3] * r.x + m[4] * r.y + m[5] * r.z),
        -(m[6] * r.x + m[7] * r.y + m[8] * r.z),
      ];
    let near = 1e9;
    for (const [a, b] of this.man.gap.hinges) {
      const u = b.map((q, i) => q - a[i]),
        t = sat(p.reduce((s, q, i) => s + (q - a[i]) * u[i], 0) / hyp3(u[0], u[1], u[2]) ** 2);
      near = Math.min(near, hyp3(p[0] - a[0] - u[0] * t, p[1] - a[1] - u[1] * t, p[2] - a[2] - u[2] * t));
    }
    const k = smooth(300, 150, scale / Math.max(near, 0.3));
    this.rig.seal((this.sealed.value = k));
    // the noses and coves behind closed gaps are left out, unless a deflection opens them again: just below the skin and seen edge-on they are hard to keep behind it
    const I = this.man.groups.air,
      g = this.lods.get('air')![0].geometry,
      flat = k === 1 && this.rig.bent < 0.15;
    g.setDrawRange(flat ? I.near : 0, g.index!.count - (flat ? I.near : I.far));
  }
  protected readonly sealed = uniform(0);
  /** Choose levels of detail from the projected size, with hysteresis. `px` is pixels per metre at the aircraft. */
  selectLod(px: number, interior: boolean) {
    const T = [62, 17, 5];
    let l = 0;
    while (l < 3 && px < T[l] * (this.lod > l ? 1.12 : 1)) l++;
    this.lod = l;
    this.tinted.value = interior || l > 2 ? 0 : 1;
    for (const [g, L] of this.lods) {
      const inside = g === 'cockpit' || g === 'pilot' || g === 'head' || g === 'screens' || g === 'hudglass';
      const k = Math.min(l, L.length - 1);
      const show =
        (!inside || (this.showCockpit && l < (g === 'cockpit' || g === 'pilot' || g === 'head' ? 3 : 2))) &&
        !(g === 'head' && interior && !this.showPilotHead);
      L.forEach((m, i) => {
        m.visible = show && i === k;
        const t = m.userData.tint as THREE.Mesh | undefined;
        if (t) t.visible = m.visible && this.tinted.value > 0;
        const s = m.userData.shadow as THREE.Mesh | undefined;
        if (s) s.visible = (show || g === 'head') && i === (inside ? k : Math.min(k + 1, L.length - 1));
      });
    }
  }
  get currentLod() {
    return this.lod;
  }
}
