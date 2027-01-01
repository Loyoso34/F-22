"""Outer mould line of the Su-57 prototype (T-50), written from scratch.

Plan, side and front view were measured on the three-view drawing in Sukhoi's own published patent application
US 2014/0145027 A1. The underside comes from photographs whose cameras were solved against that drawing (mean error about
4 cm): features that exist on both sides of the aircraft give their height as well, because the picture is taken obliquely.
Cross-sections that neither source shows are estimates.

Station frame as in ../geom.py: s aft from the nose tip, y to starboard, z up, metres of the drawing. `SCALE` turns them into
the published span of 14.1 m; the tail sting is lengthened to the published length of 20.1 m."""
import os, sys
sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))      # behind this folder: some modules carry the same name
import numpy as np
import geom
from geom import *

SCALE = 14.1 / 14.04
LENGTH = 20.1 / SCALE
CG_S, CG_Z = 11.75, .10
geom.S_REF, geom.Z_REF = CG_S, CG_Z


def to3(p):
    """Station frame -> aircraft frame of the game (x right, y up, z aft), true size."""
    p = np.asarray(p, float)
    return np.stack([p[..., 1], p[..., 2] - CG_Z, p[..., 0] - CG_S], -1) * SCALE


def smx(a, b, k):
    """Smooth maximum with a soft polynomial seam of half width k."""
    h = np.maximum(k - np.abs(a - b), 0.0) / np.maximum(k, 1e-6)
    return np.maximum(a, b) + h * h * h * k / 6.0


# ---------------------------------------------------------------- plan view
_ch = np.array([(0, 0), (.12, .062), (.25, .122), (.5, .222), (1.0, .388), (1.5, .515), (2.0, .612), (2.5, .688), (3.0, .750), (3.5, .801), (4.0, .843), (4.5, .877), (5.0, .908), (5.5, .944), (6.0, .985)])
_chf = PchipInterpolator(np.sqrt(_ch[:, 0]), _ch[:, 1])
# movable strake part (LEVCON): apex, tip, strake edge, hinge outboard, hinge inboard
LV_A, LV_B, LV_C, LV_D, LV_E = (6.0, .985), (7.60, 2.450), (7.72, 2.505), (8.24, 2.640), (7.40, 1.170)
W0 = (9.95, 3.14)
LE_TAN, TE_TAN = 1.1470, .1750
Y_TIP, TIP_LE, TIP_TE, TIP_C = 7.02, 14.40, 15.33, (15.77, 6.66)
TE_S0 = 15.735 + .175 * 6.35


def wing_le(y):
    return W0[0] + (np.asarray(y, float) - W0[1]) * LE_TAN


def wing_te(y):
    """Trailing edge with the two cut corners of the tip."""
    y = np.asarray(y, float)
    a = TE_S0 - TE_TAN * y
    b = np.interp(y, [6.35, TIP_C[1], Y_TIP], [TE_S0 - TE_TAN * 6.35, TIP_C[0], TIP_TE])
    return np.where(y > 6.35, b, a)


def edge_y(s):
    """Outer edge of the lifting body ahead of the wing, LEVCON included."""
    s = np.asarray(s, float)
    c = _chf(np.sqrt(np.clip(s, 0, 6.0)))
    v = np.interp(s, [LV_A[0], LV_B[0], LV_C[0], LV_D[0], W0[0]], [LV_A[1], LV_B[1], LV_C[1], LV_D[1], W0[1]])
    return np.where(s < 6.0, c, v)


edge_z = pch([0, 1, 2, 4, 6.0, 6.8, 7.6, 8.3, 9.2, 9.95], [0, .030, .060, .145, .215, .165, .112, .104, .112, .125])


def fixed_y(s):
    """Edge of the fixed body: the same line with the movable strake parts taken out."""
    s = np.asarray(s, float)
    v = np.interp(s, [LV_A[0], LV_E[0], LV_D[0], W0[0]], [LV_A[1], LV_E[1], LV_D[1], W0[1]])
    return np.where(s < 6.0, edge_y(s), v)


