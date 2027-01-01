"""Landing gear of the Su-57: bays, doors, legs, wheels. Right half where it is symmetric, station frame.

Arrangement after published descriptions and the door lines of the patent drawing and the photographs: every leg folds forward;
twin nose wheels under a bay with two pairs of doors; single main wheels that come to rest beside the inlet ducts.
Struts, braces and the exact path of the main wheel are estimates."""
import numpy as np
import shape
from shape import *
from body import *
from parts_gear import box, cyl, lathe, tube, beam_seg, frame_from, keep_inside_convex, thicken, wheel, GEAR_MATS
from parts_body import clip_outside_convex, PLAN, SIDE

G_PAINT, G_METAL, G_RUBBER, G_DARK, G_HUB, G_LENS, G_HOSE = range(7)

# ------------------------------------------------------------------ outlines
NB = np.array([[4.33, -.01], [4.33, 0], [4.50, .30], [6.28, .30], [6.45, 0], [6.45, -.01]])       # nose bay, right half, plan
NB_SPLIT = 5.95
MB_SIDE = np.array([[10.20, .10], [10.20, -.19], [10.60, -.632], [11.35, -.682], [12.95, -.365], [13.0, -.16], [13.0, .10]])      # nacelle wall, side view
MB_A = np.array([[10.35, 1.88], [10.33, 2.27], [10.42, 2.425], [11.88, 2.455], [11.95, 2.20], [11.95, 1.88]])                      # strake side, plan
MB_B = np.array([[11.95, 1.84], [11.95, 2.20], [12.95, 2.25], [13.0, 1.95], [13.0, 1.84]])

# ------------------------------------------------------------------ hinge points
NG_R, NG_W = .310 / SCALE, .180 / SCALE
NG_P = np.array([6.36, 0, -.14]); NG_X = np.array([NG_S, 0, Z_GROUND + NG_R - .012])
NG_STOW = np.array([4.81, 0, -.075])                       # axle with the gear up
MG_R, MG_W = .515 / SCALE, .350 / SCALE
MG_P = np.array([12.62, 2.00, .020]); MG_X = np.array([MG_S, MG_Y, Z_GROUND + MG_R - .030])
MG_TILT = np.radians(25.7)
MG_STOW = np.array([10.93, 1.738, -.125])                  # centre of the stowed wheel
MG_NS = np.array([0, np.cos(MG_TILT), -np.sin(MG_TILT)])   # its axle
MG_F = .245                                                # strut axis inboard of the wheel's middle


def _rot(axis, ang, v):
    k = axis / np.linalg.norm(axis); c, s = np.cos(ang), np.sin(ang); v = np.asarray(v, float)
    return v * c + np.cross(k, v) * s + np.multiply.outer(v @ k, k) * (1 - c)


def fold():
    """Hinge axis and angle of the main leg (down -> up), sliding travel, and the extra turn of the wheel on its axle mount."""
    e = MG_X - [0, MG_F, 0]; s = MG_STOW - MG_NS * MG_F
    a, b = e - MG_P, s - MG_P; la, lb = np.linalg.norm(a), np.linalg.norm(b); da, db = a / la, b / lb
    ax = np.cross(da, db); ang = np.arctan2(np.linalg.norm(ax), da @ db); ax /= np.linalg.norm(ax)
    n = _rot(ax, -ang, MG_NS)                               # stowed axle seen from the leg
    y = np.array([0, 1.0, 0]); t = np.cross(y, n); tw = np.arctan2(np.linalg.norm(t), y @ n); t /= np.linalg.norm(t)
    return dict(axis=ax, angle=ang, slide=lb - la, dir=da, twist_axis=t, twist=tw)


# ------------------------------------------------------------------ folding braces
BRACE_POLE = np.array([1.0, 0, .5])                        # the middle joint breaks aft and up


def _leg(n):
    P, X = (NG_P, NG_X) if n == 'ng' else (MG_P, MG_X - [0, MG_F, 0]); d = (X - P) / np.linalg.norm(X - P); e = np.array([1.0, 0, 0]) - d * d[0]; e /= np.linalg.norm(e); o = np.cross(d, e); return P, d, e, o * np.sign(o[1])


def _elbow(A, Q, a, b):
    w = Q - A; L = min(np.linalg.norm(w), a + b - 1e-5); u = w / np.linalg.norm(w); p = BRACE_POLE - (BRACE_POLE @ u) * u; p /= np.linalg.norm(p); x = (a * a - b * b + L * L) / (2 * L); return A + u * x + p * np.sqrt(max(a * a - x * x, 0))


