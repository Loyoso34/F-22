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

    def cloth(self, ratio, k=.010, disp=None):
        """Thinned mesh whose materials meet in clean lines: triangles are cut where two groups are equally near."""
        from skimage.measure import marching_cubes
        from scipy.ndimage import map_coordinates
        from bl import thinned
        D = self.groups[0][0]
        for d, _ in self.groups[1:]:
            D = _smin(D, d, k)
        if disp is not None:
            D = D + disp(self.P, D)
        v, f, n, _ = marching_cubes(D, 0.0, spacing=(self.h,) * 3)
        v, f = thinned(v + self.lo, f, ratio, self.h * .22)
        q = ((v - self.lo) / self.h).T
        L = np.stack([map_coordinates(d, q, order=1, mode='nearest') for d, _ in self.groups], 1)
        lab, V, F, M, cut = np.argmin(L, 1), list(v), [], [], {}

        def on(i, j):
            a, b = lab[i], lab[j]
            key = (min(i, j), max(i, j))
            if key not in cut:
                gi, gj = L[i, a] - L[i, b], L[j, a] - L[j, b]
                cut[key] = len(V); V.append(v[i] + (v[j] - v[i]) * np.clip(gi / (gi - gj), .03, .97))
            return cut[key]
        for t in f:
            t = [int(x) for x in t]; l = [lab[x] for x in t]
            if l[0] == l[1] == l[2]:
                F.append(t); M.append(l[0]); continue
            if len(set(l)) == 3:
                F.append(t); M.append(int(np.argmin(L[t].sum(0)))); continue
            o = next(x for x in range(3) if l.count(l[x]) == 1)
            i, j, m = t[o], t[(o + 1) % 3], t[(o + 2) % 3]
            p, r = on(i, j), on(i, m)
            F += [[i, p, r], [p, j, m], [p, m, r]]; M += [l[o], l[(o + 1) % 3], l[(o + 1) % 3]]
        mats = [mm for _, mm in self.groups]
        return np.array(V), np.array(F), np.array([mats[x] for x in M])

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
    """Slack cloth: long shallow waves all over; the sharp folds sit at the joints, see `creased`."""
    x, y, z = P[..., 0], P[..., 1], P[..., 2]
    w = np.sin(58 * z + 21 * x + 3.1 * np.sin(17 * y + 9 * x)) * np.sin(23 * x - 31 * y + 2.2 * np.sin(19 * z))
    return .0017 * w


def creased(P, a, b, ra, rb, ends, toward, seed, slack=.0):
    """Sleeve or trouser leg between two joints. ends: how much cloth gathers at either end (metres of fold height);
    toward: direction of the inside of the bend, where the folds are deepest."""
    a, b = np.asarray(a, float), np.asarray(b, float)
    d, t = cap(P, a, b, ra, rb)
    L = np.linalg.norm(b - a); e = (b - a) / L
    e1 = np.asarray(toward, float); e1 = e1 - e * (e1 @ e); e1 /= np.linalg.norm(e1); e2 = np.cross(e, e1)
    q = P - a; along = q @ e; th = np.arctan2(q @ e2, q @ e1)
    rng = np.random.default_rng(seed); w = np.zeros_like(d)
    for end, (amp, s0) in enumerate(((ends[0], 0.0), (ends[1], L))):
        n = int(round(amp * 1400))
        for i in range(n):
            s = s0 + (1 if end == 0 else -1) * (.008 + .021 * i + .006 * rng.random())
            h = amp * (1 - .72 * i / max(n, 1)) * (.7 + .5 * rng.random()); c = rng.normal(0, .5); half = 1.5 + 1.3 * rng.random()
            x = np.angle(np.exp(1j * (th - c)))
            w += h * np.exp(-((along - s - (.012 + .02 * rng.random()) * rng.choice((-1, 1)) * np.sin(x)) / (.0075 + .003 * rng.random())) ** 2) * (.5 + .5 * np.cos(np.clip(x / half, -1, 1) * np.pi))
    # long pulls from joint to joint
    for i in range(3):
        c = rng.uniform(-np.pi, np.pi); x = np.angle(np.exp(1j * (th - c - (along / L - .5) * rng.uniform(-1.6, 1.6))))
        w += slack * np.exp(-(x / .16) ** 2) * np.sin(np.pi * np.clip(along / L, 0, 1))
    return d - w, t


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


