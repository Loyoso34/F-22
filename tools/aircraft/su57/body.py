"""Skin panels of the Su-57: body, strakes, nacelles, wings, tail surfaces, inlets, canopy. Right half, station frame."""
import numpy as np
import shape
from shape import *
from parts_gear import box, cyl, lathe, tube, beam_seg, frame_from, keep_inside_convex, thicken
from parts_body import clip_outside_convex, PLAN, SIDE

MAT_NAMES = ['skin', 'edge', 'duct', 'dark', 'rib', 'ti', 'ring', 'petal', 'petal_in', 'hot', 'bay', 'glass', 'frame', 'fan', 'dome', 'cove', 'hinge', 'lens', 'grille', 'flame', 'inner', 'lip']
(M_SKIN, M_EDGE, M_DUCT, M_DARK, M_RIB, M_TI, M_RING, M_PETAL, M_PETIN, M_HOT, M_BAY, M_GLASS, M_FRAME, M_FAN, M_DOME, M_COVE, M_HINGE, M_LENS, M_GRILLE, M_FLAME, M_INNER, M_LIP) = range(len(MAT_NAMES))
# charts of the line drawing; chart 0: no lines
CH = dict(none=0, up=1, lo=2, nac=3, wu=4, wl=5, fo=6, fi=7, su=8, sl=9, eng=10, pyl=11, fl=12)


def ch(mat, chart):
    return CH[chart] * 100 + mat


G = .006                                     # gap around control surfaces
RADOME_S, TAILCONE_S = 1.85, 18.82
METAL_S = 14.38


def spread(a, b, n, foci=()):
    """n + 1 positions from a to b, denser around the foci (centre, width, weight)."""
    t = np.linspace(a, b, 600)
    w = np.ones_like(t)
    for c, d, k in foci:
        w += k * np.exp(-((t - c) / d) ** 2)
    q = np.r_[0, np.cumsum(.5 * (w[1:] + w[:-1]) * np.diff(t))]
    return np.interp(np.linspace(0, q[-1], n + 1), q, t)


def surf(fn, s, y):
    return np.stack([np.broadcast_to(s, np.shape(y)).astype(float), np.asarray(y, float), fn(np.broadcast_to(s, np.shape(y)), y)], -1)


# ------------------------------------------------------------------ body skins
S_NOSE = np.array([0, .004, .012, .03, .06, .10, .16, .24, .34, .46, .60, .78, 1.0, 1.25, 1.55, RADOME_S])
NU = 46


def up_cols(s):
    ye = float(fixed_y(s)) if s < W0[0] else float(joint_y(s))
    if s <= 6.0:
        return ye * np.linspace(0, 1, NU + 1) ** .92
    k = float(smoothstep(9.9, 12.5, s)); r = float(_nr_at(s)); c = float(_ncy_at(s))
    a = float(smoothstep(6.0, 8.2, s))
    foc = [(.95 * lerp(.985, 1.2, a), .30, 1.2 * (1 - k)), (c - r * .93, .13, 4.5 * k), (c + r * .93, .13, 3.0 * k), (c, .45, .8 * k)]
    return spread(0, ye, NU, foc)


def _nr_at(s): return float(shape._nr(max(s, 14.4)))
def _ncy_at(s): return float(shape._ncy(s))


def body_upper():
    """Upper skin from the nose tip to the bare metal nacelles."""
    B = MeshBuf()
    S = np.unique(np.round(np.r_[S_NOSE, np.arange(2.0, 6.0, .125), np.arange(6.0, 8.4, .08), 7.40, 8.24, np.arange(8.4, 10.0, .12), W0[0], np.arange(10.1, METAL_S, .125), METAL_S], 4))
    P = np.zeros((len(S), NU + 1, 3))
    for i, s in enumerate(S):
        P[i] = surf(U, s, up_cols(s))
        if s < W0[0]: P[i, -1, 2] = U(s, P[i, -1, 1])
    k = list(S).index(RADOME_S)
    B.grid(P[:k + 1], ch(M_DOME, 'up')); B.grid(P[k:], ch(M_SKIN, 'up'))
    return B


def body_lower():
    """Forebody underside and the box between the inlet ducts as far as the nacelles close onto it."""
    B = MeshBuf()
    S = np.unique(np.round(np.r_[S_NOSE, np.arange(2.0, 7.7, .14), np.arange(7.75, 9.71, .15), 9.70], 4))
    t = np.linspace(0, 1, 27); v = 1 - (1 - t) ** 1.25
    P = np.zeros((len(S), len(v), 3))
    for i, s in enumerate(S):
        yc = float(edge_y(s)) if s < 6 else float(fus_y(s))
        y = yc * v; P[i] = surf(L_fore, s, y)
    k = list(S).index(RADOME_S)
    B.grid(P[:k + 1], ch(M_DOME, 'fl')); B.grid(P[k:], ch(M_SKIN, 'fl'))
    return B


S_LOW = np.unique(np.round(np.r_[np.arange(9.70, METAL_S, .16), METAL_S], 4))


def belly_row(s, n=10):
    """Belly plate from the centre line to the seam with the nacelle."""
    yi, zi = nacelle_low(s)[0]
    t = np.linspace(0, 1, n); e = float(belly_e(s)); b = float(belly(s))
    y = np.r_[BELLY_W * t[:-1] / t[-2], yi]
    z = np.r_[b + (e - b) * (y[:-1] / BELLY_W) ** 2, zi]
    return np.stack([np.full(n, s), y, z], 1)


def _hermite(p, t0, q, t1, t):
    return (2 * t ** 3 - 3 * t ** 2 + 1) * p + (t ** 3 - 2 * t ** 2 + t) * t0 + (-2 * t ** 3 + 3 * t ** 2) * q + (t ** 3 - t ** 2) * t1


def _lip_rows(nr=13):
    """Loft from the slanted inlet lip to the first regular nacelle section: (rows, points), and the lip polygon."""
    R1, R2 = nacelle_low(9.70), nacelle_low(9.76)
    R1 = np.c_[np.full(len(R1), 9.70), R1]; T1 = (np.c_[np.full(len(R2), 9.76), R2] - R1) / .06
    n1, n2, n3, n4, n5 = NK                                  # the same number of points along the lip: inner wall, inner corner, bottom, outer corner, outer wall
    A, Bo1, Bo2, Bi1, Bi2, Ti, _ = LIP
    hi = lerp(Bi2, Ti, .34)
    seg = lambda p, q, n: p + (q - p) * np.linspace(0, 1, n)[:, None]
    L = np.vstack([seg(hi, Bi2, n1), seg(Bi2, Bi1, n2)[1:], seg(Bi1, Bo2, n3)[1:], seg(Bo2, Bo1, n4)[1:], seg(Bo1, A, n5)[1:]])
    h = (R1 - L)[:, 0]
    side = np.r_[np.zeros(n1 + n2 + n3 + n4 - 3), np.linspace(0, 1, n5 - 1)]
    T0 = np.stack([np.ones(len(L)), lerp(.02, .42, side), np.r_[np.full(n1 + n2 - 1, -.02), np.full(n3 - 1, -.16), np.full(n4 - 1, -.10), np.linspace(-.06, 0, n5 - 1)]], 1)
    t = np.linspace(0, 1, nr)[:, None, None]
    H = _hermite(L, T0 * h[:, None], R1, T1 * h[:, None], t)
    # inner cheek of the inlet, above the first row: outer wall of the channel that bleeds the boundary layer off the fuselage side
    v = np.linspace(0, 1, 7)[:, None]; lipc = lerp(hi, Ti, v); zz = np.linspace(float(R1[0, 2]), .02, 7)
    end = np.stack([np.full(7, 9.70), [float(np.interp(z, *_fside(9.70)[::-1])) - .006 for z in zz], zz], 1); end[0] = R1[0]
    hc = (end - lipc)[:, 0]
    C = _hermite(lipc, T0[0] * hc[:, None], end, lerp(T1[0], np.array([1., -.12, 0]), v) * hc[:, None], t)
    return H, C, L