S_WJ = 15.33                     # where the trailing edge of the wing leaves the body


def joint_y(s):
    """Line along which body and wing (behind it: body and tailplane) meet."""
    s = np.asarray(s, float)
    return np.where(s < W0[0], edge_y(s), lerp(W0[1], 2.97, smoothstep(10.9, 12.6, s)))


# ---------------------------------------------------------------- wing
def wing_mid(s, y):
    """Mean surface: almost flat, leading edge slightly drooped."""
    le, te = wing_le(np.minimum(y, Y_TIP)), TE_S0 - TE_TAN * np.asarray(y, float)
    x = np.clip((s - le) / np.maximum(te - le, .05), 0, 1)
    return .125 + .024 * np.sin(np.pi * x ** .8) * np.interp(y, [3, 7], [1, .6]) - .010 * (1 - x) ** 6


def wing_half(s, y):
    y = np.asarray(y, float)
    le, te = wing_le(y), TE_S0 - TE_TAN * y
    c = np.maximum(te - le, .05)
    x = np.clip((s - le) / c, 0, 1)
    t = naca64a(x) * np.interp(y, [2.9, 4.5, 6.4, 7.02], [.044, .046, .050, .046]) * c
    tip = smoothstep(Y_TIP + .02, Y_TIP - .55, y)
    return np.maximum(t * (.35 + .65 * tip), .0035)


def W_up(s, y): return wing_mid(s, y) + wing_half(s, y)
def W_lo(s, y): return wing_mid(s, y) - wing_half(s, y)


# ---------------------------------------------------------------- engine nacelles
# centre (y, z) and radius where the nacelle is round; engines are toed out towards the nozzles
_nr = pch([14.4, 15, 16, 17, 17.35], [.686, .685, .660, .630, .605])
_ncy = pch([10, 11.5, 13, 14.4, 15, 16, 17, 17.35], [1.250, 1.262, 1.285, 1.325, 1.345, 1.385, 1.420, 1.432])
_ncz = pch([14.4, 15, 16, 17, 17.35], [.114, .115, .130, .150, .165])
_ntop = spl([10.2, 11.3, 13.0, 14.4, 16.0, 17.1], [.50, .622, .742, .800, .790, .778])

# lower half ahead of that: convex hull of two circles (inner and outer bottom corner)
_rho1 = pch([9.7, 10.2, 11.2, 12.2, 13.03, 14.4], [.12, .15, .25, .40, .56, .686])
_rho2 = pch([9.7, 10.2, 11.2, 12.2, 13.03, 14.4], [.22, .24, .32, .45, .58, .686])
_nbot = pch([9.3, 9.9, 11, 12.2, 13.03, 14.4, 15, 16, 17, 17.35], [-.790, -.825, -.780, -.722, -.668, -.572, -.570, -.530, -.480, -.440])
_sil1 = pch([9.7, 10.2, 11.2, 12.2, 13.03, 14.4], [.200, .217, .300, .423, .467, .5497])      # silhouettes in the solved photograph
_sil2 = pch([9.7, 10.2, 11.2, 12.2, 13.03, 14.4], [2.290, 2.280, 2.217, 2.117, 2.080, 2.1004])
K = 1.25725


def nac(s):
    """Corner circles of the lower nacelle section: (y1, z1, r1), (y2, z2, r2)."""
    s = float(s)
    if s >= 14.4:
        c = (float(_ncy(s)), float(_ncz(s)), float(_nr(s)))
        return c, c
    r1, r2, b = float(_rho1(s)), float(_rho2(s)), float(_nbot(s))
    z1, z2 = b + r1, b + r2
    y1 = float(_sil1(s)) - .762 * z1 + K * r1
    y2 = float(_sil2(s)) + .762 * z2 - K * r2
    return (y1, z1, r1), (max(y2, y1), z2, r2)


