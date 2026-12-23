"""Exterior skin: metric UV charts, panel-line distance field, paint masks, markings.

Charts are developed in metres so line widths and stencils are true to scale. The panel layout is an
original simplification laid out from feature positions measured on public three-view drawings."""
import os
import numpy as np
from geom import *
import airframe as A
from airframe import U_section, L_fore_section, L_body_section, FIN_ROOT, FIN_E
import parts_body as PB
from parts_body import *

SIZE = 4096
DENS = 245.0            # texels per metre on the 4096 px sheet
SPREAD = 0.024          # metres represented by the full range of the distance channel

# chart: (px, py, a_origin, b_origin, sign)   sign -1: rotated by 180 degrees
CHART = {
    'UPF': (8, 8, -0.02, -0.03, 1), CH_FO: (2226, 8, 13.02, -0.12, 1), CH_FI: (4026, 848, 13.02, -0.12, -1),
    'UPR': (8, 671, 8.50, -0.03, 1), CH_LF: (2480, 860, -0.02, -0.03, 1),
    CH_LM: (8, 1336, 4.62, -0.03, 1), CH_SU: (2790, 1336, 15.80, 1.92, 1), CH_NU: (3566, 1336, 15.50, .12, 1), CH_NL: (3566, 1614, 15.50, .12, 1),
    CH_WU: (8, 2066, 8.42, 2.12, 1), CH_WL: (3270, 3224, 8.42, 2.12, -1), CH_SL: (3262, 2066, 15.80, 1.92, 1), CH_BL: (3262, 2712, 15.50, 1.12, 1),
    CH_CF: (8, 3236, 2.42, -0.02, 1),
}
BLANK = (3700, 3150)     # texel with no lines and mid tone
DEC_Y = 3340             # markings strip
SPLIT_S = 8.75

_arc = {}


def _table(kind, s):
    k = (kind, round(float(s), 3))
    if k not in _arc:
        s = k[1]
        if kind == 'U':
            c = U_section(min(s, 18.1), 260)
        elif kind == 'F':
            c = L_fore_section(s, 24, 24)
        else:
            c = L_body_section(min(max(s, 6.26), 16.3), 24, 24)
        d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(c, axis=0), axis=1))]
        _arc[k] = (c, d)
    return _arc[k]


def arc_of(kind, s, y, z=None):
    """Surface arc length: upper body from the centreline, lower body from the outer edge."""
    c, d = _table(kind, s)
    if kind == 'U':
        return float(np.interp(abs(y), c[:, 0], d))
    q = np.array([abs(y), z])
    a, b = c[:-1], c[1:]
    ab = b - a
    t = np.clip(((q - a) * ab).sum(1) / np.maximum((ab * ab).sum(1), 1e-12), 0, 1)
    p = a + ab * t[:, None]
    i = int(np.argmin(((p - q) ** 2).sum(1)))
    return float(d[i] + t[i] * (d[i + 1] - d[i]))


def arc_at_z(kind, s, z):
    """Arc length on the lower skin where the side view height is z (outermost crossing)."""
    c, d = _table(kind, s)
    zz = c[:, 1]
    for i in range(len(zz) - 1):
        if (zz[i] - z) * (zz[i + 1] - z) <= 0 and abs(zz[i] - zz[i + 1]) > 1e-9:
            return float(d[i] + (z - zz[i]) / (zz[i + 1] - zz[i]) * (d[i + 1] - d[i]))
    return float(d[0]) if abs(zz[0] - z) < abs(zz[-1] - z) else float(d[-1])


def ab(chart, p):
    """Chart coordinates (metres) of a station-frame point."""
    s, y, z = p
    if chart == CH_UP:
        return s, arc_of('U', s, y)
    if chart == CH_LF:
        return s, arc_of('F', s, y, z)
    if chart == CH_LM:
        return s, arc_of('B', s, y, z)
    if chart in (CH_FO, CH_FI):
        return s, float((np.array([y, z]) - FIN_ROOT[1:]) @ FIN_E[1:])
    if chart == CH_CF:
        ys = float(A._sill_y(min(max(s, 2.47), 5.75))); zs = float(A.U_body(s, ys))
        return s, float(np.hypot(max(ys - abs(y), 0), max(z - zs, 0)))
    return s, abs(y)


def px(chart, a, b, front=None):
    if chart == CH_UP:
        chart = 'UPF' if (a < SPLIT_S if front is None else front) else 'UPR'
    x0, y0, a0, b0, sg = CHART[chart]
    return x0 + sg * (np.asarray(a, float) - a0) * DENS, y0 + sg * (np.asarray(b, float) - b0) * DENS


# ------------------------------------------------------------------ panel line layout
def zz(s0, y0, y1, pitch=.27, amp=.042, phase=0):
    """Saw-tooth transverse seam between y0 and y1 at station s0."""
    n = max(2, int(round(abs(y1 - y0) / (pitch / 2))))
    y = np.linspace(y0, y1, n + 1)
    return [(s0 + (amp if (i + phase) % 2 else -amp), v) for i, v in enumerate(y)]


def close(p):
    return list(p) + [p[0]]


SEAM, GAP, HINGE = 0, 1, 2     # thin seams between fixed panels, gaps beside removable parts, hinge gaps of the control surfaces

