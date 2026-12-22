"""Pilot figure sculpted as a signed distance field and polygonised.

Proportions: about a 50th percentile male aviator (stature 1.78 m, sitting eye height 0.80 m) placed at the
design eye point. Clothing: flight suit, anti-g trousers, survival vest, gloves, boots, HGU-55/P style helmet
with MBU-20/P style mask."""
import numpy as np
from geom import *
from parts_cockpit import K, EYE, SRP, S_UP, S_FW, S_RT, STICK_P, THR_P, sp
from parts_gear import tube


def cap(P, a, b, ra, rb=None):
    a, b = np.asarray(a, float), np.asarray(b, float)
    rb = ra if rb is None else rb
    ab = b - a
    t = np.clip(((P - a) @ ab) / (ab @ ab), 0, 1)
    d = np.linalg.norm(P - (a + t[..., None] * ab), axis=-1)
    return d - (ra + (rb - ra) * t), t


def ell(P, c, r, R=None):
    q = P - np.asarray(c, float)
    if R is not None:
        q = q @ R
    r = np.asarray(r, float)
    k0 = np.linalg.norm(q / r, axis=-1)
    k1 = np.linalg.norm(q / (r * r), axis=-1)
    return k0 * (k0 - 1) / np.maximum(k1, 1e-9)


def rbox(P, c, h, R, r):
    q = np.abs((P - np.asarray(c, float)) @ R) - (np.asarray(h, float) - r)
    return np.linalg.norm(np.maximum(q, 0), axis=-1) + np.minimum(q.max(-1), 0) - r


def _smin(a, b, k):
    h = np.clip(.5 + .5 * (b - a) / k, 0, 1)
    return b + (a - b) * h - k * h * (1 - h)


class Field:
    """Union of labelled smooth groups on a regular grid."""

    def __init__(self, lo, hi, h):
        lo, hi = np.asarray(lo, float), np.asarray(hi, float)
        n = np.ceil((hi - lo) / h).astype(int) + 1
        ax = [lo[i] + h * np.arange(n[i]) for i in range(3)]
        self.P = np.stack(np.meshgrid(*ax, indexing='ij'), -1)
        self.lo, self.h = lo, h
        self.groups = []

    def add(self, d, mat):
        self.groups.append((d, mat))

    def mesh(self, k=.012, disp=None):
        from skimage.measure import marching_cubes
        D = self.groups[0][0]
        for d, _ in self.groups[1:]:
            D = _smin(D, d, k)
        if disp is not None:
            D = D + disp(self.P, D)
        v, f, n, _ = marching_cubes(D, 0.0, spacing=(self.h,) * 3)
        v = v + self.lo
        # label by nearest group at the face centre
        c = v[f].mean(1)
        idx = np.clip(np.round((c - self.lo) / self.h).astype(int), 0, np.array(D.shape) - 1)
        L = np.stack([d[idx[:, 0], idx[:, 1], idx[:, 2]] for d, _ in self.groups], 1)
        m = np.array([mm for _, mm in self.groups])[np.argmin(L, 1)]
        return v, f, m


def folds(P, D):
    """Cloth wrinkles: ridged sinusoids stretched around the limbs."""
    x, y, z = P[..., 0], P[..., 1], P[..., 2]
    w = np.sin(58 * z + 21 * x + 3.1 * np.sin(17 * y + 9 * x)) * np.sin(23 * x - 31 * y + 2.2 * np.sin(19 * z))
    w2 = np.sin(95 * x + 40 * z + 4 * np.sin(26 * y)) * .5
    return .0024 * w + .0010 * w2


def joints():
    J = {}
    J['pelvis'] = SRP + S_UP * .085 + S_FW * .115
    J['chest'] = SRP + S_UP * .43 + S_FW * .125
    J['neck'] = SRP + S_UP * .640 + S_FW * .120
    J['head'] = EYE + np.array([.085, 0, .012])
    for s, n in ((1, 'r'), (-1, 'l')):
        J['sh_' + n] = SRP + S_UP * .545 + S_FW * .105 + S_RT * s * .182
        J['hip_' + n] = SRP + S_UP * .070 + S_FW * .105 + S_RT * s * .092
        J['knee_' + n] = np.array([3.660, s * .185, .605])
        J['ankle_' + n] = np.array([3.352, s * .178, .275])
        J['toe_' + n] = np.array([3.205, s * .176, .350])
    J['hand_r'] = STICK_P + np.array([.006, .000, .095])
    J['el_r'] = np.array([4.185, .365, .790])
    J['hand_l'] = THR_P + np.array([.022, .000, .172])
    J['el_l'] = np.array([4.200, -.372, .795])
    return J


