import * as THREE from 'three/webgpu';
import { Submission, createRenderer, draw, makeTarget, recheckTextures } from './gpu';
import type { GpuInfo } from './gpu';
import { Atmosphere } from './atmosphere/sky';
import { FrameUniforms, Lighting } from './lighting';
import type { CloudDeck } from './skylight';
import { Shadows } from './shadows';
import { Mirror } from './mirror';
import { Post } from './post/post';
import { WRAP, depthMode } from './space';
import { Views } from './graph';
import { townLuxAt } from './atmosphere/towns';
import { NIT } from './units';
import { makeNoiseTextures, makeTurbulence } from './noise';
import { clamp, smooth } from '../core/math';
import type { V3 } from '../core/math';
import type { RGB } from './atmosphere/model';

export interface EngineOptions {
  shadowAir: number;
  shadowWorld: number;
  samples: number;
  force?: 'webgl2';
}
/** Sun strength at the top of the atmosphere, in the renderer's radiometric scale. */
export const SUN_E = 20;
/** Full-moon irradiance relative to the sun; brightened from the physical 1/400000 so nights stay flyable. */
const MOON_K = 1 / 9000;
/** Night pre-exposure ceiling: street lights and lit windows set the exposure of a city night, not the unlit ground. */
const PRE_MAX = 170;

/** Owns the renderer, frame-wide resources and the order of GPU work. */
export class RenderEngine {
  readonly scene = new THREE.Scene();
  /** drawn at native resolution: the finished picture and, on top of it, HUD and vector overlays */
  readonly overlay = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(60, 2, 0.05, 900000);
  readonly frame = new FrameUniforms();
  readonly sun = new THREE.Vector3(0.3, 0.6, 0.4).normalize();
  readonly moon = new THREE.Vector3(0, -1, 0);
  /** floating origin in absolute world metres */
  readonly origin: V3 = [0, 0, 0];
  readonly camAbs: V3 = [0, 100, 0];
  readonly noises = makeNoiseTextures();
  readonly noise = this.noises.noise;
  readonly turbulence = makeTurbulence();
  main!: THREE.RenderTarget;
  depth!: THREE.DepthTexture;
  distortion!: THREE.RenderTarget;
  scale = 1;
  width = 0;
  height = 0;
  outW = 0;
  outH = 0;
  private readonly specimens = new THREE.Group();
  /** Hold on to the shaders of something that streams in and out, with a specimen that is compiled but never shown. */
  keep(o: THREE.Object3D) {
    this.specimens.add(o);
  }
  /** hooks run each frame, in order, before the main pass */
  readonly prePasses: ((r: THREE.WebGPURenderer, dt: number) => void)[] = [];
  /** scenes of their own that effects draw into some target; listed here so that their pipelines are prepared too */
  readonly extras: {
    scene: THREE.Scene;
    target: THREE.RenderTarget | null;
    camera: THREE.Camera;
  }[] = [];
  /** hooks run after shadows, right before the main pass */
  readonly beforeMain: ((r: THREE.WebGPURenderer) => void)[] = [];
  /**
   * Hooks run before the country is drawn into a picture whose points are `width` metres wide, and `angle` metres more for every metre of
   * distance. Where details would be lost anyway, things may be treated as if they were `stretch` times as far away.
   */
  readonly onView: ((width: number, angle: number, stretch: number) => void)[] = [];
  readonly view = (width: number, angle: number, stretch = 1) => {
    for (const f of this.onView) f(width, angle, stretch);
  };
  readonly onOrigin: ((o: V3) => void)[] = [];
  moonLight = 0;
  overcast = 0;
  readonly deck: CloudDeck = { base: 1, cover: 0, above: 0, cirrus: 0, closed: 0, gloom: 0 };
  /** height of the country below the camera, in metres */
  land = 0;
  groundAlbedo: RGB = [0.07, 0.09, 0.1];
  shadowTarget: THREE.Vector3 | null = null;
  worldShadows = true;
  /** Height of the ground, 0 on the sea; the world fills it in. */
  groundAt: (x: number, z: number) => number = () => 0;
  private readonly ground = (x: number, z: number) => this.groundAt(x + this.origin[0], z + this.origin[2]);
  private frameNo = 0;
  private resized = 0;
  private lastAmb = new THREE.Vector4(9, 9, 9, 9);
  private lastTown = 0;
  private readonly sunE = new THREE.Color();
  private readonly moonE = new THREE.Color();
  private exposureInstant = 3;