TOP = [
    (GAP, [(1.20, .52), (1.40, .355), (1.23, .155), (1.39, 0)]),
    (SEAM, [(1.31, .45), (2.40, .61), (4.10, .745), (4.97, .765), (7.33, .78)]),
    (SEAM, [(1.40, .355), (2.68, .365), (3.40, .600), (4.0, .665), (4.5, .665), (5.35, .575), (5.80, .47), (6.58, .46)]),
    (SEAM, [(2.40, .61), (2.68, .365)]), (SEAM, [(4.20, .745), (4.42, .665)]),
    (SEAM, [(5.35, .575), (5.84, .07)]), (SEAM, [(5.72, .49), (6.10, .10), (6.58, .10)]),
    (SEAM, [(4.84, 1.01), (5.72, 1.01), (5.95, .775)]), (SEAM, [(5.47, 1.01), (5.70, .77)]),
    (SEAM, [(4.97, .765), (5.93, 1.90)]), (SEAM, [(5.00, 1.01), (5.52, 1.61), (5.37, 1.61)]), (SEAM, [(5.39, 1.46), (5.78, 1.46)]),
    (GAP, close([(5.78, 1.45), (5.90, 1.585), (6.30, 1.60), (6.62, 1.30), (6.45, 1.05), (6.16, 1.05)])),
    (GAP, [(6.45, 1.855), (8.3, 1.865), (12.2, 1.90), (12.37, 1.77), (13.30, 1.77)]),
    (SEAM, [(6.65, 1.44), (7.7, 1.385), (10.3, 1.42)]), (SEAM, [(11.2, 1.46), (13.22, 1.45)]),
    (GAP, [(6.62, .285), (14.80, .285)]),
    (GAP, zz(6.62, 0, 1.35)), (GAP, zz(7.37, 0, 1.40)), (GAP, zz(9.28, 0, 1.42)), (GAP, zz(10.47, 0, 1.28)), (GAP, zz(11.83, 0, 1.45)),
    (SEAM, zz(6.60, 1.45, 1.85)), (SEAM, zz(7.90, 1.39, 1.86)), (SEAM, zz(11.29, 0, .285, .14, .035)),
    (GAP, close([(9.43, .002), (9.66, .22), (10.10, .22), (10.30, .002)])), (SEAM, [(10.22, .095), (10.47, .095)]),
    (GAP, close([(8.27, 1.60), (8.42, 1.71), (9.17, 1.72), (9.27, 1.61), (9.20, 1.475), (8.34, 1.475), (8.38, 1.54)])),
    (SEAM, [(10.55, 1.885), (10.25, 1.56), (10.55, 1.27), (11.05, 1.27), (11.60, 1.89)]),
    (SEAM, [(9.17, 1.78), (10.44, 1.78)]), (SEAM, [(9.32, .54), (9.62, .54)]), (SEAM, [(10.22, .54), (10.44, .54)]),
    (SEAM, [(12.15, 1.895), (12.15, 1.46)]), (SEAM, close([(12.48, 1.60), (12.55, 1.65), (12.72, 1.65), (12.78, 1.595), (12.72, 1.54), (12.55, 1.54)])),
    (GAP, [(15.07, .002), (14.80, .285), (15.09, .66), (14.80, .97), (15.08, 1.33)]), (GAP, [(15.18, .002), (14.91, .285), (15.20, .66), (14.91, .97), (15.19, 1.33)]),
    (SEAM, [(13.50, .285), (13.38, .12), (13.50, .002)]), (SEAM, close([(7.92, .002), (8.05, .13), (8.18, .002)])), (SEAM, close([(10.58, .002), (10.75, .17), (10.92, .002)])),
    (SEAM, [(8.32, 1.87), (8.98, 2.54)]), (SEAM, [(16.87, 1.43), (17.64, 1.43)]), (SEAM, [(17.32, 1.43), (17.86, 1.94)]),
]
SIDE_F = [
    (GAP, [(1.28, .085), (1.12, -.11), (1.23, -.21), (1.09, -.36)]),
    (SEAM, [(1.21, .0), (1.55, .04), (3.30, .04), (4.90, .125), (5.33, -.35)]),
    (SEAM, [(1.12, -.095), (1.95, -.06), (2.10, .04)]), (SEAM, [(1.95, -.06), (2.10, -.21), (1.95, -.31)]),
    (SEAM, [(1.23, -.21), (1.50, -.29), (3.00, -.48), (4.42, -.50)]), (SEAM, [(2.90, .04), (2.75, -.12), (2.87, -.23), (2.67, -.43)]),
    (SEAM, close([(3.30, -.30), (3.42, -.18), (3.75, -.17), (3.86, -.29), (3.75, -.40), (3.42, -.41)])),
]
SIDE_M = [
    (SEAM, [(6.12, .20), (6.60, -.68)]), (SEAM, [(6.62, .22), (6.47, -.03), (7.20, -.03)]),
    (GAP, [(7.02, .235), (7.25, -.10), (7.10, -.34), (7.25, -.55), (7.23, -.655)]),
    (GAP, [(7.22, -.03), (10.55, .04), (10.48, -.13), (10.57, -.27), (10.48, -.42), (10.55, -.545), (7.23, -.655)]), (GAP, [(7.10, -.34), (10.57, -.27)]),
    (SEAM, [(10.55, .20), (10.62, .06), (10.55, -.12), (10.64, -.27), (10.55, -.44), (10.60, -.60)]),
    (SEAM, close([(10.74, -.10), (11.03, -.13), (11.17, -.33), (11.03, -.52), (10.74, -.52), (10.79, -.42), (10.74, -.32), (10.79, -.20)])), (SEAM, [(10.74, -.32), (11.17, -.33)]),
    (SEAM, [(9.57, .26), (9.97, .02)]), (SEAM, [(12.70, -.36), (13.90, -.27), (15.25, -.17)]), (SEAM, [(13.20, -.50), (13.47, -.31)]), (SEAM, [(13.65, -.46), (13.92, -.27)]),
    (SEAM, close([(12.80, -.15), (12.90, -.03), (13.03, -.01), (13.13, -.13), (13.03, -.25), (12.90, -.27)])),
    (SEAM, [(15.10, -.34), (15.32, -.12), (15.52, -.08)]),
    (SEAM, close([(8.0, .13), (8.08, .20), (8.42, .21), (8.50, .14), (8.42, .08), (8.08, .07)])),
]
BELLY = [
    # main weapon bay: bi-fold doors with saw-tooth ends, centreline split
    (GAP, [(7.15, .002), (11.20, .002)]), (GAP, [(7.28, .34), (11.07, .34)]), (GAP, [(7.15, .69), (11.20, .69)]),
    (GAP, [(7.15, .002), (7.28, .17), (7.15, .34), (7.28, .51), (7.15, .69)]), (GAP, [(11.20, .002), (11.07, .17), (11.20, .34), (11.07, .51), (11.20, .69)]),
    # engine access doors
    (GAP, [(12.72, .09), (15.30, .09)]), (GAP, [(12.72, 1.02), (15.30, 1.02)]), (GAP, zz(12.72, .09, 1.02, .30, .05)), (SEAM, zz(14.05, .09, 1.02, .30, .05)), (GAP, zz(15.30, .09, 1.02, .30, .05)),
    (SEAM, [(12.72, .55), (14.05, .55)]), (SEAM, [(11.20, .30), (12.70, .30)]), (SEAM, [(6.45, .02), (7.12, .02)]), (SEAM, close([(6.55, .28), (6.65, .40), (6.90, .40), (7.0, .28), (6.90, .16), (6.65, .16)])),
    (SEAM, close([(11.55, .08), (11.65, .20), (11.95, .20), (12.05, .08), (11.95, .02), (11.65, .02)])),
]
WING_U = [
    (SEAM, [(9.12, 2.54), (12.53, 6.32), (12.53, 6.38), (13.55, 6.38), (14.16, 5.955)]),
    (SEAM, [(12.70, 6.32), (13.20, 5.94), (13.79, 5.94)]), (SEAM, [(13.20, 5.94), (14.30, 2.62), (14.42, 2.35)]), (SEAM, [(13.70, 5.93), (14.18, 4.51)]),
    (SEAM, [(14.17, 5.94), (15.27, 2.60), (15.38, 2.37)]), (SEAM, close([(13.25, 6.36), (13.07, 6.17), (13.38, 6.17), (13.55, 6.36)])),
    (SEAM, close([(9.50, 2.32), (9.82, 2.63), (10.15, 2.35)])), (SEAM, [(9.50, 2.32), (9.30, 2.50)]), (SEAM, [(10.15, 2.36), (11.57, 2.36), (11.72, 2.21)]),
    (SEAM, close([(13.63, 5.80), (13.72, 5.80), (13.93, 5.23), (13.81, 5.23)])), (SEAM, close([(14.00, 4.17), (14.10, 4.17), (14.26, 3.66), (14.16, 3.66)])), (SEAM, close([(14.21, 3.57), (14.28, 3.57), (14.48, 2.98), (14.40, 2.98)])),
    (SEAM, [(9.98, 3.12), (13.98, 3.55)]), (SEAM, [(11.60, 4.90), (13.55, 4.96)]),
    (SEAM, close([(10.9, 3.02), (11.0, 3.12), (11.25, 3.12), (11.35, 3.02), (11.25, 2.92), (11.0, 2.92)])), (SEAM, close([(12.3, 4.1), (12.4, 4.2), (12.65, 4.2), (12.75, 4.1), (12.65, 4.0), (12.4, 4.0)])),
]
WING_L = [
    (SEAM, [(9.12, 2.54), (12.53, 6.32), (12.53, 6.38), (13.55, 6.38), (14.16, 5.955)]),
    (SEAM, [(12.70, 6.32), (13.20, 5.94), (13.79, 5.94)]), (SEAM, [(13.20, 5.94), (14.30, 2.62), (14.42, 2.35)]), (SEAM, [(14.17, 5.94), (15.27, 2.60), (15.38, 2.37)]),
    # stores stations
    (SEAM, close([(11.35, 3.10), (11.45, 3.17), (12.75, 3.17), (12.85, 3.10), (12.75, 3.03), (11.45, 3.03)])), (SEAM, close([(12.05, 4.32), (12.13, 4.38), (13.15, 4.38), (13.23, 4.32), (13.15, 4.26), (12.13, 4.26)])),
    (SEAM, [(10.05, 2.75), (13.9, 2.80)]), (SEAM, [(11.05, 3.92), (13.62, 3.96)]), (SEAM, [(12.0, 5.10), (13.35, 5.13)]),
    (SEAM, close([(10.35, 2.50), (10.45, 2.60), (10.75, 2.60), (10.85, 2.50), (10.75, 2.40), (10.45, 2.40)])), (SEAM, close([(12.95, 5.52), (13.02, 5.60), (13.18, 5.60), (13.25, 5.52), (13.18, 5.44), (13.02, 5.44)])),
]
_h = lambda z: (z - .470) / np.cos(A.FIN_CANT)
FIN = [
    (SEAM, [(13.44, 0.0), (14.70, _h(3.15)), (15.66, _h(3.15)), (17.05, .06)]), (SEAM, [(14.31, _h(2.28)), (14.52, _h(2.28)), (14.89, _h(3.15))]),
    (SEAM, [(15.02, _h(3.15)), (16.25, _h(.63)), (17.24, _h(.65))]),
    (SEAM, close([(14.20, .52), (14.32, .66), (14.80, .66), (14.92, .52), (14.80, .38), (14.32, .38)])), (SEAM, [(13.95, 1.10), (15.90, 1.10)]), (SEAM, [(14.35, 2.02), (15.42, 2.02)]),
]


