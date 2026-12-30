/** Something that was streamed in. */
export interface Stocked {
  /** when it was last needed, on `World.clock` */
  used: number;
  /** memory it takes on the graphics processor */
  bytes: number;
}
/**
 * What of `all` to let go of. Whatever is needed right `now` stays. The rest goes after `rest` seconds, and sooner, longest unused first,
 * as long as it takes more than `spare` bytes. Counting pictures instead of seconds would let more pile up the slower they are drawn.
 */
export function surplus<T extends Stocked>(all: Iterable<T>, now: number, spare: number, rest = 10): T[] {
  const idle: T[] = [];
  let sum = 0;
  for (const s of all)
    if (s.used < now) {
      idle.push(s);
      sum += s.bytes;
    }
  idle.sort((a, b) => a.used - b.used);
  let n = 0;
  for (; n < idle.length && (sum > spare || now - idle[n].used > rest); n++) sum -= idle[n].bytes;
  idle.length = n;
  return idle;
}
/** Phones close a page that takes more than its share of a memory everything else needs as well; a computer has plenty. */
const roomy = typeof matchMedia === 'undefined' || !matchMedia('(hover: none) and (pointer: coarse)').matches;
/** Room for things out of use in bytes, given in megabytes for a phone. */
export const room = (mb: number) => mb * (roomy ? 5 : 1) * 2 ** 20;
