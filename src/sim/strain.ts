import { clamp, damp, smooth } from '../core/math';

/**
 * What load factor does to the pilot's eyes. Blood pressure at head level follows the load with a delay; colour fades first,
 * then vision narrows. A g-suit and straining hold about 9 g for a while, but straining gets harder the longer it lasts.
 */
export class Strain {
  /** 0..1: loss of colour, then tunnel vision */
  grey = 0;
  /** 0..1: red-out under negative load */
  red = 0;
  /** 0..1 */
  fatigue = 0;
  private head = 1;
  reset() {
    this.grey = this.red = this.fatigue = 0;
    this.head = 1;
  }
  update(nz: number, dt: number) {
    this.head = damp(this.head, nz, nz > this.head ? 0.75 : 1.6, dt);
    this.fatigue = clamp(
      this.fatigue + (nz > 5.5 ? clamp((nz - 5.5) / 3.5, 0, 1.3) / 24 : nz < 3 ? -1 / 11 : 0) * dt,
      0,
      1,
    );
    const lim = 9.2 - 2.2 * this.fatigue,
      g = 0.88 * smooth(lim - 2.0, lim + 2.8, this.head),
      r = 0.85 * smooth(-1.7, -4.4, this.head);
    this.grey = damp(this.grey, g, g > this.grey ? 0.9 : 1.5, dt);
    this.red = damp(this.red, r, 1.6, dt);
  }
}