def _off(pts, d):
    """Parallel offset of a closed convex polygon toward its inside."""
    P = np.asarray(pts, float)
    c = P.mean(0)
    n = len(P)
    out = []
    for i in range(n):
        a, b, e = P[i - 1], P[i], P[(i + 1) % n]
        n1 = np.array([-(b - a)[1], (b - a)[0]]); n1 /= np.linalg.norm(n1); n1 = n1 if (c - b) @ n1 > 0 else -n1
        n2 = np.array([-(e - b)[1], (e - b)[0]]); n2 /= np.linalg.norm(n2); n2 = n2 if (c - b) @ n2 > 0 else -n2
        out.append(np.linalg.solve(np.array([n1, n2]), [n1 @ b + d, n2 @ b + d]))
    return [tuple(p) for p in out]


STAB_P = [(16.185, 1.975), (15.862, 2.985), (15.862 + 1.435 * A.LE_TAN, 4.42), (18.90 - 1.625 * A.TE_TAN * 1.02, 4.42), (18.90, 2.795), (18.135, 1.975)]
STAB = [(SEAM, close(_off(STAB_P, .085))), (SEAM, close([(16.85, 2.45), (16.95, 2.57), (17.35, 2.57), (17.45, 2.45), (17.35, 2.33), (16.95, 2.33)])), (SEAM, [(16.95, 3.35), (18.3, 3.35)])]
NOZ = [
    (GAP, [(15.55, .18), (15.76, .49), (15.57, .68), (15.76, .87), (15.55, 1.17)]), (SEAM, [(15.90, .18), (15.95, .49), (15.91, .68), (15.95, .87), (15.90, 1.17)]),
    (SEAM, [(16.13, .18), (16.05, .49), (16.11, .68), (16.05, .87), (16.13, 1.17)]), (GAP, [(16.0, .4275), (16.60, .4275)]), (GAP, [(16.0, .6725), (16.75, .6725)]), (GAP, [(16.0, .9175), (16.60, .9175)]),
]
BOOM_L = [(SEAM, [(15.62, 1.50), (17.4, 1.60)]), (SEAM, [(16.4, 1.20), (16.55, 1.45), (16.4, 1.70), (16.55, 1.92)])]
FRAME = [(GAP, [(4.62, 0), (4.62, .10)]), (SEAM, [(3.30, 0), (3.30, .10)]), (SEAM, [(2.75, .105), (5.45, .105)])]

LINES = {CH_UP: TOP, CH_WU: WING_U, CH_WL: WING_L, CH_FO: FIN, CH_FI: FIN, CH_SU: STAB, CH_SL: STAB, CH_NU: NOZ, CH_NL: NOZ, CH_BL: BOOM_L, CH_CF: FRAME}


