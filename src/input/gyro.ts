import { DEG, clamp, hyp } from '../core/math';

type Askable = { requestPermission?: () => Promise<'granted' | 'denied'> };
/** Optional tilt steering. The phone's attitude when enabled, or when re-centred, is the neutral position. */
export class Tilt {
  on = false;
  x = 0;
  y = 0;
  private gx = 0;
  private gy = 0;
  private gz = -1;
  private fresh = true;
  private n0: [number, number, number] | null = null;
  /** Must be called from a tap: Safari asks the player for permission. */
  async enable(): Promise<boolean> {
    if (this.on) return true;
    if (typeof DeviceOrientationEvent === 'undefined') return false;
    const D = DeviceOrientationEvent as unknown as Askable;
    if (D.requestPermission) {
      try {
        if ((await D.requestPermission()) !== 'granted') return false;
      } catch {
        return false;
      }
    }
    addEventListener('deviceorientation', this.read);
    this.on = this.fresh = true;
    this.n0 = null;
    return true;
  }
  disable() {
    removeEventListener('deviceorientation', this.read);
    this.on = false;
    this.x = this.y = 0;
  }
  recentre() {
    this.n0 = null;
  }
  private readonly read = (e: DeviceOrientationEvent) => {
    if (e.beta === null || e.gamma === null) return;
    const b = e.beta * DEG,
      g = e.gamma * DEG;
    // gravity in the phone's portrait axes, then turned into the current screen orientation
    const px = Math.sin(g) * Math.cos(b),
      py = -Math.sin(b),
      pz = -Math.cos(b) * Math.cos(g),
      a = (screen.orientation?.angle ?? 90) * DEG,
      c = Math.cos(a),
      s = Math.sin(a),
      k = this.fresh ? 1 : 0.35;
    this.fresh = false;
    this.gx += (px * c - py * s - this.gx) * k;
    this.gy += (px * s + py * c - this.gy) * k;
    this.gz += (pz - this.gz) * k;
    if (!this.n0) this.n0 = [this.gx, this.gy, this.gz];
    const n = this.n0,
      roll = Math.atan2(this.gx, hyp(this.gy, this.gz)) - Math.atan2(n[0], hyp(n[1], n[2])),
      pitch = Math.atan2(this.gz, -this.gy) - Math.atan2(n[2], -n[1]);
    this.x = clamp(roll / (28 * DEG), -1, 1);
    this.y = clamp(Math.atan2(Math.sin(pitch), Math.cos(pitch)) / (24 * DEG), -1, 1);
  };
}
