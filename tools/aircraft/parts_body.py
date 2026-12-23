"""Mesh patches for the F-22 exterior. Right half is modelled, then mirrored."""
import numpy as np
from geom import *
import airframe as A
from airframe import (U_section, U_body, L_body, L_fore_section, L_body_section, W_up, W_lo,
                      wing_le, wing_te, LIP_A, LIP_B, LIP_C, LIP_D, S_J0, S_J1, Y_J, Y_BOOM,
                      S_NOZ, NOZ_Y0, NOZ_Y1, LE_TAN, TE_TAN, TE0, Y_TIP)

# material ids
M_SKIN, M_EDGE, M_DUCT, M_DARK, M_NOZ, M_NOZIN, M_BAY, M_GLASS, M_FRAME, M_FAN, M_HOT, M_NOSE, M_COVE, M_WEB = range(14)
MAT_NAMES = ['skin', 'edge', 'duct', 'dark', 'nozzle', 'nozzle_in', 'bay', 'glass', 'frame', 'fan', 'hot', 'nose', 'cove', 'web']
# texture chart ids travel with the material index: value = material + 100 * chart (see skin.py)
CH_NONE, CH_UP, CH_LF, CH_LM, CH_WU, CH_WL, CH_FO, CH_FI, CH_SU, CH_SL, CH_BL, CH_NU, CH_NL, CH_CF = range(14)


def ch(mat, chart):
    return mat + 100 * chart


# ------------------------------------------------------------------ clipping
def clip_outside_convex(buf, outline, proj, keep_test=None):
    """Remove from buf every part of faces whose projection lies inside a convex outline.
    outline: (n,2) CCW polygon in projection space; proj: fn(verts)->(n,2).
    Returns removed boundary loop is not needed: bays have their own rims."""
    v, faces, mats = buf.arrays()
    outline = np.asarray(outline, float)
    area = 0.5 * np.sum(outline[:, 0] * np.roll(outline[:, 1], -1) - np.roll(outline[:, 0], -1) * outline[:, 1])
    if area < 0:
        outline = outline[::-1]
    P = proj(v)
    e0 = outline
    e1 = np.roll(outline, -1, 0)
    nrm = np.stack([-(e1 - e0)[:, 1], (e1 - e0)[:, 0]], 1)     # inward normals
    nrm /= np.linalg.norm(nrm, axis=1)[:, None]
    lo, hi = outline.min(0), outline.max(0)
    out = MeshBuf()
    out.v = [v]
    out.n = len(v)
    newv = []
    cache = {}

    def add(p):
        k = tuple(np.round(p, 7))
        if k in cache:
            return cache[k]
        newv.append(p)
        cache[k] = len(v) + len(newv) - 1
        return cache[k]

    for f, m in zip(faces, mats):
        q = P[list(f)]
        if (q.max(0) < lo).any() or (q.min(0) > hi).any() or (keep_test is not None and not keep_test(v[list(f)])):
            out.f.append(f); out.m.append(m)
            continue
        d = (q[:, None, :] - e0[None]) @ np.eye(2)
        dist = np.einsum('ijk,jk->ij', d, nrm)                 # vert x edge
        if (dist <= 1e-9).all(0).any():
            out.f.append(f); out.m.append(m)
            continue
        if (dist >= -1e-9).all():
            continue
        # progressive clip: the part outside edge i is emitted, the inside part continues
        poly = [(np.array(v[i]), q[k]) for k, i in enumerate(f)]
        for ei in range(len(e0)):
            if len(poly) < 3:
                break
            dd = [float((p2 - e0[ei]) @ nrm[ei]) for _, p2 in poly]
            ins, outs = [], []
            for a in range(len(poly)):
                b = (a + 1) % len(poly)
                pa, pb, da, db = poly[a], poly[b], dd[a], dd[b]
                if da >= 0:
                    ins.append(pa)
                if da <= 0:
                    outs.append(pa)
                if (da > 0 and db < 0) or (da < 0 and db > 0):
                    t = da / (da - db)
                    x = (pa[0] + (pb[0] - pa[0]) * t, pa[1] + (pb[1] - pa[1]) * t)
                    ins.append(x); outs.append(x)
            if len(outs) >= 3:
                ids = [add(p3) for p3, _ in outs]
                ids = [ids[i] for i in range(len(ids)) if ids[i] != ids[i - 1]]
                if len(set(ids)) >= 3:
                    out.f.append(tuple(ids)); out.m.append(m)
            poly = ins
    if newv:
        out.v.append(np.array(newv))
        out.n += len(newv)
    return out


PLAN = lambda v: v[:, [0, 1]]
SIDE = lambda v: v[:, [0, 2]]


# ------------------------------------------------------------------ stations
def stations_upper():
    a = 4.80 * (np.linspace(0, 1, 46) ** 1.45)
    b = np.linspace(4.80, 5.69, 13)[1:]
    c = np.linspace(5.69, S_J0, 20)[1:]
    # cluster behind the wing leading edge, where the junction rises quickly
    d = S_J0 + (S_J1 - S_J0) * (np.linspace(0, 1, 44) ** 1.5)[1:]
    d = d[d < S_NOZ - 0.05]
    return np.r_[a, b, c, d, S_NOZ]


def section_u(n):
    # denser toward the edge, where curvature concentrates
    t = np.linspace(0, 1, n)
    return t


def body_upper(n=34):
    B = MeshBuf()
    S = stations_upper()
    P = np.zeros((len(S), n, 3))
    for i, s in enumerate(S):
        c = resample(U_section(s, 300), n)
        P[i] = np.c_[np.full(n, s), c]
    B.grid(P, ch(M_SKIN, CH_UP), flip=False)
    return B