def nacelle_skin():
    """Painted nacelle underside: from the slanted inlet lip to the bare metal, and the belly between the two."""
    B = MeshBuf(); H, C, L = _lip_rows(); A, Ti = LIP[0], LIP[5]; hi = L[0]
    seg = lambda p, q, n: p + (q - p) * np.linspace(0, 1, n)[:, None]
    B.grid(H, ch(M_SKIN, 'nac'), flip=True); B.grid(C, ch(M_SKIN, 'none'), flip=False)
    roof = C[:, -1]; B.grid(np.stack([roof, np.stack([roof[:, 0], fus_y(roof[:, 0]) - .004, fus_z(roof[:, 0])], 1)], 1), ch(M_SKIN, 'none'))      # ceiling of the channel
    low = H[-4:, 0]; B.grid(np.stack([low, np.stack([low[:, 0], low[:, 1], L_fore(low[:, 0], low[:, 1]) + .01], 1)], 1), ch(M_SKIN, 'none'))    # closes the channel where it meets the belly
    N = np.array([np.c_[np.full(sum(NK) - 4, s), nacelle_low(s)] for s in S_LOW])
    B.grid(N, ch(M_SKIN, 'nac'), flip=True)
    B.grid(np.array([belly_row(s) for s in S_LOW]), ch(M_SKIN, 'lo'), flip=True)
    Lc = np.vstack([L, seg(A, LIP[6], 3)[1:], seg(LIP[6], Ti, 10)[1:], seg(Ti, hi, 7)[1:]])
    return B, Lc


def _fside(s):
    """(y, z) of the fuselage box side, for lookups by height."""
    y = np.linspace(.3, float(fus_y(s)), 60)
    return y, L_fore(s, y)


def strake_lower():
    """Underside of strake, wing root and tail boom outside the nacelle."""
    B = MeshBuf(); seam = _lip_rows(25)[0][:, -1]            # outer edge of the nacelle skin between lip and first regular section
    S = np.unique(np.round(np.r_[np.arange(6.0, 7.4, .14), 7.40, 7.55, 7.68, 7.75, 7.80, np.arange(7.9, 8.2, .1), 8.24, 8.25, 8.33, 8.42, np.arange(8.55, 9.9, .15), 9.70, W0[0], np.arange(10.1, METAL_S, .16), METAL_S, METAL_S + .004, np.arange(14.5, 17.05, .17), 17.05], 4))
    nc = 20; P = np.zeros((len(S), nc, 3))
    for i, s in enumerate(S):
        ye = float(fixed_y(s)) if s < W0[0] else float(joint_y(s)); zi = None
        if s < 7.75: yi = float(fus_y(s)) - .012
        elif s < 8.42: yi, zi = float(np.interp(s, [7.75, 8.25, 8.42], [LIP[5, 1], LIP[6, 1], LIP[0, 1]])), float(np.interp(s, [7.75, 8.25, 8.42], [LIP[5, 2], LIP[6, 2], LIP[0, 2]]))
        elif s < 9.70: yi, zi = float(np.interp(s, seam[:, 0], seam[:, 1])), float(np.interp(s, seam[:, 0], seam[:, 2]))
        else: yi, zi = (float(q) for q in nacelle_low(s)[-1])
        if s > METAL_S: yi -= .12; zi = None
        t = np.linspace(0, 1, nc); y = yi + (ye - yi) * t
        P[i] = surf(L_plate, s, y)
        if zi is not None: P[i, :, 2] += (zi - P[i, 0, 2]) * np.exp(-((y - yi) / .22) ** 2)
        if s <= 6.001: P[i, :, 2] = edge_z(s)
    B.grid(P, ch(M_SKIN, 'lo'), flip=True)
    return B


def side_bay():
    """Long fairing of the side weapon bay."""
    B = MeshBuf()
    S = np.r_[CAN_S[0], CAN_S[0] + (CAN_S[1] - CAN_S[0]) * (.5 - .5 * np.cos(np.pi * np.linspace(.05, .965, 46))), CAN_S[1]]
    nv = 21; P = np.zeros((len(S), nv, 3))
    for i, s in enumerate(S):
        a, b, d = float(can_i(s)), float(can_o(s)), float(can_d(s)); t = np.linspace(0, 1, nv)
        v = np.abs(2 * t - 1) ** lerp(1.15, 1.45, smoothstep(8.3, 9.6, s)); y = a + (b - a) * t
        z0 = L_plate(s, np.minimum(y, float(joint_y(s))))
        P[i] = np.stack([np.full(nv, s), y, z0 - d * (1 - v) + .003 * (v > .999)], 1)
    B.grid(P, ch(M_SKIN, 'lo'), flip=True)
    return B


def boom():
    """Tail boom beside the bare metal nacelle: upper deck, outer side, aft face."""
    B = MeshBuf()
    S = np.unique(np.round(np.r_[METAL_S, np.arange(14.5, 17.05, .125), 17.05], 4))
    rows, side = [], []
    for s in S:
        ye = float(joint_y(s)); yi = float(_ncy_at(s)) + .80 * float(_nr_at(s))
        y = spread(yi, ye, 20, [(yi + .12, .12, 2)]); rows.append(surf(U, s, y))
        zt, zb = float(U(s, ye)), float(L_plate(s, ye))
        side.append([(s, ye, zt), (s, ye + .006, lerp(zt, zb, .33)), (s, ye + .006, lerp(zt, zb, .67)), (s, ye, zb)])
    B.grid(np.array(rows), ch(M_SKIN, 'up'))
    k = int(np.searchsorted(S, 15.2)); B.grid(np.array(side)[k:], ch(M_SKIN, 'none'))
    top = rows[-1]; low = surf(L_plate, 17.05, top[:, 1])
    B.grid(np.stack([top, low], 1), ch(M_DARK, 'none'))
    return B


def deck_between():
    """Upper skin of the centre body between the metal nacelles."""
    B = MeshBuf()
    S = np.unique(np.round(np.r_[METAL_S, np.arange(14.5, 17.3, .125), 17.30], 4))
    rows = []
    for s in S:
        yi = float(_ncy_at(s)) - .80 * float(_nr_at(s)); w = float(smoothstep(METAL_S, 15.1, s))       # ends inside the engine's tube, until the two part
        y = spread(0, lerp(yi, min(yi, .80), float(smoothstep(16.75, 17.25, s))), 20, [(.72, .15, 2)])
        rows.append(np.stack([np.full(len(y), s), y, lerp(U(s, y), sting_up(s, y), w)], 1))
    B.grid(np.array(rows), ch(M_SKIN, 'up'))
    return B


def tail_sting():
    B = MeshBuf()
    nv = 20
    # underside from the metal joint on, with the side that rises to the widest line
    S = np.unique(np.round(np.r_[METAL_S, METAL_S + .004, np.arange(14.5, 17.3, .17), 17.30, np.arange(17.45, 18.8, .11), TAILCONE_S, np.arange(18.92, LENGTH - .06, .09), LENGTH - .05, LENGTH - .02, LENGTH - .006, LENGTH], 4))
    lo = []
    for s in S:
        w = max(float(sting_w(s)), 1e-4); y = np.r_[np.linspace(0, BELLY_W * w / .752, 9), BELLY_W * w / .752 + (w - BELLY_W * w / .752) * np.linspace(0, 1, 11)[1:]]
        z = sting_lo(s, y); k = float(smoothstep(17.3, 16.7, s))
        if k > 0:                                                   # web between belly and nacelle
            p = nacelle_low(s); yi, zi = p[0]; ye = yi + .035
            if s > METAL_S + .001:                                  # into the wall of the bare tube
                zt = belly_e(s) + (zi + .02 - belly_e(s)) * 1.29 - float(shape._ncz(s)); ye = max(ye, float(_ncy_at(s)) - np.sqrt(max(float(_nr_at(s)) ** 2 - zt ** 2, .01)) + .045)
            yw = np.where(y > BELLY_W, BELLY_W + (ye - BELLY_W) * np.clip((y - BELLY_W) / (.752 - BELLY_W), 0, 1), y)
            zw = np.where(y > BELLY_W, belly_e(s) + (zi + .02 - belly_e(s)) * np.clip((yw - BELLY_W) / (yi - BELLY_W), 0, 1.2) ** 1.4, z)
            y, z = lerp(y, yw, k), lerp(z, zw, k)
        lo.append(np.stack([np.full(len(y), s), y, z], 1))
    lo = np.array(lo); k0, k1 = list(S).index(17.30), list(S).index(TAILCONE_S)
    B.grid(lo[:k1 + 1], ch(M_SKIN, 'lo'), flip=True); B.grid(lo[k1:], ch(M_DOME, 'lo'), flip=True)
    up = []
    for s in S[k0:]:
        w = max(float(sting_w(s)), 1e-4); y = w * np.sin(np.linspace(0, np.pi / 2, nv)); up.append(np.stack([np.full(nv, s), y, sting_up(s, y)], 1))
    up = np.array(up)
    B.grid(up[:k1 - k0 + 1], ch(M_SKIN, 'up')); B.grid(up[k1 - k0:], ch(M_DOME, 'up'))
    return B


