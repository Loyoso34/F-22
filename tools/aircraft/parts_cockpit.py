"""Cockpit: tub, displays, consoles, HUD, ACES II style seat, controls.

Layout follows published descriptions of the F-22A crew station: one 8x8 in primary display, three
6.25x6.25 in secondary displays, two 3x4 in up-front displays either side of the integrated control
panel, a wide head-up display, side stick on the right console and twin throttles on the left.
Exact switch placement is not public; every control modelled here drives a simulated system."""
import numpy as np
from geom import *
import airframe as A
from airframe import U_body
from parts_gear import box, cyl, lathe, tube, beam_seg, frame_from

EYE = np.array([4.200, 0.0, 1.285])          # design eye point

CK_MATS = ['ck_panel', 'ck_black', 'ck_grey', 'ck_metal', 'ck_knob', 'ck_rubber', 'ck_cushion', 'ck_strap', 'ck_lens',
           'ck_yellow', 'ck_red', 'ck_lamp', 'ck_button', 'ck_olive', 'ck_glare', 'ck_white',
           'scr_pmfd', 'scr_smfd_l', 'scr_smfd_r', 'scr_smfd_c', 'scr_ufd_l', 'scr_ufd_r',
           'suit', 'gsuit', 'vest', 'glove', 'boot', 'helmet', 'visor', 'mask', 'hose', 'harness']
K = {n: i for i, n in enumerate(CK_MATS)}

ATLAS = 2048
PPM = 2000.0        # atlas pixels per metre


class Surface:
    """Planar panel with a local (u right, v up) frame in metres and an atlas rectangle."""

    def __init__(self, name, c, right, up, w, h, atlas=None):
        self.name = name
        self.c = np.asarray(c, float)
        self.r = np.asarray(right, float) / np.linalg.norm(right)
        self.u = np.asarray(up, float) / np.linalg.norm(up)
        n = np.cross(self.r, self.u)
        self.n = n / np.linalg.norm(n)
        self.w, self.h, self.atlas = w, h, atlas

    def p(self, x, y, z=0.0):
        return self.c + self.r * x + self.u * y + self.n * z

    @property
    def R(self):
        return np.stack([self.r, self.u, self.n], 1)

    def uv(self, x, y):
        ax, ay = self.atlas
        return ((ax + (x + self.w / 2) * PPM) / ATLAS, (ay + (self.h / 2 - y) * PPM) / ATLAS)


TILT = np.radians(17.0)
_mu = np.array([-np.sin(TILT), 0, np.cos(TILT)])
MAIN = Surface('main', [3.560, 0, 0.830], [0, 1, 0], _mu, 0.700, 0.420, (4, 4))
LCON = Surface('lcon', [4.180, -0.385, 0.705], [0, 1, 0], [-1, 0, 0], 0.170, 0.900, None)
RCON = Surface('rcon', [4.180, 0.385, 0.705], [0, 1, 0], [-1, 0, 0], 0.170, 0.900, None)
# consoles are stored rotated in the atlas (long side horizontal)


def uv_console(surf, x, y, ax, ay):
    return ((ax + (y + surf.h / 2) * PPM) / ATLAS, (ay + (x + surf.w / 2) * PPM) / ATLAS)


CON_AT = {'lcon': (4, 860), 'rcon': (4, 1212)}

# display name: (centre x, centre y on MAIN, active size w, h, material, bezel margin)
IN = 0.0254
DISPLAYS = {
    'pmfd': (0.0, 0.022, 8.0 * IN, 8.0 * IN, 'scr_pmfd', .021),
    'smfd_l': (-0.2210, 0.004, 6.25 * IN, 6.25 * IN, 'scr_smfd_l', .019),
    'smfd_r': (0.2210, 0.004, 6.25 * IN, 6.25 * IN, 'scr_smfd_r', .019),
    'smfd_c': (0.0, -0.2075, 6.25 * IN, 6.25 * IN, 'scr_smfd_c', .019),
    'ufd_l': (-0.1370, 0.1870, 4.0 * IN, 3.0 * IN, 'scr_ufd_l', .009),
    'ufd_r': (0.1370, 0.1870, 4.0 * IN, 3.0 * IN, 'scr_ufd_r', .009),
}


class UVMesh(MeshBuf):
    """MeshBuf with optional per-face-corner UVs (dict: face index -> list of uv)."""

    def __init__(self):
        super().__init__()
        self.uv = {}

    def quad_uv(self, pts, uvs, mat):
        b = self.add_verts(pts)
        self.f.append(tuple(range(b, b + len(pts)))); self.m.append(mat)
        self.uv[len(self.f) - 1] = [tuple(u) for u in uvs]

    def merge(self, other, mat_offset=0):
        nf = len(self.f)
        super().merge(other, mat_offset)
        for k, u in getattr(other, 'uv', {}).items():
            self.uv[k + nf] = u


def bevel_frame(B, S, x, y, w, h, m, z0, z1, mat, r=.006, inner_drop=.004):
    """Rounded rectangular bezel ring (outer w+2m, inner w)."""
    def rr(hw, hh, r, n=5):
        pts = []
        for cx, cy, a0 in ((hw - r, hh - r, 0), (-hw + r, hh - r, 90), (-hw + r, -hh + r, 180), (hw - r, -hh + r, 270)):
            for a in np.radians(np.linspace(a0, a0 + 90, n)):
                pts.append((cx + r * np.cos(a), cy + r * np.sin(a)))
        return np.array(pts)
    ow, oh = w / 2 + m, h / 2 + m
    loops = [(rr(ow, oh, r), z0), (rr(ow, oh, r), z1 - .002), (rr(ow - .002, oh - .002, r), z1),
             (rr(w / 2 + .0025, h / 2 + .0025, .003), z1), (rr(w / 2, h / 2, .002), z1 - inner_drop)]
    P = np.array([[S.p(x + a, y + b, z) for a, b in np.vstack([L, L[:1]])] for L, z in loops])
    B.grid(P, mat)


def displays(B, screens):
    for name, (x, y, w, h, mat, m) in DISPLAYS.items():
        big = m > .015
        bevel_frame(B, MAIN, x, y, w, h, m, -.012, .010 if big else .008, K['ck_black'])
        z = .006 if big else .004
        q = [MAIN.p(x - w / 2, y - h / 2, z), MAIN.p(x + w / 2, y - h / 2, z), MAIN.p(x + w / 2, y + h / 2, z), MAIN.p(x - w / 2, y + h / 2, z)]
        screens.quad_uv(q, [(0, 1), (1, 1), (1, 0), (0, 0)], K[mat])
        if big:
            # option-select buttons: 5 per side, plus corner screws
            for k in range(5):
                t = (k - 2) * w * .185
                for bx, by, vert in ((x + t, y + h / 2 + m * .52, 0), (x + t, y - h / 2 - m * .52, 0), (x - w / 2 - m * .52, y + t, 1), (x + w / 2 + m * .52, y + t, 1)):
                    hx, hy = (.0085, .0052) if not vert else (.0052, .0085)
                    box(B, MAIN.p(bx, by, .0115), [hx, hy, .0025], K['ck_button'], MAIN.R, .0012)
            for sx in (-1, 1):
                for sy in (-1, 1):
                    c = (x + sx * (w / 2 + m * .52), y + sy * (h / 2 + m * .52))
                    cyl(B, MAIN.p(*c, .009), MAIN.p(*c, .0118), .0042, None, K['ck_metal'], 10, bev=.0008)