def body_lower_fore(nl=7, na=8):
    B = MeshBuf()
    # towards the intake the rows lean back with the splitter plate, so that its shadow falls along them
    S = np.r_[4.80 * (np.linspace(0, 1, 46) ** 1.30), np.linspace(4.80, 6.30, 12)[1:]]
    rows = []
    for s in S:
        low = s + 0.73 * float(smoothstep(3.0, 4.80, s)) if s <= 4.80 else lerp(5.53, 6.30, (s - 4.80) / 1.50)
        c = L_fore_section(s, nl, na)
        sj = np.full(len(c), s)
        for _ in range(2 if low > s + 1e-6 else 0):
            f = np.clip((c[0, 1] - c[:, 1]) / (c[0, 1] - c[-1, 1]), 0, 1)
            sj = lerp(s, low, f)
            c = np.array([L_fore_section(x, nl, na)[j] for j, x in enumerate(sj)])
        rows.append(np.c_[sj, c])
    B.grid(np.array(rows), ch(M_SKIN, CH_LF), flip=True)
    return B


def body_lower_main(nl=8, na=8):
    """Outer nacelle/belly skin from the swept intake lip to the nozzle plane."""
    B = MeshBuf()
    S1 = 7.0
    sec = lambda s: np.c_[np.full(1, s), np.zeros((1, 2))]

    def row(s):
        c = L_body_section(s, nl, na)
        return np.c_[np.full(len(c), s), c]
    R1 = row(S1)
    R1b = row(S1 + 0.05)
    T1 = (R1b - R1) / 0.05
    n = len(R1)
    # corner index: nearest section point to the corner vertex
    cv = np.array([float(A._cy(S1)), float(A._cz(S1))])
    kc = int(np.argmin(np.linalg.norm(R1[:, 1:] - cv, axis=1)))
    d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(R1[:, 1:], axis=0), axis=1))]
    lip = np.zeros((n, 3))
    for k in range(n):
        if k <= kc:
            lip[k] = lerp(LIP_B, LIP_C, d[k] / d[kc])
        else:
            y = lerp(LIP_C[1], 0.0, (d[k] - d[kc]) / (d[-1] - d[kc]))
            if y >= LIP_D[1]:
                lip[k] = lerp(LIP_C, LIP_D, (LIP_C[1] - y) / (LIP_C[1] - LIP_D[1]))
            else:
                lip[k] = (LIP_D[0], y, LIP_D[2])
    # make one vertex sit exactly on D
    kd = kc + int(np.argmin(np.abs(lip[kc:, 1] - LIP_D[1])))
    lip[kd] = LIP_D
    rows = []
    vs = np.r_[0, 0.012, 0.03, np.linspace(0.07, 1, 12)]
    for v in vs:
        P0, P1 = lip, R1
        ds = (P1[:, 0] - P0[:, 0])[:, None]
        T0 = (P1 - P0)
        T1h = T1 * ds
        h00 = 2 * v ** 3 - 3 * v ** 2 + 1; h10 = v ** 3 - 2 * v ** 2 + v
        h01 = -2 * v ** 3 + 3 * v ** 2; h11 = v ** 3 - v ** 2
        rows.append(h00 * P0 + h10 * T0 + h01 * P1 + h11 * T1h)
    S = np.r_[np.linspace(S1, S_J0, 10)[1:],
              S_J0 + (S_J1 - S_J0) * (np.linspace(0, 1, 40) ** 1.4)[1:]]
    S = np.r_[S[S < S_NOZ - 0.05], S_NOZ]
    for s in S:
        rows.append(row(s))
    B.grid(np.array(rows), ch(M_SKIN, CH_LM), flip=True)
    B.lip_lower = lip
    B.k_corner, B.k_d = kc, kd
    return B


# ------------------------------------------------------------------ intake
def rounded_quad(corners, r, n_side, n_arc):
    """Closed loop around 4 corners (any dimension) with rounded corners."""
    C = np.asarray(corners, float)
    m = len(C)
    out = []
    for i in range(m):
        a, b, c = C[i - 1], C[i], C[(i + 1) % m]
        la, lc = np.linalg.norm(b - a), np.linalg.norm(c - b)
        rr = r[i] if np.ndim(r) else r
        p = b + (a - b) * min(rr / la, .49)
        q = b + (c - b) * min(rr / lc, .49)
        for t in np.linspace(0, 1, n_arc):
            out.append((1 - t) ** 2 * p + 2 * t * (1 - t) * b + t ** 2 * q)
        d = C[(i + 2) % m]
        ld = np.linalg.norm(d - c)
        rn = r[(i + 1) % m] if np.ndim(r) else r
        p2 = c + (b - c) * min(rn / lc, .49)
        for t in np.linspace(0, 1, n_side + 2)[1:-1]:
            out.append(q + (p2 - q) * t)
    return np.array(out)


ENG_Y, ENG_Z, ENG_R = 0.665, 0.125, 0.510
FACE_S = 11.10
# the lip stands off the fuselage: a slot, widest at the top, lets the slow air along the nose pass by
LIP_A2 = lerp(LIP_A, LIP_B, 0.101)
LIP_D2 = lerp(LIP_D, LIP_C, 0.004)


def fore_side(s, z):
    """Outer half width of the lower forebody at station s and height z."""
    c = L_fore_section(float(np.clip(s, 0, 6.30)), 7, 8)
    k = int(np.argmin(np.abs(c[:, 1] - c[-1, 1]) > 1e-4))     # up to the belly corner
    return float(np.interp(max(z, c[k, 1]), c[:k + 1, 1][::-1], c[:k + 1, 0][::-1]))


