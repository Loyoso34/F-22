"""Natural terrain of the metropolitan region at 25 m: bay, barrier island, cape, keys, sandbars and reef.

Artificial land (port, residential islands, canals, airfields) is vector data, see layout.py.
usage: python metro.py <outdir>     needs macro.npz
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
from macro import coast_sdf, grid, raster

BARRIER = np.array([(8.75, -7.7), (8.66, -6), (8.46, -4), (8.24, -2), (7.98, 0), (7.72, 2), (7.47, 3.8), (7.22, 4.95), (6.62, 5.02), (6.36, 4.2), (6.24, 3.2), (6.40, 2.2), (6.56, 1.2), (6.50, .2),
                    (6.70, -.8), (6.86, -1.8), (6.95, -2.8), (7.20, -3.8), (7.30, -4.8), (7.55, -5.8), (7.70, -6.9), (8.10, -7.85)])
SOLANO = np.array([(5.2, 7.2), (6.2, 7.55), (6.9, 8.8), (7.15, 10.4), (6.8, 12.2), (6.0, 13.5), (5.35, 13.1), (5.0, 11.6), (4.65, 10.0), (4.55, 8.4)])
SAWGRASS = np.array([(3.9, 15.0), (4.4, 16.4), (4.0, 18.6), (2.9, 21.2), (1.6, 23.0), (.9, 22.6), (1.5, 20.4), (2.6, 18.2), (3.1, 16.2), (3.3, 15.2)])
SPOIL = [(3.05, -6.55, .10), (3.25, -5.7, .07), (3.6, -4.9, .11), (3.35, -4.1, .08), (3.8, -3.35, .09), (4.55, 6.3, .10), (2.6, 8.2, .12), (2.2, 10.6, .15), (1.4, 13.4, .13), (3.4, 12.6, .10)]
CHANNEL = np.array([(18.0, 5.9), (11.0, 5.75), (7.8, 5.5), (6.9, 5.45), (5.8, 5.1), (4.9, 3.5), (3.6, 2.95), (1.9, 2.75)])
CHANNEL_N = np.array([(17.0, -8.6), (11.0, -9.1), (8.4, -9.4), (6.9, -8.9), (5.4, -6.4), (4.6, -3.0), (4.5, 1.4), (4.9, 3.5)])


def poly_sdf(P, X, Z, n, cell, x0, z0):
    m = raster(G.spline(P, 16, True), n, cell, x0, z0)
    return (ndi.distance_transform_edt(m) - ndi.distance_transform_edt(~m)) * cell


def main(out):
    n, cell, x0, z0 = G.METRO_N, G.METRO_CELL, G.METRO_X0, G.METRO_Z0
    X, Z = grid(n, cell, x0, z0)
    M = np.load(os.path.join(out, 'macro.npz'))
    ci, cj = (X[0] - G.MACRO_X0) / G.MACRO_CELL - .5, (Z[:, 0] - G.MACRO_Z0) / G.MACRO_CELL - .5
    base = ndi.map_coordinates(M['h'], np.meshgrid(cj, ci, indexing='ij'), order=3, mode='nearest')
    sm = coast_sdf(X, Z, n, cell, x0, z0)
    w1 = nb.fbm(X, Z, 5, 1 / .9, .5, 611)
    sb = poly_sdf(BARRIER, X, Z, n, cell, x0, z0); east = smooth(-.25, .35, X - (7.75 - .09 * Z))
    sb = sb + w1 * (.06 * (1 - east) + .008)
    ss = poly_sdf(SOLANO, X, Z, n, cell, x0, z0) + w1 * .05
    sg = poly_sdf(SAWGRASS, X, Z, n, cell, x0, z0) + w1 * .13
    sp = np.max([r - np.hypot(X - a, Z - b) for a, b, r in SPOIL], 0) + w1 * .03
    sd = np.max([sm, sb, ss, sg, sp], 0)
    off = np.maximum(0, -sd)
    # open water depth: the bay is shallow, the ocean deepens past a reef line
    sea = smooth(0, 1.4, X - np.interp(Z, [-28, -20, -12, -8, 0, 5, 13, 24], [13.5, 15.5, 16.5, 9.2, 8.0, 7.2, 6.8, 4.5]))
    bars = 1.1 * np.exp(-((off - .075) / .028) ** 2) + .9 * np.exp(-((off - .19) / .045) ** 2)
    ocean = 7.5 * (1 - np.exp(-off / .42)) + 2.1 * off - bars * smooth(0, .4, X - 6.5)
    reef = np.exp(-((off - 5.6 - .6 * w1) / .55) ** 2) * smooth(.0, .3, nb.fbm(X, Z, 5, 1 / 1.6, .55, 620) + .12)
    ocean = ocean - reef * np.maximum(0, ocean - 3.2) * .8 + np.maximum(0, off - 6.6) ** 1.35 * 5.0
    bay = .5 + 2.5 * smooth(0, .5, off) + 1.1 * nb.fbm(X, Z, 5, 1 / 2.3, .5, 630) - 1.5 * smooth(.28, .55, nb.fbm(X, Z, 5, 1 / 1.4, .5, 640)) * smooth(.1, .4, off)
    delta = np.exp(-(((X - 9.8) / 1.5) ** 2 + ((Z + 9.3) / 1.6) ** 2))                       # tidal inlet: fan of shifting sand
    dep = np.maximum(bay, .35) * (1 - sea) + np.maximum(ocean, .3) * sea
    dep = dep * (1 - .72 * delta) + delta * (1.5 + 2.3 * nb.fbm(X, Z, 5, 1 / .7, .55, 650))
    for P, w, d0 in ((CHANNEL, .15, 14.5), (CHANNEL_N, .09, 5.5)):
        q, _ = nb.dist_polyline(X, Z, G.spline(P, 10).astype(float)); k = smooth(w * 1.9, w * .9, q)
        dep = np.maximum(dep, d0 * k)
    dep = np.maximum(dep, .04)
    # land
    beach = 1.9 * smooth(0, .075, sd) + .7 * np.exp(-((sd - .085) / .02) ** 2) * smooth(-.1, .3, X - 6)
    inland = 1.7 * smooth(.05, 1.6, sm) + 4.2 * smooth(1.5, 14, sm) + 5 * smooth(9, 26, sm)
    micro = nb.fbm(X, Z, 6, 1 / 1.1, .5, 660) * .35 * smooth(.1, 1.0, sd)
    h = np.where(sd > 0, beach + inland + micro, -dep)
    # blend to the continental raster near the border, and where the plain ends
    b = np.minimum.reduce([X - x0, x0 + n * cell - X, Z - z0, z0 + n * cell - Z])
    near = smooth(-25.2, -19.0, X) * smooth(.4, 3.2, b)
    near = near * (1 - smooth(6, 14, X - 11) * 0)
    H = base * (1 - near) + h * near
    np.savez(os.path.join(out, 'metro.npz'), h=H.astype('f4'), sd=sd.astype('f4'))
    shade(H, cell * 1000).save(os.path.join(out, 'metro.png'))
    print('metro %.1f .. %.1f' % (H.min(), H.max()))


def shade(H, cell):
    gz, gx = np.gradient(H, cell); s = np.clip(.62 - gx * 6 * .55 - gz * 6 * .55, .2, 1.3)
    c = np.zeros(H.shape + (3,)); c[:] = (.42, .47, .27); t = smooth(2.4, 1.2, H)[..., None]; c = c * (1 - t) + np.array((.80, .73, .56)) * t; c *= (.35 + s)[..., None]
    w = H < 0; d = np.maximum(0, -H); q = np.stack([.62 * np.exp(-d / 1.6) + .02, .10 + .68 * np.exp(-d / 7), .22 + .56 * np.exp(-d / 20)], -1); c[w] = q[w]
    return Image.fromarray((np.clip(c, 0, 1) ** .9 * 255).astype('u1')).resize((1365, 1365), Image.LANCZOS)


if __name__ == '__main__':
    main(sys.argv[1])
