/** One-off architecture that gives the skyline its silhouette. Built around the local origin of the current frame. */
import type { Build } from './buildings';
import { MAT } from './mesh';
import { NAME, board, ellipse } from './parts';
import { isSignature, signature } from './towers/signature';
import type { Signature } from './towers/signature';

export type LandmarkKind = Signature | 'arena' | 'stadium' | 'wheel' | 'museum' | 'lighthouse';
/** Position in metres, heading in radians, radius cleared of other buildings, paved square. */
export const LANDMARKS: { kind: LandmarkKind; x: number; z: number; a: number; r: number; p: [number, number] }[] = [
  { kind: 'halcyon', x: 712, z: -380, a: 0, r: 46, p: [72, 72] },
  { kind: 'twins', x: 1050, z: 1290, a: 0, r: 46, p: [74, 74] },
  { kind: 'pyramid', x: 430, z: -140, a: 0, r: 46, p: [70, 70] },
  { kind: 'exo', x: 1000, z: -1000, a: 0, r: 44, p: [66, 66] },
  { kind: 'tiers', x: 620, z: 140, a: 0, r: 44, p: [70, 70] },
  { kind: 'sail', x: 1000, z: 2150, a: 0, r: 46, p: [74, 70] },
  { kind: 'deco', x: 810, z: -900, a: 0, r: 40, p: [54, 54] },
  { kind: 'blade', x: 1190, z: -2620, a: 0, r: 46, p: [74, 64] },
  { kind: 'arena', x: 1540, z: -190, a: 0.15, r: 95, p: [180, 150] },
  { kind: 'stadium', x: -3990, z: -4037.5, a: 0, r: 190, p: [363, 268] },
  { kind: 'wheel', x: 1585, z: 140, a: 1.35, r: 60, p: [64, 26] },
  { kind: 'museum', x: 1586, z: -1010, a: 0.1, r: 60, p: [100, 80] },
  { kind: 'lighthouse', x: 2650, z: 21130, a: 0.3, r: 34, p: [0, 0] },
  { kind: 'lighthouse', x: 5945, z: 13310, a: -0.4, r: 34, p: [0, 0] },
];
/** Is there a landmark's paved square within `m` metres? */
export function onPlaza(x: number, z: number, m: number): boolean {
  for (const l of LANDMARKS) {
    const dx = x - l.x,
      dz = z - l.z;
    if (Math.abs(dx) > 230 || Math.abs(dz) > 230) continue;
    const c = Math.cos(l.a),
      s = Math.sin(l.a);
    if (Math.abs(dx * c + dz * s) < l.p[0] / 2 + m && Math.abs(-dx * s + dz * c) < l.p[1] / 2 + m) return true;
  }
  return false;
}
export function landmark(q: Build, kind: LandmarkKind, seed: number): void {
  const { b, lod } = q,
    far = lod > 1,
    near = lod === 0,
    s = seed & 255,
    plaza = () => {
      const [w, d] = LANDMARKS.find((l) => l.kind === kind)!.p;
      b.use(MAT.SLAB, 39, s);
      b.box(0, 0, w, d, -0.5, 0.35);
    };
  if (isSignature(kind)) {
    plaza();
    const [w, d] = LANDMARKS.find((l) => l.kind === kind)!.p;
    signature(q, kind, seed, w, d);
  } else if (kind === 'arena') {
    // bayside arena with a floating roof
    plaza();
    b.use(MAT.GLASS, 22, s, 150);
    b.prism(ellipse(0, 0, 72, 58, far ? 18 : 44), 0.3, 16, 0, true);
    b.use(MAT.GLOSS, 0, s);
    const n = far ? 18 : 44;
    b.prism(ellipse(0, 0, 76, 62, n), 16, 24, 0, true, ellipse(0, 0, 70, 56, n));
    b.use(MAT.METAL, 0, s);
    b.prism(ellipse(0, 0, 70, 56, n), 24, 30, 0, true, ellipse(0, 0, 34, 26, n));
    b.cap(ellipse(0, 0, 34, 26, n), 30);
    b.use(MAT.NEON, 27, s, 90);
    b.prism(ellipse(0, 0, 76.4, 62.4, n), 15.4, 16.2, 0, true);
    for (const k of [-1, 1]) board(b, 0, k * 62.6, 0, k, 17.2, 40, 5.2, NAME.ARENA, 25, 0, !far);
    q.solid(0, 0, 66, 52, 0, 28);
  } else if (kind === 'stadium') {
    plaza();
    const n = far ? 24 : 56,
      R = [
        [62, 44, 1.2],
        [96, 78, 15],
        [100, 82, 20],
        [128, 110, 40],
      ];
    b.use(MAT.LAWN, 32, s);
    b.cap(ellipse(0, 0, 62, 44, n), 0.6);
    if (near) {
      b.use(MAT.CONCRETE, 0, s);
      b.more(() => {
        for (let i = -5; i <= 5; i++) b.flat(i * 9.1 - 0.06, -24, i * 9.1 + 0.06, 24, 0.75);
      });
    }
    for (let k = 0; k < 3; k++) {
      const [a0, c0, y0] = R[k],
        [a1, c1, y1] = R[k + 1],
        A = ellipse(0, 0, a0, c0, n),
        B = ellipse(0, 0, a1, c1, n);
      b.use(MAT.CONCRETE, k === 1 ? 1 : k === 0 ? 25 : 11, s);
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        b.quad(
          [A[i][0], y0, A[i][1]],
          [A[j][0], y0, A[j][1]],
          [B[j][0], y1, B[j][1]],
          [B[i][0], y1, B[i][1]].map((v) => v),
        );
      }
    }
    b.use(MAT.PARKING, 1, s);
    b.prism(ellipse(0, 0, 130, 112, n), 0, 41, 0, true);
    b.use(MAT.METAL, 0, s);
    const A = ellipse(0, 0, 136, 118, n),
      B = ellipse(0, 0, 92, 72, n);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      b.quad([A[i][0], 43, A[i][1]], [B[i][0], 47, B[i][1]], [B[j][0], 47, B[j][1]], [A[j][0], 43, A[j][1]]);
      b.ao = 0.55;
      b.quad([B[i][0], 46.4, B[i][1]], [A[i][0], 42.2, A[i][1]], [A[j][0], 42.2, A[j][1]], [B[j][0], 46.4, B[j][1]]);
      b.ao = 1;
      b.quad([A[j][0], 42.2, A[j][1]], [A[i][0], 42.2, A[i][1]], [A[i][0], 43, A[i][1]], [A[j][0], 43, A[j][1]]);
      b.quad([B[i][0], 46.4, B[i][1]], [B[j][0], 46.4, B[j][1]], [B[j][0], 47, B[j][1]], [B[i][0], 47, B[i][1]]);
    }
    if (!far)
      for (const [i, k] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ]) {
        b.use(MAT.STEEL, 0, s);
        b.beam([i * 92, 0, k * 80], [i * 100, 78, k * 86], 2.4);
        b.beam([i * 100, 78, k * 86], [i * 60, 47, k * 50], 0.5);
        q.light(i * 88, 46, k * 70, 'flood', 9000);
      }
    for (const k of [-1, 1]) board(b, 0, k * 116.4, 0, k, 43.6, 62, 8.2, NAME.STADIUM, 25, 2, !far);
    q.solid(0, 0, 118, 100, 0, 42);
  } else if (kind === 'wheel') {
    // observation wheel on the waterfront
    plaza();
    const R = 29,
      H = 33,
      n = far ? 20 : 40,
      c = far ? 0 : near ? 28 : 14;
    b.use(MAT.STEEL, 0, s);
    for (const z of [-1.5, 1.5])
      for (let i = 0; i < n; i++) {
        const a = (i / n) * 2 * Math.PI,
          e = ((i + 1) / n) * 2 * Math.PI;
        b.beam([Math.cos(a) * R, H + Math.sin(a) * R, z], [Math.cos(e) * R, H + Math.sin(e) * R, z], 0.55);
        if (!far && i % 2 === 0) b.beam([0, H, z * 0.6], [Math.cos(a) * R, H + Math.sin(a) * R, z], 0.12);
      }
    for (const [x, z] of [
      [-13, -7],
      [13, -7],
      [-13, 7],
      [13, 7],
    ])
      b.beam([x, 0, z], [0, H, Math.sign(z) * 2.6], 1.1);
    b.cyl(0, 0, 1, 1, H - 1, H + 1, 8);
    for (let i = 0; i < c; i++) {
      const a = (i / c) * 2 * Math.PI;
      b.use(MAT.GLASS, 23, s, 120);
      b.box(
        Math.cos(a) * (R + 1.6),
        0,
        2.4,
        2.4,
        H + Math.sin(a) * (R + 1.6) - 1.5,
        H + Math.sin(a) * (R + 1.6) + 1.1,
        true,
        true,
      );
    }
    b.use(MAT.NEON, 45, s, 130);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 2 * Math.PI,
        e = ((i + 1) / n) * 2 * Math.PI;
      b.beam(
        [Math.cos(a) * (R - 0.7), H + Math.sin(a) * (R - 0.7), 0],
        [Math.cos(e) * (R - 0.7), H + Math.sin(e) * (R - 0.7), 0],
        0.2,
      );
    }
    q.solid(0, 0, R, 3, 2, H + R);
    q.light(0, H + R + 2, 0, 'beacon', 300);
  } else if (kind === 'lighthouse') {
    // whitewashed brick tower on a point, black lantern room, the keeper's house at its foot
    const H = 34,
      n = far ? 10 : near ? 28 : 16,
      shaft = (y: number) => 4.4 - (1.7 * y) / H;
    b.use(MAT.CONCRETE, 1, s);
    b.cyl(0, 0, 5.6, 5.4, -0.6, 0.9, n);
    b.use(MAT.CONCRETE, 0, s);
    b.cyl(0, 0, shaft(0.9), shaft(H - 1.4), 0.9, H - 1.4, n, false);
    b.use(MAT.GLOSS, 30, s);
    b.cyl(0, 0, shaft(H - 1.4), 3.9, H - 1.4, H, n, false);
    b.cyl(0, 0, 3.95, 3.95, H, H + 0.22, n);
    b.cyl(0, 0, 1.95, 1.95, H + 0.2, H + 1.2, n, false);
    b.use(MAT.GLASS, 23, s, 200);
    b.cyl(0, 0, 1.85, 1.85, H + 1.2, H + 3.3, far ? 8 : 12, false);
    b.use(MAT.GLOSS, 30, s);
    b.cyl(0, 0, 2.35, 0.3, H + 3.3, H + 4.9, n);
    b.cyl(0, 0, 0.32, 0.05, H + 4.8, H + 6.6, 6);
    if (near) {
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * 2 * Math.PI,
          e = ((i + 1) / 24) * 2 * Math.PI,
          A = [Math.cos(a) * 3.8, Math.sin(a) * 3.8],
          E = [Math.cos(e) * 3.8, Math.sin(e) * 3.8];
        b.beam([A[0], H + 0.2, A[1]], [A[0], H + 1.3, A[1]], 0.05);
        for (const y of [0.75, 1.3]) b.beam([A[0], H + y, A[1]], [E[0], H + y, E[1]], 0.05);
        if (i % 2 === 0) b.beam([A[0] * 0.49, H + 1.2, A[1] * 0.49], [A[0] * 0.49, H + 3.3, A[1] * 0.49], 0.07);
      }
      // stair windows climbing around the shaft, and the door
      for (let i = 0; i < 5; i++) {
        const a = 0.5 + i * 1.9,
          y = 6 + i * 5.2,
          R = shaft(y) + 0.02,
          t = [-Math.sin(a) * 0.42, Math.cos(a) * 0.42],
          c = [Math.cos(a) * R, Math.sin(a) * R];
        b.use(MAT.GLASS, 22, s, 60);
        b.quad(
          [c[0] + t[0], y, c[1] + t[1]],
          [c[0] - t[0], y, c[1] - t[1]],
          [c[0] - t[0], y + 1.5, c[1] - t[1]],
          [c[0] + t[0], y + 1.5, c[1] + t[1]],
        );
      }
      b.use(MAT.WOOD, 36, s);
      b.box(4.3, 0, 0.5, 1.5, 0.9, 3.3);
    }
    // the house, a store and a fence of white pickets
    b.use(MAT.HOUSE, 0, 40);
    b.walls(17, 5, 13, 8.4, -0.5, 3.5);
    b.walls(16, -9, 5.5, 4.6, -0.5, 2.7);
    b.use(MAT.TILE, 13, 5);
    b.hip(17, 5, 13, 8.4, 3.5, 0.5, 0.7);
    b.hip(16, -9, 5.5, 4.6, 2.7, 0.5, 0.4);
    q.solid(0, 0, 4.4, 4.4, 0, H + 5);
    q.solid(17, 5, 6.5, 4.2, 0, 5.5);
    q.light(0, H + 2.2, 0, 'sweep', 900000);
  } else {
    // waterfront museum: stacked trays under a wide canopy
    plaza();
    b.use(MAT.GLASS, 22, s, 120);
    b.box(0, 0, 62, 44, 0.3, 7);
    b.use(MAT.CONCRETE, 3, s);
    b.box(-4, 2, 52, 36, 7, 14);
    b.use(MAT.WOOD, 36, s);
    b.box(0, 0, 96, 74, 16, 17.2, true, true);
    b.use(MAT.CONCRETE, 1, s);
    for (let i = 0; i < 6; i++) for (const k of [-1, 1]) b.box(-44 + i * 17.6, k * 34, 0.7, 0.7, 0.3, 16, false);
    q.solid(0, 0, 48, 37, 0, 17);
  }
}