# seams of the nacelle: with the belly (inner) and with strake, wing root and tail boom (outer)
_yi = pch([9.7, 11, 12.5, 14.4, 15, 15.5, 15.95, 16.5, 16.9, 17.35], [.600, .600, .620, .665, .6825, .7175, .752, .755, .765, .772])
_zi = pch([9.7, 11, 12.5, 14.4, 15, 15.5, 15.95, 16.5, 16.9, 17.35], [-.300, -.298, -.300, -.305, -.292, -.280, -.238, -.148, -.085, -.010])
_yo = pch([8.42, 8.78, 9.1, 9.4, 9.7, 9.93, 10.35, 11.5, 13, 14.4, 15, 16, 16.9, 17.1], [2.00, 2.115, 2.180, 2.185, 2.150, 2.095, 2.025, 1.985, 1.975, 2.045, 2.085, 2.105, 2.088, 2.080])
_zo = pch([6, 7.72, 8.42, 9, 9.7, 10.35, 12, 13, 14.4, 15.5, 16.4, 17.1], [.215, .088, -.030, -.050, -.045, -.040, -.080, -.125, -.100, -.112, -.100, -.055])
BELLY_W = .5765
belly = spl([0, .25, .5, 1.0, 1.5, 2.0, 2.7, 3.5, 4.5, 6.0, 8.0, 9.5, 11, 14.4, 16, 17.4], [0, -.093, -.172, -.295, -.375, -.420, -.440, -.432, -.412, -.378, -.345, -.328, -.318, -.311, -.298, -.282])
belly_e = lambda s: belly(s) + np.interp(s, [9.5, 11, 14.4, 17.4], [.020, .024, .027, .014])      # at the edge of the bay doors


def _tangent(p, c, r, side):
    """Point where the tangent from p touches the circle."""
    d = np.asarray(p, float) - c; L = np.hypot(*d)
    if L <= r * 1.0001:
        return np.asarray(c) + d / L * r
    a = np.arctan2(d[1], d[0]); b = np.arccos(r / L)
    t = a + side * b
    return np.asarray(c) + r * np.array([np.cos(t), np.sin(t)])


def _arc(c, r, p, q, n, ccw):
    a, b = np.arctan2(p[1] - c[1], p[0] - c[0]), np.arctan2(q[1] - c[1], q[0] - c[0])
    if ccw:
        while b < a: b += 2 * np.pi
    else:
        while b > a: b -= 2 * np.pi
    t = np.linspace(a, b, n)
    return np.asarray(c) + r * np.stack([np.cos(t), np.sin(t)], 1)


NK = (11, 9, 13, 9, 11)          # points on inner wall, inner corner, bottom, outer corner, outer wall


def nacelle_low(s):
    """Underside of the nacelle from the belly seam round the bottom to the outer seam: (n, 2) points (y, z)."""
    (y1, z1, r1), (y2, z2, r2) = nac(s)
    pi, po = np.array([float(_yi(s)), float(_zi(s))]), np.array([float(_yo(s)), float(_zo(s))])
    c1, c2 = np.array([y1, z1]), np.array([y2, z2])
    t1 = _tangent(pi, c1, r1, +1); t2 = _tangent(po, c2, r2, -1)
    d = c2 - c1; L = np.hypot(*d)
    if L < 1e-6:
        nb = np.array([0, -1.0]); b1 = b2 = c1 + nb * r1
    else:                                                   # common tangent below both circles
        a = np.arctan2(d[1], d[0]); b = np.arccos(np.clip((r1 - r2) / L, -1, 1))
        nb = np.array([np.cos(a - b), np.sin(a - b)]); b1, b2 = c1 + nb * r1, c2 + nb * r2
    a1, a2 = _arc(c1, r1, t1, b1, NK[1], True), _arc(c2, r2, b2, t2, NK[3], True)
    seg = lambda p, q, n: p + (q - p) * np.linspace(0, 1, n)[:, None]
    return np.vstack([seg(pi, t1, NK[0]), a1[1:], seg(b1, b2, NK[2])[1:], a2[1:], seg(t2, po, NK[4])[1:]])