def intake():
    B = MeshBuf()
    ns, na = 7, 5
    lipc = np.array([LIP_A2, LIP_B, LIP_C, LIP_D2])
    loop0 = rounded_quad(lipc, 0.004, ns, na)
    cen0 = lipc.mean(0)

    def inset(corners, d, ds):
        # parallel inset of the quad in the y/z plane by distance d and shift aft by ds
        q = corners[:, 1:]
        out = []
        for i in range(4):
            a, b, c = q[i - 1], q[i], q[(i + 1) % 4]
            e1 = (b - a) / np.linalg.norm(b - a); e2 = (c - b) / np.linalg.norm(c - b)
            n1 = np.array([-e1[1], e1[0]]); n2 = np.array([-e2[1], e2[0]])
            mid = q.mean(0)
            if (mid - b) @ n1 < 0: n1 = -n1
            if (mid - b) @ n2 < 0: n2 = -n2
            M = np.array([n1, n2])
            p = np.linalg.solve(M, np.array([n1 @ b + d, n2 @ b + d]))
            out.append(p)
        return np.c_[corners[:, 0] + ds, np.array(out)]

    loops = [loop0]
    for d, ds, r in [(0.007, 0.012, 0.02), (0.016, 0.06, 0.05), (0.030, 0.16, 0.10), (0.045, 0.34, 0.14), (0.055, 0.60, 0.16)]:
        loops.append(rounded_quad(inset(lipc, d, ds), r, ns, na))
    # S-bend: up over the weapon bay and in towards the engine, so that no straight line leads from the lip to the fan
    base = inset(lipc, 0.058, 0.0)
    s0 = cen0[0] + 0.6
    st = [s0, 7.15, 8.40, 9.60, FACE_S]
    cy_, cz_ = pch(st, [cen0[1], 0.88, 0.545, 0.550, ENG_Y]), pch(st, [cen0[2], 0.03, 0.470, 0.400, ENG_Z])
    ra_, rb_ = pch(st, [0.56, 0.52, 0.465, 0.470, ENG_R]), pch(st, [0.50, 0.42, 0.290, 0.360, ENG_R])
    for t in np.linspace(0.05, 1, 25):
        s_mid = lerp(s0, FACE_S, t)
        rake = (base[:, 0] - cen0[0]) * (1 - smoothstep(0.0, 0.40, t))
        q = base.copy()
        cy, cz, ra, rb = float(cy_(s_mid)), float(cz_(s_mid)), float(ra_(s_mid)), float(rb_(s_mid))
        shr = lerp(1.0, 0.72, smoothstep(0, .6, t))
        q[:, 1] = cy + (base[:, 1] - cen0[1]) * shr
        q[:, 2] = cz + (base[:, 2] - cen0[2]) * shr
        q[:, 0] = s_mid + rake
        L = rounded_quad(q, lerp(0.16, 0.34, t), ns, na)
        rel = L[:, 1:] - np.array([cy, cz])
        a = np.arctan2(rel[:, 1] / rb, rel[:, 0] / ra)
        ell = np.stack([L[:, 0], cy + ra * np.cos(a), cz + rb * np.sin(a)], 1)
        loops.append(lerp(L, ell, smoothstep(0.02, 0.45, t)))
    # the casing runs past the fan, so that no light shows around the blades
    loops.append(loops[-1] + np.array([0.13, 0, 0]))
    P = np.array(loops)
    P = np.concatenate([P, P[:, :1]], 1)
    B.grid(P, M_DUCT, flip=True)
    # --- inboard face of the splitter plate, closing onto the fuselage side further aft
    mm = 18
    vs = np.r_[0, 0.02, 0.06, 0.15, 0.30, 0.45, 0.60, 0.75, 0.90, 1.0]
    rows, floor, roof = [], [], []
    for t in np.linspace(0, 1, mm):
        l = lerp(LIP_A2, LIP_D2, t)
        end_s, end_z = lerp(5.90, 6.28, t), lerp(0.345, -0.585, t)
        g0 = l[1] - fore_side(l[0], l[2])
        r = []
        for v in vs:
            s, z = lerp(l[0], end_s, v), lerp(l[2], end_z, v)
            r.append((s, fore_side(s, z) + g0 * (1 - float(smoothstep(0.25, 1, v))) - 0.012 * v, z))
        rows.append(r)
    R = np.array(rows).transpose(1, 0, 2)
    B.grid(R, M_DARK, flip=True)
    for edge, top, first in ((R[:, 0], True, LIP_A), (R[:, -1], False, LIP_D)):
        w = []
        for p in edge:
            c = L_fore_section(float(p[0]), 7, 8)
            w.append((p[0], c[0, 0] - 0.004, p[2]) if top else (p[0], fore_side(p[0], -9.0) - 0.004, p[2]))
        w = np.array(w)
        B.grid(np.concatenate([[[first, first]], np.stack([edge, w], 1)]), M_DARK, flip=top)
    return B


def fan_face():
    """F119-style first fan stage: wide-chord blades, spinner, dark back plate."""
    B = MeshBuf()
    nb = 22
    r0, r1 = 0.155, ENG_R * 0.985
    for i in range(nb):
        a0 = 2 * np.pi * i / nb
        P = np.zeros((7, 4, 3))
        for j, r in enumerate(np.linspace(r0, r1, 7)):
            tw = lerp(np.radians(32), np.radians(62), j / 6)
            ch = lerp(0.115, 0.150, j / 6)
            for k, c in enumerate(np.linspace(-0.5, 0.5, 4)):
                da = np.sin(tw) * ch * c / r
                ax = np.cos(tw) * ch * c
                a = a0 + da + 0.10 * (j / 6) ** 2
                P[j, k] = (ax, r * np.cos(a), r * np.sin(a))
        B.grid(P, M_FAN, flip=False)
        B.grid(P + np.array([0.004, 0, 0]), M_FAN, flip=True)
    # spinner
    th = np.linspace(0, 2 * np.pi, 25)
    prof = [(-0.30, 0.004), (-0.24, .055), (-0.16, .100), (-0.07, .138), (0.03, .158)]
    P = np.array([[(x, r * np.cos(a), r * np.sin(a)) for a in th] for x, r in prof])
    B.grid(P, M_FAN, flip=True)
    ring = np.array([(0.10, 1.03 * ENG_R * np.cos(a), 1.03 * ENG_R * np.sin(a)) for a in th[:-1]])       # reaches into the casing: no light past its edge
    B.fan(ring, M_DARK, flip=False)
    return B


