"""Exterior sheets of the Su-57: panel lines, seam bands, soiling, recesses and the markings.

One half of the airframe is developed in metres and shared by both sides; markings are cut into the skin as
faces of their own, so numbers and lettering read correctly on either side. The underside follows the lines
measured in the large photograph from below. Of the upper side the photographs show only the main joints; its
access panels continue the same construction and are an approximation.

Sheets: `lines` (one channel, 4096): distance to the nearest line, and the signed distance of the markings in the
strip at the bottom; `mask` (RGBA, 2048): R signed distance of the pale dielectric panels, G kind of seam, B soiling,
A recesses."""
import numpy as np
from PIL import Image, ImageDraw, ImageFont
import shape
from shape import *
import body as BD
import stencil_font
from body import CH, MeshBuf

SIZE, DENS, SPREAD = 4096, 200.0, .024
UP, LO, NAC, WU, WL, FO, FI, SU, SL, ENG, PYL, FL = (CH[k] for k in ('up', 'lo', 'nac', 'wu', 'wl', 'fo', 'fi', 'su', 'sl', 'eng', 'pyl', 'fl'))
# chart: (left, top, a at the left, b at the top, width, height in metres)
CHART = {
    UP: (8, 8, -.02, -.03, 20.14, 3.96), LO: (8, 808, 5.95, -.03, 14.15, 3.23), NAC: (2848, 808, 8.20, -1.34, 6.20, 2.76),
    WU: (8, 1464, 9.90, 2.84, 6.36, 4.22), WL: (1288, 1464, 9.90, 2.84, 6.36, 4.22), SU: (2568, 1464, 15.28, 2.03, 3.72, 3.02), SL: (3322, 1464, 15.28, 2.03, 3.72, 3.02),
    FO: (2568, 2078, 14.44, -.06, 3.06, 2.11), FI: (3190, 2078, 14.44, -.06, 3.06, 2.11), FL: (8, 2318, -.02, -.03, 9.78, 1.64), PYL: (8, 2656, 13.68, -.82, 5.30, 1.64),
    ENG: (1974, 2318, 14.30, -2.24, 3.12, 4.48),
}
ENG_R = .66
BLANK = (3960, 2300)          # a texel without lines
DEC_Y = 3232
NOWHERE = (3, SIZE - 3)

_cache = {}


def _arc(kind, s):
    k = (kind, round(float(s), 3))
    if k not in _cache:
        s = k[1]
        if kind == 'U': y = np.linspace(0, max(float(edge_y(min(s, 16.9))), 3.2), 420); c = np.stack([y, U(np.full(420, s), y)], 1)
        elif kind == 'F': y = np.linspace(0, float(edge_y(s)) if s < 6 else float(fus_y(s)), 260); c = np.stack([y, L_fore(np.full(260, s), y)], 1)
        else: c = nacelle_low(float(np.clip(s, 9.70, BD.METAL_S)))
        d = np.r_[0, np.cumsum(np.hypot(*np.diff(c, axis=0).T))]
        if kind == 'N': d = d - d[18]                      # the keel; taking the lowest point instead makes the origin jump along the flat belly
        _cache[k] = (c, d)
    return _cache[k]


def arc_up(s, y):
    c, d = _arc('U', s) if s < 17.3 else (None, None)
    if c is None: return abs(y)
    return float(np.interp(abs(y), c[:, 0], d))


def arc_fl(s, y): c, d = _arc('F', s); return float(np.interp(abs(y), c[:, 0], d))


def arc_nac(s, y, z):
    c, d = _arc('N', s); q = np.array([abs(y), z]); a, e = c[:-1], c[1:] - c[:-1]
    t = np.clip(((q - a) * e).sum(1) / np.maximum((e * e).sum(1), 1e-12), 0, 1); i = int(np.argmin(((a + e * t[:, None] - q) ** 2).sum(1))); return float(d[i] + t[i] * (d[i + 1] - d[i]))


def ab(chart, p):
    """Chart coordinates in metres of a station-frame point."""
    s, y, z = (float(q) for q in p); y = abs(y)
    if chart == UP: return s, arc_up(s, y)
    if chart == FL: return s, arc_fl(s, y)
    if chart == NAC: return s, arc_nac(s, y, z)
    if chart in (FO, FI): return s, float((np.array([0, y - FIN_Y, z - FIN_Z])) @ FIN_E)
    if chart == ENG: return s, float(np.arctan2(y - float(shape._ncy(s)), -(z - float(shape._ncz(s)))) * ENG_R)
    if chart == PYL:
        zt = float(BD._pt(s)); a, b = float(BD._ta(s)), float(BD._tb(s)); m = .5 * (a + b); h = .5 * (b - a); d = max(zt - z, 0)
        return s, (y - m if d < .012 else (h + d * 1.04) * (1 if y > m else -1))
    return s, y


def px(chart, a, b):
    x0, y0, a0, b0, _, _ = CHART[chart]; return x0 + (np.asarray(a, float) - a0) * DENS, y0 + (np.asarray(b, float) - b0) * DENS


# ------------------------------------------------------------------ the lines
SEAM, GAP, ROW = 0, 1, 2          # plain joint, joint of something that opens, row of fasteners
close = lambda P: list(P) + [P[0]]


def rrect(s0, s1, y0, y1, r=.05):
    """Access panel with cut corners."""
    return close([(s0 + r, y0), (s1 - r, y0), (s1, y0 + r), (s1, y1 - r), (s1 - r, y1), (s0 + r, y1), (s0, y1 - r), (s0, y0 + r)])


def hexa(s0, s1, y0, y1, c=.10): m = .5 * (y0 + y1); return close([(s0, m), (s0 + c, y0), (s1 - c, y0), (s1, m), (s1 - c, y1), (s0 + c, y1)])


oval = lambda s0, s1, y0, y1, r=.10: close([(s0 + r * (1 - np.cos(a)), y0 + r * (1 - np.sin(a))) for a in np.linspace(0, np.pi / 2, 5)] + [(s1 - r * (1 - np.cos(a)), y0 + r * (1 - np.sin(a))) for a in np.linspace(np.pi / 2, 0, 5)]
                                            + [(s1 - r * (1 - np.cos(a)), y1 - r * (1 - np.sin(a))) for a in np.linspace(0, np.pi / 2, 5)] + [(s0 + r * (1 - np.cos(a)), y1 - r * (1 - np.sin(a))) for a in np.linspace(np.pi / 2, 0, 5)])
