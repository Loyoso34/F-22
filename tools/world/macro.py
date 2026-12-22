"""Continental terrain: coastline, uplift, river erosion, desert plateau, canyon, lakes, rivers and climate.

usage: python macro.py <outdir>     writes macro.npz and preview images
"""
import os
import sys
import time
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import geo as G
import nb
from geo import smooth


def grid(n, cell, x0, z0):
    a = (np.arange(n) + .5) * cell
    return np.meshgrid(x0 + a, z0 + a)


def raster(poly, n, cell, x0, z0, ss=1):
    im = Image.new('L', (n * ss, n * ss), 0)
    ImageDraw.Draw(im).polygon([((x - x0) / cell * ss, (z - z0) / cell * ss) for x, z in poly], fill=255)
    return np.asarray(im) > 127


def coast_sdf(X, Z, n, cell, x0, z0, rough=1.0):
    """Signed distance to the mainland shore in km, positive on land, with natural irregularity."""
    pad = max(8, int(12 / cell)); m = raster(G.spline(G.MAINLAND, 14, True), n + 2 * pad, cell, x0 - pad * cell, z0 - pad * cell)
    d = (ndi.distance_transform_edt(m) - ndi.distance_transform_edt(~m)) * cell
    d = d[pad:-pad, pad:-pad]
    # keep the metropolitan shore smooth, let the wild coasts crinkle
    calm = np.exp(-(((X - 2) / 15) ** 2 + ((Z + 1) / 19) ** 2) ** 2)
    pen = np.exp(-(nb.dist_polyline(X, Z, G.MAINLAND[23:37].astype(float))[0] / 7) ** 2)
    amp = 1 - .93 * np.maximum(calm, pen * .72)
    d = d + rough * amp * (nb.fbm(X, Z, 7, 1 / 17.0, .52, 11) * 2.6 + np.minimum(0, nb.fbm(X, Z, 5, 1 / 5.2, .5, 77)) * 1.0)
    d += (1 - amp) * nb.fbm(X, Z, 5, 1 / 3.1, .5, 31) * .10
    for P, w0, w1 in G.INLETS:
        q, t = nb.dist_polyline(X, Z, G.spline(P, 10).astype(float))
        d = np.minimum(d, q - (w0 + (w1 - w0) * t) * (1 + .45 * nb.fbm(X, Z, 4, 1 / 3.6, .5, 5)))
    return d


def island_field(X, Z):
    """Height of the offshore islands above their surrounding shelf, and shelf shallowness 0..1."""
    H = np.full(X.shape, -1e4); shelf = np.zeros(X.shape)
    w1, w2 = nb.fbm(X, Z, 6, 1 / 2.6, .55, 201), nb.fbm(X, Z, 6, 1 / 2.6, .55, 303)
    rid = nb.fbm(X, Z, 6, 1 / 1.9, .52, 404, True)
    for cx, cz, L, W, ang, pk, kind in G.ISLANDS:
        a = np.radians(ang); s = min(L, W)
        dx, dz = X - cx + w1 * s * .42, Z - cz + w2 * s * .42
        u, v = (dx * np.cos(a) + dz * np.sin(a)) / (L / 2), (-dx * np.sin(a) + dz * np.cos(a)) / (W / 2)
        r = np.sqrt(u * u + v * v); e = (1 - r) * W / 2                      # approximate distance inside, km
        if kind == 'volcanic':
            h = pk * smooth(0, 1.05, np.maximum(0, 1 - r)) ** 1.15 * (.72 + .5 * rid) + 3 * smooth(0, .12, e)
        elif kind == 'rock':
            h = pk * smooth(0, .75, np.maximum(0, 1 - r)) ** .8 * (.65 + .6 * rid) + 14 * smooth(0, .06, e)
        elif kind == 'lush':
            h = pk * smooth(.05, .95, np.maximum(0, 1 - r)) ** 1.2 * (.7 + .6 * rid) + 2.6 * smooth(0, .15, e)
        else:
            h = 1.6 * smooth(0, .06, e) + (pk - 1.6) * smooth(.05, .8, np.maximum(0, 1 - r)) * (.6 + .8 * np.clip(rid, 0, 1))
        h = np.where(e > 0, h, e * (9.0 if kind in ('cay', 'key', 'lush') else 26.0) - .02)
        H = np.maximum(H, h)
        reach = 3.2 if kind in ('cay', 'key') else 2.4 if kind == 'lush' else 1.5
        shelf = np.maximum(shelf, smooth(reach, 0, -e))
    return H, shelf