# ------------------------------------------------------------------ wing
G = 0.007          # control-surface gap
LEF_Y0 = 2.53
FL_Y0, FL_Y1 = 2.35, 4.50
AI_Y0, AI_Y1 = 4.50, 5.955
_ky = [2.20, 2.35, 2.53, 4.50, 5.955, 6.78]
_l1 = [8.961, 9.096, 9.258, 11.030, 12.338, 13.070]
_l2 = [14.607, 14.556, 14.495, 13.827, 13.330, 13.330]
_l3 = [14.98, 14.93, 14.873, 14.263, 13.795, 13.590]


def L1(y): return np.interp(y, _ky, _l1)     # leading-edge flap hinge
def L2(y): return np.interp(y, _ky, _l2)     # flaperon hinge
def L3(y): return np.interp(y, _ky, _l3)     # aileron hinge


def span_stations(y0, y1, n):
    return np.linspace(y0, y1, n)


def strip(B, ys, fs0, fs1, nc, mat=M_SKIN, le=False, te=False, up=True, lo=True, fn_up=W_up, fn_lo=W_lo):
    ys = np.asarray(ys, float)
    if le:
        t = cosspace(nc, both=False)           # cluster at the nose
    else:
        t = np.linspace(0, 1, nc)
    a, b = fs0(ys), fs1(ys)
    S = a[:, None] + (b - a)[:, None] * t[None]
    Y = np.repeat(ys[:, None], nc, 1)
    if up:
        B.grid(np.stack([S, Y, fn_up(S, Y)], -1), ch(mat, CH_WU), flip=False)
    if lo:
        B.grid(np.stack([S, Y, fn_lo(S, Y)], -1), ch(mat, CH_WL), flip=True)
    return S, Y


def cove(B, ys, line, sgn, mat=M_COVE, depth=1.0, gap=G):
    """Concave cylindrical cove in the fixed structure around a hinge line.
    sgn=+1: moving surface is aft; -1: moving surface is ahead."""
    rows = []
    for y in ys:
        s = float(line(y)) - sgn * gap
        zu, zl = float(W_up(s, y)), float(W_lo(s, y))
        zc, r = 0.5 * (zu + zl), 0.5 * (zu - zl)
        a = np.linspace(np.pi / 2, -np.pi / 2, 9)
        rows.append(np.stack([s - sgn * r * np.cos(a) * depth, np.full(9, y), zc + r * np.sin(a)], 1))
    B.grid(np.array(rows), mat, flip=sgn < 0)


def rib(B, y, s0, s1, facing, mat=M_DARK, n=16, le=False, fn_up=W_up, fn_lo=W_lo):
    s = s0 + (s1 - s0) * (cosspace(n, both=False) if le else np.linspace(0, 1, n))
    Y = np.full(n, y)
    P = np.stack([np.stack([s, Y, fn_up(s, Y)], 1), np.stack([s, Y, fn_lo(s, Y)], 1)])
    B.grid(P, mat, flip=facing < 0)


def wing_fixed():
    B = MeshBuf()
    yi = np.r_[np.linspace(2.20, 2.35, 3), np.linspace(2.35, 2.53, 3)[1:]]
    ym = np.r_[yi, np.linspace(2.53, 4.50, 15)[1:]]
    yo = np.linspace(4.50, 5.955, 11)
    yt = np.linspace(5.955, 6.78, 8)
    yall = np.r_[ym, yo[1:], yt[1:]]
    g1 = lambda y: L1(y) + np.where(np.asarray(y) >= LEF_Y0 - 1e-6, G, 0)
    # inboard fixed leading edge
    strip(B, yi, wing_le, L1, 14, le=True)
    # main box
    strip(B, yi, L1, L2, 26)
    strip(B, np.linspace(2.53, 4.50, 15), g1, lambda y: L2(y) - G, 26)
    strip(B, yo, g1, L2, 26)
    strip(B, yt, g1, L2, 26)
    # between flaperon hinge and aileron hinge, outboard of the flaperon
    strip(B, yo, L2, lambda y: L3(y) - G, 5)
    strip(B, yt, L2, L3, 5)
    # fixed trailing edge inboard of the flaperon, and the raked tip
    strip(B, np.linspace(2.20, 2.35, 3), L2, wing_te, 10)
    strip(B, yt, L3, wing_te, 10)
    # coves
    cove(B, np.linspace(LEF_Y0, Y_TIP, 24), L1, -1)
    cove(B, np.linspace(FL_Y0, FL_Y1, 16), L2, +1)
    cove(B, np.linspace(AI_Y0, AI_Y1, 12), L3, +1)
    # exposed ribs
    rib(B, LEF_Y0, float(wing_le(LEF_Y0)), float(L1(LEF_Y0)), +1, le=True)
    rib(B, FL_Y0, float(L2(FL_Y0)) - .08, float(wing_te(FL_Y0)), +1)
    rib(B, FL_Y1, float(L2(FL_Y1)) - .08, float(L3(FL_Y1)), -1, n=6)
    rib(B, AI_Y1, float(L3(AI_Y1)) - .06, float(wing_te(AI_Y1)), -1)
    # tip cap (thin, slightly rounded)
    n = 40
    s = np.linspace(float(L1(Y_TIP)) + G, float(wing_te(Y_TIP)), n)
    Y = np.full(n, Y_TIP)
    zu, zl = W_up(s, Y), W_lo(s, Y)
    P = np.stack([np.stack([s, Y, zu], 1), np.stack([s, Y + 0.012, 0.5 * (zu + zl)], 1), np.stack([s, Y, zl], 1)])
    B.grid(P, M_EDGE, flip=False)
    # blunt trailing edges of the fixed parts
    for ys in (np.linspace(2.20, 2.35, 3), yt):
        te = wing_te(ys)
        P = np.stack([np.stack([te, ys, W_up(te, ys)], 1), np.stack([te, ys, W_lo(te, ys)], 1)])
        B.grid(P, M_EDGE, flip=True)
    return B