def along(fn, s0, s1, n=24): s = np.linspace(s0, s1, n); return [(float(a), float(fn(a))) for a in s]


EY = lambda s: float(edge_y(s))
L_UP = [
    (GAP, [(1.85, 0), (1.85, .62)]), (SEAM, [(2.06, .0), (2.06, .66)]), (SEAM, [(2.30, .30), (2.30, .70)]),
    # segmented strips against lightning on the radome
    (SEAM, [(1.05, .02), (1.74, .02)]), (SEAM, [(1.02, .13), (1.74, .19)]), (SEAM, [(1.00, .24), (1.74, .36)]),
    # forebody beside the cockpit
    (SEAM, rrect(2.46, 3.02, .58, .72)), (SEAM, rrect(3.10, 3.72, .60, .78)), (SEAM, [(3.80, .44), (3.80, .88)]), (SEAM, rrect(3.90, 4.62, .62, .80)), (SEAM, rrect(4.78, 5.30, .60, .74, .04)), (SEAM, [(5.52, .30), (5.52, .94)]),
    (SEAM, along(lambda s: EY(s) - .045, 1.95, 5.95)),
    # back: long seams beside the spine, cross joints, covers
    (SEAM, [(5.62, .50), (7.0, .47), (9.5, .42), (12.0, .33), (14.3, .30), (17.05, .27)]), (SEAM, [(6.30, 0), (6.30, .48)]), (SEAM, [(7.12, 0), (7.12, .47)]), (SEAM, [(8.02, 0), (8.02, .45)]),
    (SEAM, [(9.0, 0), (9.0, .43)]), (SEAM, [(10.15, 0), (10.15, .40)]), (SEAM, [(11.35, 0), (11.35, .36)]), (SEAM, [(12.60, 0), (12.60, .32)]), (SEAM, [(13.86, 0), (13.86, .30)]), (SEAM, [(15.10, 0), (15.10, .75)]), (SEAM, [(16.05, 0), (16.05, .75)]),
    (GAP, [(17.05, 0), (17.05, .70)]), (SEAM, rrect(6.45, 6.98, .07, .36)), (SEAM, rrect(8.20, 8.84, .06, .34)), (SEAM, rrect(10.35, 11.10, .05, .29)), (SEAM, hexa(12.85, 13.55, .05, .24)), (SEAM, rrect(14.35, 14.90, .06, .26, .04)),
    # strake
    (SEAM, [(6.55, .62), (7.45, .70), (8.95, .78), (9.90, .80)]), (SEAM, [(8.26, 2.60), (8.60, 1.62), (8.62, .76)]), (SEAM, [(9.96, 3.08), (10.02, 1.95), (10.02, .80)]), (SEAM, rrect(8.78, 9.30, 1.05, 1.28)), (SEAM, rrect(8.85, 9.72, 1.62, 1.95)),
    (SEAM, rrect(8.90, 9.72, 2.10, 2.44)), (SEAM, hexa(7.80, 8.34, 1.22, 1.44)), (SEAM, [(9.34, 2.86), (9.38, 2.50), (9.90, 2.50)]),
    # inlet and engine bay from above
    (SEAM, [(11.20, .36), (11.20, 2.90)]), (GAP, [(11.22, .92), (13.31, .80)]), (GAP, [(11.22, 1.80), (13.31, 1.96)]), (SEAM, [(12.60, .33), (12.60, 2.96)]), (GAP, [(13.31, .31), (13.31, 2.98)]), (SEAM, [(13.74, .74), (13.74, 2.16)]),
    (SEAM, rrect(11.42, 12.30, 1.06, 1.66)), (SEAM, rrect(12.78, 13.16, 1.04, 1.40, .04)), (SEAM, rrect(12.78, 13.16, 1.52, 1.82, .04)), (SEAM, rrect(10.25, 11.02, 1.06, 1.70)), (SEAM, rrect(10.30, 11.05, 1.98, 2.40)),
    (SEAM, rrect(11.45, 12.35, 2.12, 2.56)), (SEAM, rrect(12.80, 13.20, 2.28, 2.70, .04)), (SEAM, [(13.31, 2.30), (14.38, 2.18)]),
    (SEAM, along(lambda s: float(joint_y(s)) - .012, 10.05, 15.35)),
    (SEAM, along(lambda s: float(sting_w(s)) * .62, 17.3, 18.75)),
]
L_FL = [
    (GAP, [(1.85, 0), (1.85, 1.2)]), (SEAM, [(2.13, 0), (2.13, 1.2)]), (SEAM, [(1.05, .03), (1.74, .03)]), (SEAM, [(1.02, .14), (1.74, .22)]), (SEAM, [(1.00, .24), (1.74, .38)]),
    (SEAM, rrect(3.42, 4.49, .50, .78, .06)), (SEAM, [(3.91, .50), (3.91, .78)]), (SEAM, [(4.49, .36), (4.49, .88)]), (SEAM, rrect(2.28, 2.96, .05, .24, .04)), (SEAM, hexa(3.35, 4.02, .05, .30)),
    (SEAM, close([(6.42, .002), (6.49, .09), (6.60, .125), (7.22, .125), (7.36, .08), (7.42, .002)])), (SEAM, [(7.42, .002), (7.58, .002)]),
    (GAP, [(7.60, .002), (7.47, .25), (7.62, .585), (9.72, .585)]), (GAP, [(7.60, .002), (9.72, .002)]), (SEAM, [(6.20, .36), (7.47, .36)]), (SEAM, [(6.20, .36), (6.20, .97)]), (SEAM, rrect(6.45, 7.25, .48, .80)),
]
L_LO = [
    # two weapon bays in tandem with zigzag ends
    (GAP, [(9.68, .002), (12.28, .002)]), (GAP, [(9.68, .585), (12.27, .585), (12.24, .49), (12.40, .18), (12.28, .002)]),
    (GAP, [(12.97, .002), (17.67, .002)]), (GAP, [(17.67, .585), (12.98, .585), (13.02, .49), (12.85, .18), (12.97, .002)]), (GAP, [(17.67, .585), (17.64, .50), (17.80, .24), (17.67, .002)]),
    (SEAM, rrect(18.02, 18.62, .24, .46, .06)), (SEAM, [(17.80, .24), (18.80, .24)]),
    # underside outside the nacelle
    (GAP, [(13.31, 2.00), (13.31, 2.82)]), (SEAM, [(12.55, 2.83), (17.00, 2.83)]), (SEAM, [(13.74, 2.10), (13.74, 2.83)]), (SEAM, rrect(13.88, 14.62, 2.22, 2.74)), (SEAM, rrect(14.74, 15.00, 2.56, 2.80, .04)), (SEAM, rrect(15.10, 16.55, 2.52, 2.78)),
    (SEAM, [(10.35, 2.05), (10.35, 2.42)]), (SEAM, [(8.26, 2.60), (8.60, 2.30)]), (SEAM, rrect(9.02, 9.86, 2.12, 2.36, .04)),
    # long fairing of the side bay
    (GAP, [(8.14, 2.50), (8.60, 2.60), (9.60, 2.68), (11.0, 2.70), (12.4, 2.75), (13.1, 2.84)]), (SEAM, [(9.60, 2.45), (9.60, 2.98)]), (SEAM, [(11.66, 2.50), (11.66, 3.06)]),
    (SEAM, [(9.0, 2.86), (10.0, 2.99), (11.66, 3.02)]),
]
SPARS = [(ROW, [(10.86, 3.14), (14.36, 6.28)]), (ROW, [(12.25, 3.05), (14.72, 6.30)]), (ROW, [(13.60, 3.05), (15.02, 6.30)]), (ROW, [(15.10, 3.05), (14.86, 4.93), (15.13, 6.30)])]
TIP = [(GAP, [(13.50, 6.35), (15.75, 6.35)]), (ROW, [(13.72, 6.318), (15.36, 6.318)]), (ROW, [(13.86, 6.382), (15.70, 6.382)]), (ROW, [(14.06, 6.43), (14.45, 6.78), (15.05, 6.78), (15.30, 6.50)]), (ROW, [(14.90, 6.40), (14.90, 7.02)]), (ROW, [(14.95, 6.40), (14.95, 7.02)]), (ROW, [(14.33, 6.40), (14.33, 6.66)])]
L_WU = TIP + SPARS + [(ROW, [(11.75, 4.02), (15.05, 4.02)]), (ROW, [(12.77, 4.93), (14.85, 4.93)]), (ROW, [(13.52, 5.60), (15.0, 5.60)]), (SEAM, oval(14.20, 14.72, 3.44, 3.82, .07)), (SEAM, oval(14.42, 14.78, 4.24, 4.66, .07)), (SEAM, oval(13.06, 13.56, 3.52, 3.82, .07))]
L_WL = TIP + SPARS[:1] + [(SEAM, oval(14.97, 15.22, 5.68, 6.20, .11)), (SEAM, oval(14.77, 15.17, 4.08, 4.58, .12)), (SEAM, oval(14.68, 15.20, 3.02, 3.55, .14)), (ROW, [(12.77, 4.93), (14.85, 4.93)]), (ROW, [(13.60, 3.05), (15.02, 6.30)])]
_fl = lambda h, d: float(fin_le(h)) + d
L_F = [
    (GAP, [(_fl(1.50, 0), 1.50), (float(fin_te(1.50)), 1.50)]), (ROW, [(_fl(1.47, .02), 1.47), (float(fin_te(1.47)), 1.47)]), (ROW, [(_fl(.03, .17), .03), (_fl(1.44, .15), 1.44)]), (ROW, [(float(fin_te(.03)) - .16, .03), (float(fin_te(1.44)) - .13, 1.44)]),
    (ROW, [(15.62, .03), (16.32, 1.44)]), (ROW, [(16.50, .03), (16.67, 1.44)]), (ROW, [(_fl(.52, .16), .52), (float(fin_te(.52)) - .15, .52)]), (ROW, [(_fl(1.02, .155), 1.02), (float(fin_te(1.02)) - .14, 1.02)]), (SEAM, rrect(15.84, 16.02, .10, .34, .04)),
]
L_S = [
    (ROW, [(float(stab_le(y)) + .17, y) for y in (3.02, 4.80)]), (ROW, [(float(stab_te(y)) - .17, y) for y in (2.65, 4.74)]), (ROW, [(17.05, 3.0), (18.10, 4.74)]), (ROW, [(16.25, 3.55), (18.62, 3.55)]), (ROW, [(16.90, 4.15), (18.50, 4.15)]),
    (SEAM, oval(17.20, 17.72, 2.62, 2.90, .08)), (SEAM, [(17.42, 4.76), (18.56, 4.76)]),
]
# nacelle underside: given by plan position, on the lower side of the section
L_NAC = [
    (GAP, [(13.31, 'i'), (13.31, 'o')]), (SEAM, [(12.62, 'o'), (12.62, 1.50), (12.90, 1.50), (12.90, .95), (13.31, .95)]), (SEAM, [(12.65, .95), (12.65, 'i')]), (SEAM, [(12.52, 1.05), (12.52, 1.50)]),
    (SEAM, [(10.8, .88), (11.6, .86), (12.4, .83), (13.0, .82), (13.31, .86)]), (SEAM, rrect(11.00, 11.62, 1.06, 1.46)), (SEAM, rrect(11.80, 12.36, 1.10, 1.44)), (SEAM, rrect(9.95, 10.55, .98, 1.38)), (SEAM, rrect(13.48, 14.02, 1.20, 1.66)),
    (SEAM, [(9.75, 'i'), (9.75, 'o')]), (SEAM, [(13.74, 'i'), (13.74, 'o')]), (SEAM, rrect(13.44, 14.20, .80, .98, .03)),
]
_d = lambda q: np.radians(q) * ENG_R
L_ENG = [(GAP, [(s, -2.2), (s, 2.2)]) for s in (14.95, 15.87, 16.76, 17.20)] + [(SEAM, [(14.95, _d(a)), (15.87, _d(a))]) for a in (-165, -118, 118, 165)] + \
    [(SEAM, [(14.38, _d(a)), (14.95, _d(a))]) for a in (-140, 140, 180, -180)] + [(SEAM, [(15.87, _d(a)), (16.76, _d(a))]) for a in (-178, -135, -90, 0, 90, 135, 178)] + [(SEAM, [(16.34, -2.2), (16.34, 2.2)])]