  private constructor(
    readonly renderer: THREE.WebGPURenderer,
    readonly info: GpuInfo,
    readonly atm: Atmosphere,
    readonly light: Lighting,
    readonly shadows: Shadows,
    readonly opt: EngineOptions,
    frame: FrameUniforms,
  ) {
    this.sending = new Submission(renderer);
    renderer.drawingPipeline = this.seen;
    this.frame = frame;
    this.scene.matrixWorldAutoUpdate = false;
    this.overlay.matrixWorldAutoUpdate = false;
    this.camera.matrixAutoUpdate = false;
    this.specimens.name = 'specimens';
    this.specimens.visible = false;
    this.scene.add(this.specimens);
  }
  post!: Post;
  readonly mirror = new Mirror(this);
  /** passes of the current frame */
  private readonly sending: Submission;
  private readonly seen = new Views();
  /** Every pass that draws scene objects, as target and camera; materials need a pipeline for each. */
  get views(): { target: THREE.RenderTarget; camera: THREE.Camera }[] {
    return [
      { target: this.main, camera: this.camera },
      { target: this.mirror.target, camera: this.mirror.cam },
      ...[this.shadows.air, ...this.shadows.cascades].map((m) => ({ target: m.rt, camera: m.cam })),
    ];
  }
  get maxLayers() {
    return this.info.maxLayers;
  }
  /** Part of the last picture that holds light, read back from the GPU: about 1 unless drawing fails without a message. */
  async lit(): Promise<number> {
    const t = this.post.coarse,
      a = (await this.renderer.readRenderTargetPixelsAsync(t, 0, 0, t.width, t.height)) as ArrayLike<number>;
    let n = 0;
    for (let i = 0; i < a.length; i += 4) {
      const [r, g, b] = [a[i], a[i + 1], a[i + 2]].map(THREE.DataUtils.fromHalfFloat);
      // damaged values come out as not a number or at the limit of the first bloom pass
      if (r + g + b > 1e-5 && Math.min(r, g, b) < 2900) n++;
    }
    return n / (a.length / 4);
  }

  static async create(canvas: HTMLCanvasElement, o: EngineOptions): Promise<RenderEngine> {
    const { renderer, info } = await createRenderer(canvas, o.force);
    depthMode.reversed = info.reversed;
    const frame = new FrameUniforms(),
      atm = new Atmosphere({ mie: 7, fog: 0, fogH: 0.12 }),
      light = new Lighting(atm, frame);
    const e = new RenderEngine(
      renderer,
      info,
      atm,
      light,
      new Shadows(info.reversed, { air: o.shadowAir, world: o.shadowWorld }),
      o,
      frame,
    );
    e.depth = new THREE.DepthTexture(4, 4, THREE.FloatType);
    e.main = makeTarget(4, 4, { samples: o.samples, depth: e.depth, name: 'main' });
    e.main.storeMultisampledColorBuffer = e.main.storeMultisampledDepthBuffer = false; // only the resolved picture leaves the tile memory
    e.distortion = makeTarget(2, 2, { name: 'distort' });
    e.scene.add(atm.background(info.reversed));
    e.post = new Post(e.main.texture, e.distortion.texture);
    e.overlay.add(e.post.screen);
    return e;
  }

  /** Once everything that shines, reflects or casts shadows has been attached. */
  build() {
    this.light.build();
    this.mirror.build();
  }
  resize(cssW: number, cssH: number, dpr: number, scale: number) {
    this.outW = Math.max(2, Math.round(cssW * dpr));
    this.outH = Math.max(2, Math.round(cssH * dpr));
    this.scale = scale;
    const w = Math.max(16, Math.round((this.outW * scale) / 8) * 8),
      h = Math.max(16, Math.round((this.outH * scale) / 8) * 8);
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(this.outW, this.outH, false);
    if (w !== this.width || h !== this.height) {
      this.width = w;
      this.height = h;
      this.main.setSize(w, h);
      this.distortion.setSize(w >> 2, h >> 2);
      this.resized = 3;
    }
    this.post.resize(w, h, this.outW, this.outH);
    this.camera.aspect = cssW / cssH;
    this.camera.updateProjectionMatrix();
  }

