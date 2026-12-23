"""Canopy, body openings, landing-gear bays, doors, struts and wheels."""
import numpy as np
from geom import *
import airframe as A
from airframe import U_body, L_body, L_fore_section, chine_z
import parts_body as PB
from parts_body import *

Z_GROUND = -1.710            # static ground line in the station frame

# ------------------------------------------------------------------ canopy


def canopy():
    """Returns (glass, frame, inner) buffers sharing one surface definition."""
    ns, nt = 56, 40
    t = 0.5 * (1 - np.cos(np.linspace(0, np.pi, ns)))
    S = A.CANOPY_S0 + (A.CANOPY_S1 - A.CANOPY_S0) * t
    S[0] += 1e-3; S[-1] -= 1e-3
    P = np.zeros((ns, nt, 3))
    for i, s in enumerate(S):
        ys = max(float(A._sill_y(s)), 1e-4)
        zs = float(U_body(s, ys)) + 0.004
        zc = max(float(A._cz_top(s)), zs + 1e-4)
        th = np.linspace(0, np.pi / 2, 160)
        y = ys * np.cos(th) ** (2 / 2.15)
        z = zs + (zc - zs) * np.sin(th) ** (2 / 1.90)
        c = resample(np.c_[y, z], 200)
        d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(c, axis=0), axis=1))]
        fr = min(0.105, 0.42 * d[-1])            # frame band height along the surface
        q = np.r_[np.linspace(0, fr, 6), np.linspace(fr, d[-1], nt - 5)[1:]]
        P[i] = np.stack([np.full(nt, s), np.interp(q, d, c[:, 0]), np.interp(q, d, c[:, 1])], 1)
    glass, frame, inner = MeshBuf(), MeshBuf(), MeshBuf()
    # front/back caps of the frame: treat the first and last few rows as frame too
    k0, k1 = 4, ns - 5
    frame.grid(P[:, :6], ch(M_FRAME, CH_CF), flip=False)
    frame.grid(P[:k0 + 1, 5:], ch(M_FRAME, CH_CF), flip=False)
    frame.grid(P[k1:, 5:], ch(M_FRAME, CH_CF), flip=False)
    glass.grid(P[k0:k1 + 1, 5:], M_GLASS, flip=False)
    # inner frame: offset inward, dark
    c = np.array([4.1, 0.0, 0.9])
    I = P[:, :7].copy()
    nrm = np.stack([np.zeros(I.shape[:2]), I[..., 1] * 0 + 1, I[..., 1] * 0 + .35], -1)
    I[..., 1] = np.maximum(I[..., 1] - 0.028, 0)
    I[..., 2] -= 0.010
    inner.grid(I, M_DARK, flip=True)
    inner.grid(np.stack([P[:, 0], I[:, 0]], 1), M_DARK, flip=True)
    inner.grid(np.stack([P[:, 5], I[:, 5]], 1), M_DARK, flip=False)
    I2 = P[:k0 + 1].copy(); I2[..., 2] -= 0.022
    inner.grid(I2, M_DARK, flip=True)
    I3 = P[k1:].copy(); I3[..., 2] -= 0.022
    inner.grid(I3, M_DARK, flip=True)
    return glass, frame, inner


def cockpit_opening(off=0.055, n=40):
    """Plan polygon (both halves) of the cockpit aperture, CCW in (s, y)."""
    o = A.sill_outline(n)
    s, y = o[:, 0], o[:, 1]
    # inset normal to the curve
    ds, dy = np.gradient(s), np.gradient(y)
    L = np.hypot(ds, dy) + 1e-9
    si, yi = s + dy / L * off, y - ds / L * off
    k = yi > 0.0
    si, yi = si[k], yi[k]
    right = np.stack([si, yi], 1)
    left = np.stack([si[::-1], -yi[::-1]], 1)
    return np.vstack([right[::-1], left[::-1]]) if False else np.vstack([right, left])


# ------------------------------------------------------------------ bay outlines
# nose bay: half width over the station, wide around the wheel, narrow between the feet of the splitter plates
NOSE_S, NOSE_W = np.array([4.40, 4.62, 5.24, 5.50, 6.02, 6.24]), np.array([0.0, 0.245, 0.245, 0.165, 0.165, 0.0])
# the same outline of the right half as two convex pieces for clipping
NOSE_BAY_R = [np.array([[4.40, -0.01], [4.40, 0.0], [4.62, 0.245], [5.24, 0.245], [5.50, 0.165], [5.50, -0.01]]),
              np.array([[5.50, -0.01], [5.50, 0.165], [6.02, 0.165], [6.24, 0.0], [6.24, -0.01]])]