def erode(U, K, sea, w, cell, steps, dt, m, h, kd, talus, log):
    for i in range(steps):
        rec, order = nb.route(h, sea)
        A = nb.accumulate(rec, order, w)
        nb.spl_step(h, U, K, rec, order, A, dt, m, cell)
        h = nb.diffuse(h, sea, kd, talus, cell, 2)
        if i % 10 == 0:
            log('  step %d  max %.0f' % (i, h.max()))
    return h


def canyon_profile(d, w):
    """Fraction of full depth at distance d (km) from the river; stepped like layered sandstone."""
    x = d / w
    p = 1 - (.30 * smooth(.16, .24, x) + .10 * smooth(.24, .42, x) + .24 * smooth(.42, .48, x) + .10 * smooth(.48, .74, x) + .18 * smooth(.74, .80, x) + .08 * smooth(.80, 1.18, x))
    return np.clip(p, 0, 1)


def desert_relief(X, Z):
    """Mesas, buttes and washes on the arid plateau, metres relative to the plateau level."""
    a = nb.fbm(X, Z, 5, 1 / 11.0, .5, 900); b = nb.fbm(X, Z, 6, 1 / 4.2, .52, 950); c = nb.fbm(X, Z, 6, 1 / 7.0, .5, 975, True)
    n = a * .75 + b * .42
    m = 150 * smooth(.20, .235, n) + 80 * smooth(.30, .325, n) + 70 * smooth(.40, .42, n) + 34 * smooth(.12, .20, n)
    wash = -46 * smooth(.62, .93, c)
    return m + wash + nb.fbm(X, Z, 4, 1 / 26.0, .5, 990) * 120


def canyon_warp(X, Z):
    """Irregular meanders: displacement (km) applied before measuring distance to the drawn course."""
    return (nb.fbm(X, Z, 4, 1 / 3.4, .5, 1190) * .62, nb.fbm(X, Z, 4, 1 / 3.4, .5, 1191) * .62)


def canyon_axis(P):
    """Course on the ground of a drawn polyline, i.e. the inverse of the warp."""
    Q = P.copy()
    for _ in range(12):
        wx, wz = canyon_warp(Q[:, :1].copy(), Q[:, 1:].copy()); Q = P - np.concatenate([wx, wz], 1)
    return Q


def canyon_floor(t):
    return 612 * (1 - t) ** 1.15 + 3


def canyon_depth(X, Z, plateau):
    """Lower a surface along Redstone Canyon and its side canyons. Returns new height and river distance."""
    wx, wz = canyon_warp(X, Z); X, Z = X + wx, Z + wz
    rough = nb.fbm(X, Z, 6, 1 / 1.25, .56, 1201); alcove = np.maximum(0, nb.fbm(X, Z, 5, 1 / .85, .52, 1205, True) - .52)
    P = G.spline(G.CANYON, 16).astype(float)
    d, t = nb.dist_polyline(X, Z, P); far = smooth(.05, .42, d)
    d2 = np.maximum(0, d + (rough * .26 - alcove * .85) * far)
    floor = canyon_floor(t)
    w = .66 + .30 * smooth(.35, 1, t) + .22 * nb.fbm(X, Z, 3, 1 / 5.0, .5, 1210)
    # isolated fins and temples left standing inside the wider reaches
    temple = smooth(.30, .42, nb.fbm(X, Z, 5, 1 / 1.0, .5, 1230)) * smooth(.24, .34, d) * smooth(.95, .7, d / np.maximum(w, .3)) * .55
    c = canyon_profile(d2, np.maximum(w, .34)) * (1 - temple)
    h = np.minimum(plateau, plateau - (plateau - floor) * c)
    for S in G.CANYON_SIDE:
        Q = G.spline(S, 16).astype(float); q, u = nb.dist_polyline(X, Z, Q)
        _, tj = nb.dist_polyline(Q[-1:, :1].copy(), Q[-1:, 1:].copy(), P); fl = canyon_floor(tj[0, 0])
        q2 = np.maximum(0, q + (rough * .15 - alcove * .5) * smooth(.03, .25, q))
        f2 = fl + (plateau - fl) * (1 - u) ** 1.5 * .92
        h = np.minimum(h, plateau - np.maximum(0, plateau - f2) * canyon_profile(q2, (.17 + .32 * u)))
    return h, d