# ------------------------------------------------------------------ controls (id, kind, surface, x, y, label, positions)
CONTROLS = []


def control(id, kind, surf, x, y, label, states, **kw):
    CONTROLS.append(dict(id=id, kind=kind, surf=surf, x=x, y=y, label=label, states=states, **kw))


control('batt', 'toggle', LCON, -.045, -.135, 'BATT', ['OFF', 'ON'])
control('gen_l', 'toggle', LCON, -.010, -.135, 'GEN L', ['OFF', 'ON'])
control('gen_r', 'toggle', LCON, .025, -.135, 'GEN R', ['OFF', 'ON'])
control('apu', 'toggle', LCON, .058, -.135, 'APU', ['OFF', 'RUN'])
control('eng_l', 'toggle', LCON, -.030, -.230, 'ENG L', ['OFF', 'RUN'], guard=True)
control('eng_r', 'toggle', LCON, .030, -.230, 'ENG R', ['OFF', 'RUN'], guard=True)
control('nav_lt', 'toggle', LCON, -.045, -.330, 'NAV', ['OFF', 'ON'])
control('strobe', 'toggle', LCON, -.010, -.330, 'A-COLL', ['OFF', 'ON'])
control('form_lt', 'toggle', LCON, .025, -.330, 'FORM', ['OFF', 'ON'])
control('ldg_lt', 'toggle', LCON, .058, -.330, 'LDG/TAXI', ['OFF', 'ON'])
control('tvc', 'toggle', LCON, -.030, -.410, 'THRUST VECTOR', ['OFF', 'AUTO'])
control('pbrake', 'toggle', LCON, .035, -.410, 'PARK BRK', ['OFF', 'SET'])
control('canopy', 'toggle', RCON, -.035, -.150, 'CANOPY', ['CLOSE', 'OPEN'], guard=True)
control('ap', 'push', RCON, .030, -.150, 'A/P', ['OFF', 'ON'])
control('kn_hud', 'knob', RCON, -.045, -.245, 'HUD', None)
control('kn_mfd', 'knob', RCON, .000, -.245, 'DISPLAYS', None)
control('kn_flood', 'knob', RCON, .045, -.245, 'FLOOD', None)
control('kn_panel', 'knob', RCON, -.022, -.335, 'CONSOLE', None)
control('ecs', 'toggle', RCON, .040, -.335, 'CABIN PRESS', ['DUMP', 'NORM'])
# integrated control panel, centred between the up-front displays
ICP = [('icp_hud', 'HUD'), ('icp_dcl', 'DCLT'), ('icp_cat', 'CAUT'), ('icp_wpp', 'STPT-'), ('icp_wpn', 'STPT+'), ('icp_map', 'MAP'),
       ('icp_att', 'ATT'), ('icp_alt', 'ALT'), ('icp_hdg', 'HDG')]


ICP_AT = (460, 1600)