# main bay in side projection (s, z): chevron ends like the reference panel lines
MAIN_SIDE = np.array([[11.42, 0.085], [12.36, 0.085], [12.64, -0.235], [12.34, -0.62], [11.42, -0.62], [11.30, -0.27]])
MAIN_SPLIT_Z = -0.290
# belly slot for the leg, plan projection
MAIN_BELLY = np.array([[11.42, 0.60], [12.34, 0.60], [12.34, 1.40], [11.42, 1.40]])

NG_PIVOT = np.array([5.955, 0.0, -0.265])
NG_AXLE = np.array([5.770, 0.0, Z_GROUND + 0.290])      # 23.5x7.5-10 tyre, slight deflection
NG_R, NG_W = 0.2985, 0.185
MG_PIVOT = np.array([11.800, 0.780, -0.400])
MG_AXLE = np.array([11.820, 1.545, Z_GROUND + 0.450])   # 37x11.5-18 tyre
MG_R, MG_W = 0.470, 0.285
MG_WHEEL_Y = 1.615


def apply_openings(up, lof, lom):
    """Cut cockpit aperture and gear bays out of the right-half skin patches."""
    co = cockpit_opening()
    up2 = clip_outside_convex(up, co, PLAN, keep_test=lambda q: (q[:, 2] > 0.3).any())
    lof2, lom2 = lof, lom
    for b in NOSE_BAY_R:
        lof2, lom2 = clip_outside_convex(lof2, b, PLAN), clip_outside_convex(lom2, b, PLAN)
    lom2 = clip_outside_convex(lom2, MAIN_SIDE, SIDE, keep_test=MAIN_SIDE_OK)
    lom2 = clip_outside_convex(lom2, MAIN_BELLY, PLAN, keep_test=MAIN_BELLY_OK)
    return up2, lof2, lom2


def keep_inside_convex(buf, outline, proj, keep_test=None):
    """Complement of clip_outside_convex: the panel that was cut out (used for doors)."""
    v, faces, mats = buf.arrays()
    out = MeshBuf()
    outline = np.asarray(outline, float)
    ar = 0.5 * np.sum(outline[:, 0] * np.roll(outline[:, 1], -1) - np.roll(outline[:, 0], -1) * outline[:, 1])
    if ar < 0:
        outline = outline[::-1]
    e0 = outline; e1 = np.roll(outline, -1, 0)
    nr = np.stack([-(e1 - e0)[:, 1], (e1 - e0)[:, 0]], 1)
    nr /= np.linalg.norm(nr, axis=1)[:, None]
    P = proj(v)
    for f, m in zip(faces, mats):
        if keep_test is not None and not keep_test(v[list(f)]):
            continue
        poly = [(v[i], P[i]) for i in f]
        for k in range(len(e0)):
            ins = []
            for a in range(len(poly)):
                pa, pb = poly[a], poly[(a + 1) % len(poly)]
                da, db = (pa[1] - e0[k]) @ nr[k], (pb[1] - e0[k]) @ nr[k]
                if da >= 0:
                    ins.append(pa)
                if (da > 0 and db < 0) or (da < 0 and db > 0):
                    t = da / (da - db)
                    ins.append((pa[0] + (pb[0] - pa[0]) * t, pa[1] + (pb[1] - pa[1]) * t))
            poly = ins
            if len(poly) < 3:
                break
        if len(poly) >= 3:
            out.poly([p[0] for p in poly], m)
    return out


def thicken(panel, inward, th=0.022, mat=M_BAY, skin=None):
    """Turn an open skin panel into a door: outer skin + offset inner face + rim."""
    v, f, m = panel.arrays()
    skin = m[0] if skin is None else skin
    # weld
    key = {}
    idx = np.zeros(len(v), int); uv = []
    for i, p in enumerate(v):
        k = tuple(np.round(p, 5))
        if k not in key:
            key[k] = len(uv); uv.append(p)
        idx[i] = key[k]
    uv = np.array(uv)
    faces = []
    for q in f:
        r = [idx[i] for i in q]
        r = [r[i] for i in range(len(r)) if r[i] != r[i - 1]]
        if len(set(r)) >= 3:
            faces.append(tuple(r))
    out = MeshBuf()
    b0 = out.add_verts(uv)
    inn = uv + (inward(uv) if callable(inward) else np.asarray(inward, float)[None]) * th
    b1 = out.add_verts(inn)
    edges = {}
    for q in faces:
        out.f.append(tuple(b0 + i for i in q)); out.m.append(skin)
        out.f.append(tuple(b1 + i for i in reversed(q))); out.m.append(mat)
        for a in range(len(q)):
            e = (q[a], q[(a + 1) % len(q)])
            edges[e] = edges.get(e, 0) + 1
    for (a, b), n in list(edges.items()):
        if (b, a) not in edges:
            out.f.append((b0 + b, b0 + a, b1 + a, b1 + b)); out.m.append(mat)
    return out


