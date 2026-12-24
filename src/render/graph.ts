import * as THREE from 'three/webgpu';

type Kept = THREE.Object3D & { trs?: Float64Array };
type Args = Parameters<THREE.StandardDrawingPipeline['project']>;

/**
 * Decides what each view draws. The scene is drawn six or seven times per frame (picture, mirror, shadow maps) and consists of hundreds of
 * streamed objects, most of which never move. So it is walked once: matrices are recomputed where something has changed, and everything visible
 * goes into a flat list of bounding spheres that every view then tests against its own frustum. Other scenes are handled by three.js as usual.
 */
export class Views extends THREE.StandardDrawingPipeline {
  private scene: THREE.Object3D | null = null;
  private n = 0;
  private readonly list: THREE.Mesh[] = [];
  private s = new Float64Array(4 * 512);
  /** Bring a scene up to date for the frame about to be drawn. */
  gather(scene: THREE.Object3D) {
    this.scene = scene;
    this.n = 0;
    this.walk(scene, false);
    this.list.length = this.n;
  }
  /** Until the next frame the scene may change in any way. */
  release() {
    this.scene = null;
  }

  private walk(o: Kept, moved: boolean) {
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
    if ((o as THREE.Mesh).isMesh) this.note(o as THREE.Mesh);
    const c = o.children;
    for (let i = 0; i < c.length; i++) this.walk(c[i], moved);
  }
  private note(m: THREE.Mesh) {
    const g = m.geometry,
      e = m.matrixWorld.elements,
      i = this.n++,
      k = i * 4;
    if (!g.boundingSphere) g.computeBoundingSphere();
    const { center: c, radius } = g.boundingSphere!;
    if (k >= this.s.length) {
      const s = new Float64Array(this.s.length * 2);
      s.set(this.s);
      this.s = s;
    }
    const s = this.s;
    this.list[i] = m;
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

  override project(o: Args[0], camera: Args[1], groupOrder: Args[2], out: Args[3], clip: Args[4]) {
    if (o !== this.scene) {
      super.project(o, camera, groupOrder, out, clip);
      return;
    }
    const { list, s, n } = this,
      mask = camera.layers.mask,
      v = camera.matrixWorldInverse.elements,
      f = this._frustum.planes;
    next: for (let i = 0; i < n; i++) {
      const m = list[i];
      if (!(m.layers.mask & mask)) continue;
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