def leading_edge_flap():
    B = MeshBuf()
    ys = np.linspace(LEF_Y0 + 0.010, Y_TIP, 26)
    strip(B, ys, wing_le, L1, 14, le=True)
    # rounded back about the hinge
    rows = []
    for y in ys:
        s = float(L1(y)); zu, zl = float(W_up(s, y)), float(W_lo(s, y))
        zc, r = 0.5 * (zu + zl), 0.5 * (zu - zl)
        a = np.linspace(np.pi / 2, -np.pi / 2, 9)
        rows.append(np.stack([s + r * np.cos(a), np.full(9, y), zc + r * np.sin(a)], 1))
    B.grid(np.array(rows), ch(M_NOSE, CH_WU), flip=False)
    rib(B, ys[0], float(wing_le(ys[0])), float(L1(ys[0])), -1, mat=M_EDGE, le=True)
    rib(B, ys[-1], float(wing_le(ys[-1])), float(L1(ys[-1])), +1, mat=M_EDGE, le=True)
    y0, y1 = LEF_Y0, Y_TIP
    p0 = np.array([L1(y0), y0, 0.5 * (W_up(L1(y0), y0) + W_lo(L1(y0), y0))], float)
    p1 = np.array([L1(y1), y1, 0.5 * (W_up(L1(y1), y1) + W_lo(L1(y1), y1))], float)
    return B, p0, p1


def te_surface(y0, y1, line, n):
    B = MeshBuf()
    ys = np.linspace(y0 + 0.010, y1 - 0.010, n)
    strip(B, ys, line, wing_te, 12)
    rows = []
    for y in ys:
        s = float(line(y)); zu, zl = float(W_up(s, y)), float(W_lo(s, y))
        zc, r = 0.5 * (zu + zl), 0.5 * (zu - zl)
        a = np.linspace(np.pi / 2, -np.pi / 2, 9)
        rows.append(np.stack([s - r * np.cos(a), np.full(9, y), zc + r * np.sin(a)], 1))
    B.grid(np.array(rows), ch(M_NOSE, CH_WU), flip=True)
    rib(B, ys[0], float(line(ys[0])), float(wing_te(ys[0])), -1, mat=M_EDGE)
    rib(B, ys[-1], float(line(ys[-1])), float(wing_te(ys[-1])), +1, mat=M_EDGE)
    te = wing_te(ys)
    P = np.stack([np.stack([te, ys, W_up(te, ys)], 1), np.stack([te, ys, W_lo(te, ys)], 1)])
    B.grid(P, M_EDGE, flip=True)
    p0 = np.array([line(y0), y0, 0.5 * (W_up(line(y0), y0) + W_lo(line(y0), y0))], float)
    p1 = np.array([line(y1), y1, 0.5 * (W_up(line(y1), y1) + W_lo(line(y1), y1))], float)
    return B, p0, p1


# ------------------------------------------------------------------ fin + rudder
def fin_fixed():
    B = MeshBuf()
    hs = np.r_[np.linspace(-0.10, 0, 3), np.linspace(0, A.RUD_H0, 4)[1:], np.linspace(A.RUD_H0, A.FIN_H, 15)[1:]]
    for side in (1, -1):
        # forward of the hinge line
        rows = []
        for h in hs:
            le, hi = float(A.fin_le(max(h, 0))), float(A.fin_hinge(max(h, 0)))
            if h < 0:
                le += h * 0.43; hi += -h * 0.0
            s = le + (hi - G - le) * cosspace(22, both=False)
            rows.append(A.fin_point(s, np.full(22, h), side))
        B.grid(np.array(rows), ch(M_SKIN, CH_FO if side > 0 else CH_FI), flip=side > 0)
        # below the rudder
        rows = []
        for h in np.r_[np.linspace(-0.10, 0, 3), np.linspace(0, A.RUD_H0 - .008, 4)[1:]]:
            hh = max(h, 0)
            s = np.linspace(float(A.fin_hinge(hh)) - G, float(A.fin_te(hh)), 10)
            rows.append(A.fin_point(s, np.full(10, h), side))
        B.grid(np.array(rows), ch(M_SKIN, CH_FO if side > 0 else CH_FI), flip=side > 0)
    # cove
    rows = []
    for h in np.linspace(A.RUD_H0 - .008, A.FIN_H, 16):
        s = float(A.fin_hinge(h)) - G
        t = float(A.fin_half_t(s, h))
        a = np.linspace(np.pi / 2, -np.pi / 2, 9)
        base = A.fin_point(np.full(9, s), np.full(9, h), 0)
        base[:, 0] -= t * np.cos(a)
        base += (t * np.sin(a))[:, None] * A.FIN_N
        rows.append(base)
    B.grid(np.array(rows), M_COVE, flip=True)
    # shelf under the rudder
    h = A.RUD_H0 - .008
    s = np.linspace(float(A.fin_hinge(h)) - .08, float(A.fin_te(h)), 10)
    B.grid(np.stack([A.fin_point(s, np.full(10, h), 1), A.fin_point(s, np.full(10, h), -1)]), M_COVE, flip=True)
    # tip cap
    h = A.FIN_H
    s = float(A.fin_le(h)) + (float(A.fin_hinge(h)) - G - float(A.fin_le(h))) * np.linspace(0, 1, 16)
    mid = A.fin_point(s, np.full(16, h), 0) + 0.010 * A.FIN_E
    B.grid(np.stack([A.fin_point(s, np.full(16, h), 1), mid, A.fin_point(s, np.full(16, h), -1)]), M_EDGE, flip=True)
    # blunt TE below rudder
    hs2 = np.linspace(-0.1, A.RUD_H0 - .008, 5)
    te = A.fin_te(np.maximum(hs2, 0))
    B.grid(np.stack([A.fin_point(te, hs2, 1), A.fin_point(te, hs2, -1)]), M_EDGE, flip=False)
    return B