L_PYL = [
    (SEAM, [(15.95, -.8), (15.95, .8)]), (SEAM, [(14.42, -.8), (14.42, .8)]), (SEAM, rrect(14.62, 15.76, .26, .46)), (SEAM, rrect(14.62, 15.76, -.46, -.26)), (SEAM, rrect(16.10, 16.92, .24, .50)), (SEAM, rrect(16.10, 16.92, -.50, -.24)),
    (SEAM, [(17.40, -.8), (17.40, .8)]), (SEAM, rrect(17.55, 18.20, .12, .24, .03)),
]
LINES = {UP: L_UP, FL: L_FL, LO: L_LO, WU: L_WU, WL: L_WL, FO: L_F, FI: L_F, SU: L_S, SL: L_S, NAC: L_NAC, ENG: L_ENG, PYL: L_PYL}


def dense(P, step=.04):
    P = [np.asarray(p, float) for p in P]; out = [P[0]]
    for a, b in zip(P[:-1], P[1:]):
        n = max(1, int(np.ceil(np.linalg.norm(b - a) / step))); out += [a + (b - a) * (k / n) for k in range(1, n + 1)]
    return np.array(out)


def nac_b(s, y):
    """Chart height on the nacelle for a plan position; 'i' and 'o' are the seams at the belly and at the strake."""
    c, d = _arc('N', s)
    if y == 'i': return float(d[0])
    if y == 'o': return float(d[-1])
    i = int(np.argmin(c[:, 0])); j = int(np.argmax(c[:, 0])); return float(np.interp(y, c[i:j + 1, 0], d[i:j + 1]))