# ---------------------------------------------------------------- upper surface of the body
_top = spl([0, .25, .5, 1.0, 1.5, 2.0, 2.47, 2.9, 3.4, 4.1, 4.6, 5.0, 5.35, 5.69, 6.2, 7, 8, 9, 10, 11, 12, 13, 14.6, 17.4],
           [0, .088, .168, .312, .445, .566, .675, .765, .875, 1.055, 1.185, 1.262, 1.268, 1.237, 1.185, 1.108, 1.000, .895, .782, .665, .575, .515, .470, .447])
_bul = pch([0, 2.0, 3.0, 4.1, 5.0, 5.7, 7.0, 9.0, 12], [.10, .12, .12, .18, .02, -.22, -.28, -.30, -.30])
_spw = pch([6.0, 7.4, 8.5, 9.5, 11.0, 13.0], [.985, 1.17, 1.24, 1.24, 1.18, 1.10])            # half width of the forebody where it sinks into the strake
_spe = pch([6.0, 7.4, 8.5, 10, 11.5, 13], [.215, .285, .330, .345, .330, .300])


def spine(s, y):
    s, y = np.broadcast_arrays(np.asarray(s, float), np.asarray(y, float))
    yc = np.where(s < 6.0, edge_y(s), _spw(s)); ze = np.where(s < 6.0, edge_z(s), _spe(s))
    u = y / np.maximum(yc, 1e-6); H = _top(s) - ze; e = _bul(s)
    f = (1 - u * u) * (1 + e * u * u)
    out = -(u - 1) * (2 + 2 * e) - 2.0 * np.maximum(u - 1, 0) ** 2
    return ze + H * np.where(u <= 1, f, out)


_deck = pch([6.0, 6.6, 7.4, 8.0, 9.0, 10.0, 11, 12, 13, 14.4, 15.5, 17.1], [.10, .38, .62, .70, .62, .56, .49, .45, .41, .36, .35, .34])
_jz = pch([14.4, 15.2, 16.0, 17.1], [.235, .225, .212, .195])


def join_z(s):
    """Height of the body's upper skin where it meets wing or tail boom edge."""
    s = np.asarray(s, float)
    w = W_up(np.clip(s, W0[0], 15.2), joint_y(np.clip(s, W0[0], 15.2)))
    return np.where(s < W0[0], edge_z(s), lerp(w, _jz(s), smoothstep(13.6, 15.2, s)))


def deck(s, y):
    s, y = np.broadcast_arrays(np.asarray(s, float), np.asarray(y, float))
    ye = np.maximum(joint_y(s), 1e-4); x = np.clip((ye - y) / ye, 0, 1)
    q = np.interp(s, [6, 8, 10, 11], [.25, .28, .30, .30])
    soft = x - .030 * (1 - np.exp(-x / .030)) * smoothstep(9.9, 11.2, s)                       # no crease along the wing joint
    return join_z(s) + _deck(s) * soft * (1 + q * (1 - x))


HUMP_R = .686


def hump(s, y):
    s, y = np.broadcast_arrays(np.asarray(s, float), np.asarray(y, float))
    R = np.where(s > 14.4, _nr(s), HUMP_R); d = y - _ncy(s)
    zc = np.where(s > 14.4, _ncz(s), _ntop(s) - R)
    k = .95 * R; ck = np.sqrt(R * R - k * k)                                                  # straight flanks beyond the steep end of the arc
    return zc + np.where(np.abs(d) < k, np.sqrt(np.maximum(R * R - d * d, 0)), ck - (np.abs(d) - k) * k / ck)


def _base(s, y):
    a, b = deck(s, y), spine(s, y)
    k = np.interp(s, [5.9, 6.6, 7.6, 9.0, 11.5], [.002, .05, .16, .30, .30])
    return np.where(s < 6.0, b, smx(a, b, k))