def desert_mask(X, Z):
    C, R = G.DESERT_C, 0
    d = np.min([np.hypot((X - cx) * .92, Z - cz) for cx, cz in C[0]], 0) + nb.fbm(X, Z, 5, 1 / 24.0, .5, 640) * 11
    return smooth(C[1] * .92, C[1] * .58, d)


def main(out):
    os.makedirs(out, exist_ok=True); T0 = time.time()
    log = lambda *a: print('%5.1fs' % (time.time() - T0), *a, flush=True)
    n, cell = G.MACRO_N, G.MACRO_CELL
    X, Z = grid(n, cell, G.MACRO_X0, G.MACRO_Z0)
    sd = coast_sdf(X, Z, n, cell, G.MACRO_X0, G.MACRO_Z0); log('coast')
    # --- uplift from ridge axes
    U = np.zeros(X.shape); nz = nb.fbm(X, Z, 5, 1 / 30.0, .5, 50)
    for P, u, w in G.RANGES:
        d, t = nb.dist_polyline(X, Z, G.spline(P, 10).astype(float))
        U = np.maximum(U, u * np.exp(-(d / w) ** 2) * (1 + .5 * nz) * (.45 + .55 * smooth(0, .12, t) * smooth(1.02, .86, t)))
    hills = smooth(6, 30, sd) * smooth(-24, -58, X) * (.05 + .05 * nz)
    cliffs = smooth(-34, -70, Z) * smooth(0, 6, sd) * smooth(26, 4, sd) * .045 * (1 + nz)
    flat = np.exp(-(((X + 6) / 26) ** 2 + ((Z - 2) / 30) ** 2) ** 2)          # the metropolitan plain
    wet = np.exp(-(((X + 38) / 27) ** 2 + ((Z - 46) / 23) ** 2) ** 2)
    U = np.clip(U + hills + cliffs, 0, 2) * (1 - .985 * flat) * (1 - .97 * wet) + .0035
    K = np.exp(nb.fbm(X, Z, 4, 1 / 9.0, .5, 70) * .9)
    rain = .35 + 1.0 * smooth(-150, -60, X)
    sea = sd <= 0
    # --- erosion on a coarse grid, then refinement
    z2 = lambda a: a.reshape(n // 2, 2, n // 2, 2).mean((1, 3))
    s2 = z2(sea.astype(float)) > .5; s2[0] = s2[-1] = s2[:, 0] = s2[:, -1] = True
    h = (np.maximum(0, z2(sd)) * 4 + nb.fbm(z2(X), z2(Z), 6, 1 / 14.0, .55, 90) * 18 + 20) * ~s2
    h = erode(z2(U) * 62, z2(K) * .13, s2, z2(rain) * .16, .4, 72, 1.0, .485, h.copy(), .035, 2600., log)
    log('coarse erosion max %.0f' % h.max())
    H = ndi.zoom(h, 2, order=1); sea[0] = sea[-1] = sea[:, 0] = sea[:, -1] = True
    H = np.where(sea, 0, np.maximum(H, .1) * (1 + .10 * nb.fbm(X, Z, 5, 1 / 2.4, .6, 95)))
    H = erode(U * 62, K * .13, sea, rain * .04, .2, 15, 1.0, .485, H.copy(), .045, 2600., log)
    k = 3900 / np.percentile(H, 99.995); H = H * k; log('fine erosion scale %.2f' % k)
    # --- arid basin
    dm = desert_mask(X, Z) * smooth(0, 9, sd)
    plate = G.PLATEAU_H * smooth(-1, 30, sd) ** .8 * (.93 + .1 * nz) + 25
    des = plate + desert_relief(X, Z)
    x0, z0, a, b, ang, lvl = G.DRY_LAKE; q = np.radians(ang); dx, dz = X - x0, Z - z0
    lr = np.hypot((dx * np.cos(q) + dz * np.sin(q)) / a, (-dx * np.sin(q) + dz * np.cos(q)) / b) + nb.fbm(X, Z, 4, 1 / 5.0, .5, 1300) * .12
    des = np.where(True, lvl + (des - lvl) * smooth(1.0, 2.1, lr), des)
    H = H * (1 - dm) + np.maximum(des, H * .55) * dm
    H = np.where(lr < 1.0, H * (1 - dm) + lvl * dm, H)
    H, cd = canyon_depth(X, Z, np.maximum(H, 0)); log('desert')
    # --- low ground: coastal plain, wetlands
    plain = 1.3 + 5.5 * smooth(0, 14, sd) + 9 * smooth(8, 30, sd) + nb.fbm(X, Z, 5, 1 / 6.0, .5, 120) * 1.6 * smooth(.2, 3, sd)
    low = smooth(70, 8, H); H = H * (1 - low) + np.maximum(H * .25, 0) * low + plain * low
    fl = np.clip(flat * 1.6, 0, 1); H = H * (1 - fl) + (plain * .8 + H * .05) * fl
    wl = .28 + .30 * nb.fbm(X, Z, 6, 1 / 1.7, .62, 140) + 1.2 * np.maximum(0, nb.fbm(X, Z, 5, 1 / 4.0, .5, 150) - .25) * 3
    wt = np.clip(wet * 1.5, 0, 1) * smooth(26, 6, H); H = H * (1 - wt) + wl * wt
    H = np.where(sd > 0, np.maximum(H, .15) * smooth(0, .35, sd) + .35 * smooth(0, .12, sd), H)
    # sea cliffs on exposed northern and western shores
    wild = np.clip(smooth(-34, -62, Z) + smooth(-190, -215, X), 0, 1)
    H += np.where(sd > 0, wild * smooth(.02, .30, sd) * smooth(.15, .5, nb.fbm(X, Z, 4, 1 / 7.0, .5, 160) + .35) * 62 * smooth(500, 0, H), 0)
    # --- bathymetry: shelf, slope, abyss
    off = np.maximum(0, -sd); isl, shelf = island_field(X, Z)
    trop = smooth(-40, 5, Z) * smooth(-140, -90, X)                              # warm shallow south-east
    sh = off * (3.1 * (1 - trop) + 1.35 * trop)
    br = 15 * (1 - trop) + 26 * trop
    dep = np.where(sh < 6, sh, 6 + (sh - 6) * 3.2); dep = np.where(off > br, dep + (off - br) * 60 + smooth(br, br + 20, off) * 900, dep)
    dep = np.minimum(dep, 1500 + 160 * nz) * (1 + .28 * nb.fbm(X, Z, 5, 1 / 8.0, .55, 170))
    # sand banks and channels on the warm shelf
    bank = smooth(.10, .5, nb.fbm(X * .8 + Z * .5, Z, 5, 1 / 5.5, .5, 180)) * trop * smooth(34, 14, off) * smooth(.6, 3, off)
    dep = dep * (1 - .86 * bank) + 1.1 * bank
    dep = dep * (1 - shelf) + np.minimum(dep, 1.6 + 7 * (1 - shelf)) * shelf
    B = np.where(sd > 0, H, -np.maximum(dep, .05))
    B = np.where(isl > -40, np.maximum(B, np.where(isl > 0, isl, np.maximum(isl, B))), B)
    log('bathymetry')
    # --- drainage of the finished surface: rivers become vector features
    land = B > 0; se = ~land; se[0] = se[-1] = se[:, 0] = se[:, -1] = True
    rec, order = nb.route(np.where(land, B, 0.), se); A = nb.accumulate(rec, order, rain * cell * cell)
    # --- climate
    moist = np.clip(.30 + .62 * smooth(-128, -70, X) + .12 * nz - .5 * dm + .10 * smooth(-60, -120, Z), 0, 1)
    moist = np.clip(moist - .22 * np.exp(-((X + 134) / 16) ** 2), 0, 1)
    gz, gx = np.gradient(ndi.gaussian_filter(B, 1.0), cell * 1000); steep = np.hypot(gx, gz)
    lap = ndi.gaussian_filter(B, 6) - ndi.gaussian_filter(B, 1.2)                    # hollows collect soil and water
    f1, f2 = nb.fbm(X, Z, 6, 1 / 9.0, .58, 210), nb.fbm(X, Z, 5, 1 / 1.6, .55, 212)
    wood = 1.35 * moist - .42 + .55 * smooth(.02, .16, steep) + .5 * np.clip(lap / 60, -.6, .8) + .55 * f1 + .22 * f2
    tree = smooth(.15, .85, wood) * smooth(2650, 2050, B + 300 * nz) * smooth(1.25, .85, steep)
    tree *= 1 - .75 * np.clip(wet * 1.4, 0, 1) * smooth(-.05, .2, nb.fbm(X, Z, 5, 1 / 2.2, .55, 215))
    tree *= 1 - .55 * np.clip(flat * 1.4, 0, 1)
    red = np.clip(dm * smooth(1.35, 1.8, lr), 0, 1)
    murk = np.clip(1 - trop * 1.05 + .75 * np.clip(wet * 1.4, 0, 1) * smooth(8, 0, off), 0, 1)
    np.savez(os.path.join(out, 'macro.npz'), h=B.astype('f4'), sd=sd.astype('f4'), moist=moist.astype('f4'), tree=tree.astype('f4'), red=red.astype('f4'), murk=murk.astype('f4'), wet=np.clip(wet * 1.4, 0, 1).astype('f4'),
             flat=np.clip(flat * 1.4, 0, 1).astype('f4'), rec=rec.astype('i4'), A=A.astype('f4'), order=order.astype('i4'), lake=(lr < 1).astype('u1'))
    log('range %.0f .. %.0f, land %.0f%%' % (B.min(), B.max(), land.mean() * 100))
    shade(B, moist, tree, red, cell * 1000).resize((1365, 1365), Image.LANCZOS).save(os.path.join(out, 'macro.png'))
    log('done')


def shade(H, moist, tree, red, cell):
    gz, gx = np.gradient(H, cell); L = np.array([-.55, .62, -.56]); L /= np.linalg.norm(L); k = 1.6
    s = np.clip((-gx * k * L[0] + L[1] - gz * k * L[2]) / np.sqrt(1 + k * k * (gx * gx + gz * gz)), 0, 1)
    c = np.empty(H.shape + (3,)); lerp = lambda a, b, t: a + (b - a) * t[..., None]
    A = lambda *v: np.array(v, float)
    c[:] = A(.60, .52, .36); c = lerp(c, A(.42, .47, .24), smooth(.25, .6, moist)); c = lerp(c, A(.66, .36, .20), red * .85); c = lerp(c, A(.13, .24, .11), np.clip(tree, 0, 1))
    slope = np.hypot(gx, gz); c = lerp(c, A(.42, .39, .35), smooth(.55, 1.1, slope) * (1 - red)); c = lerp(c, A(.93, .95, .98), smooth(2650, 3050, H) * smooth(1.6, .8, slope))
    c = c * (.25 + 1.0 * s)[..., None]
    w = H < 0; d = np.clip(-H, 0, 2000); q = np.stack([.42 * np.exp(-d / 3), .10 + .62 * np.exp(-d / 9), .24 + .50 * np.exp(-d / 28)], -1); c[w] = q[w]
    return Image.fromarray((np.clip(c, 0, 1) ** .85 * 255).astype('u1'))


if __name__ == '__main__':
    main(sys.argv[1])