MAIN_SIDE_OK = lambda q: (q[:, 1] > 0.9).any() and (q[:, 2] < 0.12).any()
MAIN_BELLY_OK = lambda q: (q[:, 2] < -0.30).any()


def gear_doors(lof, lom):
    """Door panels: exactly the skin that the openings remove, so they close without a gap."""
    doors = {}
    # nose: right half door, hinged along its outer edge. Ahead of the intake lip the skin is the forebody, behind it the belly.
    pan = MeshBuf()
    for b in NOSE_BAY_R:
        pan.merge(keep_inside_convex(keep_inside_convex(lof, b, PLAN), [[4.0, -.1], [5.53, -.1], [5.53, .3], [4.0, .3]], PLAN))
        pan.merge(keep_inside_convex(lom, b, PLAN))
    nd = thicken(pan, [0, 0, 1], 0.020)
    hz = lambda s, y: float(np.interp(y, L_fore_section(s)[::-1, 0], L_fore_section(s)[::-1, 1]))
    doors['ng_door'] = (nd, np.array([4.62, 0.245, hz(4.62, .245)]), np.array([5.24, 0.245, hz(5.24, .245)]))
    # main: the side cut, then what the belly cut takes from the rest; divided along the split line
    pan = keep_inside_convex(lom, MAIN_SIDE, SIDE, keep_test=MAIN_SIDE_OK)
    pan.merge(keep_inside_convex(clip_outside_convex(lom, MAIN_SIDE, SIDE, keep_test=MAIN_SIDE_OK), MAIN_BELLY, PLAN, keep_test=MAIN_BELLY_OK))
    half = lambda z0, z1: keep_inside_convex(pan, [[11.0, z0], [13.0, z0], [13.0, z1], [11.0, z1]], SIDE)
    ins = lambda v: np.tile(np.array([0, -0.62, 0.78]), (len(v), 1))
    y0, y1 = [float(np.interp(0.085, *_side_zy(s))) for s in (11.42, 12.36)]
    doors['mg_door_u'] = (thicken(half(MAIN_SPLIT_Z, 1.0), ins, 0.024), np.array([11.42, y0, 0.085]), np.array([12.36, y1, 0.085]))
    # the lower door wraps the corner onto the belly
    doors['mg_door_l'] = (thicken(half(-1.5, MAIN_SPLIT_Z), lambda v: np.tile(np.array([0, -0.35, 0.92]), (len(v), 1)), 0.024),
                          np.array([11.42, 0.60, float(L_body(11.42, .60))]), np.array([12.34, 0.60, float(L_body(12.34, .60))]))
    return doors


def _side_zy(s):
    c = A.L_body_section(s, 24, 24)
    k = np.argsort(c[:, 1])
    return c[k, 1], c[k, 0]


# ------------------------------------------------------------------ bays
def skin_under(bufs, pts):
    """Height of the skin at plan points (s, |y|), read from the panels themselves."""
    T = []
    for b in bufs:
        v, f, _ = b.arrays()
        T += [v[[q[0], q[i], q[i + 1]]] for q in f for i in range(1, len(q) - 1)]
    T = np.array(T); a, b, c = T[:, 0], T[:, 1], T[:, 2]
    d = (b[:, 1] - c[:, 1]) * (a[:, 0] - c[:, 0]) + (c[:, 0] - b[:, 0]) * (a[:, 1] - c[:, 1])
    ok = np.abs(d) > 1e-12; a, b, c, d = a[ok], b[ok], c[ok], d[ok]
    out = []
    for s, y in pts:
        y = abs(y); s = min(max(s, 4.0), 6.5)
        u = ((b[:, 1] - c[:, 1]) * (s - c[:, 0]) + (c[:, 0] - b[:, 0]) * (y - c[:, 1])) / d
        w = ((c[:, 1] - a[:, 1]) * (s - c[:, 0]) + (a[:, 0] - c[:, 0]) * (y - c[:, 1])) / d
        k = (u > -1e-4) & (w > -1e-4) & (u + w < 1 + 1e-4)
        out.append((u * a[:, 2] + w * b[:, 2] + (1 - u - w) * c[:, 2])[k].min())
    return np.array(out)


