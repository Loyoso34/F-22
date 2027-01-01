/** Upright box in the way of an aircraft: centre and half sizes in metres, turned by a heading, between two heights. */
export interface Solid {
  x: number;
  z: number;
  hw: number;
  hd: number;
  hdg: number;
  y0: number;
  y1: number;
}
/** Is a point inside one of these boxes? */
export function inSolid(list: readonly Solid[], x: number, y: number, z: number) {
  for (const s of list) {
    if (y < s.y0 || y > s.y1) continue;
    const dx = x - s.x,
      dz = z - s.z,
      r = s.hw + s.hd;
    // most of them are far away
    if (dx > r || dx < -r || dz > r || dz < -r) continue;
    const c = Math.cos(s.hdg),
      n = Math.sin(s.hdg);
    if (Math.abs(dx * c + dz * n) < s.hw && Math.abs(-dx * n + dz * c) < s.hd) return true;
  }
  return false;
}

const SQUARE = 128;
const at = (v: number) => Math.floor(v / SQUARE),
  key = (i: number, j: number) => (i + 32768) * 65536 + j + 32768;
/** The same boxes by the squares of ground they stand on, so that only those near a point are looked at. */
export class Solids {
  private readonly squares = new Map<number, Solid[]>();
  constructor(list: readonly Solid[]) {
    for (const s of list) {
      const r = s.hw + s.hd;
      for (let i = at(s.x - r); i <= at(s.x + r); i++)
        for (let j = at(s.z - r); j <= at(s.z + r); j++) {
          const k = key(i, j),
            l = this.squares.get(k);
          if (l) l.push(s);
          else this.squares.set(k, [s]);
        }
    }
  }
  hit(x: number, y: number, z: number) {
    const l = this.squares.get(key(at(x), at(z)));
    return !!l && inSolid(l, x, y, z);
  }
}