def body(h=.0105):
    J = joints()
    F = Field([3.12, -.50, .20], [4.62, .50, 1.20], h)
    P = F.P
    R = np.stack([S_RT, S_UP, S_FW], 1)
    # --- torso (flight suit) ------------------------------------------------
    t = ell(P, J['pelvis'] + S_UP * .01, [.172, .135, .125], R)
    t = _smin(t, ell(P, SRP + S_UP * .24 + S_FW * .115, [.158, .165, .112], R), .06)
    t = _smin(t, ell(P, J['chest'], [.182, .175, .122], R), .07)
    for n, s in (('r', 1), ('l', -1)):
        t = _smin(t, cap(P, J['sh_' + n], J['neck'] - S_UP * .055, .060, .046)[0], .05)
    F.add(t, K['suit'])
    F.add(cap(P, J['neck'] - S_UP * .05, J['neck'] + S_UP * .035 + S_FW * .01, .056, .050)[0], K['suit'])
    # --- arms ----------------------------------------------------------------
    for n in 'rl':
        a = cap(P, J['sh_' + n], J['el_' + n], .062, .050)[0]
        w = lerp(J['el_' + n], J['hand_' + n], .80)
        a = _smin(a, cap(P, J['el_' + n], w, .050, .037)[0], .035)
        F.add(a, K['suit'])
        # glove: wrist, palm, fingers wrapped round the grip
        hnd = J['hand_' + n]
        d = hnd - J['el_' + n]; d /= np.linalg.norm(d)
        g = cap(P, w - d * .005, hnd - d * .035, .036, .034)[0]
        s = 1 if n == 'r' else -1
        if n == 'r':
            up = np.array([-.18, 0, .98])
            for k in range(4):
                c = hnd + up * (.034 - .021 * k)
                a0 = c + [.012, .030, 0]; a1 = c + [-.028, .026, .0]; a2 = c + [-.034, -.010, 0]; a3 = c + [-.012, -.030, 0]
                q = cap(P, a0, a1, .0125)[0]
                q = _smin(q, cap(P, a1, a2, .0118)[0], .006); q = _smin(q, cap(P, a2, a3, .0110)[0], .006)
                g = _smin(g, q, .010)
            g = _smin(g, rbox(P, hnd + [.018, .018, .0], [.024, .020, .044], np.eye(3), .016), .014)
            g = _smin(g, _smin(cap(P, hnd + [.022, -.004, .040], hnd + [.000, -.024, .062], .014, .012)[0], cap(P, hnd + [.000, -.024, .062], hnd + [-.022, -.020, .074], .012, .010)[0], .008), .012)
        else:
            for k in range(4):
                y = (-1.5 + k) * .021
                a0 = hnd + [.030, y, .012]; a1 = hnd + [-.006, y, .028]; a2 = hnd + [-.036, y, .008]; a3 = hnd + [-.036, y, -.020]
                q = cap(P, a0, a1, .0125)[0]
                q = _smin(q, cap(P, a1, a2, .0118)[0], .006); q = _smin(q, cap(P, a2, a3, .0110)[0], .006)
                g = _smin(g, q, .010)
            g = _smin(g, rbox(P, hnd + [.032, 0, .006], [.028, .040, .016], np.eye(3), .014), .014)
            g = _smin(g, cap(P, hnd + [.028, .034, .000], hnd + [-.014, .044, -.018], .013, .011)[0], .010)
        F.add(g, K['glove'])
    # --- legs ----------------------------------------------------------------
    for n, s in (('r', 1), ('l', -1)):
        th = cap(P, J['hip_' + n], J['knee_' + n], .092, .066)[0]
        th = _smin(th, ell(P, J['knee_' + n] + [.004, 0, .004], [.066, .064, .066]), .03)
        sh = cap(P, J['knee_' + n] - [0, 0, .02], J['ankle_' + n] + [.01, 0, .05], .062, .050)[0]
        sh = _smin(sh, ell(P, lerp(J['knee_' + n], J['ankle_' + n], .35) + [.022, 0, 0], [.060, .056, .11]), .04)
        F.add(_smin(th, sh, .03), K['suit'])
        # anti-g trousers: thigh and calf panels, slightly proud of the suit
        g1, t1 = cap(P, lerp(J['hip_' + n], J['knee_' + n], .30), lerp(J['hip_' + n], J['knee_' + n], .80), .088, .074)
        g2, t2 = cap(P, lerp(J['knee_' + n], J['ankle_' + n], .22), lerp(J['knee_' + n], J['ankle_' + n], .72), .064, .057)
        F.add(np.minimum(np.maximum(g1, .5 * (np.abs(t1 - .5) - .5)), g2 + .0), K['gsuit'])
        # boots
        a, to = J['ankle_' + n], J['toe_' + n]
        b = cap(P, a + [.018, 0, .115], a + [.018, 0, .015], .052, .046)[0]
        b = _smin(b, cap(P, a + [.030, 0, -.010], lerp(a, to, .62), .040, .042)[0], .03)
        b = _smin(b, ell(P, lerp(a, to, .80), [.062, .046, .042], np.stack([(to - a) / np.linalg.norm(to - a), [0, 1, 0], np.cross((to - a) / np.linalg.norm(to - a), [0, 1, 0])], 1)), .03)
        F.add(b, K['boot'])
    # --- survival vest and harness bulk ---------------------------------------
    v = ell(P, J['chest'] + S_FW * .012 - S_UP * .045, [.176, .165, .126], R)
    v = np.maximum(v, -(P - (J['chest'] + S_FW * .035)) @ S_FW)
    for s in (-1, 1):
        v = _smin(v, rbox(P, J['chest'] + S_FW * .125 + S_RT * s * .095 - S_UP * .075, [.050, .060, .026], R, .014), .012)
        v = _smin(v, rbox(P, J['chest'] + S_FW * .112 + S_RT * s * .098 + S_UP * .055, [.042, .042, .024], R, .014), .012)
        v = _smin(v, rbox(P, SRP + S_UP * .22 + S_FW * .185 + S_RT * s * .10, [.050, .050, .030], R, .014), .014)
    F.add(v, K['vest'])
    return F.mesh(.010, folds)