def icp_at(i):
    return (i % 3 - 1) * .031, .183 + (1 - i // 3) * .0225


def icp_key(i):
    """Lettered face of one key of the integrated control panel."""
    x, y = icp_at(i); return Surface('key', MAIN.p(x, y, .0102), MAIN.r, MAIN.u, .0236, .0156, (ICP_AT[0] + i * 56, ICP_AT[1]))


def draw_atlas(path):
    """Panel artwork. RGB: painted albedo, A: backlit legend mask."""
    from PIL import Image, ImageDraw, ImageFont
    import os
    ss = 2
    W = ATLAS * ss
    img = Image.new('RGB', (W, W), (30, 31, 33))
    leg = Image.new('L', (W, W), 0)
    d, e = ImageDraw.Draw(img), ImageDraw.Draw(leg)
    fd = os.path.join(os.path.dirname(os.path.abspath(__file__)), '.cache')
    font = lambda px: ImageFont.truetype(os.path.join(fd, 'b612-700.ttf'), int(px * ss))
    WHITE = (214, 216, 210)

    def mk(surf):
        """returns pixel mapper + rotation for a surface"""
        if surf.atlas:
            ax, ay = surf.atlas
            return lambda x, y: ((ax + (x + surf.w / 2) * PPM) * ss, (ay + (surf.h / 2 - y) * PPM) * ss)
        ax, ay = CON_AT[surf.name]
        return lambda x, y: ((ax + (y + surf.h / 2) * PPM) * ss, (ay + (x + surf.w / 2) * PPM) * ss)

    def text(surf, x, y, s, px, anchor='mm', lit=True, col=WHITE):
        f = font(px)
        X, Y = mk(surf)(x, y)
        if surf.atlas:
            d.text((X, Y), s, font=f, fill=col, anchor=anchor)
            if lit: e.text((X, Y), s, font=f, fill=255, anchor=anchor)
        else:
            # rotated legend: +u of the panel runs down the image, forward runs right
            bb = f.getbbox(s, anchor='lt')
            t = Image.new('L', (bb[2] + 8, bb[3] + 8), 0)
            ImageDraw.Draw(t).text((4, 4), s, font=f, fill=255, anchor='lt')
            t = t.rotate(-90, expand=True)
            ox, oy = int(X - t.width / 2), int(Y - t.height / 2)
            img.paste(Image.new('RGB', t.size, col), (ox, oy), t)
            if lit: leg.paste(255, (ox, oy), t)

    def line(surf, pts, w=1.2, lit=False, col=WHITE):
        q = [mk(surf)(*p) for p in pts]
        d.line(q, fill=col, width=max(1, int(w * ss)), joint='curve')
        if lit: e.line(q, fill=255, width=max(1, int(w * ss)))

    def rect(surf, x, y, w, h, col, outline=None, lw=1.2):
        a, b = mk(surf)(x - w / 2, y - h / 2), mk(surf)(x + w / 2, y + h / 2)
        q = [min(a[0], b[0]), min(a[1], b[1]), max(a[0], b[0]), max(a[1], b[1])]
        d.rounded_rectangle(q, radius=5 * ss, fill=col, outline=outline, width=int(lw * ss))

    # base tones
    for S in (MAIN, LCON, RCON, GEARP, AUXP):
        rect(S, 0, 0, S.w + .002, S.h + .002, (34, 35, 37))
    # console sub-panels
    def sub(S, y0, y1, title):
        rect(S, 0, (y0 + y1) / 2, S.w - .008, (y1 - y0) - .004, (24, 25, 27), (74, 76, 78))
        for sx in (-1, 1):
            for yy in (y0 + .008, y1 - .008):
                X, Y = mk(S)(sx * (S.w / 2 - .010), yy)
                r = 2.6 * ss
                d.ellipse([X - r * 1.6, Y - r * 1.6, X + r * 1.6, Y + r * 1.6], fill=(120, 120, 118))
                d.line([X - r, Y - r, X + r, Y + r], fill=(20, 20, 20), width=ss * 2)
        if title:
            text(S, 0, y1 - .012, title, 10)
    sub(LCON, .200, .445, None)          # throttle quadrant plate
    sub(LCON, -.080, .195, None)
    sub(LCON, -.178, -.084, 'ELEC PWR')
    sub(LCON, -.280, -.182, 'ENGINE START')
    sub(LCON, -.372, -.284, 'EXT LIGHTS')
    sub(LCON, -.448, -.376, None)
    sub(RCON, .020, .445, None)
    sub(RCON, -.195, -.100, 'CANOPY  -  AUTOPILOT')
    sub(RCON, -.292, -.199, 'INT LIGHTS')
    sub(RCON, -.385, -.296, None)
    for y0, s in ((.420, 'THROTTLE'), (.222, 'L     ENG     R')):
        text(LCON, 0, y0, s, 9)
    text(RCON, 0, .425, 'FLIGHT CONTROL', 9)
    for S_, x, y, a, b in ((LCON, -.0835, .40, 0, 0),):
        pass
    for c in CONTROLS:
        S, x, y = c['surf'], c['x'], c['y']
        if c['kind'] == 'toggle':
            text(S, x, y + .0215, c['states'][1], 7.5); text(S, x, y - .0205, c['label'], 7.5)
        elif c['kind'] == 'push':
            text(S, x, y - .0205, c['label'], 7.5)
        elif c['kind'] == 'knob':
            text(S, x, y - .0215, c['label'], 7.5)
            for k in range(11):
                a = np.radians(225 - 27 * k)
                r0, r1 = .0125, .0155
                line(S, [(x + r0 * np.cos(a), y + r0 * np.sin(a)), (x + r1 * np.cos(a), y + r1 * np.sin(a))], 1.6, True)
    # main panel artwork: seams and data plates around the displays
    for i, (_, lab) in enumerate(ICP):
        T = icp_key(i); rect(T, 0, 0, T.w + .003, T.h + .003, (44, 46, 49)); text(T, 0, 0, lab, 10.5)
    for S, t in ((GEARP, 'LDG GEAR'), (AUXP, 'STATUS')):
        rect(S, 0, 0, S.w - .008, S.h - .008, (24, 25, 27), (74, 76, 78))
        text(S, 0, .113, t, 11)
    for i, (_, t) in enumerate(STATUS):
        y = status_y(i); text(AUXP, -.022, y, t, 10.5, 'lm'); line(AUXP, [(-.046, y - .0112), (.046, y - .0112)], .8, False, (58, 60, 62)) if i < len(STATUS) - 1 else None
    text(GEARP, -.036, .078, 'UP', 10.5); text(GEARP, -.034, -.006, 'DOWN', 10.5)
    text(GEARP, 0, -.034, 'N', 9); text(GEARP, -.031, -.072, 'L', 9); text(GEARP, .031, -.072, 'R', 9)
    T = Surface('tag', [0, 0, 0], [0, 1, 0], [0, 0, 1], .062, .030, TAG_AT)
    rect(T, 0, 0, T.w + .003, T.h + .003, (30, 27, 24))
    gold = (196, 164, 92)
    for sg in (-1, 1):                                  # wings
        for k in range(3):
            line(T, [(sg * .0035, .0075 - k * .0014), (sg * (.017 - k * .003), .0092 - k * .0022)], 1.6, False, gold)
    X, Y = mk(T)(0, .0072); d.ellipse([X - 6 * ss, Y - 6 * ss, X + 6 * ss, Y + 6 * ss], outline=gold, width=2 * ss)
    text(T, 0, -.0010, 'OSPREY 01', 11, 'mm', False, gold); text(T, 0, -.0095, '1st HALCYON FS', 7.5, 'mm', False, gold)
    # flight card on the kneeboard
    C = Surface('kbd', [0, 0, 0], [0, 1, 0], [0, 0, 1], .128, .196, KBD_AT)
    ink, pale = (26, 28, 34), (150, 152, 156)
    rect(C, 0, 0, C.w + .004, C.h + .004, (222, 221, 212))
    say = lambda x, y, t, px, col=ink, anchor='lm': text(C, x, y, t, px, anchor, False, col)
    rect(C, 0, .0775, .118, .0105, (40, 44, 52)); say(0, .0775, 'FLIGHT CARD', 13, (222, 221, 212), 'mm')
    y = .066
    for head, rows in (('KHLC  CAPE HALCYON', (('09R / 27L', '12 000 FT  CONC'), ('09L / 27R', '10 000 FT  ASPH'), ('ELEV', '11 FT'))),
                       ('TAKEOFF', (('PARK BRK', 'OFF'), ('CANOPY', 'LOCKED'), ('THROTTLE', 'MIL / MAX'), ('ROTATE', '140 KT'), ('GEAR', 'UP < 250 KT'))),
                       ('APPROACH', (('GEAR', 'DOWN 3 GREEN'), ('FINAL', '150 - 160 KT'), ('PAPI', '2 WHITE 2 RED'), ('SPD BRK', 'AFTER TOUCHDOWN'))),
                       ('FUEL', (('JOKER', '6.0'), ('BINGO', '4.0')))):
        say(-.057, y, head, 10); line(C, [(-.058, y - .0050), (.058, y - .0050)], 1.4, False, ink); y -= .0098
        for a, b in rows:
            say(-.055, y, a, 8.5); say(.055, y, b, 8.5, ink, 'rm'); y -= .0078
        y -= .0032
    img = img.resize((ATLAS, ATLAS), Image.LANCZOS)
    leg = leg.resize((ATLAS, ATLAS), Image.LANCZOS)
    a = np.asarray(img).astype(float)            # wear is added procedurally in the shader
    out = np.dstack([np.clip(a, 0, 255), np.asarray(leg)]).astype('uint8')
    Image.fromarray(out, 'RGBA').save(path)


def panel_quad(B, S, mat=None):
    x, y = S.w / 2, S.h / 2
    c = [(-x, -y), (x, -y), (x, y), (-x, y)]
    if S is MAIN:                               # upper corners follow the glareshield brow
        c = [(-x, -y), (x, -y), (x, y - .085), (x - .125, y), (-x + .125, y), (-x, y - .085)]
    if S.atlas:
        uv = [S.uv(*p) for p in c]
    else:
        uv = [uv_console(S, p[0], p[1], *CON_AT[S.name]) for p in c]
    B.quad_uv([S.p(*p) for p in c], uv, K['ck_panel'])


def toggle(S, x, y, guard=False):
    """Returns (static base, moving lever) for a bat-handle switch. Lever at mid travel."""
    st, mv = MeshBuf(), MeshBuf()
    lathe(st, S.p(x, y, 0), S.n, [(0, .0070), (.0022, .0070), (.0030, .0058), (.0060, .0050), (.0066, .0036)], K['ck_metal'], 12)
    lathe(mv, S.p(x, y, .0050), S.n, [(0, .0020), (.010, .0026), (.016, .0036), (.020, .0030), (.0212, .0010)], K['ck_white'] if not guard else K['ck_metal'], 10)
    if guard:
        for sx in (-1, 1):
            box(st, S.p(x + sx * .0105, y, .011), [.0010, .0125, .011], K['ck_red'], S.R, .0006)
    return st, mv


def knob(S, x, y):
    B = MeshBuf()
    lathe(B, S.p(x, y, 0), S.n, [(0, .0105), (.003, .0105), (.0045, .0088), (.0150, .0082), (.0165, .0070), (.0165, .0005)], K['ck_knob'], 20, caps=False)
    for k in range(10):
        a = 2 * np.pi * k / 10
        c = S.p(x + .0086 * np.cos(a), y + .0086 * np.sin(a), .0095)
        cyl(B, c - S.n * .005, c + S.n * .005, .0012, None, K['ck_knob'], 6)
    box(B, S.p(x, y + .0045, .0168), [.0007, .0035, .0004], K['ck_white'], S.R)
    return B


# ------------------------------------------------------------------ tub
def aperture(s):
    """Half width of the cockpit opening (inside the canopy frame) and rim height at station s."""
    o = A.sill_outline(80)
    ss, y = o[:, 0], o[:, 1]
    ds, dy = np.gradient(ss), np.gradient(y)
    L = np.hypot(ds, dy) + 1e-9
    si, yi = ss + dy / L * .055, y - ds / L * .055
    k = yi > 0
    w = np.interp(s, si[k], yi[k])
    return w, np.array([float(U_body(q, r)) for q, r in zip(np.atleast_1d(s), np.atleast_1d(w))])


def rim(B):
    """Seal strip on the edge of the cockpit opening, all the way round its pointed ends."""
    o = A.sill_outline(72)
    ds, dy = np.gradient(o[:, 0]), np.gradient(o[:, 1])
    L = np.hypot(ds, dy) + 1e-9
    rows = []
    for off, up in ((.043, .004), (.059, .009), (.071, .001), (.075, -.032)):
        s, y = o[:, 0] + dy / L * off, np.maximum(o[:, 1] - ds / L * off, 0)
        rows.append(np.c_[s, y, [float(U_body(q, r)) + up for q, r in zip(s, y)]])
    P = np.stack(rows, 1)
    for sg in (-1, 1):
        B.grid(P * [1, sg, 1], K['ck_grey'])


def tub():
    B = MeshBuf()
    rim(B)
    # side walls: from the aperture rim down to the console tops
    S = np.linspace(2.66, 5.50, 46)
    w, z = aperture(S)
    for sg in (-1, 1):
        rows = []
        for s, y, zr in zip(S, w, z):
            zc = .702
            yc = min(.470, y - .012)
            zr += .003
            rows.append([(s, sg * (y - .016), zr - .002), (s, sg * (y - .020), zr - .035), (s, sg * (yc + .004), lerp(zr, zc, .55)), (s, sg * yc, zc), (s, sg * (yc - .004), zc - .20)])
        B.grid(np.array(rows), K['ck_grey'])
        # structural longeron and stiffeners along the wall
        L = np.array([(s, sg * (min(.470, y - .012) - .002), .745) for s, y in zip(S[8:-10], w[8:-10])])
        tube(B, L, .0075, K['ck_grey'], 8, 0)
        # ribs that follow the wall, a wiring loom clamped to them and the air outlet
        def wall(s, d=0.0):
            y, zr = aperture(np.array([s])); y, zr = y[0], zr[0] + .003; yc = min(.470, y - .012)
            return np.array([(s, sg * (y - .021 - d), zr - .036), (s, sg * (yc + .004 - d), lerp(zr, .702, .55)), (s, sg * (yc - d), .706)])
        ribs = np.arange(3.72, 4.9, .145)
        for s in ribs:
            a, b = wall(s, -.001), wall(s, .0075)
            B.grid(np.stack([a + [-.0085, 0, 0], b + [-.0055, 0, 0], b + [.0055, 0, 0], a + [.0085, 0, 0]], 1), K['ck_grey'])
            for f in (.22, .62):
                c = lerp(b[0], b[1], f); cyl(B, c, c - [0, sg * .0014, 0], .0024, None, K['ck_metal'], 8)
        q = lambda s, f, d: lerp(wall(s, d)[0], wall(s, d)[1], f)
        for f, r, d in ((.80, .0062, .0165), (.93, .0042, .0150)):
            tube(B, np.array([q(s, f + .03 * np.sin(s * 21 + f * 9), d + .002 * np.cos(s * 33)) for s in np.linspace(3.66, 4.93, 36)]), r, K['ck_black'], 8, 0)
        for s in ribs[::2]:
            box(B, q(s, .865, .0165), [.0050, .0072, .0150], K['ck_black'], None, .0015)
        c, n = q(3.95 + .0725 - .145, .36, .004), np.array([0, -sg, 0.0]); t = wall(3.90)[1] - wall(3.90)[0]; t /= np.linalg.norm(t); n = np.cross([1.0, 0, 0], t); n *= np.sign(n[1] * -sg); R = np.stack([[1.0, 0, 0], t, n], 1)
        box(B, c, [.046, .019, .005], K['ck_black'], R, .003)
        for k in range(4):
            box(B, c + R @ np.array([0, -.0125 + k * .0083, .0055]), [.041, .0011, .0028], K['ck_metal'], R, .0004)
    # consoles
    for sg, Sf in ((-1, LCON), (1, RCON)):
        x0, x1, zt = 3.730, 4.630, .705
        # side skin facing the seat and front/back ends
        yi, yo = sg * .298, sg * .472
        P = np.array([[(s, yi, z_) for z_ in (zt - .001, zt - .006, .12)] for s in np.linspace(x0, 4.95, 10)])
        B.grid(P, K['ck_grey'])
        B.grid(np.array([[(x0, yi, zt), (x0, yo, zt)], [(x0, yi, .12), (x0, yo, .12)]]), K['ck_grey'])
        B.grid(np.array([[(x1, yi, zt - .001), (x1, yo, zt - .001)], [(4.95, yi, zt - .001), (4.95, yo, zt - .001)]]), K['ck_black'])
        # rounded edge rail
        tube(B, np.array([(s, yi, zt - .004) for s in np.linspace(x0, 4.95, 6)]), .0055, K['ck_black'], 8, 0)
    # floor, front bulkhead, foot wells
    fl = lambda s: .115 + .10 * smoothstep(3.35, 2.9, s) if s < 3.35 else .115
    B.grid(np.array([[(s, y, fl(s)) for y in (-.300, 0, .300)] for s in np.linspace(2.95, 5.0, 8)]), K['ck_black'])
    for sg in (-1, 1):
        B.grid(np.array([[(s, y, fl(s)) for y in (sg * .300, sg * .458)] for s in np.r_[np.linspace(2.95, 5.0, 8)[:3], 3.737]]), K['ck_black'])
    # their upper edges stay inside the opening, which is narrow this far forward
    inside = lambda s, y: min(y, float(aperture(np.array([s]))[0][0]) - .03)
    B.grid(np.array([[(2.95, sg * (.48 if z_ < .5 else inside(2.95, .48)), z_) for sg in (-1, 1)] for z_ in (.10, .45, .785)]), K['ck_black'])
    for sg in (-1, 1):
        B.grid(np.array([[(s, sg * (.455 if z_ < .5 else inside(s, .455)), z_) for z_ in (.10, .45, .785)] for s in (2.95, 3.10, 3.30, 3.74)]), K['ck_black'])
        B.grid(np.array([[(3.735, y, z_) for y in (sg * .295, sg * .47)] for z_ in (.10, .704)]), K['ck_black'])
    # centre pedestal below the panel
    ped = [(3.50, .60), (3.665, .505), (3.62, .30), (3.42, .20)]
    for sg in (-1, 1):
        B.poly(np.array([(s, sg * .104, z_) for s, z_ in ped]), K['ck_grey'])
    B.grid(np.array([[(s, y, z_) for y in (-.104, .104)] for s, z_ in ped]), K['ck_grey'])
    # rudder pedals
    for sg in (-1, 1):
        for y in (.15,):
            c = np.array([3.20, sg * .175, .335])
            R = np.stack([[0, 1, 0], [.35, 0, .94], [.94, 0, -.35]], 1).astype(float)
            box(B, c, [.050, .075, .008], K['ck_metal'], R, .003)
            for k in range(4):
                box(B, c + R @ np.array([0, -.052 + k * .034, .011]), [.046, .004, .004], K['ck_rubber'], R, .001)
            beam_seg(B, c + [-.01, 0, .06], [3.06, sg * .175, .56], .012, .016, K['ck_metal'])
    # rear bulkhead + deck behind the seat
    s2 = np.r_[np.linspace(4.93, 5.52, 10), 5.57, 5.62, 5.66, 5.69, 5.704]
    w2, z2 = aperture(s2)
    rows = []
    for s, y, zr in zip(s2, w2, z2):
        t = np.linspace(-1, 1, 9)
        rows.append([(s, q * max(y - .014, .001), zr - .015 + .02 * (1 - q * q) * min(1, y / .15)) for q in t])
    B.grid(np.array(rows), K['ck_black'])
    r0 = np.array(rows[0])
    dn = r0.copy(); dn[:, 2] = .10; dn[:, 1] = np.clip(dn[:, 1], -.47, .47)
    B.grid(np.stack([r0, dn]), K['ck_black'])
    # avionics boxes, canopy actuator and seat rail tower on the deck
    zt = float(z2[2])
    box(B, [5.08, -.20, zt + .045], [.085, .10, .035], K['ck_grey'], None, .006)
    box(B, [5.08, .21, zt + .040], [.085, .085, .030], K['ck_black'], None, .006)
    for k in range(5):
        box(B, [5.02 + k * .03, -.20, zt + .084], [.004, .085, .005], K['ck_black'], None, .001)
    cyl(B, [4.99, 0, zt + .05], [5.40, 0, zt + .17], .024, None, K['ck_metal'], 14, bev=.003)
    cyl(B, [5.12, 0, zt + .088], [5.44, 0, zt + .182], .034, None, K['ck_black'], 16, bev=.004)
    for sg in (-1, 1):
        tube(B, [[4.96, sg * .32, zt - .02], [5.1, sg * .30, zt + .05], [5.35, sg * .20, zt + .10], [5.45, sg * .08, zt + .13]], .009, K['ck_black'], 8)
    # grab rails / canopy sill hooks
    for sg in (-1, 1):
        for s in (3.55, 3.95, 4.35, 4.75):
            y, zr = aperture(np.array([s]))
            box(B, [s, sg * (y[0] - .023), zr[0] - .024], [.024, .006, .010], K['ck_black'], None, .002); box(B, [s, sg * (y[0] - .0285), zr[0] - .022], [.010, .0030, .0045], K['ck_metal'], None, .001)
    return B


def glareshield():
    B = MeshBuf()
    S = np.r_[2.518, 2.534, 2.555, 2.576, np.linspace(2.60, 3.44, 18), 3.50, 3.545, 3.565]
    w, z = aperture(S)
    zc = pch([2.518, 2.60, 2.85, 3.15, 3.40, 3.565], [.779, .800, .890, .995, 1.078, 1.108])
    rows = []
    n = 21
    for s, y, zr in zip(S, w, z):
        t = np.linspace(-1, 1, n)
        hump = (1 - np.abs(t) ** 2.6)
        # toward the panel the shield becomes a narrower brow over the displays
        k = float(smoothstep(3.30, 3.56, s))
        yw = lerp(max(y - .008, .001), .372, k)
        ze = lerp(zr + .002, .985, k)
        zz = ze + (float(zc(s)) - ze) * hump
        rows.append(np.c_[np.full(n, s), t * yw, zz])
    P = np.array(rows)
    B.grid(P, K['ck_glare'])
    # rolled lip and underside
    lip = P[-1].copy()
    r1 = lip + [.012, 0, -.006]; r2 = lip + [.010, 0, -.020]; r3 = lip + [-.05, 0, -.024]
    B.grid(np.stack([lip, r1, r2, r3]), K['ck_glare'])
    yy = np.linspace(-.352, .352, n)
    top = np.stack([np.interp(yy, lip[:, 1], r3[:, i]) if i != 1 else yy for i in range(3)], 1) + [0, 0, .004]
    bot = np.array([MAIN.p(q, MAIN.h / 2 - max(0, (abs(q) - .225) / .125) * .085, .0) for q in yy])
    bot[:, 2] = np.minimum(bot[:, 2], top[:, 2])
    B.grid(np.stack([top, bot]), K['ck_black'])
    # side fairings between brow and sill
    for sg in (-1, 1):
        i = 0 if sg < 0 else n - 1
        side = P[:, i]
        low = side.copy(); low[:, 2] = np.minimum(low[:, 2], .80) - .12
        d = np.array([0, sg * .004, 0])
        B.grid(np.stack([side, low]), K['ck_black'], flip=sg < 0)
        B.grid(np.stack([side + d, low + d]), K['ck_black'], flip=sg > 0)
        B.grid(np.array([[side[-1], side[-1] + d], [low[-1], low[-1] + d]]), K['ck_black'], flip=sg < 0)
        # the underside shows through the gap beside the quarter panels
        e = P[12:, :5] if sg < 0 else P[12:, -5:]
        B.grid(e - [0, 0, .004], K['ck_glare'], flip=True)
    return B


def hud():
    """HUD optical unit, combiner frame (static) and the glass plate."""
    B, G = MeshBuf(), MeshBuf()
    # pedestal
    box(B, [3.485, 0, 1.092], [.075, .098, .026], K['ck_black'], None, .010)
    box(B, [3.415, 0, 1.075], [.060, .080, .028], K['ck_black'], None, .012)
    lathe(B, [3.505, 0, 1.116], [0, 0, 1], [(0, .074), (.007, .074), (.007, .064), (.004, .062)], K['ck_black'], 36, caps=False)
    lathe(B, [3.505, 0, 1.118], [0, 0, 1], [(0, .063), (.006, .045), (.0085, .024), (.009, .0005)], K['ck_lens'], 36, caps=False)
    # combiner: curved plate leaning aft at the top
    b0, b1 = np.array([3.462, 0, 1.112]), np.array([3.610, 0, 1.330])
    nu, nv = 21, 13

    def plate(u, v, off):
        # u in [-1,1], v in [0,1]; rounded upper corners
        hw = lerp(.178, .160, v)
        r = .030 / (np.linalg.norm(b1 - b0))
        lim = 1.0
        if v > 1 - r:
            q = (v - (1 - r)) / r
            hw = hw - .030 * (1 - np.sqrt(max(0, 1 - q * q)))
        p = lerp(b0, b1, v)
        bow = .022 * (u * hw / .160) ** 2
        n = np.array([.827, 0, -.562])
        return np.array([p[0] + bow, u * hw * lim, p[2]]) + n * off
    us, vs = np.linspace(-1, 1, nu), np.r_[np.linspace(0, .86, 7), np.linspace(.88, 1, 6)]
    F = np.array([[plate(u, v, .003) for v in vs] for u in us])
    Bk = np.array([[plate(u, v, -.003) for v in vs] for u in us])
    G.grid(F, 0); G.grid(Bk, 0)
    # polished rim
    rim = lambda P: np.vstack([P[0], P[1:, -1], P[-1, ::-1][1:]])
    G.grid(np.stack([rim(F), rim(Bk)]), 1)
    # side posts + base clamp
    for sg in (-1, 1):
        P = np.array([plate(sg * 1.0, v, 0) for v in np.linspace(0, .42, 6)]) + [0, sg * .004, 0]
        rows = []
        for i, p in enumerate(P):
            hw = lerp(.013, .006, i / 5)
            rows.append([p + [-hw, 0, .004], p + [-hw, sg * .004, .004], p + [hw, sg * .004, -.004], p + [hw, 0, -.004]])
        rows = np.array(rows)
        B.grid(np.concatenate([rows, rows[:, :1]], 1), K['ck_black'])
        B.poly(rows[-1], K['ck_black'])
        box(B, [3.478, sg * .168, 1.092], [.024, .016, .024], K['ck_black'], None, .004)
    box(B, [3.462, 0, 1.083], [.012, .160, .029], K['ck_black'], None, .003)
    return B, G


# ------------------------------------------------------------------ seat
SRP = np.array([4.085, 0.0, 0.468])
REC = np.radians(22.0)
S_UP = np.array([np.sin(REC), 0, np.cos(REC)])       # along the seat back
S_FW = np.array([-np.cos(REC), 0, np.sin(REC)])      # forward normal of the seat back
S_RT = np.array([0, 1.0, 0])
SEAT_R = np.stack([S_RT, S_UP, S_FW], 1)


def sp(x, u, f):
    """Seat coordinates: x right, u up the back, f forward of the back tangent plane."""
    return SRP + S_RT * x + S_UP * u + S_FW * f


def cushion(B, c, h, R, mat, puff=.012, n=9, seams=()):
    """Rounded pillow-like box, optional stitched seams across its width."""
    h = np.asarray(h, float)
    th = np.linspace(-1, 1, n)
    for ax in range(3):
        for sg in (-1, 1):
            a, b = (ax + 1) % 3, (ax + 2) % 3
            P = np.zeros((n, n, 3))
            for i, u in enumerate(th):
                for j, v in enumerate(th):
                    q = np.zeros(3)
                    q[ax] = sg; q[a] = u; q[b] = v
                    # superellipsoid projection keeps edges soft
                    e = 5.0
                    r = (np.abs(q) ** e).sum() ** (1 / e)
                    q = q / r * h
                    m = (1 - u * u) * (1 - v * v)
                    q[ax] += sg * puff * m
                    for s0, dep in seams:
                        q[ax] -= sg * dep * np.exp(-((q[1] - s0) / .006) ** 2) * (1 - u ** 8) if ax == 2 else 0
                    P[i, j] = np.asarray(c, float) + R @ q
            B.grid(P, mat, flip=sg * np.linalg.det(R) < 0)


def seat():
    B = MeshBuf()
    m = K
    # back structure and rails
    box(B, sp(0, .40, -.055), [.215, .50, .030], m['ck_black'], SEAT_R, .010)
    for sg in (-1, 1):
        box(B, sp(sg * .225, .32, -.060), [.014, .54, .050], m['ck_grey'], SEAT_R, .004)
        box(B, sp(sg * .180, .36, -.110), [.020, .58, .022], m['ck_metal'], SEAT_R, .004)
        # side armour of the pan with the firing-handle housing
        box(B, SRP + [-.205, sg * .232, -.045], [.235, .016, .085], m['ck_black'], None, .008)
        box(B, SRP + [-.20, sg * .236, .045], [.17, .012, .020], m['ck_grey'], None, .006)
        # ejection handles, yellow/black loops on both sides of the pan front
        lp = [SRP + [-.375, sg * .238, -.02], SRP + [-.395, sg * .240, .045], SRP + [-.425, sg * .238, .095], SRP + [-.455, sg * .236, .075], SRP + [-.450, sg * .238, .010], SRP + [-.420, sg * .238, -.040]]
        tube(B, lp, .0095, m['ck_yellow'], 10, 26)
    # headrest / parachute container
    box(B, sp(0, .845, -.030), [.150, .125, .062], m['ck_black'], SEAT_R, .022)
    cushion(B, sp(0, .830, .036), [.105, .070, .022], SEAT_R, m['ck_cushion'], .006)
    for sg in (-1, 1):
        box(B, sp(sg * .168, .850, -.045), [.022, .150, .075], m['ck_grey'], SEAT_R, .008)      # pitot/drogue towers
        cyl(B, sp(sg * .168, .985, -.045), sp(sg * .168, 1.045, -.045), .013, .009, m['ck_metal'], 12, bev=.002)
        box(B, sp(sg * .195, .60, -.02), [.010, .16, .030], m['ck_black'], SEAT_R, .004)
    # back and pan cushions
    cushion(B, sp(0, .33, .002), [.185, .27, .026], SEAT_R, m['ck_cushion'], .010, 13, seams=((-.13, .006), (0.0, .006), (.13, .006)))
    PR = np.stack([[0, 1, 0], [-.990, 0, .139], [.139, 0, .990]], 1).astype(float)     # pan inclined 8 deg
    cushion(B, SRP + [-.235, 0, -.012], [.195, .225, .036], PR, m['ck_cushion'], .010, 13, seams=((-.07, .006), (.07, .006)))
    box(B, SRP + [-.21, 0, -.085], [.215, .24, .045], m['ck_black'], PR, .012)
    box(B, SRP + [-.15, 0, -.22], [.17, .18, .10], m['ck_black'], None, .015)
    # rails down to the floor
    for sg in (-1, 1):
        box(B, SRP + [.09, sg * .15, -.10], [.030, .022, .26], m['ck_metal'], None, .004)
    # emergency oxygen bottle on the left side
    cyl(B, SRP + [-.05, -.262, -.075], SRP + [-.30, -.262, -.055], .024, None, m['ck_olive'], 16, bev=.008)
    return B


# ------------------------------------------------------------------ stick and throttles
STICK_P = np.array([3.880, 0.385, 0.722])
THR_P = np.array([3.905, -0.385, 0.640])


def stick():
    """Side-stick grip (B-8 style shape), pivot at the console."""
    B, Bs = MeshBuf(), MeshBuf()
    lathe(Bs, STICK_P + [0, 0, -.018], [0, 0, 1], [(0, .052), (.006, .050), (.010, .040), (.022, .030)], K['ck_rubber'], 22)
    path = np.array([[0, 0, 0], [0, 0, .03], [.004, 0, .055], [-.004, 0, .085], [-.012, 0, .115], [-.022, 0, .145], [-.032, 0, .165]])
    wa = [.013, .015, .019, .0185, .0175, .021, .017]      # lateral
    wb = [.013, .017, .026, .024, .022, .030, .024]        # fore-aft
    t = np.linspace(0, 1, 7); tt = np.linspace(0, 1, 25)
    q = np.stack([spl(t, path[:, i])(tt) for i in range(3)], 1)
    a_, b_ = pch(t, wa)(tt), pch(t, wb)(tt)
    th = np.linspace(0, 2 * np.pi, 19)
    P = np.array([[STICK_P + q[i] + [np.cos(x) * b_[i], np.sin(x) * a_[i], -.25 * np.cos(x) * b_[i] * (i / 24)] for x in th] for i in range(25)])
    B.grid(P, K['ck_black'])
    B.fan(P[-1][:-1], K['ck_black'])
    top = STICK_P + q[-1]
    # trim hat, pickle button, trigger, paddle
    lathe(B, top + [.004, .006, .002], [.35, .1, 1], [(0, .0060), (.006, .0045), (.007, .0075), (.010, .0070), (.011, .003)], K['ck_metal'], 12)
    lathe(B, top + [.002, -.010, .001], [.35, -.2, 1], [(0, .0045), (.004, .0045), (.005, .003)], K['ck_red'], 12)
    tr = [STICK_P + [-.030, 0, .112], STICK_P + [-.046, 0, .118], STICK_P + [-.050, 0, .132], STICK_P + [-.044, 0, .146]]
    tube(B, tr, .0048, K['ck_metal'], 8)
    tube(B, [STICK_P + [-.022, .004, .055], STICK_P + [-.034, .008, .045], STICK_P + [-.036, .010, .025]], .0042, K['ck_black'], 8)
    return B, Bs


def throttle(side):
    """One throttle lever (-1 left, +1 right); rotates about THR_P."""
    B = MeshBuf()
    y = THR_P[1] + side * .021
    beam_seg(B, [THR_P[0], y, THR_P[2]], [THR_P[0], y, THR_P[2] + .125], .0045, .012, K['ck_metal'])
    # grip: rounded, slightly hooked, with thumb switches on the inboard face
    c = np.array([THR_P[0], y + side * .004, THR_P[2] + .150])
    th = np.linspace(0, 2 * np.pi, 17)
    rows = []
    for t in np.linspace(-1, 1, 11):
        w = np.sqrt(max(0, 1 - abs(t) ** 4))
        rows.append([c + [np.sin(a) * .023 * w + .004 * t, t * .019, np.cos(a) * .028 * w] for a in th])
    B.grid(np.array(rows), K['ck_black'])
    for k in range(3):
        cc = c + [-.020 + k * .004, 0, .010 - k * .013]
        box(B, cc, [.0045, .006, .0040], K['ck_metal'] if k % 2 else K['ck_grey'], None, .0012)
    if side > 0:
        lathe(B, c + [0, .018, .004], [0, 1, 0], [(0, .0085), (.004, .0085), (.006, .006)], K['ck_grey'], 14)
        lathe(B, c + [-.008, .018, -.012], [0, 1, 0], [(0, .0055), (.005, .005), (.006, .003)], K['ck_red'], 12)
    return B


def throttle_quadrant():
    B = MeshBuf()
    for sg in (-1, 0, 1):
        box(B, [3.905, THR_P[1] + sg * .042, .712], [.105, .006 if sg else .012, .010], K['ck_black'], None, .003)
    # detent markers: idle, mil, afterburner
    for a, w in ((-32, .030), (8, .030), (20, .030)):
        x = THR_P[0] - np.sin(np.radians(a)) * .125
        box(B, [x, THR_P[1] - .050, .7225], [.0012, .008, .0008], K['ck_white'])
    return B


def gear_handle():
    """Wheel-shaped landing gear lever on the left quarter panel; pivots about its base."""
    B, Bs = MeshBuf(), MeshBuf()
    S = GEARP
    p = S.p(0, .030, .006)
    d = S.n * .92 + S.u * .39; d /= np.linalg.norm(d)
    beam_seg(B, p, p + d * .058, .0035, .0060, K['ck_metal'])
    c = p + d * .066
    lathe(B, c - S.r * .008, S.r, [(0, .010), (.0015, .0165), (.006, .0185), (.010, .0185), (.0145, .0165), (.016, .010)], K['ck_red'], 26)
    box(Bs, S.p(0, .034, .003), [.010, .052, .003], K['ck_black'], S.R, .001)
    # three down-and-locked lamps + transit lamp housing
    for i, (x, y) in enumerate(((0, -.050), (-.015, -.072), (.015, -.072))):
        lathe(Bs, S.p(x, y, 0), S.n, [(0, .0062), (.003, .0062), (.003, .0048)], K['ck_black'], 14, caps=False)
    return B, Bs, p


GEARP = Surface('gearp', [3.628, -.405, .845], [-.36, .933, 0], [-np.sin(TILT), 0, np.cos(TILT)], .112, .262, (1420, 4))
AUXP = Surface('auxp', [3.628, .405, .845], [.36, .933, 0], [-np.sin(TILT), 0, np.cos(TILT)], .112, .262, (1420, 540))


# pilot's kneeboard and name tag: placed in parts_pilot, printed with the panel artwork
KBD_AT = (4, 1600)
TAG_AT = (300, 1600)        # name tag on the vest


# annunciators on the right: part name behind `lamp_st_`, engraved legend
STATUS = (('apu', 'APU'), ('genl', 'GEN L'), ('genr', 'GEN R'), ('hyd', 'HYD PRESS'), ('canopy', 'CANOPY'), ('park', 'PARK BRK'), ('nws', 'NOSE STEER'), ('spd', 'SPD BRAKE'), ('ap', 'AUTOPILOT'))


def status_y(i):
    return .088 - .0232 * i


def lamps():
    """Emissive indicator lenses, each its own mesh id via metadata."""
    out = []
    S = GEARP
    for name, x, y in (('lamp_gear_n', 0, -.050), ('lamp_gear_l', -.015, -.072), ('lamp_gear_r', .015, -.072)):
        B = MeshBuf()
        lathe(B, S.p(x, y, .0008), S.n, [(0, .0049), (.0022, .0044), (.0034, .0020), (.0036, .0002)], K['ck_lamp'], 14, caps=False)
        out.append((name, B))
    for i, (n, _) in enumerate(STATUS):
        B = MeshBuf(); box(B, AUXP.p(-.036, status_y(i), .0030), [.0085, .0052, .0016], K['ck_lamp'], AUXP.R, .0008); out.append(('lamp_st_' + n, B))
    B = MeshBuf()
    box(B, MAIN.p(-.232, .118, .006), [.024, .0085, .003], K['ck_lamp'], MAIN.R, .001); out.append(('lamp_caution', B))
    B = MeshBuf()
    box(B, MAIN.p(.232, .118, .006), [.024, .0085, .003], K['ck_lamp'], MAIN.R, .001); out.append(('lamp_warning', B))
    return out


def build():
    """Returns static UVMesh, dict of moving meshes with pivots, screens, glass, metadata."""
    st, scr = UVMesh(), UVMesh()
    st.merge(tub()); st.merge(glareshield())
    panel_quad(st, MAIN); panel_quad(st, LCON); panel_quad(st, RCON)
    # panel shell: rim, lower face down to the pedestal, side cheeks
    x, y = MAIN.w / 2, MAIN.h / 2
    c = [(x, y - .085), (x, -y), (-x, -y), (-x, y - .085)]
    st.grid(np.array([[MAIN.p(a, b, 0) for a, b in c], [MAIN.p(a, b, -.05) for a, b in c]]), K['ck_black'])
    low = np.array([[MAIN.p(a, -y, 0), MAIN.p(a, -y, 0) + [.012, 0, -.085], [3.48, a, .50]] for a in np.linspace(-.105, .105, 3)])
    st.grid(low, K['ck_black'])
    displays(st, scr)
    for S in (GEARP, AUXP):
        st.merge(_plain_panel(S))
    for i in range(len(STATUS)):
        box(st, AUXP.p(-.036, status_y(i), .0012), [.0108, .0074, .0014], K['ck_black'], AUXP.R, .0008)
    moving = {}
    for c in CONTROLS:
        S = c['surf']
        if c['kind'] == 'toggle':
            b, m = toggle(S, c['x'], c['y'], c.get('guard', False))
            st.merge(b); moving['sw_' + c['id']] = (m, S.p(c['x'], c['y'], .005), S.r)
        elif c['kind'] == 'knob':
            moving['sw_' + c['id']] = (knob(S, c['x'], c['y']), S.p(c['x'], c['y'], 0), S.n)
        else:
            B = MeshBuf()
            box(B, S.p(c['x'], c['y'], .005), [.009, .009, .005], K['ck_button'], S.R, .002)
            st.merge(B)
    for i, (id, lab) in enumerate(ICP):
        T = icp_key(i); c = [(-.0116, -.0076), (.0116, -.0076), (.0116, .0076), (-.0116, .0076)]
        box(st, MAIN.p(*icp_at(i), .005), [.0125, .0085, .005], K['ck_button'], MAIN.R, .0008); st.quad_uv([T.p(*p) for p in c], [T.uv(*p) for p in c], K['ck_panel'])
    g, gs, gp = gear_handle(); st.merge(gs); moving['gear_lever'] = (g, gp, GEARP.r)
    sk, sb = stick(); st.merge(sb); moving['stick'] = (sk, STICK_P, np.array([0, 1.0, 0]))
    st.merge(throttle_quadrant())
    for n, sd in (('throttle_l', -1), ('throttle_r', 1)):
        moving[n] = (throttle(sd), THR_P, np.array([0, 1.0, 0]))
    h, glass = hud(); st.merge(h)
    return st, scr, moving, glass


def _plain_panel(S):
    B = UVMesh()
    box(B, S.c - S.n * .0065, [S.w / 2, S.h / 2, .006], K['ck_black'], S.R, .002)
    panel_quad(B, S)
    return B


def metadata():
    d = {'eye': EYE.tolist(), 'displays': {}, 'controls': [], 'srp': SRP.tolist()}
    for n, (x, y, w, h, m, b) in DISPLAYS.items():
        d['displays'][n] = dict(c=MAIN.p(x, y, .006).tolist(), r=MAIN.r.tolist(), u=MAIN.u.tolist(), w=w, h=h)
    for c in CONTROLS:
        S = c['surf']
        d['controls'].append(dict(id=c['id'], kind=c['kind'], p=S.p(c['x'], c['y'], .012).tolist(), n=S.n.tolist(), states=c['states'], label=c['label']))
    for i, (id, lab) in enumerate(ICP):
        x, y = icp_at(i)
        d['controls'].append(dict(id=id, kind='push', p=MAIN.p(x, y, .010).tolist(), n=MAIN.n.tolist(), states=None, label=lab))
    d['controls'].append(dict(id='gear', kind='lever', p=GEARP.p(0, .04, .05).tolist(), n=GEARP.n.tolist(), states=['UP', 'DOWN'], label='LDG GEAR'))
    return d
