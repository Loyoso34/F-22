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