def brace(n):
    """Joint on the airframe, joint in the middle, joint on the leg, with the leg down."""
    P, d, e, o = _leg(n); A, Q = (P + d * .10 - e * .46, P + d * .52 - e * .06) if n == 'ng' else (P + d * .12 - e * .58 - o * .03, P + d * .66 - e * .085 - o * .03)
    h = .5 * np.linalg.norm(Q - A) + .0006; return A, _elbow(A, Q, h, h), Q


def fold_links(A, E, Q0, Q):
    """Turns of the upper and the lower link, and the place of the middle joint, when the joint on the leg has gone from Q0 to Q."""
    E1 = _elbow(A, Q, np.linalg.norm(E - A), np.linalg.norm(Q0 - E))

    def basis(u): u = u / np.linalg.norm(u); h = np.cross(BRACE_POLE, u); h /= np.linalg.norm(h); return np.stack([u, h, np.cross(u, h)])
    return basis(E1 - A).T @ basis(E - A), basis(Q - E1).T @ basis(Q0 - E), E1


def brace_links(n):
    A, E, Q = brace(n); u, l = MeshBuf(), MeshBuf(); _, _, _, o = _leg(n); pin = lambda b, c, h, r: cyl(b, c - o * h, c + o * h, r, None, G_METAL, 12, bev=.003)
    if n == 'ng':
        for sg in (-1, 1): beam_seg(u, A + o * sg * .15, E + o * sg * .095, .017, .024, G_PAINT); beam_seg(l, E + o * sg * .095, Q + o * sg * .05, .016, .022, G_PAINT)
        pin(u, A, .17, .020); pin(l, E, .115, .018); pin(l, Q, .070, .018)
    else:
        beam_seg(u, A, E, .030, .042, G_PAINT); beam_seg(l, E, Q, .024, .034, G_PAINT); pin(u, A, .10, .026); pin(l, E, .052, .024); pin(l, Q, .060, .024)
        for sg in (-1, 1): beam_seg(u, A + o * sg * .075, E + o * sg * .034, .010, .020, G_PAINT)
    return (u, A), (l, E)


# ------------------------------------------------------------------ cutting the skins
OUT = lambda q: (q[:, 1] > 1.30).all()


def cut_nacelle(nac): return clip_outside_convex(nac, MB_SIDE, SIDE, keep_test=OUT)
def cut_strake(low): return clip_outside_convex(clip_outside_convex(low, MB_A, PLAN), MB_B, PLAN)
def cut_belly(low): return clip_outside_convex(low, NB, PLAN)


def outer_wall(s, z):
    """y of the nacelle's outer flank at height z."""
    p = nacelle_low(float(s)); k = int(np.argmin(p[:, 1])); q = p[k:]; i = np.argsort(q[:, 1]); return float(np.interp(z, q[i, 1], q[i, 0]))


def doors(nac, strake, belly_fore):
    """Panels: exactly the skin that the openings remove. Each with its hinge line (right side)."""
    D = {}
    nb = keep_inside_convex(belly_fore, NB, PLAN); up = [0, 0, 1]; z = lambda s, y: float(L_fore(s, y))
    half = lambda s0, s1: keep_inside_convex(nb, [[s0, -.1], [s1, -.1], [s1, .4], [s0, .4]], PLAN)
    D['ng_door'] = (thicken(half(4.0, NB_SPLIT - .002), up, .020, M_BAY), np.array([4.52, .300, z(4.52, .3)]), np.array([5.94, .300, z(5.94, .3)]))
    D['ng_door_r'] = (thicken(half(NB_SPLIT + .002, 7.0), up, .020, M_BAY), np.array([5.96, .300, z(5.96, .3)]), np.array([6.27, .300, z(6.27, .3)]))
    pan = keep_inside_convex(nac, MB_SIDE, SIDE, keep_test=OUT); ins = lambda v: np.tile(np.array([0, -.90, .43]), (len(v), 1))
    D['mg_door_l'] = (thicken(pan, ins, .026, M_BAY), np.array([10.60, outer_wall(10.60, -.632) + .004, -.652]), np.array([12.95, outer_wall(12.95, -.40) + .012, -.445]))
    z = lambda s, y: float(L_plate(s, y)); a, b = keep_inside_convex(strake, MB_A, PLAN), keep_inside_convex(strake, MB_B, PLAN)
    D['mg_door_u'] = (thicken(a, up, .024, M_BAY), np.array([10.45, 2.424, z(10.45, 2.424)]), np.array([11.86, 2.452, z(11.86, 2.452)]))
    D['mg_door_c'] = (thicken(b, up, .024, M_BAY), np.array([11.97, 2.198, z(11.97, 2.198)]), np.array([12.94, 2.247, z(12.94, 2.247)]))
    return D