def nose_bay(lof, lom):
    B = MeshBuf()
    zt = 0.110
    S = np.unique(np.r_[NOSE_S, np.linspace(4.40, 6.24, 24)])
    half = lambda s: np.interp(s, NOSE_S, NOSE_W)
    W = half(S)
    lo = skin_under((lof, lom), np.c_[S, W]) + .004            # the rim follows the skin
    mid = lerp(lo, zt, .5)
    rows = np.array([[(s, w, a), (s, .96 * w, m), (s, .92 * w, zt), (s, 0, zt), (s, -.92 * w, zt), (s, -.96 * w, m), (s, -w, a)] for s, w, a, m in zip(S, W, lo, mid)])
    B.grid(rows, M_BAY, flip=False)
    # structural ribs
    for s in np.linspace(4.75, 5.95, 7):
        w, z0 = float(half(s)), float(np.interp(s, S, lo)) + .03
        for sg in (-1, 1):
            box(B, [s, sg * (.94 * w - .008), (z0 + zt) / 2], [.018, .012, (zt - z0) / 2], M_BAY)
        box(B, [s, 0, zt - .015], [.018, .86 * w, .014], M_BAY)
    # plumbing
    for y in (-.135, -.10, .115, .145):
        tube(B, [[4.60, y, .055], [5.2, y, .06], [6.0, y * .9, .05]], .010, M_DARK, 6)
    return B


def main_bay():
    """Cavity behind the main gear doors (right side)."""
    B = MeshBuf()
    o = MAIN_SIDE
    S = np.linspace(11.30, 12.64, 12)
    lims = []
    for s in S:
        # upper and lower z limits of the convex outline at station s
        zs = []
        for i in range(len(o)):
            a, b = o[i], o[(i + 1) % len(o)]
            if (a[0] - s) * (b[0] - s) <= 0 and abs(a[0] - b[0]) > 1e-9:
                zs.append(a[1] + (b[1] - a[1]) * (s - a[0]) / (b[0] - a[0]))
        lims.append((max(zs), min(zs)))
    rows = []
    for s, (zu, zl) in zip(S, lims):
        z, y = _side_zy(s)
        yu = float(np.interp(zu, z, y)); yl = float(np.interp(max(zl, z.min() + .01), z, y))
        zl2 = max(zl, z.min() + .01)
        # section: from the top rim inward, down along the engine, out to the belly slot
        rows.append([(s, yu, zu), (s, yu - .10, zu + .10), (s, 1.24, .12), (s, 1.17, -.10), (s, 1.02, -.30), (s, .80, -.36), (s, .60, -.37),
                     (s, .595, float(L_body(s, .60)) + .004)])
    B.grid(np.array(rows), M_BAY, flip=False)
    # end walls
    for k, fl in ((0, True), (-1, False)):
        r = np.array(rows[k])
        c = r.mean(0)
        s = S[k]
        z, y = _side_zy(s)
        ring = [tuple(p) for p in r]
        zz = np.linspace(float(L_body(s, .60)) + .004, lims[k][0], 8)
        ring += [(s, float(np.interp(q, z, y)) - .002, q) for q in zz[1:-1]]
        B.fan(np.array(ring), M_BAY, flip=fl)
    # frames and lines
    for s in np.linspace(11.5, 12.45, 6):
        for a, b in (((s, 1.36, .13), (s, 1.18, -.08)), ((s, 1.17, -.10), (s, 1.02, -.29)), ((s, 1.0, -.30), (s, .66, -.355))):
            beam_seg(B, a, b, .020, .018, M_BAY)
    for dy, r in ((0, .012), (.035, .009), (.065, .009)):
        tube(B, [[11.40, 1.22 - dy, .06 - dy], [11.9, 1.18 - dy, -.05 - dy], [12.5, 1.20 - dy, .02 - dy]], r, M_DARK, 6)
    return B