def _hinges():
    """Middle of every hinge gap. The gaps themselves are open in the mesh; from afar, where they are narrower than a pixel, the
    skin closes over them and these lines take their place."""
    span = lambda a, b: [a, *[y for y in PB._ky if a < y < b], b]
    w = [(HINGE, [(float(f(y)) + k * PB.G, y) for y in span(a, b)]) for f, a, b, k in ((PB.L1, PB.LEF_Y0, PB.Y_TIP, .5), (PB.L2, PB.FL_Y0, PB.FL_Y1, -.5), (PB.L3, PB.AI_Y0, PB.AI_Y1, -.5))]
    return {CH_WU: w, CH_WL: w, **{c: [(HINGE, [(float(A.fin_hinge(h)) - PB.G / 2, h) for h in (A.RUD_H0, A.FIN_H)])] for c in (CH_FO, CH_FI)}}


for _c, _l in _hinges().items():
    LINES[_c] = LINES[_c] + _l


def dense(pts, step=.04):
    P = [np.asarray(pts[0], float)]
    for a, b in zip(pts[:-1], pts[1:]):
        a, b = np.asarray(a, float), np.asarray(b, float)
        n = max(1, int(np.ceil(np.linalg.norm(b - a) / step)))
        P += [a + (b - a) * (k / n) for k in range(1, n + 1)]
    return np.array(P)


def all_polylines():
    """Yields (chart, offset, Nx2 array of chart coordinates)."""
    for chart, L in LINES.items():
        for off, pts in L:
            D = dense(pts) if chart == CH_UP else np.asarray(pts, float)
            if chart == CH_UP:
                D = np.array([(s, arc_of('U', s, y)) for s, y in D])
            yield chart, off, D
    for off, pts in SIDE_F:
        yield CH_LF, off, np.array([(s, arc_at_z('F', s, z)) for s, z in dense(pts)])
    for off, pts in SIDE_M:
        yield CH_LM, off, np.array([(s, arc_at_z('B', s, z)) for s, z in dense(pts)])
    for off, pts in BELLY:
        yield CH_LM, off, np.array([(s, _table('B', s)[1][-1] - y) for s, y in dense(pts)])


# dark apertures and grilles: (chart, polygon, slat angle) painted into the mask as recesses
def vents():
    g = lambda P: [(s, arc_of('U', s, y)) for s, y in P]
    return [(CH_UP, g([(6.73, .37), (6.77, .53), (6.73, .69), (7.25, .71), (7.21, .55), (7.26, .39), (7.2, .36)]), 0.0),
            (CH_UP, g([(9.57, .44), (9.65, .55), (9.57, .68), (9.65, .82), (9.57, .95), (9.60, 1.06), (10.10, 1.06), (10.20, .97), (10.12, .84), (10.20, .72), (10.12, .58), (10.20, .55), (10.10, .43)]), 0.9),
            (CH_UP, g([(6.00, 1.55), (6.12, 1.565), (6.50, 1.24), (6.42, 1.13)]), .6),
            (CH_UP, g([(10.50, 1.59), (10.68, 1.79), (10.92, 1.79), (11.10, 1.58), (10.90, 1.365), (10.69, 1.365)]), 0.0),
            (CH_UP, g([(11.82, .03), (11.88, .15), (12.28, .15), (12.42, .03)]), .3)]


# ------------------------------------------------------------------ raster helpers
def splat_segments(D, segs):
    """D: distance image in texels; segs: list of (x0,y0,x1,y1,offset_texels)."""
    R = SPREAD * DENS + 2
    for x0, y0, x1, y1, o in segs:
        X0, X1 = int(max(0, min(x0, x1) - R)), int(min(SIZE - 1, max(x0, x1) + R))
        Y0, Y1 = int(max(0, min(y0, y1) - R)), int(min(SIZE - 1, max(y0, y1) + R))
        if X1 <= X0 or Y1 <= Y0:
            continue
        gx, gy = np.meshgrid(np.arange(X0, X1 + 1) + .5, np.arange(Y0, Y1 + 1) + .5)
        dx, dy = x1 - x0, y1 - y0
        t = np.clip(((gx - x0) * dx + (gy - y0) * dy) / max(dx * dx + dy * dy, 1e-9), 0, 1)
        d = np.hypot(gx - x0 - t * dx, gy - y0 - t * dy) + o
        W = D[Y0:Y1 + 1, X0:X1 + 1]
        np.minimum(W, d.astype(np.float32), out=W)


def poly_px(chart, P):
    P = np.asarray(P, float)
    if chart == CH_UP:
        out = []
        for fr, lim in ((True, lambda s: s <= 9.02), (False, lambda s: s >= 8.49)):
            m = np.array([lim(s) for s in P[:, 0]])
            if m.any():
                x, y = px(chart, P[:, 0], P[:, 1], front=fr)
                out.append((np.stack([x, y], 1), m))
        return out
    x, y = px(chart, P[:, 0], P[:, 1])
    return [(np.stack([x, y], 1), np.ones(len(P), bool))]


def distance_sheet():
    D = np.full((SIZE, SIZE), SPREAD * DENS * 1.5, np.float32)
    segs = []
    for chart, off, P in all_polylines():
        for q, m in poly_px(chart, P):
            for i in range(len(q) - 1):
                if m[i] and m[i + 1]:
                    segs.append((*q[i], *q[i + 1], 0.0))       # pure distances: the shader rebuilds the lines from them; the width comes from the band in the mask
    # fastener rows along access panels: dots snapped to texel centres
    dots = []
    for chart, off, P in all_polylines():
        L = np.r_[0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))]
        if off == SEAM and L[-1] < 2.6 and np.linalg.norm(P[0] - P[-1]) < .01:
            c = P.mean(0)
            t = np.arange(.02, L[-1], .055)
            Q = np.stack([np.interp(t, L, P[:, 0]), np.interp(t, L, P[:, 1])], 1)
            Q = Q + (c - Q) / np.linalg.norm(c - Q, axis=1)[:, None] * .020
            for q, m in poly_px(chart, Q):
                dots += [(np.floor(x) + .5, np.floor(y) + .5) for (x, y), k in zip(q, m) if k]
    segs += [(x, y, x + 1e-3, y, 0.0) for x, y in dots]
    splat_segments(D, segs)
    return D, len(segs), len(dots)


def fill_poly(img, q, val, ss=1):
    from PIL import ImageDraw
    ImageDraw.Draw(img).polygon([(float(x) * ss, float(y) * ss) for x, y in q], fill=val)


def noise2(n, cells, rng):
    from PIL import Image
    g = rng.random((cells, cells)).astype('float32')
    g = np.pad(g, ((0, 3), (0, 3)), mode='wrap')
    im = Image.fromarray(g).resize((int(n * (cells + 3) / cells),) * 2, Image.BICUBIC)
    return np.asarray(im)[:n, :n]