def body(h=.0085):
    """Everything but the hands and the head: flight suit, anti-g trousers, survival vest, boots."""
    J = joints()
    F = Field([3.12, -.50, .20], [4.62, .50, 1.20], h)
    F.P = F.P.astype(np.float32)
    P = F.P
    R = np.stack([S_RT, S_UP, S_FW], 1)
    # --- torso (flight suit) ------------------------------------------------
    t = ell(P, J['pelvis'] + S_UP * .01, [.172, .135, .125], R)
    t = _smin(t, ell(P, SRP + S_UP * .24 + S_FW * .115, [.158, .165, .112], R), .06)
    t = _smin(t, ell(P, J['chest'], [.182, .175, .122], R), .07)
    for n, s in (('r', 1), ('l', -1)):
        t = _smin(t, cap(P, J['sh_' + n], J['neck'] - S_UP * .055, .060, .046)[0], .05)
    t = _smin(t, ell(P, J['neck'] - S_UP * .105 + S_FW * .050, [.092, .060, .052], R), .05)        # breastbone up to the collar
    # sitting down, the suit bunches across the lap
    u = (P - SRP) @ S_UP; x = P[..., 1]
    for i, (c, amp) in enumerate(((.075, .007), (.105, .006), (.142, .0045), (.172, .003))):
        t = t - amp * np.exp(-((u - c - .02 * np.cos(9 * x + i)) / .0085) ** 2) * np.exp(-(x / .13) ** 4)
    F.add(t, K['suit'])
    # stand-up collar
    ring = np.maximum(cap(P, J['neck'] - S_UP * .055, J['neck'] + S_UP * .010 + S_FW * .012, .066, .063)[0], (P - (J['neck'] + S_UP * .004 + S_FW * .010)) @ S_UP)
    F.add(ring, K['suit'])
    F.add(cap(P, J['neck'] - S_UP * .05, J['neck'] + S_UP * .035 + S_FW * .01, .052, .049)[0], K['suit'])
    # --- sleeves --------------------------------------------------------------
    for n in 'rl':
        sh, el, w = J['sh_' + n], J['el_' + n], lerp(J['el_' + n], J['hand_' + n], .80)
        mid = .5 * (sh + J['hand_' + n]) - el
        a = creased(P, sh, el, .064, .051, (.0075, .0085), mid, 11 if n == 'r' else 12, .004)[0]
        a = _smin(a, creased(P, el, w, .051, .039, (.0085, .0045), mid, 13 if n == 'r' else 14, .003)[0], .030)
        # cuff with its tab
        d = (w - el) / np.linalg.norm(w - el)
        a = _smin(a, np.maximum(cap(P, w - d * .034, w + d * .004, .0415, .0405)[0], (P - (w + d * .003)) @ d), .004)
        F.add(a, K['suit'])
    # --- legs ----------------------------------------------------------------
    for n, s in (('r', 1), ('l', -1)):
        hip, kn, an = J['hip_' + n], J['knee_' + n], J['ankle_' + n]
        th = creased(P, hip, kn, .092, .066, (.0095, .006), [0, 0, 1], 21 if n == 'r' else 22, .003)[0]
        th = _smin(th, ell(P, kn + [.004, 0, .004], [.066, .064, .066]), .03)
        sh = creased(P, kn - [0, 0, .02], an + [.01, 0, .05], .062, .050, (.006, .006), [1, 0, 0], 23 if n == 'r' else 24, .002)[0]
        sh = _smin(sh, ell(P, lerp(kn, an, .35) + [.022, 0, 0], [.060, .056, .11]), .04)
        # anti-g trousers: thigh and calf bladders proud of the suit, with a piped edge and the lacing down the outside
        e = (kn - hip) / np.linalg.norm(kn - hip); up = np.array([0, 0, 1.0]) - e * e[2]; up /= np.linalg.norm(up); sd = np.cross(e, up) * -s
        g1, t1 = cap(P, lerp(hip, kn, .30), lerp(hip, kn, .80), .0905, .0765)
        al = (P - hip) @ e / np.linalg.norm(kn - hip)
        ends = np.maximum(.305 - al, al - .795) * np.linalg.norm(kn - hip)
        q = P - hip; lace = np.arctan2(q @ up, q @ sd)
        g1 = g1 - .0030 * np.exp(-(ends / .006) ** 2) + .0040 * np.exp(-((lace - .35) / .16) ** 2) * (.55 + .45 * np.sin(al * 150 + np.sign(lace - .35) * 1.2)) - .0022 * np.exp(-((np.abs(lace - .35) - .24) / .06) ** 2)
        g2, t2 = cap(P, lerp(kn, an, .22), lerp(kn, an, .72), .0655, .0585)
        th = th + .011 * np.clip(-ends / .010, 0, 1)            # pressed flat below the bladder, so the two layers never show through each other
        F.add(_smin(th, sh, .03), K['suit'])
        F.add(np.minimum(np.maximum(g1, ends), g2), K['gsuit'])
        # boots
        a, to = an, J['toe_' + n]
        b = cap(P, a + [.018, 0, .115], a + [.018, 0, .015], .052, .046)[0]
        b = _smin(b, cap(P, a + [.030, 0, -.010], lerp(a, to, .62), .040, .042)[0], .03)
        b = _smin(b, ell(P, lerp(a, to, .80), [.062, .046, .042], np.stack([(to - a) / np.linalg.norm(to - a), [0, 1, 0], np.cross((to - a) / np.linalg.norm(to - a), [0, 1, 0])], 1)), .03)
        F.add(b, K['boot'])
    # --- survival vest with pouches; webbing, zip and name tag are laid on in `straps` ----------
    v = ell(P, J['chest'] + S_FW * .012 - S_UP * .045, [.178, .167, .128], R)
    v = np.maximum(v, -(P - (J['chest'] + S_FW * .035)) @ S_FW)
    for s in (-1, 1):
        for c, hh in ((J['chest'] + S_FW * .080 + S_RT * s * .152 - S_UP * .060, [.026, .058, .024]), (SRP + S_UP * .225 + S_FW * .188 + S_RT * s * .108, [.044, .048, .026])):
            pouch = rbox(P, c, hh, R, .010)
            flap = rbox(P, c + S_UP * hh[1] * .58 + S_FW * .003, [hh[0] + .003, hh[1] * .44, hh[2] + .002], R, .007)
            v = _smin(v, np.minimum(pouch, flap), .005)
    F.add(v, K['vest'])
    return F.cloth(.28, .008, folds)