# ------------------------------------------------------------------ bays
def nose_bay():
    B = MeshBuf(); S = np.unique(np.r_[4.33, 4.50, 6.28, 6.45, np.linspace(4.33, 6.45, 24)]); w = np.interp(S, [4.33, 4.50, 6.28, 6.45], [0, .30, .30, 0])
    top = np.interp(S, [4.33, 4.50, 5.20, 5.7, 6.45], [.22, .285, .285, .16, .05]); lo = L_fore(S, w) + .004; m = lerp(lo, top, .5)
    B.grid(np.array([[(s, a, l), (s, .97 * a, k), (s, .93 * a, t), (s, 0, t + .01), (s, -.93 * a, t), (s, -.97 * a, k), (s, -a, l)] for s, a, l, k, t in zip(S, w, lo, m, top)]), M_BAY)
    for s in np.linspace(4.62, 6.15, 8):                   # frames
        a, l, t = (float(np.interp(s, S, q)) for q in (w, lo, top))
        for sg in (-1, 1): box(B, [s, sg * (.93 * a - .020), .5 * (l + .05 + t)], [.014, .016, .5 * (t - l - .05)], M_BAY)
        box(B, [s, 0, t - .016], [.014, .88 * a, .016], M_BAY)
    for y, r in ((-.16, .010), (-.12, .008), (.13, .012), (.17, .007)): tube(B, [[4.52, y, .24], [5.2, y, .25], [5.8, y * .9, .12], [6.3, y * .8, .02]], r, M_DARK, 6)
    return B


def _bay_lim(s): return np.interp(s, [10.2, 11.6, 12.4, 13.0], [1.415, 1.415, 1.62, 1.64])           # inner wall: y cos - z sin of the wheel's tilt


def squash(D):
    """Keep the inlet duct clear of the stowed wheel."""
    c, sn = np.cos(MG_TILT), np.sin(MG_TILT); s = D[..., 0]
    v = D[..., 1] * c - D[..., 2] * sn; lim = _bay_lim(s) - .030 + 1.2 * smoothstep(10.3, 9.3, s) + 1.0 * smoothstep(12.5, 13.3, s)
    k = .10; x = v - lim; over = np.where(x > k, x, np.where(x > -k, (x + k) ** 2 / (4 * k), 0)); o = D.copy(); o[..., 1] -= over * c; o[..., 2] += over * sn; return o


def main_bay():
    """Cavity beside the inlet duct, open along the nacelle flank and the strake underside."""
    B = MeshBuf(); c, sn = np.cos(MG_TILT), np.sin(MG_TILT); rows = []; S = np.unique(np.r_[np.linspace(10.20, 13.0, 27), 10.35, 11.95])
    for s in S:
        zl = float(np.interp(s, [10.20, 10.60, 11.35, 12.95, 13.0], [-.19, -.632, -.682, -.365, -.20])); yl = outer_wall(s, zl)
        yo = float(np.interp(s, [10.20, 10.33, 10.42, 11.88, 11.95, 12.95, 13.0], [2.02, 2.27, 2.425, 2.455, 2.20, 2.25, 1.97])); zo = float(L_plate(s, yo))
        q = float(_bay_lim(s)); zt = lambda y: float(U(s, y)) - .045; yi0 = (q + (zl + .05) * sn) / c; y1 = (q + .30 * sn) / c; z1 = min(.30, zt(y1))
        y1 = (q + z1 * sn) / c; ym = .5 * (y1 + yo)
        rows.append([(s, yl, zl), (s, min(yi0, yl - .02), zl + .05), (s, lerp(yi0, y1, .5), lerp(zl + .05, z1, .5)), (s, y1, z1), (s, ym, min(zt(ym), .32)), (s, yo - .02, min(zt(yo) - .02, .26)), (s, yo, .5 * (zo + .2)), (s, yo, zo)])
    R = np.array(rows); B.grid(R, M_BAY)
    for k in (0, -1):                                      # end walls
        r = R[k]; s = S[k]; seam = nacelle_low(s)[-1]; z = np.linspace(r[0, 2], seam[1], 6)[1:]; B.fan(np.vstack([r, [(s, seam[0], seam[1])], [(s, outer_wall(s, q) - .002, q) for q in z[::-1][1:]]]), M_BAY)
    for s in np.linspace(10.45, 12.85, 9):
        r = np.array([[np.interp(s, S, R[:, j, a]) for a in range(3)] for j in range(8)])
        for a, b in ((1, 3), (3, 4), (4, 5)): d = r[b] - r[a]; n = np.cross(d, [1., 0, 0]); n /= np.linalg.norm(n); n *= np.sign(n @ (np.array([0, 2.05, -.1]) - r[a][[0, 1, 2]] * [0, 1, 1])); beam_seg(B, r[a] + n * .012, r[b] + n * .012, .016, .016, M_BAY)
    for o, r in ((.03, .012), (.07, .009), (.10, .008)):
        tube(B, [[s, (float(_bay_lim(s)) + .02 + (.22 - o) * sn) / c, .22 - o] for s in (10.25, 10.9, 11.6, 12.2, 12.9)], r, M_DARK, 6)
    return B