def polylines():
    """(chart, kind, chart coordinates)"""
    for c, L in LINES.items():
        for kind, P in L:
            if c == UP: D = dense(P); D = np.array([(s, arc_up(s, y)) for s, y in D])
            elif c == FL: D = dense(P); D = np.array([(s, arc_fl(s, y)) for s, y in D])
            elif c == NAC: D = dense([(s, nac_b(s, y)) for s, y in P])
            else: D = np.asarray(P, float)
            yield c, kind, D


# dark openings: chart, polygon, angle and pitch of louvres (0: open hole)
def recesses():
    u = lambda P: [(s, arc_up(s, y)) for s, y in dense(close(P))]; n = lambda P: [(s, nac_b(s, y)) for s, y in P]
    R = [(LO, [(11.19, .205), (11.62, .205), (11.62, .33), (11.19, .33)], 0)]
    # perforated squares on both flanks of the nacelle behind the lip, in rows along its seams
    cell = lambda s0, s1, e, b0, b1: [(s, nac_b(s, e) + b) for s, b in ((s0, b0), (s1, b0), (s1, b1), (s0, b1))]
    for i in range(7):
        for j in range(3): R.append((NAC, cell(9.765 + i * .108, 9.847 + i * .108, 'i', .050 + j * .072, .102 + j * .072), -1))
    for i in range(4):
        for j in range(4): R.append((NAC, cell(9.632 + i * .101, 9.707 + i * .101, 'o', -.062 - j * .128 - .096, -.062 - j * .128), -1))
    R += [(UP, u([(5.05, .585), (5.12, .585), (5.12, .63), (5.05, .63)]), 0), (FL, [(s, arc_fl(s, y)) for s, y in ((6.92, .90), (7.0, .86), (7.05, .87), (6.97, .92))], 0), (UP, u([(12.34, .44), (12.62, .44), (12.62, .58), (12.34, .58)]), .9), (UP, u([(13.45, .42), (13.80, .42), (13.80, .60), (13.45, .60)]), .9),
          (LO, [(15.55, 2.28), (15.95, 2.28), (15.95, 2.42), (15.55, 2.42)], .9)]
    return R


# dielectric panels in the pale greenish white of the radome
def pale():
    hx = [(2.30, .53), (2.47, .385), (3.10, .46), (3.20, .68), (3.10, .735), (2.50, .68)]
    return [(FL, [(s, arc_fl(s, y)) for s, y in hx]), (WU, [(13.4, 6.35), (16.3, 6.35), (16.3, 7.2), (13.4, 7.2)]), (WL, [(13.4, 6.35), (16.3, 6.35), (16.3, 7.2), (13.4, 7.2)]),
            (WL, [(9.90, 3.07), (10.30, 3.14), (11.57, 4.24), (11.62, 4.56), (11.5, 4.60)]), (WU, [(9.90, 3.07), (10.18, 3.14), (13.72, 6.22), (13.62, 6.36), (13.4, 6.36)])]


def splat(D, segs):
    R = SPREAD * DENS + 2
    for x0, y0, x1, y1 in segs:
        X0, X1 = int(max(0, min(x0, x1) - R)), int(min(SIZE - 1, max(x0, x1) + R)); Y0, Y1 = int(max(0, min(y0, y1) - R)), int(min(SIZE - 1, max(y0, y1) + R))
        if X1 <= X0 or Y1 <= Y0: continue
        gx, gy = np.meshgrid(np.arange(X0, X1 + 1) + .5, np.arange(Y0, Y1 + 1) + .5); dx, dy = x1 - x0, y1 - y0
        t = np.clip(((gx - x0) * dx + (gy - y0) * dy) / max(dx * dx + dy * dy, 1e-9), 0, 1); W = D[Y0:Y1 + 1, X0:X1 + 1]
        np.minimum(W, np.hypot(gx - x0 - t * dx, gy - y0 - t * dy).astype(np.float32), out=W)


def distance_sheet():
    D = np.full((SIZE, SIZE), SPREAD * DENS * 1.5, np.float32); segs, dots = [], []
    for c, kind, P in polylines():
        x, y = px(c, P[:, 0], P[:, 1]); L = np.r_[0, np.cumsum(np.hypot(*np.diff(P, axis=0).T))]
        if kind == ROW: t = np.arange(.03, L[-1], .050); dots += [(np.floor(a) + .5, np.floor(b) + .5) for a, b in zip(*px(c, np.interp(t, L, P[:, 0]), np.interp(t, L, P[:, 1])))]; continue
        segs += [(x[i], y[i], x[i + 1], y[i + 1]) for i in range(len(x) - 1)]
        if kind == SEAM and L[-1] < 4.2 and np.hypot(*(P[0] - P[-1])) < .01:      # fasteners just inside the edge of every cover
            m = P.mean(0); t = np.arange(.02, L[-1], .062); Q = np.stack([np.interp(t, L, P[:, 0]), np.interp(t, L, P[:, 1])], 1); Q = Q + (m - Q) / np.linalg.norm(m - Q, axis=1)[:, None] * .022
            dots += [(np.floor(a) + .5, np.floor(b) + .5) for a, b in zip(*px(c, Q[:, 0], Q[:, 1]))]
    splat(D, segs + [(a, b, a + 1e-3, b) for a, b in dots]); return D, len(segs), len(dots)