def hands(h=.0034):
    """Gloved hands around the stick and on the throttles, fine enough for single fingers and their joints."""
    J = joints(); out = []
    for n in 'rl':
        hnd = J['hand_' + n]
        w = lerp(J['el_' + n], hnd, .80)
        d = hnd - J['el_' + n]; d /= np.linalg.norm(d)
        F = Field(np.minimum(hnd - .085, w - .045), np.maximum(hnd + .095, w + .045), h)
        P = F.P
        # gauntlet under the sleeve, wrist, palm
        g = cap(P, w - d * .012, hnd - d * .045, .0375, .0300)[0]
        g = g - .0022 * np.exp(-(((P - w) @ d - .012) / .0045) ** 2)
        fingers = None
        if n == 'r':
            up = np.array([-.18, 0, .98])
            g = _smin(g, rbox(P, hnd + [.020, .019, -.002], [.022, .016, .042], np.eye(3), .014), .018)
            g = _smin(g, ell(P, hnd + [.026, .000, .026], [.017, .017, .026]), .012)                    # ball of the thumb
            for k in range(4):
                c = hnd + up * (.0345 - .0212 * k); rr = (1.0, 1.04, 1.0, .88)[k]
                a0 = c + [.012, .032, 0]; a1 = c + [-.029, .027, .001]; a2 = c + [-.037, -.009, -.001]; a3 = c + [-.013, -.030, -.002]
                if k == 0:                                          # the index finger rests on the trigger
                    a2 = c + [-.047, -.004, .004]; a3 = c + [-.052, -.024, .004]
                q = cap(P, a0, a1, .0112 * rr, .0104 * rr)[0]
                q = _smin(q, cap(P, a1, a2, .0104 * rr, .0095 * rr)[0], .004); q = _smin(q, cap(P, a2, a3, .0095 * rr, .0084 * rr)[0], .004)
                q = _smin(q, ell(P, a1, [.0118 * rr] * 3), .003)
                g = _smin(g, cap(P, a0 + [.004, -.004, 0], lerp(a0, a1, .4), .0115 * rr)[0], .012)
                fingers = q if fingers is None else _smin(fingers, q, .0022)
            th = _smin(cap(P, hnd + [.026, -.002, .036], hnd + [.004, -.025, .060], .0135, .0118)[0], cap(P, hnd + [.004, -.025, .060], hnd + [-.021, -.021, .073], .0114, .0092)[0], .005)
        else:
            g = _smin(g, rbox(P, hnd + [.030, 0, .008], [.028, .041, .013], np.eye(3), .012), .018)
            for k in range(4):
                y = (1.5 - k) * .0212; rr = (1.0, 1.04, 1.0, .88)[k]
                a0 = hnd + [.022, y * .96, .019]; a1 = hnd + [-.013, y, .030]; a2 = hnd + [-.040, y, .010]; a3 = hnd + [-.040, y, -.013]
                q = cap(P, a0, a1, .0112 * rr, .0104 * rr)[0]
                q = _smin(q, cap(P, a1, a2, .0104 * rr, .0095 * rr)[0], .004); q = _smin(q, cap(P, a2, a3, .0095 * rr, .0084 * rr)[0], .004)
                q = _smin(q, ell(P, a1, [.0118 * rr] * 3), .003)
                g = _smin(g, cap(P, a0 + [.008, 0, -.002], lerp(a0, a1, .4), .0115 * rr)[0], .012)
                fingers = q if fingers is None else _smin(fingers, q, .0022)
            th = _smin(cap(P, hnd + [.030, .036, .000], hnd + [.006, .047, -.014], .0135, .0118)[0], cap(P, hnd + [.006, .047, -.014], hnd + [-.020, .043, -.024], .0114, .0092)[0], .005)
        g = _smin(_smin(g, th, .008), fingers, .0045)
        # leather on the finger insides and the palm, cloth on the back of the hand
        F.add(g, K['glove'])
        out.append(F.cloth(.16, .001))
    return out


