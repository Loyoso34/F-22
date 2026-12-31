import * as THREE from 'three/webgpu';

type Args = Parameters<THREE.StandardDrawingPipeline['project']>;
/**
 * How large things are in a picture: its points are `width` metres wide, and `angle` metres more for every metre of distance. Where details
 * would be lost anyway, things may be treated as if they were `stretch` times as far away. `shore`: it is seen in water and nowhere else, so
 * what stands far from any can stay out of it.
 */
export interface Sight {
  width: number;
  angle: number;
  stretch: number;
  shore: boolean;
}
/** What the walk through the scene knows about an object, beyond what three.js does. */
export interface Placed extends THREE.Object3D {
  /** position, turn and size its matrix was made of */
  trs?: Float64Array;
  /**
   * Of all its children only these are to be seen, if any at all. They are expected to stay as they are: only when this list changes, one of
   * them is `put` elsewhere, or `stale` says so, are they looked at again.
   */
  shown?: Placed[];
  stale?: boolean;
  /** what came of it the last time */
  found?: Found;
  /** Adapts it to the picture it is about to be drawn into, and says whether there is anything to draw. */
  fit?: (into: Sight) => boolean;
}
/** Meshes with all that every view asks about them. */
class Found {
  n = 0;
  readonly list: (THREE.Mesh & Placed)[] = [];
  /** centre and radius of a sphere around each */
  balls = new Float64Array(4 * 64);
  masks = new Int32Array(64);
  /** what they are parts of */
  of: Placed[] = [];
  add(m: THREE.Mesh) {
    const g = m.geometry,
      e = m.matrixWorld.elements,
      i = this.n++,
      k = i * 4;
    if (!g.boundingSphere) g.computeBoundingSphere();
    const { center: c, radius } = g.boundingSphere!;
    if (k >= this.balls.length) {
      const s = new Float64Array(this.balls.length * 2),
        l = new Int32Array(this.masks.length * 2);
      s.set(this.balls);
      l.set(this.masks);
      this.balls = s;
      this.masks = l;
    }
    const s = this.balls;
    this.list[i] = m;
    this.masks[i] = m.layers.mask;
    s[k] = e[0] * c.x + e[4] * c.y + e[8] * c.z + e[12];
    s[k + 1] = e[1] * c.x + e[5] * c.y + e[9] * c.z + e[13];
    s[k + 2] = e[2] * c.x + e[6] * c.y + e[10] * c.z + e[14];
    s[k + 3] = m.frustumCulled
      ? radius *
        Math.sqrt(
          Math.max(
            e[0] * e[0] + e[1] * e[1] + e[2] * e[2],
            e[4] * e[4] + e[5] * e[5] + e[6] * e[6],
            e[8] * e[8] + e[9] * e[9] + e[10] * e[10],
          ),
        )
      : Infinity;
  }
}

/**
 * Decides what each view draws. The scene is drawn six or seven times per frame (picture, mirror, shadow maps) and consists of hundreds of
 * streamed objects, most of which never move. So it is walked once: matrices are recomputed where something has changed, and everything visible
 * goes into a flat list of bounding spheres that every view then tests against its own frustum. Cells of the country keep lists of their own
 * from one frame to the next. Other scenes are handled by three.js as usual.
 */
export class Views extends THREE.StandardDrawingPipeline {
  readonly sight: Sight = { width: 0, angle: 0, stretch: 1, shore: false };
  private scene: THREE.Object3D | null = null;
  private readonly rest = new Found();
  private readonly all: Found[] = [];
  /** Bring a scene up to date for the frame about to be drawn. */
  gather(scene: THREE.Object3D) {
    this.scene = scene;
    this.rest.n = 0;
    this.all.length = 0;
    this.all.push(this.rest);
    this.walk(scene, false, this.rest);
    this.rest.list.length = this.rest.n;
  }
  /** Until the next frame the scene may change in any way. */
  release() {
    this.scene = null;
  }

  private walk(o: Placed, moved: boolean, into: Found) {
    if (!o.visible) {
      if (moved) o.matrixWorldNeedsUpdate = true;
      return;
    } // catches up when it reappears
    if (o.matrixAutoUpdate) {
      const p = o.position,
        q = o.quaternion,
        s = o.scale,
        k = (o.trs ??= new Float64Array(10).fill(NaN));
      if (
        p.x !== k[0] ||
        p.y !== k[1] ||
        p.z !== k[2] ||
        q.x !== k[3] ||
        q.y !== k[4] ||
        q.z !== k[5] ||
        q.w !== k[6] ||
        s.x !== k[7] ||
        s.y !== k[8] ||
        s.z !== k[9]
      ) {
        k[0] = p.x;
        k[1] = p.y;
        k[2] = p.z;
        k[3] = q.x;
        k[4] = q.y;
        k[5] = q.z;
        k[6] = q.w;
        k[7] = s.x;
        k[8] = s.y;
        k[9] = s.z;
        o.updateMatrix();
      }
    }
    if (o.matrixWorldNeedsUpdate || moved) {
      if (o.parent) o.matrixWorld.multiplyMatrices(o.parent.matrixWorld, o.matrix);
      else o.matrixWorld.copy(o.matrix);
      o.matrixWorldNeedsUpdate = false;
      moved = true;
    }
    if ((o as THREE.Mesh).isMesh) into.add(o as THREE.Mesh);
    if (o.shown) {
      this.stand(o, o.shown, moved);
      return;
    }
    const c = o.children;
    for (let i = 0; i < c.length; i++) this.walk(c[i], moved, into);
  }
  private stand(o: Placed, c: Placed[], moved: boolean) {
    const f = (o.found ??= new Found()),
      { of } = f;
    this.all.push(f);
    let same = !moved && !o.stale && of.length === c.length;
    for (let i = 0; same && i < c.length; i++) same = c[i] === of[i];
    if (same) return;
    o.stale = false;
    of.length = f.n = 0;
    for (const x of c) {
      of.push(x);
      this.walk(x, moved, f);
    }
    f.list.length = f.n;
  }

  override project(o: Args[0], camera: Args[1], groupOrder: Args[2], out: Args[3], clip: Args[4]) {
    if (o !== this.scene) {
      super.project(o, camera, groupOrder, out, clip);
      return;
    }
    const { sight } = this,
      mask = camera.layers.mask,
      v = camera.matrixWorldInverse.elements,
      f = this._frustum.planes;
    for (const { list, balls: s, masks, n } of this.all)
      next: for (let i = 0; i < n; i++) {
        if (!(masks[i] & mask)) continue;
        const k = i * 4,
          x = s[k],
          y = s[k + 1],
          z = s[k + 2],
          r = s[k + 3];
        for (let j = 0; j < 6; j++) {
          const p = f[j],
            a = p.normal;
          if (a.x * x + a.y * y + a.z * z + p.constant < -r) continue next;
        }
        const m = list[i];
        if (m.fit && !m.fit(sight)) continue;
        // sorted by distance along the view: solid things from the front, transparent ones from the back
        this.pushRenderItem(
          out,
          m,
          m.geometry,
          m.material as THREE.Material,
          0,
          -(v[2] * x + v[6] * y + v[10] * z + v[14]),
          null,
          clip,
        );
      }
  }
}