def straps():
    """Parachute harness webbing and lap belt laid over the torso."""
    B = MeshBuf()
    J = joints()

    def web(pts, w, up, n=18):
        pts = np.asarray(pts, float)
        d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))]
        from scipy.interpolate import CubicSpline
        q = CubicSpline(d, pts)(np.linspace(0, d[-1], n))
        rows = []
        for i in range(n):
            t = q[min(i + 1, n - 1)] - q[max(i - 1, 0)]; t /= np.linalg.norm(t)
            u = np.asarray(up(q[i]), float); u -= t * (u @ t); u /= np.linalg.norm(u)
            b = np.cross(t, u)
            rows.append([q[i] - b * w / 2, q[i] - b * w / 2 + u * .004, q[i] + b * w / 2 + u * .004, q[i] + b * w / 2])
        B.grid(np.array(rows), K['harness'])
    c = J['chest']
    for s in (-1, 1):
        web([sp(s * .075, .66, .035), sp(s * .095, .615, .150), sp(s * .108, .53, .232), sp(s * .100, .40, .278), sp(s * .080, .27, .262), sp(s * .055, .17, .250)], .044,
            lambda p: S_FW + S_UP * .3)
        web([sp(s * .215, .02, .02), sp(s * .175, .085, .165), sp(s * .085, .120, .248), sp(0, .125, .262)], .046, lambda p: S_FW + S_UP * .5)
    web([sp(-.10, .40, .283), sp(0, .395, .292), sp(.10, .40, .283)], .040, lambda p: S_FW, 8)
    from parts_gear import box
    box(B, sp(0, .125, .272), [.026, .020, .006], K['ck_metal'], np.stack([S_RT, S_UP, S_FW], 1), .003)
    box(B, sp(0, .395, .300), [.018, .024, .006], K['ck_metal'], np.stack([S_RT, S_UP, S_FW], 1), .003)
    return B