# ------------------------------------------------------------------ nose gear
def nose_gear():
    P, X = NG_P, NG_X; d = (X - P) / np.linalg.norm(X - P); LL = np.linalg.norm(X - P); e = np.array([-d[2], 0, d[0]]); e *= np.sign(e[0])      # e: aft, square to the strut
    L = MeshBuf()
    cyl(L, P - [0, .24, 0], P + [0, .24, 0], .042, None, G_PAINT, 20, bev=.006)
    lathe(L, P - d * .05, d, [(0, .050), (.03, .072), (.14, .074), (.22, .064), (.62, .060), (.66, .070), (.80, .070), (.81, .050)], G_PAINT, 24)
    for sg in (-1, 1):
        beam_seg(L, P + [0, sg * .20, 0], P + d * .46 + [0, sg * .045, 0], .022, .028, G_PAINT)
        cyl(L, P + d * .66 + e * .085 + [0, sg * .078, 0], P + d * .66 - e * .100 + [0, sg * .078, 0], .024, None, G_DARK, 14, bev=.003)     # steering actuators
    cyl(L, P + d * .13 - e * .112, P + d * .38 - e * .100, .026, None, G_DARK, 16, bev=.004); cyl(L, P + d * .38 - e * .100, P + d * .57 - e * .080, .014, None, G_METAL, 12)
    lathe(L, P + d * .60, d, [(0, .070), (.01, .086), (.10, .086), (.11, .070)], G_DARK, 24)
    for k, (q, r, y) in enumerate(((.34, .058, -.085), (.34, .058, .085), (.50, .046, 0))):      # landing and taxi lamps
        c = P + d * q + np.array([-.115, y, 0]); f = np.array([-1.0, 0, -.05 - .03 * k]); f /= np.linalg.norm(f)
        lathe(L, c - f * .055, f, [(0, r * .40), (.018, r * .88), (.055, r * 1.05), (.072, r * 1.05), (.072, r * .93), (.064, r * .91)], G_DARK, 22, caps=False)
        lathe(L, c + f * .006, f, [(0, r * .93), (.006, r * .72), (.010, .001)], G_LENS, 22, caps=False); beam_seg(L, c - f * .05, P + d * q + [0, y * .3, 0], .014, .014, G_PAINT)
    for y, r in ((.030, .007), (-.030, .006), (0, .006)): tube(L, [P + [.04, .12 * np.sign(y + .001), .02], P + d * .25 + e * .080 + [0, y, 0], P + d * .55 + e * .080 + [0, y, 0], P + d * .78 + e * .078 + [0, y, 0]], r, G_HOSE, 6)
    O = MeshBuf(); hw = .155                               # twin wheels on a common axle
    cyl(O, P + d * .50, P + d * (LL - .07), .046, None, G_METAL, 22)
    lathe(O, P + d * (LL - .16), d, [(0, .050), (.02, .064), (.11, .070), (.20, .066), (.225, .040)], G_PAINT, 22)
    cyl(O, X - [0, hw + .10, 0], X + [0, hw + .10, 0], .034, None, G_METAL, 18, bev=.005); cyl(O, X - [0, .055, 0], X + [0, .055, 0], .060, None, G_PAINT, 20, bev=.006)
    a, c = P + d * .79 + e * .075, P + d * (LL - .10) + e * .070; b = .5 * (a + c) + e * .13
    for sg in (-1, 1):
        beam_seg(O, a + [0, sg * .030, 0], b + [0, sg * .012, 0], .008, .014, G_PAINT, up=(0, 1, 0)); beam_seg(O, b + [0, sg * .012, 0], c + [0, sg * .030, 0], .008, .014, G_PAINT, up=(0, 1, 0))
    for q in (a, b, c): cyl(O, q - [0, .045, 0], q + [0, .045, 0], .011, None, G_METAL, 10, bev=.002)
    tube(O, [P + d * .80 + e * .080, P + d * 1.1 + e * .12 + [0, .03, 0], P + d * (LL - .15) + e * .075 + [0, .03, 0], X + [.05, .05, .03]], .006, G_HOSE, 6)
    W = MeshBuf(); w = wheel(NG_R, NG_W, .135)
    for sg in (-1, 1):
        v, f, m = w.arrays(); q = MeshBuf(); q.v = [v + [0, sg * (hw + .012), 0]]; q.n = len(v); q.f = f; q.m = m; W.merge(q)
    return dict(ng_leg=L, ng_oleo=O, ng_wheel=W)


