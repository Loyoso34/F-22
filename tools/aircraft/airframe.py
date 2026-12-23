"""F-22A outer mould line as analytic lofted surfaces (station frame, metres).

Every number below was measured from public reference material (see docs/SOURCES.md):
  * Lockheed Martin F-22 product card: length 18.90, span 13.56, height 5.08,
    wing area 78.04 m^2, horizontal tail span 8.84 m, plus its orthographic plan photo
  * USAF public-domain three-view with landing gear
  * NASA/AIAA 2000-1695 fin planform and rudder hinge line
Section shapes between the measured outlines are engineering judgement.
"""
import numpy as np
from geom import (pch, spl, smoothstep, smootherstep, lerp, bspline_clamped, naca64a,
                  cosspace, MeshBuf)

# ---------------------------------------------------------------- planform
LE_TAN = 0.90040          # 42.0 deg leading-edge sweep
TE_TAN = 0.30750          # 17.1 deg forward-swept trailing edge
LE0, TE0 = 6.570, 16.420  # theoretical centreline chord 9.85 m
Y_TIP = 6.780
RAKE0 = (14.553, 5.955)   # raked tip: trailing-edge corner
RAKE1 = (13.830, 6.780)

LIP_A = np.array([4.80, 0.900, 0.355])   # intake lip, upper inboard
LIP_B = np.array([5.69, 1.890, 0.205])   # upper outboard
LIP_C = np.array([6.26, 1.180, -0.690])  # lower outboard
LIP_D = np.array([5.53, 0.170, -0.600])  # lower inboard

Y_J = 2.20                # wing/body junction
S_J0 = LE0 + LE_TAN * Y_J  # 8.551
S_J1 = TE0 - TE_TAN * Y_J  # 15.7435
Y_BOOM = 1.95
S_NOZ = 15.56             # nacelle ends / nozzle external flaps begin
NOZ_Y0, NOZ_Y1 = 0.170, 1.175

_chy = pch([0, .04, .1, .25, .525, .9, 1.3, 1.9, 2.6, 3.4, 4.1, 4.80],
           [0, .030, .070, .160, .288, .415, .525, .665, .770, .840, .882, .900])


def chine_y(s):
    return _chy(s)


def chine_z(s):
    return 0.355 / 4.80 * np.asarray(s, float)


def wing_le(y):
    return LE0 + LE_TAN * np.asarray(y, float)


def wing_te(y):
    y = np.asarray(y, float)
    te = TE0 - TE_TAN * y
    rk = RAKE0[0] + (y - RAKE0[1]) * (RAKE1[0] - RAKE0[0]) / (RAKE1[1] - RAKE0[1])
    return np.where(y > RAKE0[1], np.minimum(te, rk), te)


_strake_y = pch([5.69, 6.26, 7.4, 8.0, S_J0], [1.890, 1.950, 2.075, 2.142, 2.200])
_strake_z = pch([5.69, 6.26, 7.4, 8.0, S_J0], [0.205, 0.224, 0.262, 0.283, 0.305])


def edge_y(s):
    """Outer edge of the upper body skin in plan view."""
    s = np.asarray(s, float)
    y = chine_y(np.minimum(s, 4.80))
    t = np.clip((s - LIP_A[0]) / (LIP_B[0] - LIP_A[0]), 0, 1)
    y = np.where(s > LIP_A[0], lerp(LIP_A[1], LIP_B[1], t), y)
    y = np.where(s > LIP_B[0], _strake_y(s), y)
    y = np.where(s > S_J1, np.maximum((TE0 - s) / TE_TAN, Y_BOOM), y)
    return y


# ---------------------------------------------------------------- wing
def _wing_z_le(y):
    return 0.305 - 0.0568 * (np.asarray(y, float) - Y_J)      # 3.25 deg anhedral


def _wing_dz_te(y):
    # washout: trailing edge sits above the leading edge toward the tip
    t = (np.asarray(y, float) - Y_J) / (Y_TIP - Y_J)
    return lerp(0.055, 0.092, np.clip(t, -0.1, 1))


def wing_half_thickness(s, y):
    s = np.asarray(s, float); y = np.asarray(y, float)
    le = wing_le(y)
    te = wing_te(y)
    c_th = (TE0 - TE_TAN * y) - le
    tc = lerp(0.0592, 0.0429, np.clip(y / Y_TIP, 0, 1))
    x = np.clip((s - le) / np.maximum(te - le, 1e-6), 0, 1)
    return tc * np.minimum(c_th, (te - le) * 1.12) * naca64a(x) + 0.004 * x