def kneeboard():
    """Clipboard strapped to the left thigh with the checklist of the day."""
    from parts_cockpit import KBD_AT, Surface, UVMesh
    from parts_gear import box, cyl
    J = joints(); a, b = J['hip_l'], J['knee_l']
    e = (b - a) / np.linalg.norm(b - a); n = np.array([0, 0, 1.0]) - e * e[2]; n /= np.linalg.norm(n)
    n = n * np.cos(.12) + np.array([0, 1.0, 0]) * np.sin(.12); r = np.cross(e, n); r = r if r[1] > 0 else -r; n = np.cross(r, e); n = n if n[2] > 0 else -n
    c = lerp(a, b, .57) + n * .0935
    S = Surface('kbd', c, r, e, .128, .196, KBD_AT)
    B = UVMesh()
    R = np.stack([S.r, S.u, S.n], 1)
    box(B, S.c - S.n * .004, [.068, .103, .003], K['ck_black'], R, .0015)
    q = [(-.064, -.098), (.064, -.098), (.064, .098), (-.064, .098)]
    B.quad_uv([S.p(*p, .0004) for p in q], [S.uv(*p) for p in q], K['ck_panel'])
    box(B, S.p(0, .094, .003), [.030, .010, .0022], K['ck_metal'], R, .0010)
    cyl(B, S.p(-.026, .1005, .004), S.p(.026, .1005, .004), .0032, None, K['ck_metal'], 10, bev=.0008)
    # elastic strap round the thigh
    for v in (-.062, .058):
        m = S.p(0, v, 0); ax = a + e * ((m - a) @ e); rad = lerp(.0925, .0785, float(np.clip((m - a) @ e / np.linalg.norm(b - a), 0, 1))) + .003
        th = np.linspace(.62, 2 * np.pi - .62, 26); up = np.cross(e, r); up = up if up[2] > 0 else -up
        rows = [[ax + (up * np.cos(t) + r * np.sin(t)) * (rad + dr) + e * dv for dr, dv in ((0, -.016), (.0026, -.016), (.0026, .016), (0, .016), (0, -.016))] for t in th]
        B.grid(np.array(rows), K['harness'])
    return B