def fbm(n, cells, octaves, rng):
    a, w, t = np.zeros((n, n), np.float32), 1.0, 0
    for o in range(octaves):
        a += w * noise2(n, cells * 2 ** o, rng); t += w; w *= .5
    return a / t


def mask_sheet():
    """2048 px RGBA: R paint tone, G seam-filler bands, B soiling/streaks, A recess (vents) + heat staining."""
    from PIL import Image, ImageFilter
    from scipy.ndimage import gaussian_filter, distance_transform_edt
    N = SIZE // 2
    k = N / SIZE
    rng = np.random.default_rng(22)

    def region(chart, P):
        im = Image.new('L', (N * 4, N * 4), 0)
        P = np.asarray(P, float)
        for q, m in poly_px(chart, P):
            fill_poly(im, q * k, 255, 4)
        return np.asarray(im.reduce(4), np.float32) / 255
    # --- paint tone: 0 light (FS 36251-like) .. 1 dark (FS 36176-like)
    # camouflage from smooth noise in world space so patches run continuously across charts
    tone = np.zeros((N, N), np.float32)
    yy, xx = np.mgrid[0:N, 0:N]
    cn = rng.random((7, 3)) * 6.28

    def camo(s, t):
        v = 0
        for i, (f, w) in enumerate(((.55, 1.0), (.95, .75), (1.55, .45), (2.6, .25), (4.6, .12))):
            a = cn[i]
            v = v + w * np.sin(f * s * 1.0 + a[0] + 1.3 * np.sin(f * t * 1.1 + a[1])) * np.cos(f * t * 1.25 + a[2] + .7 * np.sin(f * s * .9 + a[0]))
        return v
    base = {CH_UP: .62, CH_WU: .60, CH_LF: .30, CH_LM: .30, CH_WL: .34, CH_FO: .80, CH_FI: .80, CH_SU: .58, CH_SL: .36, CH_BL: .34, CH_NU: .5, CH_NL: .5, CH_CF: .18}
    ext = {'UPF': (9.03, 2.7), 'UPR': (9.75, 2.7), CH_LM: (11.3, 2.9), CH_LF: (6.45, 1.6), CH_WU: (8.1, 4.75), CH_WL: (8.1, 4.75), CH_FO: (4.5, 3.45), CH_FI: (4.5, 3.45),
           CH_SU: (3.15, 2.6), CH_SL: (3.15, 2.6), CH_BL: (2.8, 1.3), CH_NU: (1.55, 1.1), CH_NL: (1.55, 1.1), CH_CF: (3.4, .5)}
    owner = np.zeros((N, N), np.int16)
    for c, (x0, y0, a0, b0, sg) in CHART.items():
        w, h = ext[c]
        xa, xb = sorted((x0, x0 + sg * w * DENS)); ya, yb = sorted((y0, y0 + sg * h * DENS))
        X, Y = slice(int(xa * k), int(xb * k)), slice(int(ya * k), int(yb * k))
        a = a0 + sg * ((xx[Y, X] + .5) / k - x0) / DENS; b = b0 + sg * ((yy[Y, X] + .5) / k - y0) / DENS
        cid = CH_UP if c in ('UPF', 'UPR') else c
        cm = camo(a, b + (0 if cid in (CH_UP, CH_WU, CH_SU, CH_WL, CH_SL) else 3.7))
        t = np.full(a.shape, base[cid], np.float32)
        amp = .30 if cid in (CH_UP, CH_WU, CH_LF, CH_LM, CH_SU) else (.16 if cid in (CH_WL, CH_SL, CH_BL) else .04)
        t = t + amp * np.tanh(cm * 2.2)
        if cid == CH_WU: sel = (a > A.LE0 + A.LE_TAN * b - .1) & (a < A.TE0 - A.TE_TAN * b + .1)
        elif cid == CH_WL: sel = (a > A.LE0 + A.LE_TAN * b - .1) & (a < A.TE0 - A.TE_TAN * b + .1)
        elif cid in (CH_FO, CH_FI): sel = (a > A.fin_le(b) - .07) & (a < A.fin_te(b) + .07)
        else: sel = np.ones(a.shape, bool)
        tone[Y, X] = np.where(sel, t, tone[Y, X])
        owner[Y, X] = np.where(sel, cid + 1, owner[Y, X])

    def paint(m, v, feather, amt=1.0):
        nonlocal tone
        m = gaussian_filter(m, feather * DENS * k) if feather > 0 else m
        tone = tone * (1 - m * amt) + v * m * amt
    P = lambda L: L
    # radome and chine edge lighter
    paint(region(CH_UP, [(s, arc_of('U', s, y)) for s, y in dense([(0, 0), (0, .02), (1.20, .55), (1.40, .355), (1.23, .155), (1.39, 0)])]), .12, .006)
    z_edge = [(0, 0), (1.28, 0), (1.28, arc_at_z('F', 1.28, .085)), (1.12, arc_at_z('F', 1.12, -.11)), (1.23, arc_at_z('F', 1.23, -.21)), (1.09, arc_at_z('F', 1.09, -.36)), (1.09, 1.4), (0, 1.4)]
    paint(region(CH_LF, z_edge), .12, .006)
    # intake lips and strake edge
    paint(region(CH_UP, [(s, arc_of('U', s, y)) for s, y in dense([(4.80, .90), (4.97, .77), (5.93, 1.90), (5.69, 1.92)])]), .10, .004)
    paint(region(CH_LM, [(5.6, -.02), (6.12, -.02)] + [(s, arc_at_z('B', s, z)) for s, z in dense([(6.12, .20), (6.60, -.68)])] + [(6.75, 3.0), (4.6, 3.0), (4.6, -.02)]), .14, .004)
    # wing edges: radar-absorbent edge bands
    for c in (CH_WU, CH_WL):
        v = .20 if c == CH_WU else .12
        paint(region(c, [(8.40, 2.12), (9.12 - .38, 2.12), (12.53, 6.32), (12.53, 6.38), (13.55, 6.38), (14.16, 5.955), (14.60, 5.95), (13.83, 6.85), (12.60, 6.85)]), v, .004)
        paint(region(c, [(14.17, 5.94), (15.27, 2.60), (15.42, 2.12), (15.90, 2.12), (14.60, 5.96)]), v + .06, .004)
    for c in (CH_FO, CH_FI):
        paint(region(c, [(13.0, -.12), (13.39, -.12), (13.44, 0), (14.70, _h(3.15)), (15.66, _h(3.15)), (17.05, .06), (17.10, -.12), (17.5, -.12), (15.95, 3.4), (14.55, 3.4)]), .16, .004)
    for c in (CH_SU, CH_SL):
        a = region(c, _off(STAB_P, -.05)); b = region(c, _off(STAB_P, .085))
        paint(np.clip(a - b, 0, 1), .18, .003)
    # exhaust section weathers toward warm grey
    # --- filler bands along the main seams
    band = np.zeros((N, N), np.float32)
    D = np.full((N, N), 99, np.float32)
    im = Image.new('L', (N, N), 0)
    from PIL import ImageDraw
    dr = ImageDraw.Draw(im)
    im2 = Image.new('L', (N, N), 0)
    dr2 = ImageDraw.Draw(im2)
    for chart, off, Pq in sorted(all_polylines(), key=lambda l: l[1]):       # wide ones last: seams that meet them must not thin them
        for q, m in poly_px(chart, Pq):
            pts = [tuple(v * k) for v, kk in zip(q, m) if kk]
            if len(pts) > 1:
                dr.line(pts, fill=(130, 205, 205)[off], width=max(1, int(round((.045, .075, .075)[off] * DENS * k))), joint='curve')
                if off == HINGE:      # a narrow core, so that seams ending at the hinge keep their own width
                    dr.line(pts, fill=255, width=max(1, int(round(.034 * DENS * k))), joint='curve')
                dr2.line(pts, fill=255, width=3)
    band = gaussian_filter(np.asarray(im, np.float32) / 255, .6)
    # --- soiling: grime gathers at seams and streaks aft
    lines = np.asarray(im2, np.float32) / 255
    streak = np.zeros_like(lines)
    acc = np.zeros((N,), np.float32)
    src = lines * (fbm(N, 64, 3, rng) > .52)
    # charts drawn with +a to the right stream to the right; rotated charts to the left
    rot = np.isin(owner, [CH_WL + 1, CH_FI + 1])
    a1 = np.zeros((N, N), np.float32); run = np.zeros(N, np.float32)
    for x in range(N):
        run = np.maximum(run * .975, src[:, x]) * (~rot[:, x]) ; a1[:, x] = run
    run = np.zeros(N, np.float32)
    for x in range(N - 1, -1, -1):
        run = np.maximum(run * .975, src[:, x]) * rot[:, x]; a1[:, x] = np.maximum(a1[:, x], run)
    streak = gaussian_filter(a1, (1.0, 2.0)) * (.35 + .65 * fbm(N, 96, 3, rng))
    grime = np.clip(.55 * streak + .30 * gaussian_filter(lines, 2.2) + .55 * np.clip(fbm(N, 24, 5, rng) - .52, 0, 1), 0, 1)
    # --- recesses
    rec = np.zeros((N, N), np.float32)
    for chart, poly, sl in vents():
        r = region(chart, poly)
        if sl:
            r = r * (.55 + .45 * ((np.sin((xx + yy * 1.0) * .9) > -.2)))
        rec = np.maximum(rec, r)
    rec = gaussian_filter(rec, .5)
    for c in (CH_NU, CH_NL):
        pass
    tone = gaussian_filter(tone, .4)
    out = np.dstack([np.clip(tone, 0, 1), np.clip(band, 0, 1), np.clip(grime, 0, 1), np.clip(rec, 0, 1)])
    return (out * 255 + .5).astype('uint8')