# ------------------------------------------------------------------ inlet duct
FAN_S, FAN_R = 13.35, .452


def duct(Lc, squash=None):
    """Inlet duct from the lip to the engine face. `squash` presses the wall inboard where the main wheel is stowed."""
    B = MeshBuf()
    L = resample(Lc, 56, closed=True); c = L.mean(0)
    # rounded lip: outer edge -> nose of the lip -> inside
    off = lambda d, k: L + (c - L) / np.linalg.norm(c - L, axis=1)[:, None] * d - LIP_N * k
    rings = [L, off(.006, -.012), off(.018, -.008), off(.028, 0) + [.015, 0, 0], off(.034, 0) + [.07, 0, 0]]
    Q = np.concatenate([np.array(rings), np.array(rings)[:, :1]], 1); B.grid(Q[:3], ch(M_SKIN, 'none')); B.grid(Q[2:], M_LIP)
    yf, zf = float(_ncy_at(FAN_S)), .085
    a = np.arctan2(L[:, 2] - c[2], L[:, 1] - c[1])
    E = np.stack([np.full(56, FAN_S), yf + FAN_R * np.cos(a), zf + FAN_R * np.sin(a)], 1)
    T0 = np.stack([np.full(56, 3.4), 1.15 * smoothstep(1.35, .85, L[:, 1]), np.full(56, .12)], 1); T1 = np.array([2.6, 0, .1])
    t = np.r_[np.linspace(0, .2, 7)[1:], np.linspace(.2, 1, 25)[1:]]
    R0 = rings[4]
    rows = [R0] + [(2 * u ** 3 - 3 * u ** 2 + 1) * R0 + (u ** 3 - 2 * u ** 2 + u) * T0 + (-2 * u ** 3 + 3 * u ** 2) * E + (u ** 3 - u ** 2) * T1 for u in t]
    D = np.array(rows)
    if squash is not None: D = squash(D)
    D = np.concatenate([D, D[:, :1]], 1)
    B.grid(D[:8], M_DUCT); B.grid(D[7:], M_DUCT)
    return B


def fan_face():
    """Inlet guide vanes, hub and first stage, centred at the origin; axis = s."""
    B = MeshBuf()
    n = 27
    for k in range(n):
        a = 2 * np.pi * k / n; P = np.zeros((5, 3, 3))
        for i, r in enumerate(np.linspace(.14, FAN_R + .004, 5)):
            tw = lerp(.35, .75, i / 4); c = .055
            for j, u in enumerate((-.5, 0, .5)):
                t = np.array([0, -np.sin(a), np.cos(a)]); e = np.array([0, np.cos(a), np.sin(a)])
                P[i, j] = e * r + t * (u * c * 2 * np.cos(tw)) + np.array([u * c * 2 * np.sin(tw) + .008 * (1 - 4 * u * u), 0, 0])
        B.grid(P, M_FAN)
    lathe(B, [-.16, 0, 0], [1, 0, 0], [(0, .001), (.02, .05), (.06, .095), (.12, .135), (.17, .148), (.26, .150)], M_FAN, 28, caps=False)
    lathe(B, [.07, 0, 0], [1, 0, 0], [(0, FAN_R + .01), (0, .001)], M_DARK, 28, caps=False)
    return B


# ------------------------------------------------------------------ wing
LEF_Y1 = 6.30
LEF_A, LEF_B = (10.62, 3.14), (14.23, 6.27)                 # hinge of the leading-edge flap
FLAP_Y0, FLAP_Y1, AIL_Y1 = 3.14, 4.93, 6.35
FLAP_A, FLAP_B, AIL_B = (15.42, 3.10), (15.14, 4.93), (15.40, 6.34)


def lef_hinge(y): return LEF_A[0] + (np.asarray(y, float) - LEF_A[1]) * (LEF_B[0] - LEF_A[0]) / (LEF_B[1] - LEF_A[1])
def te_hinge(y): return np.interp(y, [FLAP_A[1], FLAP_B[1], AIL_B[1]], [FLAP_A[0], FLAP_B[0], AIL_B[0]])


def zone(B, ys, f0, f1, nc, up=True, lo=True, mat=(M_SKIN, M_SKIN), le=False, charts=('wu', 'wl')):
    """Upper and lower wing skin between the lines f0(y) and f1(y)."""
    t = np.linspace(0, 1, nc); t = 1 - np.cos(t * np.pi / 2) if le else t
    a, b = f0(ys), f1(ys)
    S = a[:, None] + (b - a)[:, None] * t; Y = np.repeat(ys[:, None], nc, 1)
    if up: B.grid(np.stack([S, Y, W_up(S, Y)], -1), ch(mat[0], charts[0]), flip=True)
    if lo: B.grid(np.stack([S, Y, W_lo(S, Y)], -1), ch(mat[1], charts[1]))
    return S


def rib_face(B, y, s0, s1, facing, n=16, mat=M_COVE):
    """Closing wall along the chord at span y."""
    s = np.linspace(s0, s1, n); Y = np.full(n, y)
    B.grid(np.stack([np.stack([s, Y, W_up(s, Y)], 1), np.stack([s, Y, W_lo(s, Y)], 1)]), mat, flip=facing > 0)


def cove(B, ys, line, sgn, gap=G, depth=1.0):
    """Concave wall of the fixed wing in front of a flap hinge (sgn +1: flap behind, -1: flap ahead)."""
    s = line(ys) - sgn * gap; zu, zl = W_up(s, ys), W_lo(s, ys); zm, h = .5 * (zu + zl), .5 * (zu - zl)
    a = np.linspace(-np.pi / 2, np.pi / 2, 9)
    P = np.array([np.stack([s - sgn * h * depth * np.cos(t), ys, zm - h * np.sin(t)], 1) for t in a])
    B.grid(P, M_COVE, flip=sgn > 0)


def nose_round(B, ys, line, sgn, gap=G, mat=M_COVE, chart=0):
    """Rounded edge of the moving surface itself."""
    s = line(ys) + sgn * gap; zu, zl = W_up(s, ys), W_lo(s, ys); zm, h = .5 * (zu + zl), .5 * (zu - zl)
    a = np.linspace(-np.pi / 2, np.pi / 2, 9)
    P = np.array([np.stack([s - sgn * h * .92 * np.cos(t), ys, zm - h * np.sin(t)], 1) for t in a])
    B.grid(P, mat, flip=sgn > 0)