def rudder():
    B = MeshBuf()
    hs = np.linspace(A.RUD_H0, A.FIN_H, 16)
    for side in (1, -1):
        rows = []
        for h in hs:
            s = np.linspace(float(A.fin_hinge(h)), float(A.fin_te(h)), 12)
            rows.append(A.fin_point(s, np.full(12, h), side))
        B.grid(np.array(rows), ch(M_SKIN, CH_FO if side > 0 else CH_FI), flip=side > 0)
    rows = []
    for h in hs:
        s = float(A.fin_hinge(h)); t = float(A.fin_half_t(s, h))
        a = np.linspace(np.pi / 2, -np.pi / 2, 9)
        base = A.fin_point(np.full(9, s), np.full(9, h), 0)
        base[:, 0] -= t * np.cos(a)
        base += (t * np.sin(a))[:, None] * A.FIN_N
        rows.append(base)
    B.grid(np.array(rows), ch(M_NOSE, CH_FO), flip=False)
    for h, fl in ((hs[0], False), (hs[-1], True)):
        s = np.linspace(float(A.fin_hinge(h)), float(A.fin_te(h)), 12)
        off = (0.010 if fl else 0.0)
        mid = A.fin_point(s, np.full(12, h), 0) + off * A.FIN_E
        B.grid(np.stack([A.fin_point(s, np.full(12, h), 1), mid, A.fin_point(s, np.full(12, h), -1)]), M_EDGE, flip=fl)
    te = A.fin_te(hs)
    B.grid(np.stack([A.fin_point(te, hs, 1), A.fin_point(te, hs, -1)]), M_EDGE, flip=False)
    p0 = A.fin_point(A.fin_hinge(hs[0]), hs[0], 0)
    p1 = A.fin_point(A.fin_hinge(hs[-1]), hs[-1], 0)
    return B, p0, p1


def webs():
    """Flat walls that stand in for the rounded noses of the control surfaces and the coves around them in views from afar, where
    the skin has closed over the gaps: (part, buffer) for the right side. Curved surfaces just below the skin only cost time there,
    and seen edge-on they are hard to keep behind it. The webs end `e` short of the skin so that they never show through."""
    e, out = .002, []
    wall = lambda s, ys: np.stack([np.stack([s, ys, W_up(s, ys) - e], 1), np.stack([s, ys, W_lo(s, ys) + e], 1)], 1)
    across = lambda s, h: [A.fin_point(s, h, 1) - A.FIN_N * e, A.fin_point(s, h, -1) + A.FIN_N * e]
    for nm, line, ya, yb, n, sg in (('lef', L1, LEF_Y0, Y_TIP, 26, 1), ('flaperon', L2, FL_Y0, FL_Y1, 16, -1), ('aileron', L3, AI_Y0, AI_Y1, 12, -1)):
        ys = np.linspace(ya + .010, yb if nm == 'lef' else yb - .010, n); B = MeshBuf(); B.grid(wall(line(ys), ys), M_WEB, flip=sg < 0); out.append((nm, B))
        ys = np.linspace(ya, yb, {26: 24}.get(n, n)); B = MeshBuf(); B.grid(wall(line(ys) + sg * G, ys), M_WEB, flip=sg > 0); out.append(('body', B))
    for nm, h, d in (('rudder', np.linspace(A.RUD_H0, A.FIN_H, 16), 0), ('body', np.linspace(A.RUD_H0 - .008, A.FIN_H, 16), G)):
        B = MeshBuf(); B.grid(np.stack(across(A.fin_hinge(h) - d, h), 1), M_WEB, flip=d > 0); out.append((nm, B))
    h = A.RUD_H0 - .008; s = np.linspace(float(A.fin_hinge(h)) - G, float(A.fin_te(h)) - e, 10); B = MeshBuf(); B.grid(np.stack(across(s, np.full(10, h - e))), M_WEB, flip=True); out.append(('body', B))
    return out


# ------------------------------------------------------------------ stabilator
def stabilator():
    B = MeshBuf()
    ys = np.unique(np.r_[np.linspace(A.STAB_Y0, 2.795, 8), np.linspace(2.795, 2.985, 3), np.linspace(2.985, A.STAB_Y1, 13)])
    nc = 30
    t = cosspace(nc)
    up, lo = [], []
    for y in ys:
        le, te = float(A.stab_le(y)), float(A.stab_te(y))
        s = le + (te - le) * t
        h = A.stab_half_t(s, np.full(nc, y))
        up.append(np.stack([s, np.full(nc, y), A.STAB_Z + h], 1))
        lo.append(np.stack([s, np.full(nc, y), A.STAB_Z - h], 1))
    B.grid(np.array(up), ch(M_SKIN, CH_SU), flip=False)
    B.grid(np.array(lo), ch(M_SKIN, CH_SL), flip=True)
    for i, fc in ((0, False), (-1, True)):
        u, l = up[i], lo[i]
        mid = 0.5 * (u + l) + np.array([0, 0.010 if fc else -0.004, 0])
        B.grid(np.stack([u, mid, l]), M_EDGE, flip=not fc)
    u, l = np.array(up), np.array(lo)
    B.grid(np.stack([u[:, 0], l[:, 0]]), M_EDGE, flip=False)
    B.grid(np.stack([u[:, -1], l[:, -1]]), M_EDGE, flip=True)
    return B


# ------------------------------------------------------------------ aft body: booms, beam
def boom():
    """Tail boom carrying fin and stabilator, outboard of the nozzle."""
    B = MeshBuf()
    nt, ns = 26, 12
    ys = np.linspace(NOZ_Y1, Y_BOOM, ns)
    end = lambda y: 17.46 + (y - 1.175) * (18.115 - 17.46) / (1.95 - 1.175)
    up, lo = [], []
    for v in np.linspace(0, 1, nt):
        ru, rl = [], []
        for y in ys:
            s = S_NOZ + (float(end(y)) - S_NOZ) * v
            zu, zl = boom_z(s, y, v)
            ru.append((s, y, zu)); rl.append((s, y, zl))
        up.append(ru); lo.append(rl)
    up, lo = np.array(up), np.array(lo)
    B.grid(up, ch(M_SKIN, CH_UP), flip=False)
    B.grid(lo, ch(M_SKIN, CH_BL), flip=True)
    # inboard wall facing the nozzle, outboard edge, aft edge
    B.grid(np.stack([up[:, 0], lo[:, 0]], 1), M_SKIN, flip=False)
    B.grid(np.stack([up[:, -1], lo[:, -1]], 1), M_EDGE, flip=True)
    B.grid(np.stack([up[-1], lo[-1]], 0), M_EDGE, flip=False)
    return B