# ------------------------------------------------------------------ markings
class Decal:
    def __init__(self, name, w, h, dens, draw):
        self.name, self.w, self.h, self.dens, self.draw = name, w, h, dens, draw


def _font(px_, mono=False):
    from PIL import ImageFont
    d = os.path.join(os.path.dirname(os.path.abspath(__file__)), '.cache')
    return ImageFont.truetype(os.path.join(d, 'b612mono-700.ttf' if mono else 'b612-700.ttf'), int(px_))


def _txt(lines, sizes, mono=False):
    def f(d, W, H):
        tot = sum(sizes)
        y = 0
        for s, z in zip(lines, sizes):
            hpx = H * z / tot
            fnt = _font(hpx * 1.02, mono)
            bb = fnt.getbbox(s)
            sc = min(1.0, W * .96 / max(1, bb[2] - bb[0]))
            if sc < 1:
                fnt = _font(hpx * 1.02 * sc, mono)
            d.text((W / 2, y + hpx / 2), s, font=fnt, fill=255, anchor='mm')
            y += hpx
    return f


def _star(d, W, H):
    """US national insignia, low-visibility single-colour outline style."""
    cx, cy, r = W / 2, H / 2, H * .47
    bw, bh = W * .97, r * .52
    lw = max(2, int(H * .045))
    d.rectangle([cx - bw / 2, cy - bh / 2 + r * .02, cx + bw / 2, cy + bh / 2 + r * .02], outline=255, width=lw)
    d.line([(cx - bw / 2, cy + r * .02), (cx + bw / 2, cy + r * .02)], fill=255, width=int(lw * 1.4))
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=255)
    p = []
    for i in range(10):
        a = -np.pi / 2 + i * np.pi / 5
        q = r * (.90 if i % 2 == 0 else .90 * .382)
        p.append((cx + q * np.cos(a), cy + q * np.sin(a)))
    d.polygon(p, fill=0)


def _tri(d, W, H):
    d.polygon([(W * .5, H * .98), (W * .02, H * .04), (W * .98, H * .04)], outline=255, width=max(2, int(H * .035)))
    for i, (s, z) in enumerate((('DANGER', .13), ('EJECTION', .10), ('SEAT', .10))):
        d.text((W / 2, H * (.17 + .15 * i)), s, font=_font(H * z), fill=255, anchor='mm')


def _arrow(d, W, H):
    d.polygon([(0, H * .5), (H * .55, H * .02), (H * .55, H * .22), (W, H * .22), (W, H * .78), (H * .55, H * .78), (H * .55, H * .98)], fill=255)
    d.text((W * .57, H * .5), 'RESCUE', font=_font(H * .46), fill=0, anchor='mm')