# ------------------------------------------------------------------ primitive builders (mechanical parts)
def box(B, c, h, mat, R=None, bevel=0.0):
    c = np.asarray(c, float); h = np.asarray(h, float)
    if R is None:
        R = np.eye(3)
    turn = -1 if np.linalg.det(R) < 0 else 1                # a left-handed frame would turn the box inside out
    s = np.array([[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]], float)
    if bevel <= 0:
        v = c + (s * h) @ R.T
        b = B.add_verts(v)
        for q in ((0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)):
            B.f.append(tuple(b + i for i in q)[::turn]); B.m.append(mat)
        return
    # chamfered box: each face inset, edges bridged
    faces = [((0, 3, 2, 1), 2, -1), ((4, 5, 6, 7), 2, 1), ((0, 1, 5, 4), 1, -1), ((1, 2, 6, 5), 0, 1), ((2, 3, 7, 6), 1, 1), ((3, 0, 4, 7), 0, -1)]
    vid = {}
    pts = []
    for fi, (q, ax, sg) in enumerate(faces):
        for i in q:
            p = s[i] * h
            for k in range(3):
                if k != ax:
                    p[k] -= np.sign(p[k]) * bevel
            vid[(fi, i)] = len(pts); pts.append(c + R @ p)
    b = B.add_verts(np.array(pts))
    for fi, (q, ax, sg) in enumerate(faces):
        B.f.append(tuple(b + vid[(fi, i)] for i in q)[::turn]); B.m.append(mat)
    # edges
    adj = {}
    for fi, (q, _, _) in enumerate(faces):
        for a in range(4):
            i, j = q[a], q[(a + 1) % 4]
            adj.setdefault(frozenset((i, j)), []).append((fi, i, j))
    for k, L in adj.items():
        (f1, i, j), (f2, i2, j2) = L
        B.f.append((b + vid[(f1, j)], b + vid[(f1, i)], b + vid[(f2, i)], b + vid[(f2, j)])[::turn]); B.m.append(mat)
    for i in range(8):
        fs = [fi for fi, (q, _, _) in enumerate(faces) if i in q]
        P = np.array([pts[vid[(fi, i)]] for fi in fs])
        nn = np.cross(P[1] - P[0], P[2] - P[0])
        ids = [b + vid[(fi, i)] for fi in fs]
        if nn @ (R @ s[i]) < 0:
            ids = ids[::-1]
        B.f.append(tuple(ids)); B.m.append(mat)


def frame_from(d, up=(0, 0, 1)):
    d = np.asarray(d, float); d = d / np.linalg.norm(d)
    u = np.asarray(up, float)
    if abs(d @ u) > .95:
        u = np.array([0, 0, 1.0]) if abs(d[2]) < .7 else np.array([1.0, 0, 0])
    a = np.cross(u, d); a /= np.linalg.norm(a)
    b = np.cross(d, a)
    return a, b, d


def cyl(B, p0, p1, r0, r1=None, mat=0, n=16, caps=True, bev=0.0):
    """Lathed cylinder/cone between two points with optional small end chamfers."""
    p0, p1 = np.asarray(p0, float), np.asarray(p1, float)
    r1 = r0 if r1 is None else r1
    L = np.linalg.norm(p1 - p0)
    prof = [(0, r0), (L, r1)] if bev <= 0 else [(0, r0 - bev), (bev, r0), (L - bev, r1), (L, r1 - bev)]
    lathe(B, p0, p1 - p0, prof, mat, n, caps)


def lathe(B, origin, axis, prof, mat, n=24, caps=True, a0=0, a1=2 * np.pi):
    """Revolve (distance along axis, radius) profile."""
    o = np.asarray(origin, float)
    a, b, d = frame_from(axis)
    full = abs(a1 - a0 - 2 * np.pi) < 1e-6
    th = np.linspace(a0, a1, n + 1)
    P = np.array([[o + d * x + (a * np.cos(t) + b * np.sin(t)) * r for t in th] for x, r in prof])
    B.grid(P, mat, flip=True)
    if caps and full:
        if prof[0][1] > 1e-5:
            B.fan(P[0, :-1], mat, flip=True)
        if prof[-1][1] > 1e-5:
            B.fan(P[-1, :-1], mat, flip=False)


def tube(B, pts, r, mat, n=8, smooth=10):
    pts = np.asarray(pts, float)
    if len(pts) > 2 and smooth:
        d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))]
        from scipy.interpolate import CubicSpline
        f = CubicSpline(d, pts)
        pts = f(np.linspace(0, d[-1], smooth))
    rows = []
    a = None
    for i in range(len(pts)):
        t = pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]
        t = t / np.linalg.norm(t)
        if a is None:
            a, b, _ = frame_from(t)
        else:
            a = a - t * (a @ t); a /= np.linalg.norm(a)
            b = np.cross(t, a)
        th = np.linspace(0, 2 * np.pi, n + 1)
        rows.append(pts[i] + r * (np.cos(th)[:, None] * a + np.sin(th)[:, None] * b))
    B.grid(np.array(rows), mat, flip=True)
    B.fan(rows[0][:-1], mat, flip=True)
    B.fan(rows[-1][:-1], mat, flip=False)


