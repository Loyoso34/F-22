"""Redstone Canyon at 20 m: the same relief functions as the continental raster, evaluated finely, plus slope debris.

usage: python canyon.py <outdir>
"""
import os
import sys
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import geo as G
import nb
from geo import smooth
from macro import canyon_depth, desert_relief, grid


def main(out):
    n, cell, x0, z0 = G.CANYON_N, G.CANYON_CELL, G.CANYON_X0, G.CANYON_Z0
    X, Z = grid(n, cell, x0, z0); M = np.load(os.path.join(out, 'macro.npz'))
    ci, cj = (X[0] - G.MACRO_X0) / G.MACRO_CELL - .5, (Z[:, 0] - G.MACRO_Z0) / G.MACRO_CELL - .5; g = np.meshgrid(cj, ci, indexing='ij')
    base = ndi.map_coordinates(M['h'], g, order=3, mode='nearest')
    red = ndi.map_coordinates(M['red'], g, order=1, mode='nearest')
    # rebuild the plateau without the coarse mesas and canyon, then add the fine versions
    nz = nb.fbm(X, Z, 5, 1 / 30.0, .5, 50); sd = ndi.map_coordinates(M['sd'], g, order=1, mode='nearest')
    plate = G.PLATEAU_H * smooth(-1, 30, sd) ** .8 * (.93 + .1 * nz) + 25
    warp = nb.fbm(X, Z, 5, 1 / .45, .55, 1400) * .035, nb.fbm(X, Z, 5, 1 / .45, .55, 1401) * .035
    des = plate + desert_relief(X + warp[0], Z + warp[1])
    edge = smooth(0, 2.2, np.minimum.reduce([X - x0, x0 + n * cell - X, Z - z0, z0 + n * cell - Z])) * smooth(.5, .95, red)
    top = base * (1 - edge) + np.maximum(des, 0) * edge
    top += nb.fbm(X, Z, 5, 1 / .5, .5, 1410) * 5
    h, d = canyon_depth(X + warp[0], Z + warp[1], top)
    h = h * edge + np.minimum(h, base) * (1 - edge)
    # rock ledges on steep ground: thin horizontal beds in the cliffs
    gz, gx = np.gradient(h, cell * 1000); st = smooth(.35, .9, np.hypot(gx, gz))
    bed = 17.0; f = (h + 6 * nb.fbm(X, Z, 3, 1 / 2.0, .5, 1420)) / bed; fr = f - np.floor(f)
    h = h + st * bed * (smooth(.25, .75, fr) - fr) * .8
    h = nb.diffuse(h, np.zeros(h.shape, bool), .04, 2.6, cell * 1000, 2)
    np.savez(os.path.join(out, 'canyon.npz'), h=h.astype('f4'))
    from macro import shade
    o = np.ones_like(h); shade(h, o * .1, o * 0, o, cell * 1000).resize((1365, 1365), Image.LANCZOS).save(os.path.join(out, 'canyon.png'))
    print('canyon %.0f .. %.0f' % (h.min(), h.max()))


if __name__ == '__main__':
    main(sys.argv[1])