def root_web():
    """Closes the wing-root trailing edge between the wing junction and the tail boom."""
    B = MeshBuf()
    n = 7
    up, lo = [], []
    for u in np.linspace(0, 1, n):
        y = lerp(Y_BOOM, Y_J, u)
        s1 = TE0 - TE_TAN * y
        ru, rl = [], []
        for v in np.linspace(0, 1, n):
            s = S_NOZ + (s1 - S_NOZ) * v
            wu, wl = float(W_up(min(s, S_J1 - 1e-4), Y_J)), float(W_lo(min(s, S_J1 - 1e-4), Y_J))
            bu, bl_ = boom_z(s, Y_BOOM)
            t = smoothstep(0, 1, u)
            ru.append((s, y, float(lerp(bu, wu, t)))); rl.append((s, y, float(lerp(bl_, wl, t))))
        up.append(ru); lo.append(rl)
    up, lo = np.array(up), np.array(lo)
    B.grid(up, ch(M_SKIN, CH_UP)); B.grid(lo, ch(M_SKIN, CH_BL), flip=True)
    B.grid(np.stack([up[:, -1], lo[:, -1]]), M_EDGE)
    return B


def boom_z(s, y, v=None):
    """Upper and lower skin height of the tail boom."""
    end = 17.46 + (y - 1.175) * (18.115 - 17.46) / (1.95 - 1.175)
    if v is None:
        v = (s - S_NOZ) / (end - S_NOZ)
    t = smoothstep(S_NOZ, 16.5, s)
    zu = float(lerp(float(U_body(min(s, 16.6), y)), 0.470 - 0.030 * smoothstep(1.2, 1.95, y), t))
    la = float(L_body(min(s, 15.70), y))
    lb = 0.245 + 0.05 * smoothstep(1.2, 1.95, y)
    zl = float(lerp(la, lb, smoothstep(S_NOZ, 16.6, s)))
    w = smoothstep(0.55, 1.0, v)
    return float(lerp(zu, 0.421, w)), float(lerp(zl, 0.409, w ** 0.8))


def beam():
    """Centre beam between the nozzles, ending in the pointed stinger."""
    B = MeshBuf()
    n = 22
    S = np.r_[np.linspace(S_NOZ, 17.30, n), 17.45, 17.58, 17.66]
    rows = []
    for s in S:
        w = float(pch([S_NOZ, 16.4, 17.3, 17.45, 17.66], [.170, .150, .118, .095, .006])(s))
        zu = float(pch([S_NOZ, 16.4, 17.3, 17.66], [float(U_body(S_NOZ, 0)), .545, .390, .300])(s))
        zl = float(pch([S_NOZ, 16.4, 17.3, 17.66], [float(L_body(S_NOZ, 0)), -.060, .150, .285])(s))
        c = 0.03 * min(1, w / .1)
        rows.append([(s, 0, zu), (s, w - c, zu - .004), (s, w, zu - c - .004), (s, w, lerp(zu, zl, .5)), (s, w, zl + c + .004),
                     (s, w - c, zl + .004), (s, 0, zl)])
    B.grid(np.array(rows), M_SKIN, flip=False)
    return B


# ------------------------------------------------------------------ nozzle
def nozzle_v(y):
    """Chevron trailing-edge offset: 0 at the sides, 1 at the centre."""
    c = 0.5 * (NOZ_Y0 + NOZ_Y1)
    return 1 - np.abs(np.asarray(y, float) - c) / (0.5 * (NOZ_Y1 - NOZ_Y0))


NOZ_HINGE_S = 15.98
NOZ_ZU, NOZ_ZL = 0.545, -0.265


def nozzle_flap(upper=True):
    """One external/divergent flap pair (moves with vectoring)."""
    B = MeshBuf()
    ny = 17
    ys = np.linspace(NOZ_Y0 + .012, NOZ_Y1 - .012, ny)
    te_side, te_mid = (16.42, 16.80) if upper else (16.52, 16.92)
    zte = 0.395 if upper else -0.105
    zh = NOZ_ZU if upper else NOZ_ZL
    sg = 1 if upper else -1
    nx = 14
    out, inn = [], []
    for y in ys:
        te = lerp(te_side, te_mid, nozzle_v(y))
        t = np.linspace(0, 1, nx)
        s = NOZ_HINGE_S + (te - NOZ_HINGE_S) * t
        full = (s - NOZ_HINGE_S) / (te_mid - NOZ_HINGE_S)
        crown = 0.030 * (1 - (2 * (y - NOZ_Y0) / (NOZ_Y1 - NOZ_Y0) - 1) ** 2)
        zo = zh + (zte - zh) * full + sg * (0.035 * np.sin(np.pi * np.clip(full, 0, 1)) + crown * (1 - full))
        # inner (hot side): from the throat to the exit
        zt = 0.300 if upper else -0.010
        zi = lerp(zt, zte - sg * 0.010, np.clip(full, 0, 1) ** 0.85)
        zi = np.where(sg * (zo - zi) < 0.008, zo - sg * 0.008, zi)
        out.append(np.stack([s, np.full(nx, y), zo], 1))
        inn.append(np.stack([s, np.full(nx, y), zi], 1))
    out, inn = np.array(out), np.array(inn)
    B.grid(out, ch(M_NOZ, CH_NU if upper else CH_NL), flip=not upper)
    B.grid(inn, M_NOZIN, flip=upper)
    B.grid(np.stack([out[:, -1], inn[:, -1]]), M_NOZ, flip=upper)
    for i in (0, -1):
        B.grid(np.stack([out[i], inn[i]]), M_NOZ, flip=(i == 0) != upper)
    return B