def wing_camber(s, y):
    s = np.asarray(s, float); y = np.asarray(y, float)
    le = wing_le(y); te = wing_te(y)
    x = np.clip((s - le) / np.maximum(te - le, 1e-6), 0, 1)
    droop = -0.0045 * (te - le) * np.exp(-(x / 0.10) ** 2) * smoothstep(2.4, 6.0, y)
    return _wing_z_le(y) + x * _wing_dz_te(y) + droop


def W_up(s, y):
    return wing_camber(s, y) + wing_half_thickness(s, y)


def W_lo(s, y):
    return wing_camber(s, y) - wing_half_thickness(s, y)


# ---------------------------------------------------------------- upper body
# centreline of the body itself (canopy excluded, virtual under the glazing)
_z0 = pch([0, .04, .12, .30, .60, .90, 1.40, 2.0, 2.56, 3.0, 3.4, 4.2, 4.8, 5.3, 5.69, 6.2, 6.7, 7.2, 7.7,
           8.4, 9.4, 11.0, 12.4, 13.4, 14.2, 15.0, S_NOZ, 16.4, 18.2],
          [0, .034, .082, .165, .262, .345, .468, .620, .790, .905, 1.000, 1.140, 1.215, 1.275, 1.310, 1.262,
           1.182, 1.107, 1.050, 1.004, .972, .955, .945, .925, .875, .775, .675, .56, .42])


def _upper_ctrl(s):
    """8 control points of the upper half section at station s."""
    z0 = float(_z0(s))
    ye = float(edge_y(s))
    # --- forebody pattern (fractions of the chine box) -------------------
    yc = float(chine_y(min(s, 4.80)))
    zc = float(chine_z(min(s, 4.80)))
    h = z0 - zc
    fy = np.array([0, .16, .33, .56, .75, .875, .950, 1.0])
    fz = np.array([1, 1, .975, .835, .595, .345, .150, 0.0])
    fore = np.stack([fy * yc, zc + fz * h], 1)
    if s <= 4.0:
        return fore
    # --- mid body pattern (absolute control curves) ----------------------
    K = _MID
    mid = np.zeros((8, 2))
    mid[0] = (0, z0)
    for i in range(1, 7):
        mid[i] = (float(K[i][0](s)), float(K[i][1](s)))
    # outer edge
    if s <= S_J0:
        ze = float(lerp(LIP_A[2], LIP_B[2], np.clip((s - LIP_A[0]) / (LIP_B[0] - LIP_A[0]), 0, 1))
                   if s < LIP_B[0] else _strake_z(s))
        mid[7] = (ye, ze)
    else:
        sw = min(s, S_J1 - 1e-4)
        ze = float(W_up(sw, Y_J)) if s < S_J1 else float(_boom_top(s))
        mid[7] = (ye, ze)
        # tangent-continuous with the wing at the junction
        sl = float((W_up(sw, Y_J + 0.05) - W_up(sw, Y_J)) / 0.05) if s < S_J1 else -0.02
        k6 = np.array([ye - 0.33, ze - sl * 0.33 + 0.004])
        w = float(smoothstep(S_J0, S_J0 + 0.9, s))
        mid[6] = lerp(mid[6], k6, w)
    w = float(smootherstep(4.0, 5.2, s))
    # outer three points must follow the lip exactly between A and B
    out = lerp(fore, mid, w)
    if s <= 4.80:
        out[7] = fore[7]          # the chine itself: the lower body starts on the same line
    else:
        out[7] = mid[7]
        w2 = float(smoothstep(4.80, 5.1, s))
        out[6] = lerp(out[6], mid[6], w2)
    return out


_boom_top = pch([15.0, 15.74, 16.2, 17.0, 18.2], [.415, .400, .425, .430, .425])