def wing_fixed():
    B = MeshBuf()
    # root strip: follows the joint with the body, which steps inboard behind s = 11
    y1 = 3.30; n = 34
    le0 = lambda y: np.where(y < LEF_A[1] + .02, wing_le(np.maximum(y, W0[1])), 0)
    t = np.linspace(0, 1, n)
    for fn, mat, fl in ((W_up, ch(M_SKIN, 'wu'), True), (W_lo, ch(M_SKIN, 'wl'), False)):
        rows = []
        for u in np.linspace(0, 1, 4):
            a = lerp(W0[0], float(lef_hinge(y1)) + G, u) if u > 0 else W0[0]; b = lerp(S_WJ - .02, float(te_hinge(y1)) - G, u)
            s = a + (b - a) * t; yj = joint_y(np.clip(s, W0[0] + 1e-6, 20)); y = lerp(yj, np.full(n, y1), u); z = fn(s, y)
            if u == 0 and fn is W_up: z = U(np.clip(s, W0[0] + 1e-6, 20), yj)
            if u == 0 and fn is W_lo: z = L_plate(np.clip(s, W0[0] + 1e-6, 20), yj)
            rows.append(np.stack([s, y, z], 1))
        B.grid(np.array(rows), mat, flip=fl)
    ys = np.r_[y1, np.linspace(3.5, 6.1, 14), LEF_Y1]
    zone(B, ys, lambda y: lef_hinge(y) + G, lambda y: te_hinge(y) - G, 30)
    cove(B, ys, lef_hinge, -1); cove(B, np.r_[np.linspace(y1, FLAP_Y1, 10), np.linspace(FLAP_Y1, AIL_Y1, 8)[1:]], te_hinge, +1)
    # tip
    yt = np.r_[LEF_Y1, AIL_Y1, 6.52, 6.66, 6.82, 6.94, Y_TIP - .012]
    zone(B, yt[:2], wing_le, lambda y: te_hinge(np.minimum(y, AIL_B[1])) - G, 34, le=True, mat=(M_EDGE, M_EDGE)); zone(B, yt[1:], wing_le, wing_te, 34, le=True, mat=(M_EDGE, M_EDGE))
    s = wing_le(Y_TIP - .012) + (wing_te(Y_TIP - .012) - wing_le(Y_TIP - .012)) * (1 - np.cos(np.linspace(0, 1, 34) * np.pi / 2)); Y = np.full(34, Y_TIP - .012)
    u, l = W_up(s, Y), W_lo(s, Y)
    B.grid(np.stack([np.stack([s, Y, u], 1), np.stack([s, Y + .012, .5 * (u + l)], 1), np.stack([s, Y, l], 1)]), ch(M_EDGE, 'wu'), flip=True)
    _blunt(B, yt[1:], wing_te, M_EDGE)
    rib_face(B, LEF_Y1, float(wing_le(LEF_Y1)) + .002, float(lef_hinge(LEF_Y1)), -1)
    rib_face(B, AIL_Y1, float(te_hinge(AIL_Y1)) - G, float(wing_te(AIL_Y1)), -1)
    return B


def _blunt(B, ys, te, mat):
    s = te(ys)
    B.grid(np.stack([np.stack([s, ys, W_up(s, ys)], 1), np.stack([s, ys, W_lo(s, ys)], 1)]), ch(mat, 'none'), flip=True)


LE_STRIP = .135                                             # pale strip along the leading edges, measured along the chord


def lef():
    """Leading-edge flap with its pale leading strip."""
    B = MeshBuf()
    ys = np.r_[LEF_A[1] + .008, np.linspace(3.35, 6.1, 15), LEF_Y1 - G]
    zone(B, ys, wing_le, lambda y: wing_le(y) + LE_STRIP, 9, le=True, mat=(M_EDGE, M_EDGE))
    zone(B, ys, lambda y: wing_le(y) + LE_STRIP, lambda y: lef_hinge(y) - G, 9)
    nose_round(B, ys, lef_hinge, -1)
    for y, f in ((ys[0], -1), (ys[-1], 1)):
        rib_face(B, y, float(wing_le(y)) + .001, float(lef_hinge(y)) - G, f, mat=M_EDGE)
    z = lambda s, y: float(.3 * W_up(s, y) + .7 * W_lo(s, y))
    return B, np.array([*LEF_A, z(*LEF_A)]), np.array([*LEF_B, z(*LEF_B)])


def te_flap(y0, y1, n):
    """Flaperon or aileron. The inner end of the flaperon is cut parallel to the tailplane."""
    B = MeshBuf()
    ys = np.linspace(y0 + G, y1 - G, n)
    te = lambda y: np.minimum(wing_te(y), np.where(y < 3.80, FLAP_A[0] + .010 + (y - FLAP_A[1]) * 1.155, 99))
    zone(B, ys, lambda y: te_hinge(y) + G, te, 13)
    nose_round(B, ys, te_hinge, +1, mat=M_SKIN); _blunt(B, ys, te, M_SKIN)
    for y, f in ((ys[0], -1), (ys[-1], 1)):
        if te(y) - te_hinge(y) > .03: rib_face(B, y, float(te_hinge(y)) + G, float(te(y)), f, mat=M_SKIN)
    a, b = (float(te_hinge(y0)), y0), (float(te_hinge(y1)), y1); z = lambda p: float(.5 * (W_up(*p) + W_lo(*p)))
    return B, np.array([*a, z(a)]), np.array([*b, z(b)])


def pod(B, s0, s1, y, w, h, mat=M_SKIN):
    """Actuator fairing under the wing: slender teardrop hanging from the lower skin."""
    n, m = 22, 13; S = s0 + (s1 - s0) * (.5 - .5 * np.cos(np.pi * np.linspace(0, 1, n))); P = np.zeros((n, m, 3))
    for i, s in enumerate(S):
        u = (s - s0) / (s1 - s0); r = max((np.sin(np.pi * u ** .78)) ** .72, 1e-3); a = np.linspace(-np.pi / 2, np.pi / 2, m)
        yy = y + w * r * np.sin(a) * (1 - .15 * np.cos(a)); P[i] = np.stack([np.full(m, s), yy, W_lo(np.minimum(s, wing_te(yy) - .002), yy) + .002 - h * r * np.maximum(np.cos(a), 0) ** .8], 1)
    B.grid(P, ch(mat, 'wl'), flip=True)


# ------------------------------------------------------------------ movable strake (LEVCON)
def levcon():
    """Triangular nose part of the strake; turns about the line E-D."""
    B = MeshBuf()
    A, E, D, Bt, C = (np.array(p) for p in (LV_A, LV_E, LV_D, LV_B, LV_C))
    gap = np.array([-G, 0]); n = 30
    inn = np.vstack([A + np.linspace(0, 1, 13)[:, None] * (E - A), E + np.linspace(0, 1, n - 12)[1:, None] * (D - E)]) + gap
    inn[:13] += np.array([0, .007]) * np.linspace(0, 1, 13)[:, None] * 1.0; inn[0] = A + [0, .004]
    out = np.vstack([A + np.linspace(0, 1, n - 8)[:, None] * (Bt - A), Bt + np.linspace(0, 1, 3)[1:, None] * (C - Bt), C + np.linspace(0, 1, n - (n - 8) - 2 + 1)[1:, None] * (D - C)])
    out[-1] = D + gap; m = min(len(inn), len(out)); inn, out = resample(inn, 34), resample(out, 34)
    out[0] = inn[0] + [0, .002]
    # pale strip along the front edge only
    d = np.linalg.norm(out - inn, axis=1); f = np.clip(1 - .115 / np.maximum(d, .116), 0, 1) * (np.arange(34) < 25) + (np.arange(34) >= 25) * .97
    mid = inn + (out - inn) * f[:, None]
    low = lambda s, y: np.minimum(L_plate(s, y), U(s, y) - .004)
    for fn, chart, fl in ((U, 'up', False), (low, 'lo', True)):
        t = np.linspace(0, 1, 12)[None, :, None]
        for a, b, q, mt in ((inn, mid, t, M_SKIN), (mid, out, np.linspace(0, 1, 5)[None, :, None], M_EDGE)):
            p = a[:, None] + (b - a)[:, None] * q
            z = fn(p[..., 0], p[..., 1]); B.grid(np.dstack([p, z]), ch(mt, chart), flip=fl)
    e = out; B.grid(np.stack([np.c_[e, U(e[:, 0], e[:, 1])], np.c_[e, low(e[:, 0], e[:, 1])]], 1), M_EDGE, flip=False)
    zu, zl = U(inn[:, 0], inn[:, 1]), low(inn[:, 0], inn[:, 1]); a = np.linspace(-np.pi / 2, np.pi / 2, 9); h = .5 * (zu - zl)
    back = np.where(np.linspace(0, 1, 34) > .40, 1.0, 0.0)
    B.grid(np.array([np.c_[inn[:, 0] + back * h * .55 * np.cos(t) * 0, inn[:, 1], .5 * (zu + zl) - h * np.sin(t)] for t in a]), M_COVE, flip=True)
    hz = lambda p: float(.25 * U(*p) + .75 * L_plate(*p))
    return B, np.array([*LV_E, hz(LV_E)]), np.array([*LV_D, hz(LV_D)])