def nozzle_static():
    """External fairing with serrated edge, side walls, convergent section and augmentor."""
    B = MeshBuf()
    ny = 25
    ys = np.linspace(NOZ_Y0, NOZ_Y1, ny)
    for upper in (True, False):
        sg = 1 if upper else -1
        zh = NOZ_ZU if upper else NOZ_ZL
        rows = []
        for v in np.linspace(0, 1, 8):
            s = S_NOZ + (NOZ_HINGE_S + 0.02 - S_NOZ) * v
            crown = 0.030 * (1 - (2 * (ys - NOZ_Y0) / (NOZ_Y1 - NOZ_Y0) - 1) ** 2)
            z0 = U_body(S_NOZ, ys) if upper else L_body(S_NOZ, ys)
            z1 = zh + sg * (crown + 0.004)
            e = v * v * (3 - 2 * v) * 0.35 + v * 0.65
            rows.append(np.stack([np.full(ny, s), ys, lerp(z0, z1, e)], 1))
        B.grid(np.array(rows), ch(M_NOZ, CH_NU if upper else CH_NL), flip=not upper)
    # skirts closing the fairing down to the side walls
    for y in (NOZ_Y0, NOZ_Y1):
        S = np.linspace(S_NOZ, NOZ_HINGE_S + .02, 8)
        v = (S - S_NOZ) / (NOZ_HINGE_S + .02 - S_NOZ)
        e = v * v * (3 - 2 * v) * .35 + v * .65
        zu = lerp(float(U_body(S_NOZ, y)), NOZ_ZU + .004, e); zl = lerp(float(L_body(S_NOZ, y)), NOZ_ZL - .004, e)
        B.grid(np.stack([np.stack([S, np.full(8, y), zu], 1), np.stack([S, np.full(8, y), .5 * (zu + zl)], 1), np.stack([S, np.full(8, y), zl], 1)]), M_NOZ)
    # side walls (outer edges between flaps)
    for y, fl in ((NOZ_Y0, False), (NOZ_Y1, True)):
        S = np.linspace(NOZ_HINGE_S - 0.25, 16.46, 9)
        f = (S - (NOZ_HINGE_S - 0.25)) / (16.46 - NOZ_HINGE_S + 0.25)
        zu = lerp(0.42, 0.345, f); zl = lerp(-0.14, -0.055, f)
        yy = np.full(9, y + (0.010 if y < .5 else -0.010))
        P = np.stack([np.stack([S, yy, zu], 1), np.stack([S, yy, 0.5 * (zu + zl)], 1), np.stack([S, yy, zl], 1)])
        B.grid(P, M_NOZIN, flip=fl)
        yy2 = np.full(9, y)
        P2 = np.stack([np.stack([S, yy2, zu], 1), np.stack([S, yy2, 0.5 * (zu + zl)], 1), np.stack([S, yy2, zl], 1)])
        B.grid(P2, M_NOZ, flip=not fl)
        B.grid(np.stack([P[:, -1], P2[:, -1]]), M_NOZ, flip=fl)
    # convergent section: rectangle (throat) -> circle (augmentor) going forward
    n = 40
    loops = []
    cy, cz = 0.5 * (NOZ_Y0 + NOZ_Y1), 0.145
    for t in np.linspace(0, 1, 12):
        s = lerp(NOZ_HINGE_S + 0.01, 14.10, t)
        hw = 0.5 * (NOZ_Y1 - NOZ_Y0) - .010
        hh = lerp(0.155, 0.40, smoothstep(0, .35, t))
        L = rounded_quad(np.array([[s, cy - hw, cz + hh], [s, cy + hw, cz + hh], [s, cy + hw, cz - hh], [s, cy - hw, cz - hh]]),
                         lerp(0.004, 0.25, smoothstep(0, .4, t)), 6, 4)
        rel = L[:, 1:] - np.array([cy, cz])
        a = np.arctan2(rel[:, 1], rel[:, 0])
        circ = np.stack([L[:, 0], cy + .47 * np.cos(a), cz + .47 * np.sin(a)], 1)
        loops.append(lerp(L, circ, smoothstep(.15, .6, t)))
    P = np.array(loops)
    P = np.concatenate([P, P[:, :1]], 1)
    B.grid(P, M_NOZIN, flip=True)
    # turbine rear face, tail cone and flame-holder rings
    th = np.linspace(0, 2 * np.pi, 37)
    prof = [(14.10, .47), (14.10, .30), (14.13, .20), (14.35, .14), (14.62, .06), (14.70, .003)]
    B.grid(np.array([[(s, cy + r * np.cos(a), cz + r * np.sin(a)) for a in th] for s, r in prof]), M_HOT, flip=False)
    for r in (0.40, 0.29):
        pr = [(14.60, r - .012), (14.66, r - .020), (14.66, r + .020), (14.60, r + .012), (14.60, r - .012)]
        B.grid(np.array([[(s, cy + q * np.cos(a), cz + q * np.sin(a)) for a in th] for s, q in pr]), M_HOT, flip=True)
    for k in range(12):
        a = 2 * np.pi * k / 12
        d = np.array([0, np.cos(a), np.sin(a)]); e = np.array([0, -np.sin(a), np.cos(a)]) * 0.010
        c0 = np.array([14.62, cy, cz]) + d * .16; c1 = np.array([14.62, cy, cz]) + d * .46
        w = np.array([0.05, 0, 0])
        B.grid(np.array([[c0 - e - w, c1 - e - w], [c0 + e, c1 + e], [c0 - e + w, c1 - e + w]]), M_HOT)
        B.grid(np.array([[c0 - e - w, c1 - e - w], [c0 + e, c1 + e], [c0 - e + w, c1 - e + w]]), M_HOT, flip=True)
    return B