def U(s, y):
    """Upper skin of the blended body."""
    s, y = np.broadcast_arrays(np.asarray(s, float), np.abs(np.asarray(y, float)))
    z = _base(s, y)
    z = z + np.where(s < 6, 0, _top(s) - _base(s, np.zeros_like(y))) * (1 - smoothstep(0, 1.15, y))
    g = smoothstep(9.9, 10.9, s)
    kh = np.interp(s, [10, 12, 14.4, 17], [.34, .24, .13, .09])
    return np.where(s > 9.9, lerp(z, smx(z, hump(s, y), kh), g), z)


# ---------------------------------------------------------------- lower surface: forebody, strake, wing root, tail boom
fus_y = pch([6.0, 7.0, 7.75, 8.6, 9.7], [.985, .972, .958, .905, .840])
fus_z = pch([6.0, 7.0, 7.75, 8.6, 9.7], [.215, .140, .088, .060, .040])
_ful = pch([0, 2.0, 4.0, 6.0, 7.6, 9.7], [.35, .45, .78, 1.0, 1.25, 1.6])


def L_fore(s, y):
    """Underside of the forebody from the chine to the keel; behind the inlets the box between the ducts."""
    s, y = np.broadcast_arrays(np.asarray(s, float), np.abs(np.asarray(y, float)))
    yc = np.where(s < 6.0, edge_y(s), fus_y(s)); ze = np.where(s < 6.0, edge_z(s), fus_z(s))
    u = np.clip(y / np.maximum(yc, 1e-6), 0, 1); D = ze - belly(s); e = _ful(s)
    f = (1 - u * u) * (1 + np.minimum(e, 1) * u * u) + np.maximum(e - .6, 0) * .9 * u ** 6 * (1 - u * u)
    return ze - D * np.minimum(f, 1.0)


def L_plate(s, y):
    """Underside of strake, wing root and tail boom outside the engine nacelles."""
    s, y = np.broadcast_arrays(np.asarray(s, float), np.abs(np.asarray(y, float)))
    ye = joint_y(s)
    w = W_lo(np.clip(s, W0[0], 15.2), joint_y(np.clip(s, W0[0], 15.2)))
    ze = np.where(s < W0[0], edge_z(s), lerp(w, np.interp(s, [14.4, 15.4, 17.1], [.035, .045, .050]), smoothstep(13.4, 15.2, s)))
    yo = np.where(s < 7.75, fus_y(s), np.where(s < 8.42, np.interp(s, [7.75, 8.42], [.958, 2.0]), _yo(s)))
    t = np.clip((ye - y) / np.maximum(ye - yo, .02), 0, 1.3)
    g = np.interp(s, [9.0, 11.0], [0, 1])
    return ze + (_zo(s) - ze) * lerp(t * (2 - t), np.minimum(t, 1) ** 2 * (3 - 2 * np.minimum(t, 1)), g)


# fairing of the side weapon bay under the strake: inner seam, outer seam, lowest line
CAN_S = (8.11, 13.33)
can_i = pch([8.11, 8.5, 9.3, 10.35, 11.2, 11.9, 12.5, 13.33], [2.54, 2.45, 2.415, 2.452, 2.470, 2.505, 2.655, 2.828])
can_o = pch([8.11, 8.56, 9.8, 11.0, 12.5, 13.33], [2.545, 2.665, 2.825, 2.900, 2.868, 2.832])
can_d = pch([8.11, 8.5, 9.0, 9.6, 10.3, 11.0, 11.9, 12.6, 13.33], [0, .085, .180, .255, .290, .290, .245, .140, 0])

# ---------------------------------------------------------------- inlet lip (right engine), measured from both inlets of the photograph
LIP = np.array([(8.42, 2.00, -.072), (9.26, 1.775, -.600), (9.35, 1.600, -.705), (8.81, .745, -.590), (8.61, .700, -.470), (7.75, .955, .046), (8.25, 1.870, -.016)])
_lc = LIP.mean(0)
LIP_N = np.linalg.svd(LIP - _lc)[2][2]; LIP_N = LIP_N * np.sign(-LIP_N[0])        # points forward out of the inlet
LIP = LIP - ((LIP - _lc) @ LIP_N)[:, None] * LIP_N