def beam_seg(B, p0, p1, w, h, mat, up=(1, 0, 0), bevel=0.004):
    p0, p1 = np.asarray(p0, float), np.asarray(p1, float)
    a, b, d = frame_from(p1 - p0, up)
    R = np.stack([a, b, d], 1)
    box(B, 0.5 * (p0 + p1), [w, h, 0.5 * np.linalg.norm(p1 - p0)], mat, R, bevel)


# gear material ids (separate palette)
G_PAINT, G_METAL, G_RUBBER, G_DARK, G_HUB, G_LENS, G_HOSE = range(7)
GEAR_MATS = ['gear_paint', 'chrome', 'rubber', 'gear_dark', 'hub', 'lens', 'hose']


def wheel(R, W, hub_r, n=56):
    """Tyre with circumferential grooves + forged hub, axis = +y, centred at origin (s,y,z)."""
    B = MeshBuf()
    hw = W / 2
    # tyre profile from inner bead (outboard) round the tread to the other bead
    rs = np.array([hub_r * 1.00, hub_r * 1.06, R * .80, R * .93, R * .985, R * .998])
    ws = np.array([hw * .72, hw * .86, hw * 1.0, hw * .97, hw * .84, hw * .70])
    prof = [(w, r) for w, r in zip(ws, rs)]
    gw = hw * 0.05
    for g in (0.44, 0.0, -0.44):
        c = hw * g
        prof += [(c + gw * 1.6, R), (c + gw, R - .008), (c - gw, R - .008), (c - gw * 1.6, R)]
    prof += [(-w, r) for w, r in zip(ws[::-1], rs[::-1])]
    lathe(B, [0, 0, 0], [0, 1, 0], [(x, r) for x, r in prof], G_RUBBER, n, caps=False)
    v, f, m = B.arrays()
    # hub, both faces
    H = MeshBuf()
    for sg in (1, -1):
        p = [(sg * hw * .74, hub_r * 1.01), (sg * hw * .78, hub_r * .95), (sg * hw * .70, hub_r * .88), (sg * hw * .42, hub_r * .80),
             (sg * hw * .36, hub_r * .52), (sg * hw * .58, hub_r * .36), (sg * hw * .72, hub_r * .30), (sg * hw * .74, hub_r * .10), (sg * hw * .74, .001)]
        lathe(H, [0, 0, 0], [0, 1, 0], p if sg > 0 else p, G_HUB, 36, caps=False)
        # spokes / cooling holes
        for k in range(9):
            a = 2 * np.pi * k / 9
            c = np.array([np.cos(a) * hub_r * .66, sg * hw * .41, np.sin(a) * hub_r * .66])
            e1 = np.array([np.cos(a), 0, np.sin(a)]); e2 = np.array([-np.sin(a), 0, np.cos(a)]); e3 = np.array([0, 1.0, 0])
            box(H, c, [hub_r * .14, .012, hub_r * .075], G_DARK, np.stack([e1, e3, e2], 1), .004)
        for k in range(12):
            a = 2 * np.pi * (k + .5) / 12
            c = np.array([np.cos(a) * hub_r * .90, sg * hw * .74, np.sin(a) * hub_r * .90])
            cyl(H, c, c + np.array([0, sg * .012, 0]), .010, .008, G_METAL, 6)
    B.merge(H)
    return B


def fix_orientation(B):
    return B