# ------------------------------------------------------------------ main gear
def main_gear():
    F = fold(); P = MG_P; E = MG_X - [0, MG_F, 0]; d = F['dir']; LL = np.linalg.norm(E - P); X = MG_X
    e = np.array([1.0, 0, 0]) - d * d[0]; e /= np.linalg.norm(e); o = np.cross(d, e); o *= np.sign(o[1])      # e: aft, o: outboard, both square to the strut
    L = MeshBuf()
    cyl(L, P - o * .20, P + o * .17, .066, None, G_PAINT, 24, bev=.010)
    lathe(L, P - d * .07, d, [(0, .070), (.04, .100), (.18, .104), (.30, .090), (.78, .084), (.82, .096), (.94, .096), (.955, .064)], G_PAINT, 28)
    for sg in (-1, 1): beam_seg(L, P + o * sg * .15, P + d * .52 + o * sg * .055, .028, .034, G_PAINT)
    cyl(L, P + e * .06 - o * .12, P + d * .40 + e * .12 - o * .10, .040, None, G_DARK, 18, bev=.005); cyl(L, P + d * .40 + e * .12 - o * .10, P + d * .64 + e * .085 - o * .05, .021, None, G_METAL, 14)
    for k, r in ((-.05, .009), (.0, .008), (.05, .009)): tube(L, [P + e * .09 + o * k, P + d * .35 + e * .105 + o * k, P + d * .78 + e * .105 + o * k, P + d * .93 + e * .09 + o * k], r, G_HOSE, 6)
    O = MeshBuf()
    cyl(O, P + d * .60, P + d * (LL - .16), .064, None, G_METAL, 26)
    lathe(O, P + d * (LL - .30), d, [(0, .070), (.03, .086), (.16, .090), (.32, .088), (.36, .060)], G_PAINT, 26)
    cyl(O, E - [0, .07, 0], X + [0, .10, 0], .050, None, G_METAL, 20, bev=.006); cyl(O, E - [0, .085, 0], E + [0, .05, 0], .092, None, G_PAINT, 24, bev=.010)
    lathe(O, X - [0, .172, 0], [0, 1, 0], [(0, .11), (.006, .205), (.070, .205), (.078, .185), (.11, .185), (.12, .15)], G_DARK, 32)
    for k in range(8):
        t = 2 * np.pi * k / 8 + .2; c = X + np.array([np.cos(t) * .155, -.186, np.sin(t) * .155]); cyl(O, c, c + [0, .030, 0], .025, None, G_METAL, 10, bev=.003)
    a, c = P + d * .90 + e * .100, P + d * (LL - .12) + e * .092; b = .5 * (a + c) + e * .17
    beam_seg(O, a, b, .040, .016, G_PAINT, up=o); beam_seg(O, b, c, .040, .016, G_PAINT, up=o); cyl(O, b - o * .055, b + o * .055, .017, None, G_METAL, 12, bev=.003)
    for q in (a, c): cyl(O, q - o * .050, q + o * .050, .017, None, G_METAL, 12, bev=.003)
    tube(O, [P + d * .94 + e * .09, P + d * 1.15 + e * .17 + o * .05, P + d * (LL - .18) + e * .11 + o * .04, X + [.12, -.17, .08]], .008, G_HOSE, 6)
    return dict(mg_leg=L, mg_oleo=O, mg_wheel=wheel(MG_R, MG_W, .262))


if __name__ == '__main__':
    F = fold(); print({k: (np.round(v, 4).tolist() if np.ndim(v) else round(float(np.degrees(v)) if k in ('angle', 'twist') else float(v), 3)) for k, v in F.items()})
    print('nose', NG_X, 'len', np.linalg.norm(NG_X - NG_P), np.linalg.norm(NG_STOW - NG_P))