def _noise(n, cells, rng):
    g = np.pad(rng.random((cells, cells)).astype('float32'), ((0, 3), (0, 3)), mode='wrap'); return np.asarray(Image.fromarray(g).resize((int(n * (cells + 3) / cells),) * 2, Image.BICUBIC))[:n, :n]


def fbm(n, cells, octaves, rng):
    a, w, t = np.zeros((n, n), np.float32), 1.0, 0
    for o in range(octaves): a += w * _noise(n, cells * 2 ** o, rng); t += w; w *= .5
    return a / t


def mask_sheet():
    from scipy.ndimage import gaussian_filter, distance_transform_edt as edt
    N = SIZE // 2; k = N / SIZE; rng = np.random.default_rng(57)

    def region(c, P, ss=4):
        im = Image.new('L', (N * ss, N * ss), 0); P = np.asarray(P, float); x, y = px(c, P[:, 0], P[:, 1]); ImageDraw.Draw(im).polygon([(a * k * ss, b * k * ss) for a, b in zip(x, y)], fill=255); return im
    # dielectric panels, kept inside their own chart
    im = Image.new('L', (N * 4, N * 4), 0)
    for c, P in pale():
        x0, y0, a0, b0, w, h = CHART[c]; sub = region(c, P); box = [int(v * k * 4) for v in (x0 - 4, y0 - 4, x0 + w * DENS + 4, y0 + h * DENS + 4)]; im.paste(Image.composite(Image.new('L', (box[2] - box[0], box[3] - box[1]), 255), im.crop(box), sub.crop(box)), box[:2])
    a = np.asarray(im) > 127; sd = np.clip((edt(a) - edt(~a)) / 4, -8, 8).reshape(N, 4, N, 4).mean((1, 3)); R = .5 + sd / 16
    # seam bands: a narrow one for plain joints, a wide one for joints that open
    im, im2 = Image.new('L', (N, N), 0), Image.new('L', (N, N), 0); d1, d2 = ImageDraw.Draw(im), ImageDraw.Draw(im2)
    for c, kind, P in sorted((l for l in polylines() if l[1] != ROW), key=lambda l: l[1]):
        q = [(float(a) * k, float(b) * k) for a, b in zip(*px(c, P[:, 0], P[:, 1]))]; d1.line(q, fill=(130, 205)[kind], width=max(1, int(round((.045, .075)[kind] * DENS * k))), joint='curve'); d2.line(q, fill=255, width=2)
    G = gaussian_filter(np.asarray(im, np.float32) / 255, .6)
    # soiling gathers at the joints and streaks aft; the aircraft is well kept, so it stays faint
    lines = np.asarray(im2, np.float32) / 255; src = lines * (fbm(N, 64, 3, rng) > .55); A = np.zeros((N, N), np.float32); run = np.zeros(N, np.float32)
    for x in range(N): run = np.maximum(run * .972, src[:, x]); A[:, x] = run
    B = np.clip(.5 * gaussian_filter(A, (1, 2)) * (.3 + .7 * fbm(N, 96, 3, rng)) + .28 * gaussian_filter(lines, 1.8) + .55 * np.clip(fbm(N, 24, 5, rng) - .52, 0, 1), 0, 1)
    rec = np.zeros((N, N), np.float32); yy, xx = np.mgrid[0:N, 0:N]
    for c, P, sl in recesses():
        r = np.asarray(region(c, P).reduce(4), np.float32) / 255; rec = np.maximum(rec, r * (.5 + .5 * (np.sin(xx * 1.15) > -.1)) if sl > 0 else r * (.42 if sl else 1))
    return (np.dstack([R, G, B, gaussian_filter(rec, .4)]).clip(0, 1) * 255 + .5).astype('uint8')


# ------------------------------------------------------------------ markings
class Decal:
    """`style` picks the colours in the shader; `reach` is the half width of the distance range in metres; two-level drawings return
    (outer, inner) pictures, the inner one lies above .75 of the range."""

    def __init__(self, name, style, w, h, dens, reach, draw): self.name, self.style, self.w, self.h, self.dens, self.reach, self.draw = name, style, w, h, dens, reach, draw


def _font(h): return ImageFont.truetype(stencil_font.path(), max(4, int(h)))


def _star(R):
    def f(im, k):
        d = ImageDraw.Draw(im); c = im.width / 2; d.polygon([(c + R * k * r * np.cos(a), c + R * k * r * np.sin(a)) for i in range(10) for a, r in [(np.pi + i * np.pi / 5, 1.0 if i % 2 == 0 else .382)]], fill=255)
    return f


def digit(ch_, w, h, t):
    """Centre-line strokes of a block digit with cut corners, as polylines in metres (x right, y down)."""
    x0, x1, y0, y1 = t / 2, w - t / 2, t / 2, h - t / 2; c = t * .55; m = h / 2
    if ch_ == '0': return [[(x0 + c, y0), (x1 - c, y0), (x1, y0 + c), (x1, y1 - c), (x1 - c, y1), (x0 + c, y1), (x0, y1 - c), (x0, y0 + c), (x0 + c, y0)]]
    if ch_ == '5': return [[(x1, y0), (x0, y0), (x0, m - t * .15), (x1 - c, m - t * .15), (x1, m - t * .15 + c), (x1, y1 - c), (x1 - c, y1), (x0 + c, y1), (x0, y1 - c)]]
    if ch_ == '8': return [[(x0 + c, y0), (x1 - c, y0), (x1, y0 + c), (x1, m - c), (x1 - c, m), (x0 + c, m), (x0, m - c), (x0, y0 + c), (x0 + c, y0)], [(x0 + c, m), (x0, m + c), (x0, y1 - c), (x0 + c, y1), (x1 - c, y1), (x1, y1 - c), (x1, m + c), (x1 - c, m)]]


