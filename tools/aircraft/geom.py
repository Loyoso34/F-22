"""Geometry helpers for the PROJECT RAPTOR airframe pipeline.

Working frame ("station frame"), metres, true 1:1 scale:
    s  - station, positive aft, 0 at the radome tip
    y  - lateral, positive to the aircraft's right (starboard)
    z  - vertical, positive up, 0 at the radome tip waterline
Blender frame used for meshes: x = y, y = -(s - S_REF), z = z - Z_REF.
"""
import numpy as np
from scipy.interpolate import PchipInterpolator, CubicSpline

# Reference point = model origin. Chosen at the nominal centre of gravity.
S_REF = 10.55
Z_REF = 0.10


def to_blender(p):
    p = np.asarray(p, dtype=float)
    out = np.empty_like(p)
    out[..., 0] = p[..., 1]
    out[..., 1] = -(p[..., 0] - S_REF)
    out[..., 2] = p[..., 2] - Z_REF
    return out


def pch(xs, ys):
    f = PchipInterpolator(np.asarray(xs, float), np.asarray(ys, float), extrapolate=True)
    return lambda x: f(np.clip(x, xs[0], xs[-1]))


def spl(xs, ys, bc='natural'):
    """C2 spline: used for longitudinal control curves so highlights stay fair."""
    f = CubicSpline(np.asarray(xs, float), np.asarray(ys, float), bc_type=bc)
    return lambda x: f(np.clip(x, xs[0], xs[-1]))


def smoothstep(a, b, x):
    t = np.clip((np.asarray(x, float) - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def smootherstep(a, b, x):
    t = np.clip((np.asarray(x, float) - a) / (b - a), 0.0, 1.0)
    return t * t * t * (t * (t * 6 - 15) + 10)


def lerp(a, b, t):
    return a + (b - a) * t


def smin(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return lerp(b, a, h) - k * h * (1 - h)


def smax(a, b, k):
    return -smin(-a, -b, k)


def bspline_clamped(ctrl, n, u=None):
    """Clamped uniform cubic B-spline through a control polygon.
    ctrl: (m, d). Returns (n, d) samples, uniform in parameter unless u given."""
    ctrl = np.asarray(ctrl, float)
    m = len(ctrl)
    deg = min(3, m - 1)
    knots = np.concatenate([np.zeros(deg), np.linspace(0, 1, m - deg + 1), np.ones(deg)])
    if u is None:
        u = np.linspace(0, 1, n)
    from scipy.interpolate import BSpline
    return BSpline(knots, ctrl, deg)(np.clip(u, 0, 1 - 1e-12))


def resample(poly, n, closed=False):
    """Arc-length resample a polyline to n points."""
    p = np.asarray(poly, float)
    if closed:
        p = np.vstack([p, p[:1]])
    d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))]
    if d[-1] < 1e-12:
        return np.repeat(p[:1], n, 0)
    t = np.linspace(0, d[-1], n + (1 if closed else 0))
    out = np.stack([np.interp(t, d, p[:, k]) for k in range(p.shape[1])], 1)
    return out[:-1] if closed else out


def naca64a(x):
    """Normalised (t/c = 1) thickness half-ordinate of a NACA 64A-series-like section.
    Public ordinates of the 64A010 scaled; interpolated smoothly. x in [0,1]."""
    xs = np.array([0, .005, .0075, .0125, .025, .05, .075, .10, .15, .20, .25, .30, .35, .40,
                   .45, .50, .55, .60, .65, .70, .75, .80, .85, .90, .95, 1.0])
    ys = np.array([0, .804, .969, 1.225, 1.688, 2.327, 2.805, 3.199, 3.813, 4.272, 4.606, 4.837,
                   4.968, 4.995, 4.894, 4.684, 4.388, 4.021, 3.597, 3.127, 2.623, 2.103, 1.582,
                   1.062, .541, .021]) / 10.0
    # interpolate in sqrt(x) for a well behaved leading edge
    f = PchipInterpolator(np.sqrt(xs), ys)
    return f(np.sqrt(np.clip(x, 0, 1)))


def cosspace(n, a=0.0, b=1.0, both=True):
    t = np.linspace(0, 1, n)
    if both:
        c = 0.5 * (1 - np.cos(np.pi * t))
    else:
        c = 1 - np.cos(0.5 * np.pi * t)
    return a + (b - a) * c


class MeshBuf:
    """Accumulates vertices/quads/tris with per-face material + tag, station frame."""

    def __init__(self):
        self.v = []
        self.f = []
        self.m = []
        self.n = 0

    def add_verts(self, pts):
        pts = np.asarray(pts, float).reshape(-1, 3)
        base = self.n
        self.v.append(pts)
        self.n += len(pts)
        return base

    def grid(self, P, mat=0, flip=False, wrap_u=False, wrap_v=False, mask=None):
        """P: (nu, nv, 3) grid of points -> quads."""
        P = np.asarray(P, float)
        nu, nv = P.shape[:2]
        b = self.add_verts(P)
        for i in range(nu if wrap_u else nu - 1):
            i2 = (i + 1) % nu
            for j in range(nv if wrap_v else nv - 1):
                if mask is not None and not mask[i, j]:
                    continue
                j2 = (j + 1) % nv
                q = (b + i * nv + j, b + i2 * nv + j, b + i2 * nv + j2, b + i * nv + j2)
                self.f.append(q[::-1] if flip else q)
                self.m.append(mat)
        return b

    def fan(self, ring, mat=0, flip=False, center=None):
        ring = np.asarray(ring, float)
        c = ring.mean(0) if center is None else np.asarray(center, float)
        b = self.add_verts(np.vstack([ring, c]))
        n = len(ring)
        for i in range(n):
            q = (b + i, b + (i + 1) % n, b + n)
            self.f.append(q[::-1] if flip else q)
            self.m.append(mat)

    def poly(self, pts, mat=0, flip=False):
        b = self.add_verts(pts)
        q = tuple(range(b, b + len(pts)))
        self.f.append(q[::-1] if flip else q)
        self.m.append(mat)

    def merge(self, other, mat_offset=0):
        b = self.n
        for a in other.v:
            self.v.append(a)
        self.n += other.n
        self.f += [tuple(i + b for i in q) for q in other.f]
        self.m += [m + mat_offset for m in other.m]

    def arrays(self):
        return (np.concatenate(self.v) if self.v else np.zeros((0, 3))), self.f, self.m

    def mirrored(self):
        o = MeshBuf()
        v, f, m = self.arrays()
        v = v.copy()
        v[:, 1] *= -1
        o.v = [v]
        o.n = len(v)
        o.f = [tuple(reversed(q)) for q in f]
        o.m = list(m)
        return o