# control curves K1..K6 for s >= 4.0: (y(s), z(s))
_sk = [4.0, 4.8, 5.25, 5.69, 6.5, 7.4, 8.4, 10.0, 12.0, 13.4, 14.5, S_NOZ, 16.4, 18.2]
_MID = {
    1: (pch(_sk, [.14, .145, .15, .15, .15, .155, .16, .17, .17, .17, .17, .17, .17, .17]),
        lambda s: _z0(s)),
    2: (pch(_sk, [.29, .305, .32, .325, .32, .32, .32, .33, .34, .34, .34, .34, .34, .34]),
        pch(_sk, [1.085, 1.190, 1.235, 1.245, 1.165, 1.060, .996, .955, .944, .925, .845, .680, .56, .42])),
    3: (pch(_sk, [.49, .505, .515, .52, .52, .55, .60, .66, .67, .67, .66, .66, .66, .66]),
        pch(_sk, [.980, 1.060, 1.055, 1.020, .945, .925, .925, .925, .922, .905, .840, .700, .57, .43])),
    4: (pch(_sk, [.655, .675, .70, .745, .82, .92, 1.01, 1.08, 1.10, 1.10, 1.09, 1.03, 1.03, 1.03]),
        pch(_sk, [.780, .850, .810, .735, .735, .795, .830, .842, .850, .835, .765, .655, .55, .43])),
    5: (pch(_sk, [.765, .800, .945, 1.12, 1.24, 1.34, 1.42, 1.47, 1.49, 1.49, 1.46, 1.33, 1.30, 1.30]),
        pch(_sk, [.590, .640, .545, .470, .555, .625, .660, .710, .725, .710, .640, .560, .50, .43])),
    6: (pch(_sk, [.830, .868, 1.17, 1.51, 1.67, 1.75, 1.82, 1.85, 1.86, 1.86, 1.80, 1.62, 1.60, 1.60]),
        pch(_sk, [.430, .470, .385, .315, .375, .420, .455, .545, .560, .545, .500, .455, .45, .43])),
}


def U_section(s, n=41, u=None):
    return bspline_clamped(_upper_ctrl(float(s)), n, u)


_u_cache = {}


def U_body(s, y):
    """Upper body height at plan position (scalar s, array y)."""
    key = round(float(s), 4)
    if key not in _u_cache:
        _u_cache[key] = U_section(key, 400)
    c = _u_cache[key]
    return np.interp(np.abs(y), c[:, 0], c[:, 1])


# ---------------------------------------------------------------- lower forebody
def fillet_poly(V, R, n_leg=5, n_arc=6):
    """Polyline of flats with quadratic blends. V: (m,2), R: cut distance at interior vertices."""
    V = np.asarray(V, float)
    m = len(V)
    out = []
    prev = V[0]
    for i in range(1, m - 1):
        a, b, c = V[i - 1], V[i], V[i + 1]
        la, lc = np.linalg.norm(b - a), np.linalg.norm(c - b)
        ra = min(R[i - 1], 0.48 * la)
        rc = min(R[i - 1], 0.48 * lc)
        p = b + (a - b) * (ra / max(la, 1e-9))
        q = b + (c - b) * (rc / max(lc, 1e-9))
        t = np.linspace(0, 1, n_leg)[:-1, None]
        out.append(prev + (p - prev) * t)
        t = np.linspace(0, 1, n_arc)[:-1, None]
        out.append((1 - t) ** 2 * p + 2 * t * (1 - t) * b + t ** 2 * q)
        prev = q
    t = np.linspace(0, 1, n_leg)[:, None]
    out.append(prev + (V[-1] - prev) * t)
    return np.vstack(out)


_zb_f = pch([0, .04, .1, .25, .5, .9, 1.4, 2.0, 2.6, 3.2, 4.6, 5.53, 6.6],
            [0, -.024, -.058, -.122, -.205, -.300, -.402, -.495, -.555, -.580, -.584, -.600, -.600])
_v1y = pch([0, .25, .5, 1.2, 2.0, 3.0, 4.0, 4.8, 5.53, 6.6], [.80, .81, .81, .80, .765, .675, .545, .455, .43, .40])
_v1z = pch([0, .25, .5, 1.2, 2.0, 3.0, 4.0, 4.8, 5.53, 6.6], [.56, .56, .57, .59, .60, .62, .64, .64, .64, .64])
_v2y = pch([0, .5, 1.2, 2.0, 3.0, 4.0, 4.8, 5.53, 6.6], [.36, .36, .34, .30, .265, .215, .180, .2025, .238])
_fy = pch([4.80, 5.2, 5.69, 6.6], [.900, .865, .800, .700])