  /** Position the camera in absolute world coordinates and move the floating origin when needed. */
  setCamera(pos: V3, q: THREE.Quaternion, fov: number) {
    this.camAbs[0] = pos[0];
    this.camAbs[1] = pos[1];
    this.camAbs[2] = pos[2];
    const G = 1024,
      ox = Math.round(pos[0] / G) * G,
      oz = Math.round(pos[2] / G) * G;
    if (Math.abs(pos[0] - this.origin[0]) > G * 0.75 || Math.abs(pos[2] - this.origin[2]) > G * 0.75) {
      this.origin[0] = ox;
      this.origin[2] = oz;
      for (const f of this.onOrigin) f(this.origin);
    }
    const c = this.camera;
    c.position.set(pos[0] - this.origin[0], pos[1], pos[2] - this.origin[2]);
    c.quaternion.copy(q);
    c.updateMatrix();
    c.matrixWorld.copy(c.matrix);
    c.matrixWorldInverse.copy(c.matrixWorld).invert();
    if (c.fov !== fov) {
      c.fov = fov;
      c.updateProjectionMatrix();
    }
    const f = this.frame;
    f.camPos.value.copy(c.position);
    f.camAlt.value = pos[1];
    f.originMod.value.set(((this.origin[0] % WRAP) + WRAP) % WRAP, ((this.origin[2] % WRAP) + WRAP) % WRAP);
    f.originKm.value.set(this.origin[0] / 1000, this.origin[2] / 1000);
    f.pixel.value = (2 * Math.tan((fov * Math.PI) / 360)) / Math.max(1, this.height);
    // decided here and not while drawing, because shadows of mountains and clouds are worked out before
    this.sunlit = this.sun.y > -0.012 - 0.02 * Math.sqrt(Math.max(0.002, pos[1] / 1000)) || this.moonShare <= 0.001;
    this.light.dir.value.copy(this.sunlit ? this.sun : this.moon);
  }
  /** The sun lights the scene and throws the shadows, not the moon. */
  private sunlit = true;
  private get moonShare() {
    return this.moonLight * smooth(-0.05, 0.12, this.moon.y);
  }
  rel(p: V3, o: THREE.Vector3) {
    return o.set(p[0] - this.origin[0], p[1] - this.origin[1], p[2] - this.origin[2]);
  }