def _number(text, w, h, t, gap, line):
    """Outlined number: only the contour of each digit is painted."""
    from shapely.geometry import LineString
    from shapely.ops import unary_union

    def f(im, k):
        d = ImageDraw.Draw(im); n = len(text); x = (im.width / k - (n * w + (n - 1) * gap)) / 2; y = (im.height / k - h) / 2

        def fill(g, v):
            for q in getattr(g, 'geoms', [g]):
                d.polygon([((x + a) * k, (y + b) * k) for a, b in q.exterior.coords], fill=v)
                for r in q.interiors: d.polygon([((x + a) * k, (y + b) * k) for a, b in r.coords], fill=255 - v)
        for c in text:
            st = digit(c, w, h, t); g = unary_union([(LineString(s + s[1:2]) if s[0] == s[-1] else LineString(s)).buffer(t / 2, cap_style=2, join_style=2, mitre_limit=3) for s in st])
            for q in getattr(g, 'geoms', [g]): d.polygon([((x + a) * k, (y + b) * k) for a, b in q.exterior.coords], fill=255)
            for q in getattr(g, 'geoms', [g]):
                for r in q.interiors: d.polygon([((x + a) * k, (y + b) * k) for a, b in r.coords], fill=0)
            x += w + gap
        from scipy.ndimage import distance_transform_edt as edt
        b = np.asarray(im) > 127; im.paste(Image.fromarray(((b & (edt(b) < line * k)) * 255).astype('uint8')))
    return f


def _text(lines, h, box=False, lw=.0035):
    def f(im, k):
        d = ImageDraw.Draw(im); n = len(lines); m = im.height * (.13 if box else .02); H = (im.height - 2 * m) / n; z = min(h * k, H * 1.12); fn = _font(z)
        while max(fn.getlength(s) for s in lines) > im.width * (.88 if box else .96): z *= .96; fn = _font(z)
        for i, s in enumerate(lines): d.text((im.width / 2, m + H * (i + .5)), s, font=fn, fill=255, anchor='mm')
        if box: w = lw * k; d.rectangle([w, w, im.width - w, im.height - w], outline=255, width=max(1, int(w)))
    return f


def _trefoil(im, k):
    """(disc, blades)"""
    b = Image.new('L', im.size, 0); c = im.width / 2; R = c * .94; ImageDraw.Draw(im).ellipse([c - R, c - R, c + R, c + R], fill=255); d = ImageDraw.Draw(b)
    for a in (-90, 30, 150): d.pieslice([c - R * .86, c - R * .86, c + R * .86, c + R * .86], a - 30, a + 30, fill=255)
    d.ellipse([c - R * .26, c - R * .26, c + R * .26, c + R * .26], fill=0); d.ellipse([c - R * .15, c - R * .15, c + R * .15, c + R * .15], fill=255); return b


def _dot(im, k):
    """yellow plate with a black dot: lifting and grounding points"""
    b = Image.new('L', im.size, 0); w = im.width; ImageDraw.Draw(im).polygon([(w * .5, w * .02), (w * .98, w * .5), (w * .5, w * .98), (w * .02, w * .5)], fill=255); ImageDraw.Draw(b).ellipse([w * .33, w * .33, w * .67, w * .67], fill=255); return b


def _lip(im, k):
    """band beside the outer inlet lip, as in the photograph: yellow with red bars that widen downwards until all is red, and a pointed tail"""
    at = lambda P: [(im.width / 2 + x * k, im.height / 2 + y * k) for x, y in P]; b = Image.new('L', im.size, 0); d = ImageDraw.Draw(b); y0, y1 = -.066, .006; sl = .65 * (y1 - y0)
    ImageDraw.Draw(im).polygon(at([(-.492, y0), (-.50, y0 + .01), (-.50, y1 - .01), (-.492, y1), (.30, y1), (.49, .038), (.335, y0)]), fill=255)
    for f, w in ((.257, .026), (.368, .033), (.48, .046), (.592, .068), (.70, .086), (.816, .108)):
        a = -.50 + .819 * f - .5 * sl; d.polygon(at([(a - w / 2, y0), (a + w / 2, y0), (a + w / 2 + sl, y1), (a - w / 2 + sl, y1)]), fill=255)
    a = -.50 + .819 * .882 - .5 * sl; d.polygon(at([(a, y0), (.335, y0), (.49, .038), (.30, y1), (a + sl, y1)]), fill=255); return b


def _swoosh(im, k):
    """what the photograph shows of the emblem at the foot of the fin: a dark blue sweep under a white one"""
    b = Image.new('L', im.size, 0); w, h = im.size; ImageDraw.Draw(im).polygon([(w * x, h * y) for x, y in ((.02, .62), (.10, .40), (.30, .30), (.52, .36), (.62, .12), (.70, .34), (.98, .30), (.74, .52), (.60, .78), (.30, .96), (.08, .88))], fill=255)
    ImageDraw.Draw(b).polygon([(w * x, h * y) for x, y in ((.12, .50), (.34, .40), (.56, .44), (.90, .34), (.62, .54), (.36, .58))], fill=255); return b


