/** Which lots of a block stay empty. Shared by the building generator and the painter that tells the ground shader. */
import { hyp } from '../core/math';
import type { WorldShape } from '../world/shape';
import { corridor } from './corridor';
import { LANDMARKS } from './landmarks';
import { LOTS, isTall, onLand, place } from './lots';
import type { Block } from './lots';

const W = [0, 0];
/** Nothing is built on a lot under water, beside a main road or where a landmark stands. */
export function vacant(S: WorldShape, k: Block, i: number, row: number): boolean {
  const [n, rows] = LOTS[k.k],
    w = (k.P - k.p0 - k.p1) / n,
    d = (k.Q - k.q0 - k.q1) / rows,
    pc = k.p0 + (i + 0.5) * w,
    qc = k.q0 + (row + 0.5) * d;
  place(k, pc, qc, W);
  const x = W[0],
    z = W[1],
    h = S.at(x, z);
  return (
    S.inland ||
    h < 1.15 ||
    !onLand(S, k, pc, qc, w, d) ||
    corridor(x, z) < Math.min(w, d) * 0.5 + 6 ||
    (isTall(k.k) && beside(k, pc, qc, w, d)) ||
    LANDMARKS.some((l) => hyp(l.x - x, l.z - z) < l.r)
  );
}
/** Would the podium of a tower reach a main road? */
function beside(k: Block, pc: number, qc: number, w: number, d: number): boolean {
  for (const a of [-0.45, 0, 0.45])
    for (const b of [-0.45, 0, 0.45]) {
      place(k, pc + a * w, qc + b * d, W);
      if (corridor(W[0], W[1]) < 3) return true;
    }
  return false;
}