def hoses():
    """Oxygen hose from the chest connector to the left console and the anti-g hose beside it."""
    B = MeshBuf()
    from scipy.interpolate import CubicSpline
    from parts_gear import box, cyl

    def ribbed(pts, r, rib, pitch, mat):
        pts = np.asarray(pts, float); d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))]; f = CubicSpline(d, pts)
        n = int(d[-1] / pitch) * 3; s = np.linspace(0, d[-1], n); q = f(s); t = f(s, 1); t /= np.linalg.norm(t, axis=1)[:, None]
        a = np.cross(t[0], [0, 0, 1.0]); a /= np.linalg.norm(a); rows = []; ang = np.linspace(0, 2 * np.pi, 11)
        for i in range(n):
            a = a - t[i] * (a @ t[i]); a /= np.linalg.norm(a); b = np.cross(t[i], a); rr = r + rib * (1 if i % 3 == 1 else 0)
            rows.append([q[i] + rr * (a * np.cos(x) + b * np.sin(x)) for x in ang])
        B.grid(np.array(rows), mat)
    c = sp(-.112, .325, .282)
    ribbed([c, c + S_UP * -.05 + S_FW * .012, sp(-.150, .20, .262), sp(-.205, .10, .20), sp(-.246, .03, .145), sp(-.262, -.05, .11)], .0125, .0022, .0075, K['hose'])
    box(B, c + S_UP * .012, [.017, .020, .013], K['ck_metal'], np.stack([S_RT, S_UP, S_FW], 1), .004)
    cyl(B, c + S_UP * .030, c + S_UP * .050, .0125, None, K['ck_black'], 14, bev=.002)
    ribbed([sp(-.150, .075, .185), sp(-.195, .070, .205), sp(-.235, .035, .185), sp(-.264, -.04, .15)], .0110, .0010, .010, K['hose'])
    return B


class Skin:
    """The clothed body as something to lay straps on."""

    def __init__(self, v, f):
        from mathutils import Vector
        from mathutils.bvhtree import BVHTree
        self.V, self.t = Vector, BVHTree.FromPolygons([Vector(p) for p in np.asarray(v, float)], np.asarray(f).tolist(), epsilon=0.0)

    def near(self, p):
        q, n, _, _ = self.t.find_nearest(self.V(p)); return np.array(q), np.array(n)

    def under(self, p, d):
        """Surface point below p, looking along -d."""
        d = np.asarray(d, float) / np.linalg.norm(d); q, n, _, _ = self.t.ray_cast(self.V(p + d * .3), self.V(-d))
        return (np.array(q), np.array(n)) if q is not None else self.near(p)

    def taut(self, pts, lift, n=24):
        """A strap pulled tight along a curve: on the surface where it bulges, straight across the hollows. Returns points and normals."""
        from scipy.interpolate import CubicSpline
        pts = np.asarray(pts, float); d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))]
        g = CubicSpline(d, pts)(np.linspace(0, d[-1], n)) if len(pts) > 2 else pts[0] + (pts[1] - pts[0]) * np.linspace(0, 1, n)[:, None]
        q, N = zip(*[self.near(p) for p in g]); q, N = np.array(q), np.array(N)
        for _ in range(12):
            N[1:-1] = (N[:-2] + N[1:-1] * 2 + N[2:]) / 4
        N /= np.linalg.norm(N, axis=1)[:, None]
        for _ in range(80):
            up = ((q[:-2] + q[2:]) / 2 - q[1:-1]); k = np.maximum((up * N[1:-1]).sum(1), 0)
            q[1:-1] += N[1:-1] * k[:, None]
        for _ in range(6):                                    # even out jumps between neighbouring folds, then lift it clear of the cloth again
            for _ in range(6): q[1:-1] = (q[:-2] + q[1:-1] * 2 + q[2:]) / 4
            for i in range(1, n - 1):
                c, m = self.near(q[i]); q[i] += m * max(0.0, -float((q[i] - c) @ m))
        N = np.array([self.near(p)[1] for p in q])
        for _ in range(16): N[1:-1] = (N[:-2] + N[1:-1] * 2 + N[2:]) / 4
        N /= np.linalg.norm(N, axis=1)[:, None]
        return q + N * lift, N