def L_fore_section(s, n_leg=5, n_arc=6):
    """Lower forebody half section, chine -> keel."""
    s = float(s)
    yc = float(chine_y(min(s, 4.80))) if s <= 4.80 else float(_fy(s))
    zc = float(chine_z(min(s, 4.80)))
    zb = float(_zb_f(s))
    h = zc - zb
    V = [(yc, zc),
         (yc * float(_v1y(s)), zc - h * float(_v1z(s))),
         (yc * float(_v2y(s)), zb),
         (0.0, zb)]
    r = 0.30 * yc + 0.02
    # the lower edge sharpens towards the intake, where it meets the foot of the splitter plate
    k = min(max((s - 4.0) / 1.53, 0.0), 1.0)
    return fillet_poly(V, [r * 1.25, r * (1 - k * k * (3 - 2 * k)) + 0.004], n_leg, n_arc)


# ---------------------------------------------------------------- lower main body
_zb = pch([6.26, 7.4, 8.55, 10.0, 11.5, 12.5, 13.3, 14.27, 15.0, S_NOZ, 15.8, 16.4],
          [-.690, -.707, -.695, -.668, -.632, -.610, -.580, -.500, -.400, -.318, -.285, -.205])
_cy = pch([6.26, 8.55, 10.0, 12.0, 13.4, 14.5, S_NOZ, 16.4], [1.180, 1.185, 1.180, 1.165, 1.160, 1.165, 1.185, 1.19])
_cz = pch([6.26, 7.4, 8.55, 10.0, 10.6, 12.0, 12.5, 13.4, 14.5, 15.25, S_NOZ, 16.4],
          [-.690, -.690, -.660, -.600, -.565, -.440, -.395, -.320, -.240, -.186, -.150, .010])
_ly = pch([6.26, 7.4, S_J0, 10.0, 12.0, 13.4, 14.5, S_NOZ, 16.4], [1.765, 1.690, 1.645, 1.625, 1.615, 1.600, 1.575, 1.52, 1.5])
_lz = pch([6.26, 7.4, S_J0, 10.0, 12.0, 13.4, 14.5, S_NOZ, 16.4], [.045, -.050, -.125, -.095, -.060, .000, .085, .165, .22])
_ky = pch([6.26, 9.0, 12.0, 14.5, 16.4], [.70, .70, .72, .72, .70])
_rc = pch([6.26, 7.4, 10.0, 12.0, 14.0, S_NOZ], [.012, .05, .16, .26, .30, .26])
_rl = pch([6.26, 7.4, S_J0, 10.0, 14.0, S_NOZ], [.05, .16, .30, .34, .34, .30])
_boom_bot = pch([15.0, 15.74, 16.2, 17.0, 17.6, 18.2], [.30, .285, .275, .315, .362, .400])


def L_body_section(s, n_leg=6, n_arc=7):
    """Lower main-body half section, outer edge -> belly centreline."""
    s = float(s)
    ye = float(edge_y(s))
    if s <= S_J0:
        ze = float(_strake_z(s))
    elif s < S_J1:
        ze = float(W_lo(s, Y_J))
    else:
        ze = float(_boom_bot(s))
    zb = float(_zb(min(s, 16.4)))
    cz = float(_cz(min(s, 16.4)))
    V = [(ye, ze),
         (float(_ly(s)), float(_lz(s))),
         (float(_cy(s)), cz),
         (float(_ky(s)), zb),
         (0.0, zb)]
    return fillet_poly(V, [float(_rl(s)), float(_rc(s)), 0.28], n_leg, n_arc)


_l_cache = {}


def L_body(s, y):
    key = round(float(s), 4)
    if key not in _l_cache:
        _l_cache[key] = L_body_section(key, 24, 24)[::-1]
    c = _l_cache[key]
    return np.interp(np.abs(y), c[:, 0], c[:, 1])


# ---------------------------------------------------------------- canopy
_cz_top = spl([2.56, 2.90, 3.30, 3.70, 4.00, 4.30, 4.65, 5.05, 5.40, 5.72],
              [.790, 1.010, 1.238, 1.430, 1.540, 1.595, 1.575, 1.495, 1.400, 1.305])
_sill_y = pch([2.46, 2.50, 2.58, 2.72, 2.95, 3.25, 3.60, 4.0, 4.5, 4.9, 5.2, 5.45, 5.62, 5.72, 5.76],
              [0, .12, .235, .345, .455, .530, .572, .588, .588, .570, .525, .425, .29, .14, 0])
CANOPY_S0, CANOPY_S1 = 2.46, 5.76


def sill_outline(n=64):
    """Plan-view outline (half) of the canopy frame lower edge, front -> back."""
    t = 0.5 * (1 - np.cos(np.linspace(0, np.pi, n)))
    s = CANOPY_S0 + (CANOPY_S1 - CANOPY_S0) * t
    return np.stack([s, _sill_y(s)], 1)