  /** Work out light strengths and pre-exposure from the sun and moon positions. */
  private lighting() {
    const { sun, moon, atm, light, frame } = this,
      h = Math.max(0.002, this.camAbs[1] / 1000);
    const T: RGB = [0, 0, 0];
    atm.model.sunColor(h, sun.y, T);
    const day = Math.max(T[1] * Math.max(0, sun.y + 0.05), 0.5 * Math.exp(Math.min(0, (sun.y - 0.02) * 26)) * 0.35);
    const mk = this.moonShare;
    const level =
      SUN_E * (day * 0.1 * (1 - 0.72 * this.overcast) + mk * MOON_K * 0.16 * (1 - 0.6 * this.overcast) + 1.1e-6);
    const pre = clamp(0.19 / level, 0.02, PRE_MAX);
    frame.pre.value = pre;
    frame.night.value = 1 - smooth(-0.12, 0.03, sun.y);
    this.post.setDark(1 - smooth(-0.24, -0.09, sun.y));
    this.sunE.setRGB(1, 0.985, 0.955).multiplyScalar(SUN_E * pre);
    this.moonE.setRGB(0.78, 0.88, 1.0).multiplyScalar(SUN_E * pre * MOON_K * this.moonLight);
    if (sun.y < -0.32) this.sunE.setScalar(0);
    atm.sunDir.value.copy(sun);
    atm.moonDir.value.copy(moon);
    atm.sunE.value.copy(this.sunE);
    atm.moonE.value.copy(this.moonE);
    // 2500 cd/m2 make the moon a pale disc in the day sky; at night it is held down so that its seas stay visible
    atm.moonL.value = Math.min(2500 * NIT * pre, 3.2) * (this.moonLight > 0 ? 1 : 0);
    const floor = SUN_E * pre * 1.0e-7;
    atm.nightSky.value = floor * (1 - smooth(-0.16, -0.05, sun.y));
    light.E.value.copy(this.sunlit ? this.sunE : this.moonE);
    atm.model.sunColor(h, light.dir.value.y, light.sunAtCam as RGB);
    atm.model.sunColor(0.002, light.dir.value.y, T);
    light.sea.value.copy(light.E.value);
    light.sea.value.r *= T[0];
    light.sea.value.g *= T[1];
    light.sea.value.b *= T[2];
    // towns light the haze and the clouds above them, and whatever flies low over them
    const x = this.camAbs[0] / 1000,
      z = this.camAbs[2] / 1000,
      town = (townLuxAt(x, z) * NIT * pre * frame.night.value) / Math.PI;
    atm.town.value = NIT * pre * frame.night.value;
    (atm.camKm.value as THREE.Vector2).set(x, z);
    const k = this.lastAmb,
      { deck } = this,
      earth = this.land / 4000 + Math.log(this.groundAlbedo[1]) / 2,
      key = [sun.y, h, pre, deck.gloom + deck.cover * 0.6 + deck.above * 0.5 + deck.cirrus * 0.2 + earth];
    if (
      Math.abs(k.x - key[0]) > 0.0015 ||
      Math.abs(k.y - key[1]) > 0.02 + h * 0.03 ||
      Math.abs(k.z / key[2] - 1) > 0.015 ||
      Math.abs(k.w - key[3]) > 0.02 ||
      this.frameNo % 90 === 0 ||
      Math.abs(town - this.lastTown) > 0.04 * (this.lastTown + 0.02)
    ) {
      k.set(key[0], key[1], key[2], key[3]);
      this.lastTown = town;
      light.updateAmbient(h, {
        sun,
        sunE: this.sunE,
        moon,
        moonE: this.moonE,
        glow: floor,
        albedo: this.groundAlbedo,
        town,
        deck,
        land: this.land / 1000,
      });
    }
  }
  private sunOnScreen() {
    const c = this.camera,
      d = _f.copy(this.sun).transformDirection(c.matrixWorldInverse),
      ty = Math.tan((c.fov * Math.PI) / 360) / c.zoom,
      tx = ty * c.aspect,
      p = this.post,
      z = -d.z,
      x = d.x / Math.max(z, 1e-3) / tx,
      y = d.y / Math.max(z, 1e-3) / ty,
      T = this.light.sunAtCam,
      sun = this.sunlit;
    p.tan.value.set(tx, ty);
    p.sunR.value.set(0.00475 / tx / 2, 0.00475 / ty / 2);
    p.sunUv.value.set(
      x * 0.5 + 0.5,
      0.5 - y * 0.5,
      sun && z > 0.05 ? smooth(1.06, 0.97, Math.max(Math.abs(x), Math.abs(y))) : 0,
    );
    p.sunCol.value.setRGB(this.sunE.r * T[0], this.sunE.g * T[1], this.sunE.b * T[2]);
    // eyes and cameras adapt to a low, orange sun, but only partly: evening light should still look like evening light
    const L = T[0] * 0.2126 + T[1] * 0.7152 + T[2] * 0.0722 + 0.02,
      k =
        (0.26 + 0.5 * smooth(0.35, 0.8, L)) *
        (sun ? 1 : 0) *
        smooth(0.0, 0.1, L) *
        (1 - this.deck.closed * (1 - this.deck.above)),
      g = (x: number) => Math.min(1.5, ((x + 0.02) / L) ** -k);
    p.balance.value.set(g(T[0]), g(T[1]), g(T[2]));
  }
  /** After a cut or a jump to another place or time: for a few frames everything that adapts slowly takes its new value at once. */
  cut() {
    this.exposureInstant = 6;
    this.lastAmb.set(9, 9, 9, 9);
  }
  /** The picture has just been cut. */
  get fresh() {
    return this.exposureInstant > 0;
  }

  /** Send off the passes recorded so far, before one of them is drawn again with other values. */
  readonly send = () => this.sending.send();

  render(dt: number, time: number) {
    this.sending.hold();
    try {
      this.passes(dt, time);
    } finally {
      this.seen.release();
      this.sending.release();
    }
  }
  private passes(dt: number, time: number) {
    const r = this.renderer;
    this.frameNo++;
    r.info.reset();
    if (this.resized > 0) {
      this.resized--;
      recheckTextures();
    }
    this.frame.time.value = time;
    this.lighting();
    this.seen.gather(this.scene);
    this.atm.update(r, this.camera, this.camAbs[1]);
    const cut = this.exposureInstant > 0;
    if (cut || this.frameNo % 3 === 0) this.light.renderEnv(r);
    this.mirror.render(r);
    for (const p of this.prePasses) p(r, dt);
    const e = this.camera.matrixWorld.elements;
    this.shadows.update(r, this.scene, {
      light: this.light.dir.value,
      origin: this.origin,
      cam: this.camera.position,
      fwd: _f.set(-e[8], -e[9], -e[10]),
      aircraft: this.shadowTarget,
      ground: this.ground,
      world: this.worldShadows,
      force: cut,
      send: this.send,
      view: this.view,
    });
    for (const f of this.beforeMain) f(r);
    this.view(0, this.frame.pixel.value as number);
    draw(r, this.main, this.scene, this.camera);
    this.sunOnScreen();
    this.post.render(r, dt, cut);
    if (cut) this.exposureInstant--;
    this.seen.gather(this.overlay);
    draw(r, null, this.overlay, this.camera);
  }
}
const _f = new THREE.Vector3();