# ---------------------------------------------------------------- fins, pylons, stabilisers
CANT = np.radians(26.0)
FIN_Y, FIN_Z, FIN_H = 2.500, .600, 2.014
FIN_LE0, FIN_LE1, FIN_TE0, FIN_TE1 = 14.50, 16.25, 17.45, 16.87
FIN_E = np.array([0, np.sin(CANT), np.cos(CANT)])
FIN_N = np.array([0, np.cos(CANT), -np.sin(CANT)])        # outboard
FIN_AXIS_S = 16.05


def fin_le(h): return lerp(FIN_LE0, FIN_LE1, np.asarray(h, float) / FIN_H)
def fin_te(h): return lerp(FIN_TE0, FIN_TE1, np.asarray(h, float) / FIN_H)


def fin_half(s, h):
    le, te = fin_le(h), fin_te(h); c = np.maximum(te - le, .05)
    return np.maximum(naca64a(np.clip((s - le) / c, 0, 1)) * c * np.interp(h, [0, FIN_H], [.050, .042]), .0030)


def fin_point(s, h, side=0.0):
    """side +1: outboard face, -1: inboard face."""
    s, h = np.broadcast_arrays(np.asarray(s, float), np.asarray(h, float))
    p = np.stack([s, np.full(s.shape, FIN_Y), np.full(s.shape, FIN_Z)], -1) + h[..., None] * FIN_E
    return p + (side * fin_half(s, h))[..., None] * FIN_N


ST_LE = ((15.33, 2.97), (17.72, 5.02))
ST_TIP = (18.56, 4.80)
ST_TE = (18.95, 2.58)
STAB_S, STAB_Z = 17.02, .118


def stab_le(y): return ST_LE[0][0] + (np.asarray(y, float) - ST_LE[0][1]) * (ST_LE[1][0] - ST_LE[0][0]) / (ST_LE[1][1] - ST_LE[0][1])


def stab_te(y):
    y = np.asarray(y, float)
    a = ST_TE[0] + (y - ST_TE[1]) * (ST_TIP[0] - ST_TE[0]) / (ST_TIP[1] - ST_TE[1])
    b = ST_TIP[0] + (y - ST_TIP[1]) * (ST_LE[1][0] - ST_TIP[0]) / (ST_LE[1][1] - ST_TIP[1])
    c = ST_TE[0] + (ST_TE[1] - y) * (17.45 - ST_TE[0]) / (ST_TE[1] - 2.095)
    return np.where(y > ST_TIP[1], b, np.where(y < ST_TE[1], c, a))


def stab_half(s, y):
    le = stab_le(y); te = ST_TE[0] + (np.asarray(y, float) - ST_TE[1]) * (ST_TIP[0] - ST_TE[0]) / (ST_TIP[1] - ST_TE[1]); c = np.maximum(te - le, .05)
    return np.maximum(naca64a(np.clip((s - le) / c, 0, 1)) * c * np.interp(y, [2.1, 5.02], [.046, .038]), .0035)


# ---------------------------------------------------------------- centre body between the engines and tail sting
def sting_w(s):
    """Half width; the cone is stretched to the published length."""
    s = np.asarray(s, float); t = np.clip((s - 17.55) / (LENGTH - 17.55), 0, 1)
    return np.where(s < 17.55, .752, .752 * np.maximum(1 - t ** 1.75, 0) ** .88)


STING_MID = pch([14.4, 17.4, 18.4, 19.2, LENGTH], [-.02, -.020, .090, .165, .215])
_stt = pch([14.4, 16, 17.3, 18.35, 19.0, LENGTH], [.472, .455, .447, .405, .345, .225])
_stb = pch([14.4, 16, 17.4, 18.35, 19.0, LENGTH], [-.311, -.298, -.282, -.140, .010, .205])


def sting_up(s, y):
    """Upper half; ahead of the nozzles it widens into the deck between the engines."""
    w = np.maximum(np.interp(s, [14.4, 15.2, 16, 17.2], [1.60, 1.25, .93, .752]), 1e-3); w = np.where(np.asarray(s) > 17.2, np.maximum(sting_w(s), 1e-3), w)
    u = np.clip(np.abs(y) / w, 0, 1); m = STING_MID(s)
    return m + (_stt(s) - m) * (1 - u ** 2.6) ** .62