def nose_gear():
    """Returns dict of sub-assemblies in the station frame (extended position)."""
    P, X = NG_PIVOT, NG_AXLE
    d = (X - P) / np.linalg.norm(X - P)
    out = {}
    L = MeshBuf()                               # leg (retracts)
    knee = P + d * 0.60
    cyl(L, P + np.array([0, -.15, 0]), P + np.array([0, .15, 0]), .040, None, G_PAINT, 18, bev=.006)
    lathe(L, P - d * .02, d, [(0, .050), (.03, .062), (.10, .064), (.16, .058), (.50, .056), (.56, .064), (.62, .064), (.625, .046)], G_PAINT, 22)
    for sg in (-1, 1):                          # fork braces to the trunnion
        beam_seg(L, P + np.array([0, sg * .125, 0]), P + d * .34 + np.array([0, sg * .035, 0]), .020, .024, G_PAINT)
    # steering collar and actuators
    lathe(L, P + d * .44, d, [(0, .066), (.01, .078), (.09, .078), (.10, .066)], G_DARK, 22)
    for sg in (-1, 1):
        cyl(L, P + d * .47 + np.array([.055, sg * .070, 0]), P + d * .47 + np.array([-.075, sg * .070, 0]), .020, None, G_METAL, 12, bev=.003)
    # twin landing/taxi lights
    for k, (dz, r) in enumerate(((.33, .052), (.20, .045))):
        c = P + d * dz + np.array([-.085, 0, 0])
        lathe(L, c + np.array([.055, 0, 0]), [-1, 0, 0], [(0, r * .45), (.02, r * .9), (.06, r * 1.05), (.075, r * 1.05), (.075, r * .92), (.066, r * .90)], G_DARK, 20, caps=False)
        lathe(L, c + np.array([-.008, 0, 0]), [-1, 0, 0], [(0, r * .92), (.006, r * .7), (.010, .001)], G_LENS, 20, caps=False)
        beam_seg(L, c + np.array([.05, 0, 0]), P + d * dz, .014, .014, G_PAINT)
    # forward drag brace
    q = P + np.array([.52, 0, .05])
    for sg in (-1, 1):
        beam_seg(L, P + d * .40 + np.array([.01, sg * .045, 0]), P + d * .06 + np.array([.36, sg * .11, .0]), .014, .020, G_PAINT)
    # hydraulic lines
    tube(L, [P + np.array([.03, .10, 0]), P + d * .2 + np.array([.075, .03, 0]), P + d * .5 + np.array([.075, .02, 0]), P + d * .60 + np.array([.07, .01, 0])], .007, G_HOSE, 6)
    tube(L, [P + np.array([.03, -.10, 0]), P + d * .2 + np.array([.075, -.03, 0]), P + d * .5 + np.array([.078, -.02, 0]), P + d * .60 + np.array([.07, -.01, 0])], .006, G_HOSE, 6)
    out['ng_leg'] = L
    O = MeshBuf()                               # oleo piston + fork (slides, steers)
    LL = np.linalg.norm(X - P)
    crown = LL - NG_R - .075                    # fork crown clears the tyre
    cyl(O, P + d * .40, P + d * crown, .041, None, G_METAL, 20)
    lathe(O, P + d * (crown - .055), d, [(0, .046), (.012, .056), (.060, .060), (.085, .052)], G_PAINT, 20)
    e = np.array([d[2], 0, -d[0]])              # fore/aft axis normal to the strut
    for sg in (-1, 1):
        # swept arm: crown -> shoulder -> axle, elliptical section
        path = np.array([P + d * (crown + .002) + [0, sg * .012, 0], P + d * (crown + .018) + [0, sg * .062, 0],
                         P + d * (crown + .060) + [0, sg * .116, 0], P + d * (crown + .16) + [0, sg * .134, 0],
                         P + d * (LL - .09) + [0, sg * .134, 0], X + [0, sg * .134, 0]], float)
        dd = np.r_[0, np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))]
        from scipy.interpolate import PchipInterpolator
        t = np.linspace(0, dd[-1], 16)
        q = PchipInterpolator(dd, path)(t)
        rows = []
        for i in range(len(q)):
            tg = q[min(i + 1, 15)] - q[max(i - 1, 0)]; tg /= np.linalg.norm(tg)
            b2 = np.cross(tg, e); b2 /= np.linalg.norm(b2)
            f = i / 15
            wa, wb = lerp(.050, .030, smoothstep(0, .8, f)), lerp(.026, .015, smoothstep(0, .8, f))
            th = np.linspace(0, 2 * np.pi, 15)
            rows.append(q[i] + wa * np.cos(th)[:, None] * e + wb * np.sin(th)[:, None] * b2)
        O.grid(np.array(rows), G_PAINT)
        cyl(O, X + [0, sg * .118, 0], X + [0, sg * .152, 0], .040, None, G_PAINT, 18, bev=.005)
    cyl(O, X + np.array([0, -.166, 0]), X + np.array([0, .166, 0]), .020, None, G_METAL, 16, bev=.004)
    # torque links behind the strut
    a = P + d * .56 + e * -.070; c = P + d * (crown - .015) + e * -.060; b = 0.5 * (a + c) + e * -.105
    if e[0] < 0:
        a, c = P + d * .56 + e * .070, P + d * (crown - .015) + e * .060
        b = 0.5 * (a + c) + e * .105
    for sg in (-1, 1):
        beam_seg(O, a + [0, sg * .026, 0], b + [0, sg * .010, 0], .007, .012, G_PAINT, up=(0, 1, 0))
        beam_seg(O, b + [0, sg * .010, 0], c + [0, sg * .026, 0], .007, .012, G_PAINT, up=(0, 1, 0))
    for q in (a, b, c):
        cyl(O, q + np.array([0, -.040, 0]), q + np.array([0, .040, 0]), .010, None, G_METAL, 10, bev=.002)
    # tow fitting
    cyl(O, X + e * .055 + [0, -.150, 0], X + e * .055 + [0, .150, 0], .009, None, G_METAL, 10)
    out['ng_oleo'] = O
    W = wheel(NG_R, NG_W, .127)
    v = W.v[0]
    out['ng_wheel'] = W
    return out