SHELVES = (('white', 'star', 'warn', 'blue', 'heat'), ('black', 'red'))      # the shader tells the colours by the place in the strip
DECALS = [
    Decal('number', 'white', .78, .40, 850, .010, _number('058', .212, .320, .052, .050, .0125)), Decal('numfin', 'white', .74, .31, 900, .010, _number('058', .185, .255, .042, .050, .0095)),
    Decal('star_l', 'star', 1.02, 1.02, 300, .17, _star(.478)), Decal('star_u', 'star', .80, .80, 380, .13, _star(.370)), Decal('star_f', 'star', .52, .52, 560, .09, _star(.236)),
    Decal('trefoil', 'warn', .084, .084, 2200, .006, _trefoil), Decal('dot', 'warn', .060, .060, 2200, .006, _dot), Decal('lip', 'heat', 1.02, .15, 700, .008, _lip), Decal('swoosh', 'blue', .30, .17, 1000, .012, _swoosh),
    Decal('box1', 'red', .25, .064, 1550, .005, _text(['ОПАСНО', 'СТВОРКИ ОТСЕКА'], .024, True)), Decal('box2', 'red', .25, .064, 1550, .005, _text(['НЕ ПРИБЛИЖАТЬСЯ', 'ПРОВЕРЬ ЗАМКИ'], .024, True)), Decal('box3', 'red', .20, .060, 1550, .005, _text(['ВНИМАНИЕ', 'КАТАПУЛЬТА'], .024, True)),
    Decal('step', 'black', .26, .034, 1550, .005, _text(['НЕ СТАНОВИТЬСЯ'], .030)), Decal('sten1', 'black', .30, .085, 1550, .005, _text(['ЗАПРАВКА ТОПЛИВОМ', 'ТС-1  РТ', 'ЗАЗЕМЛИ САМОЛЁТ'], .024, True, .0025)), Decal('sten2', 'black', .22, .056, 1550, .005, _text(['ГИДРОСИСТЕМА', 'АМГ-10'], .024)),
    Decal('sten3', 'black', .20, .056, 1550, .005, _text(['АЗОТ', '210 КГС/СМ²'], .024)), Decal('sten4', 'black', .17, .032, 1550, .005, _text(['ЗАЗЕМЛЕНИЕ'], .028)), Decal('sten5', 'black', .22, .032, 1550, .005, _text(['МЕСТО ПОДЪЁМА'], .028)),
]
DIDX = {d.name: i + 1 for i, d in enumerate(DECALS)}
# (decal, chart, a, b, rotation, sides); b: |y| in plan for up, fl and nac, chart height otherwise
PLACE = [
    ('number', UP, 5.985, .690, 0, 'LR'), ('numfin', FO, 16.42, .235, 0, 'LR'), ('swoosh', FO, 15.52, .20, 0, 'LR'), ('star_f', FO, 16.245, .965, 0, 'LR'), ('star_u', WU, 14.42, 5.78, 0, 'LR'), ('star_l', WL, 14.392, 5.786, 0, 'LR'),
    ('trefoil', FL, 1.70, .515, 0, 'LR'), ('trefoil', FL, 3.32, .505, 0, 'LR'), ('trefoil', LO, 19.16, .205, 0, 'LR'), ('box1', FL, 8.28, .15, 0, 'LR'), ('box2', LO, 12.16, .152, 0, 'LR'), ('box1', LO, 13.67, .152, 0, 'LR'), ('box2', LO, 17.58, .155, 0, 'LR'),
    ('box3', UP, 4.20, .655, 0, 'LR'), ('sten1', FL, 4.70, .69, 0, 'LR'), ('sten2', FL, 5.06, .66, 0, 'LR'), ('dot', FL, 4.02, .135, 0, 'L'), ('dot', LO, 12.44, .055, 0, 'R'), ('dot', LO, 13.14, 2.17, 0, 'LR'), ('dot', LO, 13.93, 2.105, 0, 'LR'), ('dot', LO, 16.02, 2.225, 0, 'LR'),
    ('dot', LO, 10.26, 2.25, 0, 'LR'), ('dot', WL, 11.86, 3.115, 0, 'LR'), ('dot', SL, 17.40, 2.80, 0, 'LR'), ('lip', NAC, 9.056, 'o.376', -34.5, 'LR'),
    ('step', WU, 14.95, 3.72, 83, 'LR'), ('step', WU, 15.05, 5.95, 83, 'LR'), ('step', WU, 12.55, 4.62, 41, 'LR'), ('step', SU, 18.30, 3.90, -78, 'LR'), ('sten4', LO, 9.45, 2.24, 0, 'LR'), ('sten3', LO, 14.25, 2.48, 0, 'LR'), ('sten2', NAC, 11.31, 1.26, 0, 'LR'), ('sten5', NAC, 13.75, 1.43, 0, 'LR'),
    ('sten2', UP, 11.86, 1.36, 0, 'LR'), ('sten3', UP, 10.64, 1.38, 0, 'LR'), ('sten4', WL, 12.27, 3.82, 0, 'LR'), ('sten5', UP, 12.97, 2.49, 0, 'LR'), ('sten3', WL, 13.25, 5.06, 0, 'LR'), ('sten2', PYL, 15.20, .36, 0, 'LR'), ('sten4', PYL, 16.5, .37, 0, 'LR'),
]


def place_center(pl):
    _, c, a, b = pl[:4]
    if c == NAC and isinstance(b, str): return np.array([a, float(_arc('N', a)[1][-1]) - float(b[1:])])
    if c == UP: return np.array([a, arc_up(a, b)])
    if c == FL: return np.array([a, arc_fl(a, b)])
    if c == NAC: return np.array([a, nac_b(a, b)])
    return np.array([a, b], float)


def decal_layout():
    """{name: (x, y, w, h)} in texels and the borders of the styles: [[row, [(style, first column)]]]."""
    out, y, rows = {}, DEC_Y, []
    for shelf in SHELVES:
        x, rowh, cols = 8, 0, []
        for st in shelf:
            cols.append((st, x - 4))
            for d in (d for d in DECALS if d.style == st): w, h = int(d.w * d.dens) + 12, int(d.h * d.dens) + 12; out[d.name] = (x, y, w, h); x += w + 8; rowh = max(rowh, h)
        assert x < SIZE, (shelf, x); rows.append((y - 4, cols)); y += rowh + 8
    assert y < SIZE - 8, y; return out, rows


def draw_decals():
    from scipy.ndimage import distance_transform_edt as edt
    L, _ = decal_layout(); out = {}; ss = 4
    for d in DECALS:
        x, y, w, h = L[d.name]; k = d.dens * ss; sub = Image.new('L', ((w - 12) * ss, (h - 12) * ss), 0); inner = d.draw(sub, k)

        def sdf(im): big = Image.new('L', (w * ss, h * ss), 0); big.paste(im, (6 * ss, 6 * ss)); a = np.asarray(big) > 127; return ((edt(a) - edt(~a)) / ss / d.dens).reshape(h, ss, w, ss).mean((1, 3))
        s = sdf(sub)
        if inner is None: v = np.clip(.5 + s / d.reach * .5, 0, 1)
        else: i = sdf(inner); v = .25 + np.clip(s / d.reach, -1, 1) * .25; v = np.where(s > 0, np.maximum(np.minimum(v, .5), .75 + np.clip(i / d.reach, -1, 1) * .25), v)
        out[d.name] = (x, y, w, h, v)
    return out


def build_sheets():
    D, ns, nd = distance_sheet(); v = np.clip(D / (SPREAD * DENS), 0, 1); v[DEC_Y - 8:] = 0
    for x, y, w, h, a in draw_decals().values(): v[y:y + h, x:x + w] = a
    print('Su-57 sheets: %d segments, %d fasteners' % (ns, nd)); return (v * 255 + .5).astype('uint8'), mask_sheet()