def levcon_wall():
    """Wall of the fixed strake behind and beside the movable part."""
    B = MeshBuf()
    A, E, D = (np.array(p) for p in (LV_A, LV_E, LV_D))
    for p, q, n in ((A, E, 20), (E, D, 20)):
        e = p + np.linspace(0, 1, n)[:, None] * (q - p); u, l = U(e[:, 0], e[:, 1]), np.minimum(L_plate(e[:, 0], e[:, 1]), U(e[:, 0], e[:, 1]) - .002)
        B.grid(np.stack([np.c_[e, u], np.c_[e, .5 * (u + l)], np.c_[e, l]], 1), M_COVE, flip=False)
    return B


# ------------------------------------------------------------------ pylon, fin, stabiliser
PYL_S0, PYL_S1, PYL_SE, PYL_SR = 13.72, 17.05, 18.93, 14.40
_pi = pch([13.72, 14.4, 15.5, 16.5, 17.05, 18.0, 18.93], [2.285, 2.225, 2.200, 2.215, 2.245, 2.400, 2.540])   # inner foot
_po = pch([13.72, 14.0, 14.44, 14.94, 15.5, 16.2, 17.05, 18.93], [2.478, 2.640, 2.780, 2.900, 2.952, 2.958, 2.945, 2.565])  # outer foot
_pt = pch([13.72, 14.0, 14.4, 14.7, 15.2, 16.0, 17.05, 17.5, 18.2, 18.93], [.400, .478, .566, .586, .592, .592, .590, .492, .333, .168])       # height of the edge
_ta = pch([13.72, 14.4, 15.2, 17.05, 18.93], [2.300, 2.330, 2.370, 2.375, 2.544])                       # inner and outer edge of the flat top
_tb = pch([13.72, 14.4, 15.2, 16.2, 17.05, 18.93], [2.468, 2.600, 2.700, 2.716, 2.700, 2.560])


def pylon_row(s, base, roof=True):
    """Section over the deck from the inner to the outer foot: leaning flat walls, narrow edge radius, flat top."""
    s = float(s); yi, yo, zt, a, b = (float(f(s)) for f in (_pi, _po, _pt, _ta, _tb))
    zi, zo = float(base(s, yi)), float(base(s, yo)); r = min(.020, .25 * (b - a) + 1e-4, .3 * max(zt - zo, .004))
    zi, zo = min(zi, zt - .004), min(zo, zt - .004)
    t = np.linspace(0, 1, 6); inner, outer = [], []
    bul = lambda q: .030 * np.sin(np.pi * q) * np.clip((zt - zo) / .4, 0, 1)
    for q in t: inner.append((lerp(yi, a - r, q) - .6 * bul(q), lerp(zi, zt - r, q)))
    for q in t: outer.append((lerp(yo, b + r, q) + bul(q), lerp(zo, zt - r, q)))
    corner = [(a - r * (1 - np.sin(u)) + 0, zt - r * (1 - np.cos(np.pi / 2 - u))) for u in np.linspace(0, np.pi / 2, 5)[1:]]
    top = [(lerp(a, b, q), zt) for q in np.linspace(0, 1, 5)[1:-1]]
    corner2 = [(b + r * np.sin(u), zt - r * (1 - np.cos(u))) for u in np.linspace(0, np.pi / 2, 5)[:-1]]
    return np.array([(s, y, z) for y, z in inner + corner + top + corner2 + outer[::-1]])


def pylon():
    """Fin pylon: open cooling-air scoop in front, actuator housing behind it."""
    B = MeshBuf(); base = lambda s, y: U(s, y)
    S = np.unique(np.round(np.r_[PYL_SR, np.arange(14.55, 17.0, .2), PYL_S1], 4))
    B.grid(np.array([pylon_row(s, base) for s in S]), ch(M_SKIN, 'pyl'))
    B.fan(pylon_row(PYL_S1, base), M_DARK, flip=True)
    # the scoop: two side walls, no roof; outer wall higher than the inner one
    Sf = np.r_[PYL_S0, 13.78, 13.88, 14.0, 14.13, 14.27, PYL_SR]; th = .030; inn, out = [], []
    for s in Sf:
        q = (s - PYL_S0) / (PYL_SR - PYL_S0); r = pylon_row(s, base); i, o = r[:10], r[-10:]
        wall = o[::-1].copy(); k = np.linspace(0, 1, 10)[:, None]; a = o[0] + [0, -th * (.3 + .7 * q), -.004]; f = np.array([s, a[1] - .012, float(base(s, a[1])) + .004])
        out.append(np.vstack([wall, a, lerp(a, f, .5), f]))
        h = float(smoothstep(.12, 1.0, q)); w = i.copy(); w[:, 2] = i[0, 2] + (i[:, 2] - i[0, 2]) * (.06 + .94 * h); a = w[-1] + [0, th * (.3 + .7 * q), -.004]; f = np.array([s, a[1] + .012, float(base(s, a[1])) + .004])
        inn.append(np.vstack([w, a, lerp(a, f, .5), f]))
    for P in (np.array(out), np.array(inn)):
        B.grid(P[:, :11], ch(M_SKIN, 'pyl')); B.grid(P[:, 10:], M_DARK)
        B.fan(P[0], ch(M_SKIN, 'none'))
    fl = np.stack([np.array(inn)[:, -1], np.array(out)[:, -1]], 1); B.grid(fl, M_DARK)
    # dark passage behind the roof edge
    r = pylon_row(PYL_SR, base); c = r.mean(0); ring = c + (r - c) * np.array([1, .86, .90]); ring[:, 2] -= .004; B.grid(np.stack([r, ring]), ch(M_SKIN, 'none'))
    back = ring + [.5, 0, 0]; back[:, 1] = lerp(c[1], back[:, 1], .8); B.grid(np.stack([ring, back]), M_DARK); B.fan(back, M_DARK)
    return B


def fin():
    """All-moving fin with its dielectric tip; turns about an axis square to the root."""
    B = MeshBuf()
    n = 24; t = 1 - np.cos(np.linspace(0, 1, n) * np.pi / 2); h0, hc = .028, 1.50
    H = np.r_[h0, np.linspace(.15, hc, 9), np.linspace(hc, FIN_H - .01, 6)[1:]]; k = 9
    for sd, cht in ((1, 'fo'), (-1, 'fi')):
        rows = np.array([fin_point(fin_le(h) + (fin_te(h) - fin_le(h)) * t, np.full(n, h), sd) for h in H])
        B.grid(rows[:k + 1], ch(M_SKIN, cht), flip=sd > 0); B.grid(rows[k:], ch(M_DOME, cht), flip=sd > 0)
    for h, f in ((H[0], 1), (H[-1], -1)):
        s = fin_le(h) + (fin_te(h) - fin_le(h)) * t; a, b = fin_point(s, np.full(n, h), 1), fin_point(s, np.full(n, h), -1); m = .5 * (a + b) + FIN_E * (.010 if f < 0 else 0)
        B.grid(np.stack([a, m, b]), M_DOME if f < 0 else M_DARK, flip=f > 0)
    te = np.stack([fin_point(fin_te(H), H, 1), fin_point(fin_te(H), H, -1)]); B.grid(te, M_SKIN)
    # foot with the bearing
    a0 = fin_point(np.array(FIN_AXIS_S), np.array(-.03)); cyl(B, a0, a0 + FIN_E * .062, .135, None, M_DARK, 20)
    return B, a0, a0 + FIN_E