def main_gear():
    P, X = MG_PIVOT, MG_AXLE
    d = (X - P) / np.linalg.norm(X - P)
    LL = np.linalg.norm(X - P)
    out = {}
    L = MeshBuf()
    cyl(L, P + np.array([-.30, 0, 0]), P + np.array([.30, 0, 0]), .052, None, G_PAINT, 20, bev=.008)
    lathe(L, P - d * .03, d, [(0, .070), (.04, .086), (.14, .088), (.22, .078), (.56, .074), (.60, .084), (.67, .084), (.675, .058)], G_PAINT, 24)
    for sg in (-1, 1):
        beam_seg(L, P + np.array([sg * .24, 0, 0]), P + d * .42 + np.array([sg * .05, 0, 0]), .026, .030, G_PAINT)
    # side brace (folding) toward the inboard structure
    beam_seg(L, P + d * .46 + np.array([0, -.03, -.03]), P + np.array([0, -.045, -.16]), .022, .028, G_PAINT)
    # retraction actuator
    cyl(L, P + np.array([.16, -.12, .02]), P + d * .30 + np.array([.10, -.05, .02]), .030, None, G_DARK, 14, bev=.004)
    cyl(L, P + d * .30 + np.array([.10, -.05, .02]), P + d * .44 + np.array([.06, -.02, 0]), .016, None, G_METAL, 12)
    n_out = np.array([0, d[2], -d[1]]); n_out /= np.linalg.norm(n_out)
    for k in (-1, 1):
        tube(L, [P + np.array([k * .06, .02, .02]), P + d * .3 + np.array([k * .095, 0, 0]), P + d * .62 + np.array([k * .095, 0, 0]), P + d * .70 + np.array([k * .07, 0, 0])], .008, G_HOSE, 6)
    out['mg_leg'] = L
    O = MeshBuf()
    cyl(O, P + d * .40, P + d * (LL - .14), .054, None, G_METAL, 22)
    lathe(O, P + d * (LL - .17), d, [(0, .060), (.02, .074), (.16, .078), (.22, .066), (.24, .040)], G_PAINT, 22)
    # axle, brake stack
    ax0 = X + np.array([0, -.02, 0]); ax1 = np.array([X[0], MG_WHEEL_Y + .12, X[2]])
    cyl(O, ax0, ax1, .036, None, G_METAL, 18, bev=.005)
    lathe(O, np.array([X[0], MG_WHEEL_Y - .135, X[2]]), [0, 1, 0], [(0, .10), (.005, .165), (.05, .165), (.055, .150), (.075, .150), (.08, .120)], G_DARK, 28)
    for k in range(6):
        a = 2 * np.pi * k / 6 + .3
        c = np.array([X[0] + np.cos(a) * .125, MG_WHEEL_Y - .150, X[2] + np.sin(a) * .125])
        cyl(O, c, c + np.array([0, .03, 0]), .022, None, G_METAL, 10, bev=.003)
    # torque links (aft)
    a = P + d * .60 + np.array([.080, 0, 0]); c = P + d * (LL - .10) + np.array([.078, 0, 0]); b = 0.5 * (a + c) + np.array([.16, 0, 0])
    beam_seg(O, a, b, .036, .013, G_PAINT, up=(0, 1, 0)); beam_seg(O, b, c, .036, .013, G_PAINT, up=(0, 1, 0))
    cyl(O, b + np.array([0, -.05, 0]), b + np.array([0, .05, 0]), .015, None, G_METAL, 10)
    out['mg_oleo'] = O
    W = wheel(MG_R, MG_W, .240)
    out['mg_wheel'] = W
    return out