def sting_lo(s, y):
    w = np.maximum(sting_w(s), 1e-3); m = STING_MID(s); ye = BELLY_W * w / .752
    u = np.abs(y); b, e = _stb(s), _stb(s) + .016
    flat = b + (e - b) * (u / ye) ** 2
    v = np.clip((u - ye) / np.maximum(w - ye, 1e-4), 0, 1)
    return np.where(u < ye, flat, e + (m - e) * (1 - (1 - v ** 1.25) ** .75))


# ---------------------------------------------------------------- canopy
_cw = np.array([(2.47, 0), (2.50, .185), (2.58, .300), (2.72, .372), (3.0, .425), (3.4, .463), (3.8, .505), (4.15, .545), (4.5, .545), (4.9, .505), (5.2, .437), (5.45, .325), (5.60, .200), (5.69, 0)])
CANOPY_S0, CANOPY_S1 = 2.47, 5.69
ARCH_TOP, ARCH_SIDE = 3.80, 4.03
REAR_TOP, REAR_SIDE = 4.93, 4.76
_ct = np.linspace(0, 1, 900); _cd = np.r_[0, np.cumsum(np.linalg.norm(np.diff(_cw, axis=0), axis=1))]; _cd = _cd / _cd[-1]
_cs, _cy = PchipInterpolator(_cd, _cw[:, 0])(_ct), PchipInterpolator(_cd, _cw[:, 1])(_ct)


def canopy_w(s):
    return np.interp(np.asarray(s, float), _cs, _cy)


canopy_top = spl([2.47, 2.7, 3.0, 3.4, 3.75, 4.0, 4.3, 4.6, 4.97, 5.3, 5.69], [.675, .782, .935, 1.135, 1.298, 1.392, 1.450, 1.452, 1.392, 1.318, 1.237])


def canopy_z(s, y, off=0.0):
    w = np.maximum(canopy_w(s) + off, 1e-4); u = np.clip(np.abs(y) / w, 0, 1)
    z0 = U(s, canopy_w(s))
    return z0 + (canopy_top(s) + off - z0) * np.sqrt(np.maximum(1 - u * u, 0)) ** np.interp(s, [2.47, 3.2, 4.2, 5.69], [1.0, .95, .95, 1.0])


# ---------------------------------------------------------------- landing gear datum: published height of 4.6 m
Z_GROUND = (2.41 * SCALE - 4.6) / SCALE
NG_S, MG_S = 6.72, 12.70
MG_Y = 5.5 / 2 / SCALE

if __name__ == '__main__':
    for s in (1.85, 4.1, 6, 7, 8, 9, 10, 11, 12, 13, 14, 14.4, 16, 17):
        print(s, 'edge %.2f %.2f' % (joint_y(s), join_z(s) if s > 9.95 else edge_z(s)), ' U:', ' '.join('%.2f' % U(s, y) for y in (0, .5, 1, 1.5, 2, 2.5, 2.9) if y <= max(joint_y(s), .1)), ' top', round(float(_top(s)), 3))
    print('ground', Z_GROUND * SCALE, 'length', LENGTH * SCALE); print('lip residual', np.round((np.array([(8.42, 2.00, -.072), (9.26, 1.775, -.600), (9.35, 1.600, -.705), (8.81, .745, -.590), (8.61, .700, -.470), (7.75, .955, .046), (8.25, 1.870, -.016)]) - LIP), 3).tolist(), LIP_N)
    for s in (9.7, 10.2, 11.2, 12.2, 13.03, 14.4, 15, 16, 17.35):
        p = nacelle_low(s); print(s, np.round(nac(s), 3).tolist(), 'min z %.3f' % p[:, 1].min(), 'y %.2f..%.2f' % (p[:, 0].min(), p[:, 0].max()))