def stab():
    """All-moving tailplane with the pointed root fairing that continues the pylon."""
    B = MeshBuf(); n = 30; t = 1 - np.cos(np.linspace(0, 1, n) * np.pi / 2)
    cut = lambda y: np.where(y < 2.978, STAB_S + .045, stab_le(y))               # the root is notched around the tail boom
    Y = np.r_[2.098, 2.2, 2.35, 2.47, 2.58, 2.70, 2.85, 2.974]
    Y2 = np.r_[2.982, 3.1, np.linspace(3.3, 4.6, 8), 4.70, 4.80, 4.90, 4.98, 5.008]
    sec = lambda y, tt: cut(y) + (stab_te(y) - cut(y)) * tt
    for ys, tt in ((Y, np.linspace(0, 1, 16)), (Y2, t)):
        S = np.array([sec(y, tt) for y in ys]); YY = np.repeat(ys[:, None], S.shape[1], 1); H = stab_half(S, YY)
        B.grid(np.stack([S, YY, STAB_Z + H], -1), ch(M_SKIN, 'su'), flip=True); B.grid(np.stack([S, YY, STAB_Z - H], -1), ch(M_SKIN, 'sl'))
        B.grid(np.stack([np.stack([S[:, -1], ys, STAB_Z + H[:, -1]], 1), np.stack([S[:, -1], ys, STAB_Z - H[:, -1]], 1)]), M_SKIN)
        if ys is Y: B.grid(np.stack([np.stack([S[:, 0], ys, STAB_Z + H[:, 0]], 1), np.stack([S[:, 0], ys, STAB_Z - H[:, 0]], 1)]), M_DARK)
        for i, f in ((0, True), (-1, False)):
            B.grid(np.stack([np.stack([S[i], YY[i], STAB_Z + H[i]], 1), np.stack([S[i], YY[i], STAB_Z - H[i]], 1)]), M_SKIN, flip=f)
    base = lambda s, y: STAB_Z + stab_half(np.minimum(s, stab_te(y) - .001), y) - .002
    S = np.r_[STAB_S + .045, np.linspace(17.2, 18.6, 11), 18.78, 18.88, PYL_SE]
    P = np.array([pylon_row(s, base) for s in S]); B.grid(P, ch(M_SKIN, 'pyl')); B.fan(P[0], M_DARK)
    for y in (2.135, 2.465, 2.82):                                             # hinge fittings in the gap
        box(B, [STAB_S + .012, y, STAB_Z - .012], [.040, .030, .040], M_HINGE, bevel=.004)
    cyl(B, [STAB_S + .01, 2.11, STAB_Z], [STAB_S + .01, 2.90, STAB_Z], .026, None, M_HINGE, 12)
    return B


# ------------------------------------------------------------------ bare metal engine section and nozzle
RIB_S1, TI_S1, RG_S1, RG_S2 = 15.92, 16.93, 17.37, 17.73    # joints of the metal section


def ring_pts(s, r=None, n=49, y=None, z=None):
    y = float(shape._ncy(s)) if y is None else y; z = float(shape._ncz(s)) if z is None else z; r = float(shape._nr(s)) if r is None else r
    a = np.linspace(0, 2 * np.pi, n); return np.stack([np.full(n, s), y + r * np.cos(a), z + r * np.sin(a)], 1)


def nacelle_metal():
    """Bare titanium section of the nacelle: ribbed shell, smooth shell, ring with its cooling louvres."""
    B = MeshBuf()
    a = lambda s0, s1, n: np.linspace(s0, s1, n)
    dr = lambda s: -.004
    for s0, s1, n, m in ((METAL_S - .03, RIB_S1, 13, M_RIB), (RIB_S1, TI_S1, 9, M_TI)):
        B.grid(np.array([ring_pts(s, float(shape._nr(s)) + dr(s) + (.002 if s == s0 and m == M_TI else 0)) for s in a(s0, s1, n)]), ch(m, 'eng'))
    # the painted nacelle is no perfect circle: a wall closes the slivers between its end and the tube
    q = nacelle_low(METAL_S - .006); q = np.c_[np.full(len(q), METAL_S - .006), q]; B.fan(np.vstack([q, [(METAL_S - .006, q[-1][1], .25), (METAL_S - .006, q[0][1], .25)]]), M_HINGE, center=np.array([METAL_S - .006, _ncy_at(METAL_S), float(shape._ncz(METAL_S))]))
    # hatch for the gearbox drains: same side on both engines, so it is added for each side separately in assembly
    r1 = float(shape._nr(TI_S1)) - .004
    for s0, s1, ra, rb in ((TI_S1, TI_S1 + .012, r1, r1 - .010), (TI_S1 + .012, TI_S1 + .03, r1 - .010, r1 - .002), (TI_S1 + .03, RG_S1 - .10, r1 - .002, .612), (RG_S1 - .10, RG_S1 - .085, .612, .603), (RG_S1 - .085, RG_S1, .603, .600)):
        B.grid(np.array([ring_pts(s0, ra), ring_pts(s1, rb)]), ch(M_RING, 'eng'))
    return B


def hatch():
    """Hexagonal plate on the underside of the ribbed shell, modelled for an engine centred on y = 0."""
    B = MeshBuf(); s0, r = 15.05, .692; o = []
    for ds, a in ((-.20, 0), (-.12, 13), (.12, 13), (.20, 0), (.12, -13), (-.12, -13)):
        t = np.radians(-90 + 39 + a); o.append((s0 + ds, r * np.cos(t), float(shape._ncz(s0)) + r * np.sin(t)))
    c = np.mean(o, 0); c[1:] *= 1.0; c = np.array([s0, r * np.cos(np.radians(-51)), float(shape._ncz(s0)) + r * np.sin(np.radians(-51))])
    o = np.array(o); d = np.array([0, np.cos(np.radians(-51)), np.sin(np.radians(-51))])
    B.fan(o, M_BAY, center=c); B.grid(np.stack([np.vstack([o, o[:1]]), np.vstack([o, o[:1]]) - d * .014]), M_BAY)
    for i in range(6):
        for u in (0.02, .35, .68): p = lerp(o[i], o[(i + 1) % 6], u); p = lerp(p, c, .09); cyl(B, p - d * .002, p + d * .003, .008, None, M_HINGE, 6)
    return B


# the nozzle turns about one axis through this point; the axis is canted so that the jet moves in a plane leaning outboard at the top
NOZ_C = np.array([17.42, 1.434, .168]); NOZ_CANT = np.radians(32.0)
NOZ_DIR = np.array([1.0, .030, 0.0]); NOZ_DIR = NOZ_DIR / np.linalg.norm(NOZ_DIR)
NOZ_PLANE = np.array([0, np.sin(NOZ_CANT), np.cos(NOZ_CANT)])                  # the jet moves along this line (right engine: up and outboard)
NOZ_AXIS = np.cross(NOZ_DIR, NOZ_PLANE)
NOZ_EXIT = 18.35
N_PET = 16


def noz_frame():
    """Station-frame basis: x along the jet, e1, e2 across."""
    e1 = np.array([0, 1.0, 0]) - NOZ_DIR * NOZ_DIR[1]; e1 /= np.linalg.norm(e1); return NOZ_DIR, e1, np.cross(NOZ_DIR, e1) * -1


def _polar(x, r, a):
    d, e1, e2 = noz_frame()
    return NOZ_C + np.multiply.outer(np.asarray(x, float), d) + (np.asarray(r, float)[..., None] * (np.cos(a)[..., None] * e1 + np.sin(a)[..., None] * e2))