# ------------------------------------------------------------------ cutting the markings into the mesh, sheet coordinates
def cut_decals(buf):
    """Splits skin faces along the marking rectangles. Returns the mesh and the placement of each face (0: none)."""
    v, f, m = buf.arrays(); v = [np.array(p) for p in v]; faces, mats, tag = [list(q) for q in f], list(m), [0] * len(f); cache = {}

    def co(c, i):
        if (c, i) not in cache: cache[c, i] = np.array(ab(c, v[i]))
        return cache[c, i]
    for pi, pl in enumerate(PLACE):
        d = DECALS[DIDX[pl[0]] - 1]; chart = pl[1]; c = place_center(pl); t = np.radians(pl[4]); ux, uy = np.array([np.cos(t), np.sin(t)]), np.array([-np.sin(t), np.cos(t)])
        hw, hh = d.w / 2 + 5 / d.dens, d.h / 2 + 5 / d.dens; planes = [(c + ux * hw, -ux), (c - ux * hw, ux), (c + uy * hh, -uy), (c - uy * hh, uy)]; rad = np.hypot(hw, hh); nf, nm, nt = [], [], []
        for q, mm, tg in zip(faces, mats, tag):
            if mm // 100 != chart or tg: nf.append(q); nm.append(mm); nt.append(tg); continue
            P = np.array([co(chart, i) for i in q])
            if (P.min(0) > c + rad).any() or (P.max(0) < c - rad).any(): nf.append(q); nm.append(mm); nt.append(tg); continue
            poly, outs = list(q), []
            for o, n in planes:
                if len(poly) < 3: break
                ds = [float((co(chart, i) - o) @ n) for i in poly]; ins, ex = [], []
                for x in range(len(poly)):
                    y = (x + 1) % len(poly)
                    if ds[x] >= -1e-7: ins.append(poly[x])
                    if ds[x] <= 1e-7: ex.append(poly[x])
                    if (ds[x] > 1e-7 and ds[y] < -1e-7) or (ds[x] < -1e-7 and ds[y] > 1e-7):
                        s_ = ds[x] / (ds[x] - ds[y]); i0, i1 = sorted((poly[x], poly[y])); s2 = s_ if i0 == poly[x] else 1 - s_; key = ('e', pi, i0, i1, round(s2, 6))
                        if key not in cache: cache[key] = len(v); v.append(v[i0] + (v[i1] - v[i0]) * s2); cache[chart, len(v) - 1] = co(chart, i0) + (co(chart, i1) - co(chart, i0)) * s2
                        ins.append(cache[key]); ex.append(cache[key])
                if len(set(ex)) >= 3: outs.append(ex)
                poly = ins
            if len(set(poly)) >= 3:
                for e in outs: nf.append(e); nm.append(mm); nt.append(0)
                nf.append(poly); nm.append(mm); nt.append(pi + 1)
            else: nf.append(q); nm.append(mm); nt.append(tg)
        faces, mats, tag = nf, nm, nt
    B = MeshBuf(); B.v = [np.array(v)]; B.n = len(v); B.f = [tuple(q) for q in faces]; B.m = mats; return B, tag


def art_flips(buf, tag):
    """Placement -> True when the artwork of the right-hand side has to be turned round to read correctly from outside."""
    v, f, m = buf.arrays(); out = {}
    for ti in sorted(set(tag) - {0}):
        pl = PLACE[ti - 1]; t = np.radians(pl[4]); o = place_center(pl); ux, uy = np.array([np.cos(t), np.sin(t)]), np.array([-np.sin(t), np.cos(t)]); votes = 0.0
        for q, mm, tg in zip(f, m, tag):
            if tg != ti: continue
            P = np.array([v[i] for i in q]); C = np.array([ab(mm // 100, p) for p in P]) - o; G = np.linalg.lstsq(np.stack([C @ ux, C @ uy, np.ones(len(q))], 1), P, rcond=None)[0]
            n = sum(np.cross(P[i], P[(i + 1) % len(P)]) for i in range(len(P))); votes += float(np.sign(np.cross(G[0], G[1]) @ n) * np.linalg.norm(n))
        out[ti] = votes > 0
    return out


# markings that stand upright on a side wall: which way is up in the chart. On fins and body sides the chart height grows upwards or downwards
UPRIGHT = {FO: -1, FI: -1}


def face_uvs(buf, tag, left):
    """Sheet coordinates in texels for every corner: of the lines, and of the markings."""
    v, f, m = buf.arrays(); flips = art_flips(buf, tag); L, _ = decal_layout(); Uo, W, cache = [], [], {}
    for q, mm, tg in zip(f, m, tag):
        c = mm // 100
        if c not in CHART: Uo.append([BLANK] * len(q)); W.append([NOWHERE] * len(q)); continue
        P = []
        for i in q:
            if (c, i) not in cache: cache[c, i] = np.array(ab(c, v[i]))
            P.append(cache[c, i])
        if c == ENG:                                                   # the development closes at the top
            b0 = P[0][1]; P = [np.array([p[0], p[1] + round((b0 - p[1]) / (2 * np.pi * ENG_R)) * 2 * np.pi * ENG_R]) for p in P]
        Uo.append([tuple(float(x) for x in px(c, *p)) for p in P])
        if tg and ('L' if left else 'R') in PLACE[tg - 1][5]:
            pl = PLACE[tg - 1]; d = DECALS[DIDX[pl[0]] - 1]; x, y, w, h = L[pl[0]]; t = np.radians(pl[4]); o = place_center(pl); ux, uy = np.array([np.cos(t), np.sin(t)]), np.array([-np.sin(t), np.cos(t)]); k = UPRIGHT.get(c, 1); row = []
            for p in P:
                lx, ly = (p - o) @ ux, (p - o) @ uy * k
                if (flips[tg] != (k < 0)) != (left and d.name != 'lip'): lx = -lx                # writing reads the same way on both sides, the band at the inlet is mirrored
                row.append((x + w / 2 + lx * d.dens, y + h / 2 + ly * d.dens))
            W.append(row)
        else: W.append([NOWHERE] * len(q))
    return Uo, W


if __name__ == '__main__':
    import sys
    a, b = build_sheets(); Image.fromarray(a).save(sys.argv[1] + '/su57_lines.png'); Image.fromarray(b, 'RGBA').save(sys.argv[1] + '/su57_mask.png')