def straps(skin):
    """Parachute harness and lap belt over the torso; webbing rows, zip and name tag of the vest."""
    from parts_cockpit import TAG_AT, Surface, UVMesh
    from parts_gear import box
    B = UVMesh()
    R = np.stack([S_RT, S_UP, S_FW], 1)

    def web(pts, w, th, mat, lift=.0012, n=24):
        q, N = skin.taut(pts, lift, n); rows = []
        for i in range(n):
            t = q[min(i + 1, n - 1)] - q[max(i - 1, 0)]; t /= np.linalg.norm(t); u = N[i] - t * (N[i] @ t); u /= np.linalg.norm(u); b = np.cross(t, u) * w / 2; e = th * .35
            rows.append([q[i] - b, q[i] - b + u * (th - e), q[i] - b * .94 + u * th, q[i] + b * .94 + u * th, q[i] + b + u * (th - e), q[i] + b, q[i] - b])
        B.grid(np.array(rows), mat); B.poly(rows[0][:6], mat); B.poly(rows[-1][:6][::-1], mat)
        return q, N
    # rows of webbing across the vest, sewn down every few centimetres
    for u, w in ((.500, .155), (.440, .165), (.300, .165), (.262, .165)):
        for s in (-1, 1):
            q, N = web([sp(s * .016, u, .26), sp(s * .060, u - .002, .25), sp(s * .110, u - .004, .22), sp(s * w, u - .008, .15)], .024, .0022, K['ck_olive'], .0004, 16)
    # zip with its pull
    q, N = web([sp(0, .555, .20), sp(0, .47, .25), sp(0, .36, .26), sp(0, .25, .25), sp(0, .185, .23)], .017, .0030, K['ck_black'], .0002, 30)
    for k in range(1, 29):
        t = q[k + 1] - q[k - 1]; t /= np.linalg.norm(t)
        box(B, q[k] + N[k] * .0034, [.0030, .0022, .0009], K['ck_metal'], np.stack([S_RT, t, np.cross(S_RT, t)], 1), .0003)
    box(B, q[5] + N[5] * .0055, [.0045, .0110, .0014], K['ck_metal'], R, .0006)
    # harness: over the shoulders, down the chest, lap belt, chest strap
    for s in (-1, 1):
        q, N = web([sp(s * .082, .66, .000), sp(s * .080, .675, .070), sp(s * .092, .625, .160), sp(s * .100, .53, .240), sp(s * .096, .40, .270), sp(s * .082, .27, .262), sp(s * .062, .165, .250)], .043, .0040, K['harness'], .0042, 34)
        i = int(np.abs((q - SRP) @ S_UP - .47)[10:].argmin()) + 10; t = q[i - 1] - q[i + 1]; t /= np.linalg.norm(t); b = np.cross(t, N[i]); b /= np.linalg.norm(b); A = np.stack([b, t, np.cross(b, t)], 1)      # adjuster, lying in the strap
        A[:, 2] *= np.sign(A[:, 2] @ N[i]); c = q[i] + N[i] * .0052; box(B, c, [.0245, .0150, .0026], K['ck_metal'], A, .0014); box(B, c + A[:, 2] * .0030, [.0170, .0034, .0018], K['ck_black'], A, .0008)
        web([sp(s * .215, .02, .02), sp(s * .180, .085, .165), sp(s * .090, .125, .248), sp(0, .130, .262)], .045, .0040, K['harness'], .0050)
    q, N = web([sp(-.10, .40, .283), sp(0, .395, .292), sp(.10, .40, .283)], .040, .0038, K['harness'], .0085, 14)
    m = q[7]; box(B, m + S_FW * .0065, [.020, .025, .0045], K['ck_metal'], R, .0022); box(B, m + S_FW * .0110, [.009, .014, .0020], K['ck_black'], R, .0010)
    a, n = skin.under(sp(0, .130, .26), S_FW); box(B, a + S_FW * .013, [.028, .022, .006], K['ck_metal'], R, .003); box(B, a + S_FW * .0195, [.012, .012, .0016], K['ck_red'], R, .0008)
    # leather name tag above the left pouch
    a, n = skin.under(sp(-.047, .475, .26), S_FW); r = np.cross(S_UP, n); r = r if r[1] < 0 else -r; r /= np.linalg.norm(r); u = np.cross(n, r); u = u if u @ S_UP > 0 else -u
    T = Surface('tag', a + n * .0040, -r, u, .062, .030, TAG_AT); T = T if T.n @ n > 0 else Surface('tag', a + n * .0040, r, u, .062, .030, TAG_AT)
    box(B, T.c - T.n * .0016, [.0325, .0165, .0012], K['ck_black'], T.R, .0006)
    c = [(-.031, -.015), (.031, -.015), (.031, .015), (-.031, .015)]; B.quad_uv([T.p(*p) for p in c], [T.uv(*p) for p in c], K['ck_panel'])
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