def _crest(d, W, H):
    """Original squadron emblem: osprey over a rising sun, single colour."""
    r = H * .48; c = (W / 2, H / 2); lw = max(2, int(H * .035))
    d.ellipse([c[0] - r, c[1] - r, c[0] + r, c[1] + r], outline=255, width=lw)
    d.ellipse([c[0] - r * .86, c[1] - r * .86, c[0] + r * .86, c[1] + r * .86], outline=255, width=max(1, lw // 2))
    d.pieslice([c[0] - r * .42, c[1] - r * .02, c[0] + r * .42, c[1] + r * .82], 180, 360, fill=255)
    for i in range(7):
        a = np.pi + (i + .5) * np.pi / 7
        d.line([(c[0] + r * .48 * np.cos(a), c[1] + r * .40 + r * .48 * np.sin(a)), (c[0] + r * .62 * np.cos(a), c[1] + r * .40 + r * .62 * np.sin(a))], fill=255, width=max(1, lw // 2))
    w = [(-.74, -.30), (-.42, -.44), (-.14, -.30), (0, -.40), (.10, -.52), (.20, -.46), (.14, -.32), (.42, -.44), (.74, -.30), (.44, -.28), (.18, -.08), (.05, .06), (-.05, .06), (-.18, -.08), (-.44, -.28)]
    d.polygon([(c[0] + x * r, c[1] + y * r) for x, y in w], fill=255)


DECALS = [
    Decal('tail', .78, .50, 300, _txt(['HC'], [1])), Decal('serial', .52, .30, 420, _txt(['AF 05', '107'], [.42, .58])),
    Decal('star', 1.15, .56, 300, _star), Decal('crest', .40, .40, 520, _crest), Decal('rescue', .42, .13, 900, _arrow), Decal('eject', .24, .22, 900, _tri),
    Decal('nostep', .20, .045, 900, _txt(['NO STEP'], [1])), Decal('intake', .34, .12, 900, _txt(['DANGER', 'JET INTAKE'], [.5, .5])),
    Decal('name', .60, .055, 900, _txt(['PROJECT RAPTOR'], [1])), Decal('sten1', .22, .09, 1100, _txt(['HYD FLUID', 'MIL-PRF-83282', 'SERVICE PORT'], [1, 1, 1], True)),
    Decal('sten2', .20, .07, 1100, _txt(['GROUND HERE', 'STATIC BOND'], [1, 1], True)), Decal('sten3', .24, .09, 1100, _txt(['CAUTION', 'ACTUATED DOOR', 'KEEP CLEAR'], [1.2, 1, 1], True)),
    Decal('sten4', .22, .07, 1100, _txt(['ACCESS 3214', 'TORQUE 25 IN-LB'], [1, 1], True)), Decal('fuel', .20, .07, 1100, _txt(['FUEL JP-8', 'AERIAL REFUEL'], [1, 1], True)),
    Decal('wing', .34, .08, 800, _txt(['1st HALCYON'], [1])),
]
DIDX = {d.name: i + 1 for i, d in enumerate(DECALS)}
# placements: (decal, chart, centre a, centre b, rotation deg, sides, height for body-side charts)
PLACE = [
    ('tail', CH_FO, 14.98, 1.52, 180, 'LR'), ('serial', CH_FO, 14.72, .83, 180, 'LR'), ('crest', CH_FI, 14.95, 1.60, 180, 'LR'), ('wing', CH_FO, 15.12, 2.62, 180, 'LR'),
    ('star', CH_WU, 11.95, 3.62, -90, 'L'), ('star', CH_WL, 11.95, 3.62, -90, 'R'), ('star', CH_LM, 9.05, None, 0, 'LR', .10),
    ('rescue', CH_LF, 4.40, None, 0, 'LR', .02), ('eject', CH_LF, 3.62, None, 0, 'LR', .02), ('intake', CH_LM, 7.55, None, 0, 'LR', .12), ('name', CH_LF, 2.55, None, 0, 'LR', -.02),
    ('nostep', CH_WU, 14.60, 3.45, -73, 'LR'), ('nostep', CH_WU, 14.00, 5.35, -73, 'LR'), ('nostep', CH_WU, 10.75, 4.15, 48, 'LR'), ('nostep', CH_SU, 17.45, 3.05, -90, 'LR'),
    ('sten1', CH_LM, 12.96, None, 0, 'LR', -.145), ('sten2', CH_LF, 3.58, None, 0, 'LR', -.30), ('sten3', CH_LM, 12.05, None, 0, 'LR', -.12), ('sten4', CH_LM, 10.95, None, 0, 'LR', -.24),
    ('fuel', CH_UP, 9.86, 'y.31', 0, 'R'), ('sten4', CH_LM, 8.25, None, 0, 'LR', .14), ('sten2', CH_LM, 14.6, None, 0, 'LR', -.10), ('sten3', CH_LF, 5.0, None, 0, 'LR', -.45),
    ('sten4', CH_WL, 12.10, 3.24, 180, 'LR'), ('sten1', CH_WL, 10.60, 2.50, 180, 'LR'), ('sten4', CH_WU, 11.12, 3.02, 0, 'LR'), ('sten2', CH_WU, 12.52, 4.10, 0, 'LR'),
]


def decal_layout():
    """Pack decals into the strip below the charts; returns {name: (x, y, w, h)} in texels."""
    x, y, rowh, out = 8, DEC_Y, 0, {}
    for d in sorted(DECALS, key=lambda d: -d.h * d.dens):
        w, h = int(d.w * d.dens) + 16, int(d.h * d.dens) + 16
        if x + w > SIZE - 8:
            x, y, rowh = 8, y + rowh + 8, 0
        out[d.name] = (x, y, w, h)
        x += w + 8; rowh = max(rowh, h)
    assert y + rowh < SIZE, (y, rowh)
    return out


def draw_decals(D):
    """Write signed distance (0.5 = edge) of the artwork into the distance sheet's strip, normalised units."""
    from PIL import Image, ImageDraw
    from scipy.ndimage import distance_transform_edt as edt
    L = decal_layout()
    out = {}
    for d in DECALS:
        x, y, w, h = L[d.name]
        ss = 4
        im = Image.new('L', (w * ss, h * ss), 0)
        sub = Image.new('L', ((w - 16) * ss, (h - 16) * ss), 0)
        d.draw(ImageDraw.Draw(sub), sub.width, sub.height)
        im.paste(sub, (8 * ss, 8 * ss))
        a = np.asarray(im) > 127
        sd = (edt(a) - edt(~a)) / ss
        sd = sd.reshape(h, ss, w, ss).mean((1, 3))
        out[d.name] = (x, y, w, h, np.clip(.5 + sd / 8.0, 0, 1))
    return out


def build_sheets(outdir):
    from PIL import Image
    os.makedirs(outdir, exist_ok=True)
    D, ns, nd = distance_sheet()
    v = np.clip(D / (SPREAD * DENS), 0, 1)
    v[DEC_Y - 8:] = 0
    for n, (x, y, w, h, a) in draw_decals(D).items():
        v[y:y + h, x:x + w] = a
    Image.fromarray((v * 255 + .5).astype('uint8')).save(os.path.join(outdir, 'skin_lines.png'))
    Image.fromarray(mask_sheet(), 'RGBA').save(os.path.join(outdir, 'skin_mask.png'))
    print('skin sheets: %d segments, %d fasteners' % (ns, nd))


# ------------------------------------------------------------------ cutting decals into the mesh and assigning UVs
def cut_decals(buf):
    """Splits skin faces along decal rectangles. Returns per-face placement index (0 = none)."""
    v, f, m = buf.arrays()
    v = [np.array(p) for p in v]
    faces = [list(q) for q in f]
    mats = list(m)
    tag = [0] * len(faces)
    cache = {}

    def coord(ch_, i):
        k = (ch_, i)
        if k not in cache:
            cache[k] = np.array(ab(ch_, v[i]))
        return cache[k]
    for pi, pl in enumerate(PLACE):
        name, chart, a, b, rot = pl[:5]
        d = DECALS[DIDX[name] - 1]
        c = place_center(pl)
        t = np.radians(rot)
        ux, uy = np.array([np.cos(t), np.sin(t)]), np.array([-np.sin(t), np.cos(t)])
        hw, hh = d.w / 2 + 8 / d.dens, d.h / 2 + 8 / d.dens
        planes = [(c + ux * hw, -ux), (c - ux * hw, ux), (c + uy * hh, -uy), (c - uy * hh, uy)]
        nf, nm, nt = [], [], []
        rad = np.hypot(hw, hh)
        for q, mm, tg in zip(faces, mats, tag):
            if mm // 100 != chart or tg:
                nf.append(q); nm.append(mm); nt.append(tg); continue
            P = np.array([coord(chart, i) for i in q])
            if (P.min(0) > c + rad).any() or (P.max(0) < c - rad).any():
                nf.append(q); nm.append(mm); nt.append(tg); continue
            poly = list(q)
            outs = []
            for o, n in planes:
                if len(poly) < 3:
                    break
                ds = [float((coord(chart, i) - o) @ n) for i in poly]
                ins, ex = [], []
                for x in range(len(poly)):
                    y = (x + 1) % len(poly)
                    if ds[x] >= -1e-7: ins.append(poly[x])
                    if ds[x] <= 1e-7: ex.append(poly[x])
                    if (ds[x] > 1e-7 and ds[y] < -1e-7) or (ds[x] < -1e-7 and ds[y] > 1e-7):
                        s_ = ds[x] / (ds[x] - ds[y])
                        i0, i1 = sorted((poly[x], poly[y]))
                        s2 = s_ if i0 == poly[x] else 1 - s_
                        key = ('e', pi, i0, i1, round(s2, 6))
                        if key not in cache:
                            cache[key] = len(v)
                            v.append(v[i0] + (v[i1] - v[i0]) * s2)
                            cache[(chart, len(v) - 1)] = coord(chart, i0) + (coord(chart, i1) - coord(chart, i0)) * s2
                        ins.append(cache[key]); ex.append(cache[key])
                if len(ex) >= 3 and len(set(ex)) >= 3:
                    outs.append(ex)
                poly = ins
            if len(poly) >= 3 and len(set(poly)) >= 3:
                for e in outs:
                    nf.append(e); nm.append(mm); nt.append(0)
                nf.append(poly); nm.append(mm); nt.append(pi + 1)
            else:
                nf.append(q); nm.append(mm); nt.append(tg)
        faces, mats, tag = nf, nm, nt
    B = MeshBuf()
    B.v = [np.array(v)]; B.n = len(v); B.f = [tuple(q) for q in faces]; B.m = mats
    return B, tag


def place_center(pl):
    name, chart, a, b = pl[:4]
    if b is None:
        return np.array([a, arc_at_z('F' if chart == CH_LF else 'B', a, pl[6])])
    if isinstance(b, str):
        return np.array([a, arc_of('U', a, float(b[1:]))])
    return np.array([a, b], float)


def face_uvs(buf, tag, left):
    """Per-corner skin UV (texels) and decal UV (texels) for one body half."""
    v, f, m = buf.arrays()
    flips = art_flips(buf, tag)
    L = decal_layout()
    U, W = [], []
    cache = {}
    for q, mm, tg in zip(f, m, tag):
        c = mm // 100
        if c == CH_NONE:
            U.append([BLANK] * len(q)); W.append([(4, SIZE - 4)] * len(q)); continue
        P = []
        for i in q:
            if (c, i) not in cache:
                cache[(c, i)] = np.array(ab(c, v[i]))
            P.append(cache[(c, i)])
        fr = np.mean([p[0] for p in P]) < SPLIT_S
        U.append([tuple(float(x) for x in px(c, p[0], p[1], front=fr)) for p in P])
        if tg:
            pl = PLACE[tg - 1]
            sides = pl[5]
            if ('L' if left else 'R') not in sides:
                W.append([(4, SIZE - 4)] * len(q)); continue
            d = DECALS[DIDX[pl[0]] - 1]
            x, y, w, h = L[pl[0]]
            t = np.radians(pl[4])
            o = place_center(pl)
            ux, uy = np.array([np.cos(t), np.sin(t)]), np.array([-np.sin(t), np.cos(t)])
            row = []
            for p in P:
                lx, ly = (p - o) @ ux, (p - o) @ uy
                if flips[tg] != left:
                    lx = -lx
                row.append((x + w / 2 + lx * d.dens, y + h / 2 + ly * d.dens))
            W.append(row)
        else:
            W.append([(4, SIZE - 4)] * len(q))
    return U, W


def art_flips(buf, tag):
    """Placement index -> True when right-side artwork must be flipped to read correctly from outside.

    Derived from the surface itself: with artwork x to the right and y down, x cross y points away from
    the reader, so it has to oppose the outward normal.
    """
    v, f, m = buf.arrays()
    out = {}
    for ti in sorted(set(tag) - {0}):
        pl = PLACE[ti - 1]; t = np.radians(pl[4]); o = place_center(pl)
        ux, uy = np.array([np.cos(t), np.sin(t)]), np.array([-np.sin(t), np.cos(t)])
        votes = 0.0
        for q, mm, tg in zip(f, m, tag):
            if tg != ti:
                continue
            P = np.array([v[i] for i in q]); C = np.array([ab(mm // 100, p) for p in P]) - o
            L = np.stack([C @ ux, C @ uy, np.ones(len(q))], 1)
            G = np.linalg.lstsq(L, P, rcond=None)[0]
            n = sum(np.cross(P[i], P[(i + 1) % len(P)]) for i in range(len(P)))
            votes += float(np.sign(np.cross(G[0], G[1]) @ n) * np.linalg.norm(n))
        out[ti] = votes > 0
    return out


if __name__ == '__main__':
    import sys
    build_sheets(sys.argv[1])