def head(h=.0052):
    J = joints()
    c = J['head'] + np.array([.012, 0, .018])
    F = Field(c - [.20, .16, .24], c + [.18, .16, .19], h)
    P = F.P
    # helmet shell
    s = ell(P, c, [.142, .121, .140])
    s = _smin(s, ell(P, c + [.030, 0, .012], [.128, .122, .136]), .03)
    for sg in (-1, 1):
        s = _smin(s, ell(P, c + [.004, sg * .098, -.052], [.058, .030, .060]), .03)       # ear cups
    s = np.maximum(s, -(P[..., 2] - (c[2] - .118)))
    # face opening
    face = ell(P, c + [-.150, 0, -.085], [.098, .088, .092])
    s = _smin_sub(s, face, .012)
    F.add(s, K['helmet'])
    # neck / balaclava, face behind the mask
    F.add(cap(P, c + [.018, 0, -.10], c + [.040, 0, -.215], .050, .047)[0], K['suit'])
    F.add(ell(P, c + [-.052, 0, -.060], [.070, .062, .085]), K['gsuit'])
    parts = [F.mesh(.004)]
    # visor: spherical shell riding just outside the brow, trimmed to a clean outline
    V = Field(c - [.20, .16, .10], c + [.05, .16, .10], h * .8)
    P = V.P
    out = ell(P, c + [-.004, 0, -.002], [.1505, .1275, .1420])
    inn = ell(P, c + [-.004, 0, -.002], [.1440, .1210, .1360])
    v = np.maximum(out, -inn)
    q = P - c
    ang = np.arctan2(np.abs(q[..., 1]), -q[..., 0])
    lo = -.050 + .030 * np.exp(-(ang / .30) ** 2)          # nose cut-out
    trim = np.maximum(np.maximum(q[..., 2] - .052 + .010 * ang ** 2, lo - q[..., 2]), (ang - 1.42) * .13)
    V.add(np.maximum(v, trim), K['visor'])
    parts.append(V.mesh(.004))
    # oxygen mask with exhalation valve and hose stub
    M = Field(c - [.22, .09, .18], c + [.0, .09, .02], h * .8)
    P = M.P
    m = ell(P, c + [-.116, 0, -.090], [.050, .044, .050])
    m = _smin(m, cap(P, c + [-.128, 0, -.096], c + [-.166, 0, -.108], .034, .023)[0], .018)
    m = _smin(m, ell(P, c + [-.108, 0, -.058], [.040, .028, .030]), .02)
    M.add(m, K['mask'])
    parts.append(M.mesh(.004))
    vs, fs, ms, o = [], [], [], 0
    for v, f, mm in parts:
        vs.append(v); fs.append(f + o); ms.append(mm); o += len(v)
    B = MeshBuf()
    x = c + [-.164, 0, -.110]
    tube(B, [x, x + [-.016, -.004, -.050], x + [.010, -.030, -.130], x + [.050, -.085, -.200], x + [.085, -.120, -.240]], .0145, K['hose'], 12, 30)
    for sg in (-1, 1):
        tube(B, [c + [-.108, sg * .040, -.080], c + [-.075, sg * .085, -.068], c + [-.020, sg * .118, -.048]], .0055, K['harness'], 6, 10)
        # visor pivot covers and chin strap
        tube(B, [c + [-.012, sg * .119, .000], c + [-.012, sg * .133, .000]], .017, K['helmet'], 14, 0)
    return np.concatenate(vs), np.concatenate(fs), np.concatenate(ms), B, c + np.array([.045, 0, -.165])


def _smin_sub(a, b, k):
    """smooth subtraction a - b"""
    h = np.clip(.5 - .5 * (a + b) / k, 0, 1)
    return a + (-b - a) * h + k * h * (1 - h)