def canopy_top(s):
    s = np.asarray(s, float)
    z = _cz_top(s)
    # tuck the ends onto the body skin
    zb = np.array([float(U_body(si, 0.0)) for si in np.atleast_1d(s)]).reshape(s.shape)
    return np.maximum(z, zb + 0.002)


# ---------------------------------------------------------------- fins
FIN_CANT = np.radians(27.8)
FIN_ROOT = np.array([13.20, 1.520, 0.470])
FIN_H = (3.37 - 0.470) / np.cos(FIN_CANT)
FIN_E = np.array([0, np.sin(FIN_CANT), np.cos(FIN_CANT)])
FIN_N = np.array([0, np.cos(FIN_CANT), -np.sin(FIN_CANT)])     # outboard/down normal
FIN_LE = (13.20, 14.585)
FIN_TE = (17.36, 15.925)
RUD_H0 = 0.28


def fin_le(h):
    return lerp(FIN_LE[0], FIN_LE[1], np.asarray(h, float) / FIN_H)


def fin_te(h):
    return lerp(FIN_TE[0], FIN_TE[1], np.asarray(h, float) / FIN_H)


def fin_hinge(h):
    return fin_te(h) - lerp(0.915, 0.830, np.asarray(h, float) / FIN_H)


def fin_half_t(s, h):
    le, te = fin_le(h), fin_te(h)
    x = np.clip((s - le) / (te - le), 0, 1)
    tc = lerp(0.050, 0.040, np.asarray(h, float) / FIN_H)
    prof = np.where(x < 0.42, np.sin(np.pi / 2 * np.clip(x / 0.42, 0, 1) ** 0.72),
                    np.cos(np.pi / 2 * np.clip((x - 0.42) / 0.58, 0, 1) ** 1.35))
    return 0.5 * tc * (te - le) * np.maximum(prof, 0) + 0.003


def fin_point(s, h, side):
    """side=+1 outboard face, -1 inboard face, 0 mid-plane."""
    s = np.asarray(s, float); h = np.asarray(h, float)
    t = fin_half_t(s, h) * side
    base = np.stack([s, FIN_ROOT[1] + FIN_E[1] * h, FIN_ROOT[2] + FIN_E[2] * h], -1)
    return base + t[..., None] * FIN_N


# ---------------------------------------------------------------- stabilators
STAB_Y0, STAB_Y1 = 1.975, 4.420
STAB_Z = 0.415
STAB_PIVOT = np.array([17.02, 1.95, 0.405])


def stab_le(y):
    y = np.asarray(y, float)
    inner = 16.185 + (y - 1.975) * (15.862 - 16.185) / (2.985 - 1.975)
    outer = 15.862 + (y - 2.985) * LE_TAN
    return np.where(y < 2.985, inner, outer)


def stab_te(y):
    y = np.asarray(y, float)
    inner = 18.135 + (y - 1.975) * (18.90 - 18.135) / (2.795 - 1.975)
    outer = 18.90 - (y - 2.795) * TE_TAN * 1.02
    return np.where(y < 2.795, inner, outer)


def stab_half_t(s, y):
    le, te = stab_le(y), stab_te(y)
    x = np.clip((s - le) / (te - le), 0, 1)
    tmax = lerp(0.066, 0.030, (np.asarray(y, float) - STAB_Y0) / (STAB_Y1 - STAB_Y0))
    prof = np.where(x < 0.45, np.sin(np.pi / 2 * np.clip(x / 0.45, 0, 1) ** 0.70),
                    np.cos(np.pi / 2 * np.clip((x - 0.45) / 0.55, 0, 1) ** 1.25))
    return tmax * np.maximum(prof, 0) + 0.0025


def wing_area_check():
    ys = np.linspace(0, Y_TIP, 2001)
    return 2 * np.trapezoid((TE0 - TE_TAN * ys) - (LE0 + LE_TAN * ys), ys)


if __name__ == '__main__':
    print('reference wing area %.2f m^2 (published 78.04)' % wing_area_check())
    print('span %.2f  stab span %.2f  length %.2f' % (2 * Y_TIP, 2 * STAB_Y1, 18.90))
    for s in [1, 2, 3.4, 4.4, 4.8, 5.378, 6.5, 8.4, 10, 12]:
        c = U_section(s, 400)
        print(s, 'top', round(c[0, 1], 3), 'edge', c[-1].round(3), 'min dy', np.diff(c[:, 0]).min().round(5))