def nozzle_body():
    """Moving part of the nozzle that vectors but does not open or close: spherical collar, hinge ring, actuators."""
    B = MeshBuf(); n = 49; a = np.linspace(0, 2 * np.pi, n)
    ring = lambda x, r: _polar(np.full(n, x), np.full(n, r), a)
    prof = [(-.10, .588), (-.05, .594), (.0, .5955), (.05, .594), (.09, .588), (.092, .578), (.115, .578), (.117, .590), (.16, .585), (.24, .566), (.305, .543), (.307, .532)]
    B.grid(np.array([ring(x, r) for x, r in prof]), ch(M_RING, 'none'))
    for k in range(32):                                       # raised strips of the collar
        t = 2 * np.pi * (k + .5) / 32; p = lambda x, r: _polar(np.array(x), np.array(r), np.array(t))
        d = p(.285, .552) - p(.135, .592); R = np.stack([d / np.linalg.norm(d), np.cross(d / np.linalg.norm(d), p(.2, 1.) - p(.2, 0.)), p(.2, 1.) - p(.2, 0.)], 1)
        box(B, .5 * (p(.285, .552) + p(.135, .592)) + (p(.2, 1.) - p(.2, 0.)) * .003, [.5 * np.linalg.norm(d), .026 if k % 2 else .020, .0035], M_TI if k % 4 == 0 else M_RING, R, .0015)
    inn = [(-.10, .570), (.10, .566), (.30, .520)]
    B.grid(np.array([ring(x, r) for x, r in inn]), M_PETIN, flip=True)
    return B


def nozzle_inner():
    """Everything seen up the jet pipe: liner with its cooling slots, flame holder, turbine exit."""
    B = MeshBuf(); n = 37; a = np.linspace(0, 2 * np.pi, n); ring = lambda x, r: _polar(np.full(n, x), np.full(n, r), a)
    prof = []
    for k in range(9):
        x0 = .06 - .22 * k; prof += [(x0, .485), (x0 - .20, .497), (x0 - .202, .485)]
    B.grid(np.array([ring(x, r) for x, r in prof]), M_HOT, flip=True)
    x = -1.62                                                # flame holder: two gutters joined by radial struts
    for r0 in (.19, .36):
        for m, (dx, dr) in enumerate((((0, 0), (.055, .026)), ((.055, -.026), (0, 0)))):
            B.grid(np.array([ring(x + dx[0] if isinstance(dx, tuple) else x + (0 if m == 0 else .055), r0 + (0 if m == 0 else -.026)), ring(x + (.055 if m == 0 else 0), r0 + (.026 if m == 0 else 0))]), M_FLAME)
    for k in range(12):
        t = 2 * np.pi * k / 12; p = lambda q, r: _polar(np.array(q), np.array(r), np.array(t)); beam_seg(B, p(x + .02, .10), p(x + .02, .47), .012, .030, M_FLAME, up=(1, 0, 0), bevel=.003)
    B.grid(np.array([ring(x - .12, .17), ring(x - .12, .50)]), M_HOT)
    lathe(B, _polar(np.array(x - .13), np.array(0.), np.array(0.)), NOZ_DIR, [(0, .17), (.10, .155), (.22, .11), (.30, .05), (.33, .001)], M_HOT, 24, caps=False)
    for k in range(30):
        t = 2 * np.pi * k / 30; p = lambda q, r: _polar(np.array(q), np.array(r), np.array(t)); beam_seg(B, p(x - .10, .17), p(x - .10, .48), .004, .035, M_FLAME, up=(1, 0, 0), bevel=0)
    return B


def petal(master):
    """One outer flap (master) or the sealing flap under its neighbour, in the closed-to-dry position; angle 0."""
    B = MeshBuf(); w = np.pi / N_PET; L = .965 - .305
    half = w * (.93 if master else 1.0); lift = 0.0 if master else -.009
    X = np.r_[.300, np.linspace(.34, .93, 9), .965]
    r = lambda x: np.interp(x, [.300, .36, .55, .75, .965], [.5435, .532, .476, .411, .340]) + lift
    th = np.linspace(-half, half, 7)
    f = lambda x, dr, k=1.0: _polar(np.full(7, x), np.full(7, float(r(x)) + dr) / np.cos(th * .0), th * k)
    top = np.array([f(x, 0) for x in X]); bot = np.array([f(x, -.013) for x in X])
    B.grid(top, ch(M_PETAL, 'none')); B.grid(bot, M_PETIN, flip=True)
    B.grid(np.stack([top[-1], bot[-1]]), M_PETAL)
    for j in (0, -1): B.grid(np.stack([top[:, j], bot[:, j]], 1), M_PETAL, flip=j == 0)
    if master:
        rib = lambda x, dr, t: _polar(np.array(x), np.array(float(r(x)) + dr), np.array(t))
        for t in (-.55 * half, .55 * half):                   # stiffeners and the hinge
            for i in range(4):
                x0, x1 = .34 + .145 * i, .34 + .145 * (i + 1); beam_seg(B, rib(x0, .004, t), rib(x1, .004, t), .006, .005, M_PETAL, up=(0, 0, 1), bevel=.001)
        cyl(B, rib(.305, .002, -.6 * half), rib(.305, .002, .6 * half), .010, None, M_HINGE, 8)
        # convergent inner flap, throat ahead of the exit
        xi = np.linspace(.02, .93, 8); ri = np.interp(xi, [.02, .30, .55, .75, .93], [.478, .440, .360, .322, .322]); tt = np.linspace(-w * 1.02, w * 1.02, 6)
        B.grid(np.array([_polar(np.full(6, x), np.full(6, q), tt) for x, q in zip(xi, ri)]), M_PETIN, flip=True)
    else:
        # sealing flap behind the gap that opens between two convergent flaps
        xi = np.linspace(.02, .925, 8); ri = np.interp(xi, [.02, .30, .55, .75, .93], [.478, .440, .360, .322, .322]) + np.interp(xi, [.02, .12, .93], [.002, .010, .010]); tt = np.linspace(-w * .86, w * .86, 6)
        B.grid(np.array([_polar(np.full(6, x), np.full(6, q), tt) for x, q in zip(xi, ri)]), M_PETIN, flip=True)
    return B


PETAL_HINGE = (.305, .535)                                     # distance along the axis and radius of the petal hinges


# ------------------------------------------------------------------ canopy
def _arch(s_top, s_side):
    """Station of a frame that leans back towards the sides, as a function of the height fraction 0 (side) .. 1 (top)."""
    return lambda u: s_side + (s_top - s_side) * u


_band = pch([2.47, 2.57, 2.67, 2.9, 3.13, 3.3, 3.55, 3.8, 4.02, 4.11, 4.29, 4.56, 4.82, 4.95, 5.69], [.010, .030, .075, .070, .048, .034, .022, .016, .014, .045, .120, .205, .262, .270, .27])


def canopy():
    """Windscreen, sliding rear part, both frames and the painted tail fairing behind the glass.

    The glass does not reach the sill: a painted band of varying height lies between them, low under the windscreen, rising aft."""
    nt, nb = 24, 4
    f1, f2 = _arch(ARCH_TOP, ARCH_SIDE), _arch(REAR_TOP, REAR_SIDE)

    def row(k, off=0.0, frac=None):
        """k: 0 nose, 1 front arch, 2 rear arch, 3 end. Columns 0..nb: painted band, then glass up to the centre line."""
        sd = lerp(CANOPY_S0 + .004, ARCH_SIDE, k) if k <= 1 else lerp(ARCH_SIDE, REAR_SIDE, k - 1) if k <= 2 else lerp(REAR_SIDE, CANOPY_S1 - .004, k - 2)
        w0 = float(canopy_w(sd)); z00 = float(U(sd, w0)); hb = float(np.clip(_band(sd) / max(float(canopy_top(sd)) - z00, .02), .01, .55))
        b = np.arcsin(hb ** (1 / .95)); th = np.r_[np.linspace(0, b, nb + 1), b + (np.pi / 2 - b) * np.linspace(0, 1, nt)[1:]]
        h = np.sin(th); s = lerp(CANOPY_S0 + .004, f1(h), k) if k <= 1 else lerp(f1(h), f2(h), k - 1) if k <= 2 else lerp(f2(h), CANOPY_S1 - .004, k - 2)
        w = canopy_w(s) + off; y = np.maximum(w * np.cos(th), 0); z0 = U(s, canopy_w(s)); z = z0 + (canopy_top(s) + off - z0) * np.sin(th) ** .95
        return np.stack([s, y, z], 1)
    G1, FR, G2, F2, TL = (MeshBuf() for _ in range(5)); fr, sk = ch(M_FRAME, 'none'), ch(M_SKIN, 'up')
    k1 = np.r_[0, .012, .035, .06, .09, np.linspace(.15, .94, 17), .972]
    A = np.array([row(k) for k in k1]); G1.grid(A[4:, nb:], M_GLASS); FR.grid(A[4:, :nb + 1], sk); FR.grid(A[:5], sk)
    k2 = np.r_[1.030, np.linspace(1.07, 1.93, 15), 1.965]
    C = np.array([row(k) for k in k2]); G2.grid(C[:, nb:], M_GLASS); F2.grid(C[:, :nb + 1], sk)
    bow = lambda k0, k1, o: np.array([row(k0), row(k0, o), row(k1, o), row(k1)])
    ins = lambda k0, k1: np.array([row(k0), row(k0, -.030), row(k1, -.030), row(k1)])
    FR.grid(bow(.972, .9985, .007), fr); FR.grid(ins(.972, .9985), M_INNER, flip=True)
    F2.grid(bow(1.0015, 1.030, .007), fr); F2.grid(ins(1.0015, 1.030), M_INNER, flip=True)
    F2.grid(bow(1.965, 1.995, .006), fr); F2.grid(ins(1.965, 1.995), M_INNER, flip=True)
    TL.grid(np.array([row(k) for k in np.r_[2.0, np.linspace(2.06, 3, 12)]]), sk)
    # seal between glass and painted band, and the inner face of the band
    for buf, P in ((FR, A[4:]), (F2, C)):
        e = P[:, nb]; n = np.gradient(P, axis=1)[:, nb]; up = n / np.linalg.norm(n, axis=1)[:, None]; t = np.gradient(e, axis=0); o = np.cross(up, t); o /= np.linalg.norm(o, axis=1)[:, None]; o *= np.sign(o[:, 1:2])
        buf.grid(np.stack([e - up * .011, e - up * .009 + o * .004, e + up * .009 + o * .004, e + up * .011], 1), M_EDGE)
        buf.grid(np.stack([e + up * .012 - o * .004, e + up * .012 - o * .022, P[:, 0] - o * .030], 1), M_INNER, flip=True)
    # air outlets of the cockpit system behind the glass: dark slots with a bright lip, and a second pair further aft
    for s0, s1, y0, y1 in ((5.085, 5.155, .40, .165), (5.93, 6.02, .265, .135)):
        zf = canopy_z if s0 < 5.5 else (lambda s, y: U(s, y)); v = np.linspace(0, 1, 9); y = lerp(y0, y1, v)
        L = lambda ds, h: np.stack([np.full(9, 0.) + s0 + ds + .10 * v * (s0 < 5.5), y, zf(s0 + ds + .10 * v * (s0 < 5.5), y) + h], 1)
        w = s1 - s0
        TL.grid(np.array([L(-.045, .0015), L(-.006, .016), L(0, .013)]), M_EDGE); TL.grid(np.array([L(0, .012), L(w, .003)]), M_DARK); TL.grid(np.array([L(w, .0035), L(w + .05, .0015)]), M_EDGE)
    return dict(screen=G1, screen_frame=FR, hood=G2, hood_frame=F2, tail=TL)


def cockpit_hole():
    """Plan outline of the cockpit opening under the glass, right half closed along the centre line, counter-clockwise."""
    s = np.linspace(2.80, 4.90, 30); y = canopy_w(s) - .035
    return np.vstack([[2.80, -.05], np.c_[s, y], [4.90, -.05]])


# ------------------------------------------------------------------ small things on the skin
def on_up(s, y, d=0.0): return np.array([s, y, float(U(s, abs(y))) + d])


def normal_up(s, y, e=.02):
    a = np.array([2 * e, 0, float(U(s + e, abs(y)) - U(s - e, abs(y)))]); b = np.array([0, 2 * e, float(U(s, abs(y + e)) - U(s, abs(y - e)))]); n = np.cross(a, b); return n / np.linalg.norm(n)


def irst():
    """Ball of the infrared search and track sensor, right of the centre line ahead of the windscreen: window, its frame, gasket, fairing."""
    B = MeshBuf(); c = np.array([2.365, .150, .700]); R = .112; p = np.linspace(0, 2 * np.pi, 33)
    ring = lambda x, r, dz=0.0: np.stack([np.full(33, c[0] + x), c[1] + r * np.cos(p), c[2] + dz + r * np.sin(p)], 1)
    ball = lambda t: ring(-R * np.cos(t), max(R * np.sin(t), 1e-4))
    B.grid(np.array([ball(t) for t in np.linspace(0, 1.06, 11)]), M_LENS); B.grid(np.array([ball(t) for t in np.linspace(1.06, 1.46, 4)]), M_DUCT); B.grid(np.array([ball(t) for t in (1.46, 1.66)]), M_DARK)
    f = lambda u: ring(-.008 + .215 * u, .1185 * max(1 - u ** 2.4, 1e-5) ** .62, -.022 * u)
    B.grid(np.array([ring(.006, .111), ring(-.004, .1165), f(0)]), M_EDGE); B.grid(np.array([f(u) for u in np.r_[np.linspace(0, .8, 9), .88, .94, .98, 1.0]]), M_EDGE)
    return B


def probes():
    """Air-data probes on the nose, aerials, vents: (right and left alike)."""
    B = MeshBuf()
    for s, y, L in ((3.42, .700, .19), (3.58, .62, .17)):       # swept pitot tubes below the chine
        p = np.array([s, y, float(L_fore(s, y))]); d = np.array([.35, .75, -.55]); d /= np.linalg.norm(d); q = p + d * .085
        beam_seg(B, p - d * .01, q, .016, .006, M_EDGE, up=(1, 0, 0), bevel=.002); tube(B, [q + [.02, 0, 0], q + [-L * .55, 0, 0], q + [-L, 0, 0]], .0075, M_EDGE, 10, 4); cyl(B, q + [-L, 0, 0], q + [-L - .008, 0, 0], .005, .0035, M_DARK, 8)
    return B


def blisters():
    """Two pale fairings on the nacelle skin ahead of the bare metal. The engines are alike, not mirrored: both pairs sit to port of their engine."""
    B = MeshBuf()
    for yc in (_ncy_at(13.93), -_ncy_at(13.93)):
        for s, dy, a, b, h in ((13.92, -.295, .045, .040, .020), (13.94, -.455, .060, .125, .026)):
            y = yc + dy; n = normal_up(s, abs(y)) * [1, np.sign(y), 1]; P = []
            e = np.cross(n, [1., 0, 0]); e /= np.linalg.norm(e); o = np.array([s, y, float(U(s, abs(y)))])
            for u in np.linspace(0, 1, 7):
                P.append([o + (np.cos(t) * a * np.array([1., 0, 0]) + np.sin(t) * b * e) * np.cos(u * np.pi / 2) ** .6 + n * (h * np.sin(u * np.pi / 2) - .002) for t in np.linspace(0, 2 * np.pi, 19)])
            B.grid(np.array(P), M_EDGE)
    return B


def grille(c00, c01, c10, c11, n=8, fn=None, mat=M_GRILLE, lift=.0015, pitch=.55):
    """Louvred vent lying in the skin. Corners in plan: front inner, front outer, rear inner, rear outer; slats lie across."""
    fn = fn or U; B = MeshBuf(); sg = 1 if fn is U else -1; c00, c01, c10, c11 = (np.asarray(c, float) for c in (c00, c01, c10, c11)); v = np.linspace(0, 1, 7)[:, None]
    line = lambda u, h: np.c_[lerp(lerp(c00, c10, u), lerp(c01, c11, u), v), np.zeros(7)] + np.c_[np.zeros((7, 2)), fn(lerp(lerp(c00, c10, u), lerp(c01, c11, u), v)[:, 0], lerp(lerp(c00, c10, u), lerp(c01, c11, u), v)[:, 1]) + sg * h]
    for i in range(n):
        u0, u1, u2 = i / n, (i + pitch) / n, (i + 1) / n
        B.grid(np.array([line(u0, lift), line(u0 + .001, lift + .006), line(u1, lift + .002)]), mat, flip=sg < 0); B.grid(np.array([line(u1, lift), line(u2, lift)]), M_DARK, flip=sg < 0)
    return B
