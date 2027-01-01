"""Crew station of the Su-57, after published descriptions and photographs: two 15-inch landscape displays side by side, a small
third one low on the right, a control unit with its own little display under the wide head-up display, a stand-by instrument in
the upper right corner, a centre stick, throttles on the left console and a K-36D-5 type ejection seat with its two boom tubes.

Dimensions of the panel and the place of single switches are not public; they are estimates. The eye point was measured: it is
where the helmet stands in the reference photograph. Every control drives a simulated system."""
import numpy as np
import shape
from shape import *
import parts_cockpit as PC
from parts_cockpit import K, CK_MATS, ATLAS, PPM, Surface, UVMesh, bevel_frame, toggle, knob, cushion
from parts_gear import box, cyl, lathe, tube, beam_seg
import body as BD
import stencil_font

EYE = np.array([4.285, 0.0, 1.195])
REC = np.radians(26.0)
SRP = EYE + [-.165, 0, -.806]
S_UP = np.array([np.sin(REC), 0, np.cos(REC)]); S_FW = np.array([-np.cos(REC), 0, np.sin(REC)]); S_RT = np.array([0, 1.0, 0])
SEAT_R = np.stack([S_RT, S_UP, S_FW], 1)
STICK_P = np.array([3.640, 0.0, 0.070])                  # foot of the column
GRIP = np.array([3.872, 0.0, 0.640])                     # lower end of the grip
THR_P = np.array([3.985, -0.385, 0.500])
FLOOR, CON_Z = .025, .615


def sp(x, u, f): return SRP + S_RT * x + S_UP * u + S_FW * f


# the pilot and the shared builders of parts_pilot read these names
for _n in ('EYE', 'SRP', 'S_UP', 'S_FW', 'S_RT', 'STICK_P', 'THR_P', 'sp'): setattr(PC, _n, globals()[_n])

TILT = np.radians(17.0)
MAIN = Surface('main', [3.579, 0, .764], [0, 1, 0], [-np.sin(TILT), 0, np.cos(TILT)], .740, .420, (4, 4))
LCON = Surface('lcon', [4.265, -.385, CON_Z], [0, 1, 0], [-1, 0, 0], .170, .900, None)
RCON = Surface('rcon', [4.265, .385, CON_Z], [0, 1, 0], [-1, 0, 0], .170, .900, None)
CON_AT = {'lcon': (4, 856), 'rcon': (4, 1208)}
_t = np.radians(20); UFC = Surface('ufc', [3.640, 0, .986], [0, 1, 0], [-np.sin(_t), 0, np.cos(_t)], .200, .066, (1492, 4))
_t = np.radians(34); _g = np.array([-np.sin(_t), 0, np.cos(_t)])
GEARP = Surface('gearp', [3.706, -.338, .534], [0, 1, 0], _g, .150, .128, (1492, 144))
LOWR = Surface('lowr', [3.706, .338, .534], [0, 1, 0], _g, .150, .128, (1492, 408))
_t = np.radians(28); PED = Surface('ped', [3.652, 0, .508], [0, 1, 0], [-np.sin(_t), 0, np.cos(_t)], .172, .112, (284, 1700))

# displays: centre on their surface, active size, material, width of the bezel
DISPLAYS = {
    'mfd_l': (MAIN, -.1775, .018, .3048, .2286, 'scr_pmfd', .0195), 'mfd_r': (MAIN, .1775, .018, .3048, .2286, 'scr_smfd_l', .0195),
    'mfd_c': (LOWR, 0, .004, .120, .090, 'scr_smfd_c', .0125), 'ufd': (UFC, -.050, 0, .088, .046, 'scr_ufd_l', .006), 'isi': (MAIN, .292, .1815, .060, .045, 'scr_ufd_r', .0065),
}

CONTROLS = []
def control(id, kind, surf, x, y, label, states, ru, rs=None, **kw): CONTROLS.append(dict(id=id, kind=kind, surf=surf, x=x, y=y, label=label, states=states, ru=ru, rs=rs, **kw))


control('batt', 'toggle', LCON, -.045, -.135, 'BATT', ['OFF', 'ON'], 'АККУМ', 'ВКЛ')
control('gen_l', 'toggle', LCON, -.010, -.135, 'GEN L', ['OFF', 'ON'], 'ГЕН ЛЕВ', 'ВКЛ')
control('gen_r', 'toggle', LCON, .025, -.135, 'GEN R', ['OFF', 'ON'], 'ГЕН ПРАВ', 'ВКЛ')
control('apu', 'toggle', LCON, .058, -.135, 'APU', ['OFF', 'RUN'], 'ВСУ', 'ПУСК')
control('eng_l', 'toggle', LCON, -.030, -.230, 'ENG L', ['OFF', 'RUN'], 'ДВИГ ЛЕВ', 'ЗАПУСК', guard=True)
control('eng_r', 'toggle', LCON, .030, -.230, 'ENG R', ['OFF', 'RUN'], 'ДВИГ ПРАВ', 'ЗАПУСК', guard=True)
control('nav_lt', 'toggle', LCON, -.045, -.330, 'NAV', ['OFF', 'ON'], 'АНО', 'ВКЛ')
control('strobe', 'toggle', LCON, -.010, -.330, 'A-COLL', ['OFF', 'ON'], 'МАЯК', 'ВКЛ')
control('form_lt', 'toggle', LCON, .025, -.330, 'FORM', ['OFF', 'ON'], 'СТРОЙ', 'ВКЛ')
control('ldg_lt', 'toggle', LCON, .058, -.330, 'LDG/TAXI', ['OFF', 'ON'], 'ФАРЫ', 'ВКЛ')
control('tvc', 'toggle', LCON, -.030, -.410, 'THRUST VECTOR', ['OFF', 'AUTO'], 'УВТ', 'АВТ')
control('pbrake', 'toggle', LCON, .035, -.410, 'PARK BRK', ['OFF', 'SET'], 'СТОЯН ТОРМ', 'ВКЛ')
control('canopy', 'toggle', RCON, -.035, -.150, 'CANOPY', ['CLOSE', 'OPEN'], 'ФОНАРЬ', 'ОТКР', guard=True)
control('ap', 'push', RCON, .030, -.150, 'A/P', ['OFF', 'ON'], 'САУ')
control('kn_hud', 'knob', RCON, -.045, -.245, 'HUD', None, 'ШКС')
control('kn_mfd', 'knob', RCON, .000, -.245, 'DISPLAYS', None, 'МФИ')
control('kn_flood', 'knob', RCON, .045, -.245, 'FLOOD', None, 'ЗАЛИВ')
control('kn_panel', 'knob', RCON, -.022, -.335, 'CONSOLE', None, 'ПУЛЬТЫ')
control('ecs', 'toggle', RCON, .040, -.335, 'CABIN PRESS', ['DUMP', 'NORM'], 'СКВ', 'НОРМ')
# keys of the control unit under the head-up display
ICP = [('icp_hud', 'HUD', 'ИЛС'), ('icp_dcl', 'DCLT', 'СБРОС'), ('icp_cat', 'CAUT', 'ОТКАЗ'), ('icp_wpp', 'STPT-', 'ППМ-'), ('icp_wpn', 'STPT+', 'ППМ+'), ('icp_map', 'MAP', 'КАРТА'), ('icp_att', 'ATT', 'КРЕН'), ('icp_alt', 'ALT', 'ВЫС'), ('icp_hdg', 'HDG', 'КУРС')]
ICP_AT = (284, 1640)
KBD_AT, TAG_AT, SEAT_AT = (4, 1560), (284, 1564), (420, 1564)
for _n in ('KBD_AT', 'TAG_AT'): setattr(PC, _n, globals()[_n])


def icp_at(i): return .022 + (i % 3) * .0285, (1 - i // 3) * .0195


def icp_key(i): x, y = icp_at(i); return Surface('key', UFC.p(x, y, .0092), UFC.r, UFC.u, .0216, .0136, (ICP_AT[0] + i * 50, ICP_AT[1]))


# annunciators on the pedestal: part name behind `lamp_st_`, legend
STATUS = (('apu', 'ВСУ'), ('genl', 'ГЕН Л'), ('genr', 'ГЕН П'), ('hyd', 'ГИДРО'), ('canopy', 'ФОНАРЬ'), ('park', 'СТ ТОРМ'), ('nws', 'МРК'), ('spd', 'ТОРМОЗ'), ('ap', 'САУ'))
def status_at(i): return (i % 3 - 1) * .0535, .030 - (i // 3) * .0325


# ------------------------------------------------------------------ panel artwork
def draw_atlas(path=None):
    """RGB: painted albedo, A: legends lit from behind."""
    from PIL import Image, ImageDraw, ImageFont
    ss = 2; W = ATLAS * ss; img, leg = Image.new('RGB', (W, W), (30, 31, 33)), Image.new('L', (W, W), 0); d, e = ImageDraw.Draw(img), ImageDraw.Draw(leg)
    font = lambda px: ImageFont.truetype(stencil_font.path(), int(px * ss)); WHITE = (222, 224, 216)

    def mk(S):
        if S.atlas: ax, ay = S.atlas; return lambda x, y: ((ax + (x + S.w / 2) * PPM) * ss, (ay + (S.h / 2 - y) * PPM) * ss)
        ax, ay = CON_AT[S.name]; return lambda x, y: ((ax + (y + S.h / 2) * PPM) * ss, (ay + (x + S.w / 2) * PPM) * ss)

    def text(S, x, y, s, px, anchor='mm', lit=True, col=WHITE):
        f = font(px * 1.18); X, Y = mk(S)(x, y)
        if S.atlas:
            d.text((X, Y), s, font=f, fill=col, anchor=anchor)
            if lit: e.text((X, Y), s, font=f, fill=255, anchor=anchor)
        else:
            bb = f.getbbox(s, anchor='lt'); t = Image.new('L', (int(bb[2]) + 8, int(bb[3]) + 8), 0); ImageDraw.Draw(t).text((4, 4), s, font=f, fill=255, anchor='lt'); t = t.rotate(-90, expand=True); o = (int(X - t.width / 2), int(Y - t.height / 2)); img.paste(Image.new('RGB', t.size, col), o, t)
            if lit: leg.paste(255, o, t)

    def line(S, P, w=1.2, lit=False, col=WHITE):
        q = [mk(S)(*p) for p in P]; d.line(q, fill=col, width=max(1, int(w * ss)), joint='curve')
        if lit: e.line(q, fill=255, width=max(1, int(w * ss)))

    def rect(S, x, y, w, h, col, outline=None, lw=1.2):
        a, b = mk(S)(x - w / 2, y - h / 2), mk(S)(x + w / 2, y + h / 2); d.rounded_rectangle([min(a[0], b[0]), min(a[1], b[1]), max(a[0], b[0]), max(a[1], b[1])], radius=5 * ss, fill=col, outline=outline, width=int(lw * ss))
    BASE, PLATE, EDGE = (41, 45, 49), (29, 32, 35), (86, 92, 96)
    for S in (MAIN, LCON, RCON, GEARP, LOWR, PED, UFC): rect(S, 0, 0, S.w + .002, S.h + .002, BASE)

    def sub(S, x0, x1, y0, y1, title=None):
        rect(S, (x0 + x1) / 2, (y0 + y1) / 2, x1 - x0 - .004, y1 - y0 - .004, PLATE, EDGE)
        for sx in (x0 + .010, x1 - .010):
            for yy in (y0 + .008, y1 - .008):
                X, Y = mk(S)(sx, yy); r = 2.6 * ss; d.ellipse([X - r * 1.6, Y - r * 1.6, X + r * 1.6, Y + r * 1.6], fill=(126, 126, 122)); d.line([X - r, Y - r, X + r, Y + r], fill=(20, 20, 20), width=ss * 2)
        if title: text(S, (x0 + x1) / 2, y1 - .012, title, 10)
    h = .083
    for S, rows in ((LCON, ((.200, .445, None), (-.080, .195, None), (-.178, -.084, 'ЭЛЕКТРОСИСТЕМА'), (-.280, -.182, 'ЗАПУСК ДВИГАТЕЛЕЙ'), (-.372, -.284, 'ВНЕШНИЙ СВЕТ'), (-.448, -.376, None))),
                    (RCON, ((.240, .445, 'СВЯЗЬ'), (.020, .236, 'НАВИГАЦИЯ'), (-.096, .016, None), (-.195, -.100, 'ФОНАРЬ   САУ'), (-.292, -.199, 'ПОДСВЕТ'), (-.385, -.296, None)))):
        for y0, y1, t in rows: sub(S, -h, h, y0, y1, t)
    text(LCON, 0, .420, 'УПРАВЛЕНИЕ ДВИГАТЕЛЯМИ', 8); text(LCON, -.066, .245, 'МГ', 9); text(LCON, -.066, .345, 'МАКС', 9); text(LCON, -.066, .385, 'ФОРСАЖ', 9)
    for c in CONTROLS:
        S, x, y = c['surf'], c['x'], c['y']
        if c['kind'] == 'toggle': text(S, x, y + .0215, c['rs'], 7.5); text(S, x, y - .0205, c['ru'], 7.5)
        else:
            text(S, x, y - (.0205 if c['kind'] == 'push' else .0215), c['ru'], 7.5)
            if c['kind'] == 'knob':
                for k in range(11): a = np.radians(225 - 27 * k); line(S, [(x + .0125 * np.cos(a), y + .0125 * np.sin(a)), (x + .0155 * np.cos(a), y + .0155 * np.sin(a))], 1.6, True)
    # radio and navigation units on the right console: windows, key pads and knobs are printed plates with modelled keys on them
    for k, t in enumerate(('КАНАЛ', 'ГРОМК')): text(RCON, -.045 + k * .09, .262, t, 7.5)
    text(RCON, -.050, .205, 'ППМ', 7.5); text(RCON, .050, .205, 'АЭР', 7.5)
    # main panel: joints of its plates and the lamps
    for x in (-.358, 0, .358): line(MAIN, [(x, -.204), (x, .150)], 1.0, False, (22, 24, 26))
    line(MAIN, [(-.366, -.122), (.366, -.122)], 1.0, False, (22, 24, 26)); line(MAIN, [(-.366, .156), (.366, .156)], 1.0, False, (22, 24, 26))
    for x, t in ((-.245, 'ВНИМАНИЕ'), (-.160, 'ОПАСНО')): text(MAIN, x, .1680, t, 7)
    for x in (-.36, .36):
        for y in (-.20, -.13, .14):
            X, Y = mk(MAIN)(x, y); r = 2.6 * ss; d.ellipse([X - r * 1.6, Y - r * 1.6, X + r * 1.6, Y + r * 1.6], fill=(126, 126, 122))
    for S in (GEARP, LOWR, PED, UFC): rect(S, 0, 0, S.w - .006, S.h - .006, PLATE, EDGE)
    text(GEARP, -.040, .050, 'ШАССИ', 10.5); text(GEARP, -.040, .026, 'УБР', 9); text(GEARP, -.040, -.044, 'ВЫП', 9); text(GEARP, .036, .020, 'НОС', 8); text(GEARP, .016, -.032, 'ЛЕВ', 8); text(GEARP, .056, -.032, 'ПРАВ', 8)
    for i, (_, t) in enumerate(STATUS): x, y = status_at(i); text(PED, x, y - .0118, t, 8)
    for i, (_, _, t) in enumerate(ICP): T = icp_key(i); rect(T, 0, 0, T.w + .003, T.h + .003, (50, 54, 58)); text(T, 0, 0, t, 9.5)
    # leather tag on the vest: a winged badge without any unit
    T = Surface('tag', [0, 0, 0], [0, 1, 0], [0, 0, 1], .062, .030, TAG_AT); rect(T, 0, 0, T.w + .003, T.h + .003, (34, 31, 27)); gold = (196, 164, 92)
    for sg in (-1, 1):
        for k in range(3): line(T, [(sg * .0045, .003 - k * .002), (sg * (.022 - k * .004), .006 - k * .003)], 2.0, False, gold)
    X, Y = mk(T)(0, .002); d.ellipse([X - 7 * ss, Y - 7 * ss, X + 7 * ss, Y + 7 * ss], outline=gold, width=2 * ss)
    # warning plate of the seat
    T = Surface('seat', [0, 0, 0], [0, 1, 0], [0, 0, 1], .090, .022, SEAT_AT); rect(T, 0, 0, T.w + .003, T.h + .003, (150, 24, 20)); text(T, 0, 0, 'К-36Д-5', 15, 'mm', False, (238, 236, 228))
    # flight card on the kneeboard, with the speeds of the simulated aircraft
    C = Surface('kbd', [0, 0, 0], [0, 1, 0], [0, 0, 1], .128, .196, KBD_AT); ink = (26, 28, 34); rect(C, 0, 0, C.w + .004, C.h + .004, (222, 221, 212))
    say = lambda x, y, t, px, col=ink, anchor='lm': text(C, x, y, t, px, anchor, False, col)
    rect(C, 0, .0775, .118, .0105, (40, 44, 52)); say(0, .0775, 'КАРТА ПОЛЁТА', 13, (222, 221, 212), 'mm'); y = .066
    for head, rows in (('KHLC  CAPE HALCYON', (('09R / 27L', '3660 М'), ('09L / 27R', '3050 М'), ('ПРЕВЫШЕНИЕ', '3 М'))), ('ВЗЛЁТ', (('СТОЯН ТОРМОЗ', 'ВЫКЛ'), ('ФОНАРЬ', 'ЗАКРЫТ'), ('РУД', 'МАКС / ФОРСАЖ'), ('ПОДЪЁМ НОСА', '250 КМ/Ч'), ('ШАССИ', '< 450 КМ/Ч'))),
                       ('ПОСАДКА', (('ШАССИ', '3 ЗЕЛЁНЫЕ'), ('ГЛИССАДА', '270-290 КМ/Ч'), ('КАСАНИЕ', '240 КМ/Ч'), ('ТОРМОЗ', 'ПОСЛЕ КАСАНИЯ'))), ('ТОПЛИВО', (('ОСТАТОК АВАР.', '1500 КГ'),))):
        say(-.057, y, head, 10); line(C, [(-.058, y - .0050), (.058, y - .0050)], 1.4, False, ink); y -= .0098
        for a, b in rows: say(-.055, y, a, 8.5); say(.055, y, b, 8.5, ink, 'rm'); y -= .0078
        y -= .0032
    a = np.dstack([np.asarray(img.resize((ATLAS, ATLAS), Image.LANCZOS)), np.asarray(leg.resize((ATLAS, ATLAS), Image.LANCZOS))]).astype('uint8')
    if path: Image.fromarray(a, 'RGBA').save(path)
    return a


# ------------------------------------------------------------------ opening
def opening():
    """Plan outline of the cockpit opening in the skin, right half closed along the centre line; convex."""
    from scipy.spatial import ConvexHull
    s = np.linspace(2.80, 4.90, 36); P = np.vstack([np.c_[s, canopy_w(s) - .035], [[2.80, -.05], [4.90, -.05]]]); return P[ConvexHull(P).vertices]


_op = opening(); _op = _op[_op[:, 1] > 0]; _op = _op[np.argsort(_op[:, 0])]


def aperture(s): s = np.atleast_1d(np.asarray(s, float)); w = np.interp(s, _op[:, 0], _op[:, 1]); return w, np.array([float(U(a, b)) for a, b in zip(s, w)])


def panel_quad(B, S, c=None):
    x, y = S.w / 2, S.h / 2; c = c or [(-x, -y), (x, -y), (x, y), (-x, y)]
    uv = [S.uv(*p) for p in c] if S.atlas else [((CON_AT[S.name][0] + (p[1] + S.h / 2) * PPM) / ATLAS, (CON_AT[S.name][1] + (p[0] + S.w / 2) * PPM) / ATLAS) for p in c]
    B.quad_uv([S.p(*p) for p in c], uv, K['ck_panel'])


MAIN_C = [(-.37, -.21), (.37, -.21), (.37, .135), (.335, .21), (-.335, .21), (-.37, .135)]


def rim(B):
    """Seal strip on the edge of the opening."""
    s = _op[:, 0]; t = np.gradient(_op, axis=0); n = np.stack([-t[:, 1], t[:, 0]], 1); n /= np.linalg.norm(n, axis=1)[:, None]; n *= np.sign(n[:, 1:2]) * 1.0
    rows = []
    for off, up in ((.014, .004), (-.002, .010), (-.014, .002), (-.018, -.034)):
        q = _op + n * off; rows.append(np.c_[q, [float(U(a, b)) + up for a, b in q]])
    P = np.stack(rows, 1)
    for sg in (-1, 1): B.grid(P * [1, sg, 1], K['ck_grey'])
    for s0, sg in ((2.80, -1), (4.90, 1)):
        w = float(np.interp(s0, _op[:, 0], _op[:, 1])) + .014; y = np.linspace(-w, w, 21)
        B.grid(np.stack([np.c_[np.full(21, s0 + sg * off), y, [float(U(s0 + sg * off, abs(q))) + up for q in y]] for off, up in ((.014, .004), (-.002, .010), (-.014, .002), (-.018, -.034))], 1), K['ck_grey'])


def tub():
    B = MeshBuf(); rim(B)
    S = np.linspace(2.82, 4.88, 44); w, z = aperture(S); zc = CON_Z - .003; yc_ = lambda y: np.minimum(.470, y - .012)
    for sg in (-1, 1):
        rows = []
        for s, y, zr in zip(S, w, z):
            yc = min(.470, y - .012); zt = min(zc, zr - .09); rows.append([(s, sg * (y - .016), zr - .002), (s, sg * (y - .020), zr - .035), (s, sg * (yc + .004), lerp(zr, zt, .55)), (s, sg * yc, zt), (s, sg * (yc - .004), zt - .20)])
        B.grid(np.array(rows), K['ck_grey'])

        def wall(s, d=0.0):
            y, zr = (float(q[0]) for q in aperture(s)); yc = min(.470, y - .012); return np.array([(s, sg * (y - .021 - d), zr - .036), (s, sg * (yc + .004 - d), lerp(zr, zc, .55)), (s, sg * (yc - d), zc + .004)])
        ribs = np.arange(3.80, 4.80, .165)
        for s in ribs:
            a, b = wall(s, -.001), wall(s, .0080); B.grid(np.stack([a + [-.0095, 0, 0], b + [-.0060, 0, 0], b + [.0060, 0, 0], a + [.0095, 0, 0]], 1), K['ck_grey'])
            for f in (.22, .62): c = lerp(b[0], b[1], f); cyl(B, c, c - [0, sg * .0014, 0], .0024, None, K['ck_metal'], 8)
        q = lambda s, f, d: lerp(wall(s, d)[0], wall(s, d)[1], f)
        for f, r, d in ((.62, .0060, .0150), (.78, .0042, .0140)): tube(B, np.array([q(s, f + .03 * np.sin(s * 19 + f * 7), d + .002 * np.cos(s * 31)) for s in np.linspace(3.74, 4.82, 34)]), r, K['ck_black'], 8, 0)
        for s in ribs[1::2]: box(B, q(s, .70, .0155), [.0050, .0135, .0130], K['ck_black'], None, .0015)
        # grip on the sill and the locks of the sliding canopy
        for s in (4.12, 4.40, 4.70): y, zr = (float(v[0]) for v in aperture(s)); box(B, [s, sg * (y - .024), zr - .022], [.026, .006, .010], K['ck_black'], None, .002); box(B, [s, sg * (y - .0295), zr - .020], [.011, .0030, .0045], K['ck_metal'], None, .001)
    # consoles
    for sg in (-1, 1):
        x0, x1, zt, yi, yo = 3.815, 4.715, CON_Z, sg * .298, sg * .472
        B.grid(np.array([[(s, yi, z_) for z_ in (zt - .001, zt - .006, FLOOR)] for s in np.linspace(x0, 4.80, 9)]), K['ck_grey']); B.grid(np.array([[(x0, yi, zt), (x0, yo, zt)], [(x0, yi, FLOOR), (x0, yo, FLOOR)]]), K['ck_grey'])
        B.grid(np.array([[(x1, yi, zt - .001), (x1, yo, zt - .001)], [(4.84, yi, zt - .001), (4.84, yo, zt - .001)]]), K['ck_black']); tube(B, np.array([(s, yi, zt - .004) for s in np.linspace(x0, 4.84, 6)]), .0055, K['ck_black'], 8, 0)
    # floor with its foot wells, front bulkhead
    fl = lambda s: FLOOR + .11 * float(smoothstep(3.44, 2.98, s)); Sf = np.linspace(3.02, 4.40, 9); inside = lambda s, y: min(y, float(aperture(max(s, 2.82))[0][0]) - .03)
    B.grid(np.array([[(s, y, fl(s)) for y in (-.300, 0, .300)] for s in Sf]), K['ck_black'])
    for sg in (-1, 1):
        B.grid(np.array([[(s, y, fl(s)) for y in (sg * .300, sg * .458)] for s in np.r_[Sf[:4], 3.82]]), K['ck_black'])
        B.grid(np.array([[(s, sg * inside(s, .455), z_) for z_ in (.01, .36, .60)] for s in (3.02, 3.18, 3.38, 3.60, 3.82)]), K['ck_black'])
    B.grid(np.array([[(3.02, sg * inside(3.02, .48), z_) for sg in (-1, 1)] for z_ in (.01, .36, .66)]), K['ck_black'])
    for k in range(7): box(B, [3.44 + k * .035, 0, FLOOR + .003], [.0025, .26, .003], K['ck_metal'], None, .0008)
    # box under the panel in which the column and the pedals are hung
    ped = [(3.560, .590), (3.668, .575), (3.690, .452), (3.560, .400)]
    for sg in (-1, 1): B.poly(np.array([(s, sg * .088, z_) for s, z_ in ped]), K['ck_grey'])
    B.grid(np.array([[(s, y, z_) for y in (-.088, .088)] for s, z_ in ped[1:] + ped[:1]]), K['ck_grey'])
    # pedals with their toe brakes
    for sg in (-1, 1):
        c = np.array([3.268, sg * .165, .235]); R = np.stack([[0, 1, 0], [.35, 0, .94], [.94, 0, -.35]], 1).astype(float); box(B, c, [.052, .078, .008], K['ck_metal'], R, .003)
        for k in range(5): box(B, c + R @ np.array([0, -.060 + k * .030, .011]), [.047, .004, .004], K['ck_rubber'], R, .001)
        for s2 in (-1, 1): box(B, c + R @ np.array([s2 * .049, -.01, .014]), [.0035, .055, .012], K['ck_metal'], R, .001)
        beam_seg(B, c + [-.01, 0, .06], [3.12, sg * .165, .47], .012, .016, K['ck_metal'])
    # bulkhead behind the seat, deck under the rear part of the canopy
    s2 = np.r_[np.linspace(4.74, 4.88, 6)]; w2, z2 = aperture(s2); t = np.linspace(-1, 1, 11); D = np.array([[(s, q * (y - .014), zr - .020 + (float(U(s, 0)) - zr - .012) * (1 - abs(q) ** 2.2)) for q in t] for s, y, zr in zip(s2, w2, z2)]); B.grid(D, K['ck_black'])
    r0 = D[0]; mid, low = r0.copy(), r0.copy(); mid[:, 0], mid[:, 2] = 4.40 + .02 * (1 - t * t), .32; mid[:, 1] = t * .47; low[:] = mid; low[:, 2] = FLOOR; B.grid(np.stack([r0, mid, low]), K['ck_black'])
    # ribbed frame and equipment on that bulkhead, seen past the seat
    at = lambda q, v: lerp(np.array([4.415, q * .455, .34]), np.array([float(np.interp(0, [0, 1], [r0[5, 0], 0])), q * .47, float(np.interp(q, t, r0[:, 2]))]), v) + np.array([-.012, 0, 0])
    for q in (-.92, -.66, .66, .92): tube(B, np.array([at(q, v) for v in np.linspace(.02, .96, 5)]), .010, K['ck_grey'], 8, 0)
    for v in (.35, .70): tube(B, np.array([at(q, v) for q in np.linspace(-.93, .93, 9)]), .007, K['ck_grey'], 8, 0)
    Rb = np.stack([[0, 1.0, 0], (lambda e: e / np.linalg.norm(e))(at(0, 1) - at(0, 0)), (lambda e: np.array([-e[2], 0, e[0]]) / np.linalg.norm(e))(at(0, 1) - at(0, 0))], 1)
    for q, v, hx, hy, hz, m in ((-.72, .80, .062, .070, .030, 'ck_grey'), (.72, .80, .062, .070, .030, 'ck_grey'), (-.74, .50, .050, .060, .022, 'ck_black'), (.74, .48, .050, .075, .026, 'ck_olive')):
        box(B, at(q, v) + Rb @ np.array([0, 0, hz + .010]), [hx, hy, hz], K[m], Rb, .006)
        for k in range(4): box(B, at(q, v) + Rb @ np.array([0, -hy * .6 + k * hy * .4, 2 * hz + .012]), [hx * .8, .0035, .002], K['ck_black'], Rb, .0008)
    # drive of the sliding canopy on the centre line behind the seat
    for sg in (-1, 1): z0 = float(U(4.80, .13)); box(B, [4.815, sg * .13, z0 - .004], [.070, .012, .012], K['ck_metal'], None, .003)
    return B


def glareshield():
    """Anti-glare shield: its rear edge is flat and follows the cut corners of the panel, so that no instrument is hidden from the eye."""
    B = MeshBuf(); S = np.r_[2.815, 2.832, 2.855, 2.89, np.linspace(2.94, 3.44, 15), 3.49, 3.525, 3.546]; w, z = aperture(S)
    zc = pch([2.815, 2.90, 3.10, 3.30, 3.45, 3.546], [.745, .775, .860, .942, .982, .992]); n = 41; rows = []; t = np.sin(np.linspace(-1, 1, n) * np.pi / 2); t = np.sign(t) * np.abs(t) ** .9
    edge = lambda y: np.interp(np.abs(y), [0, .300, .330, .350, .385], [.992, .988, .978, .955, .897])
    for s, y, zr in zip(S, w, z):
        k = float(smoothstep(3.15, 3.54, s)); yw = lerp(max(y - .008, .001), .385, k); hump = 1 - np.abs(t) ** 2.4; a = (zr + .002) + (float(zc(s)) - zr - .002) * hump; b = edge(t * .385) + (float(zc(s)) - .992); rows.append(np.c_[np.full(n, s), t * yw, a + (b - a) * k])
    P = np.array(rows); B.grid(P, K['ck_glare'])
    lip = P[-1].copy(); r1, r2, r3 = lip + [.012, 0, -.006], lip + [.010, 0, -.016], lip + [-.05, 0, -.020]; B.grid(np.stack([lip, r1, r2, r3]), K['ck_glare'])
    # closing strip between the shield and the top of the panel
    cut = lambda q: .21 - max(0, (abs(q) - .335) / .035) * .075; yy = np.linspace(-.368, .368, n); top = np.stack([np.interp(yy, lip[:, 1], r3[:, i]) if i != 1 else yy for i in range(3)], 1); bot = np.array([MAIN.p(q, cut(q), -.001) for q in yy]); B.grid(np.stack([top, bot]), K['ck_black'])
    for sg in (-1, 1):
        i = 0 if sg < 0 else n - 1; side = P[:, i]; low = side.copy(); low[:, 2] = np.minimum(low[:, 2], .70) - .14; d = np.array([0, sg * .004, 0])
        B.grid(np.stack([side, low]), K['ck_black'], flip=sg < 0); B.grid(np.stack([side + d, low + d]), K['ck_black'], flip=sg > 0); B.grid(np.array([[side[-1], side[-1] + d], [low[-1], low[-1] + d]]), K['ck_black'], flip=sg < 0)
    return B


HUD_B0, HUD_B1 = np.array([3.506, 0, 1.012]), np.array([3.672, 0, 1.222])


def hud():
    """Wide head-up display: projector box with its lens, one large combiner held by two side arms."""
    B, G = MeshBuf(), MeshBuf(); k = K['ck_black']
    # projector: its rear face carries the control unit, the lens looks up at the combiner from below and behind
    side = [(3.400, .958), (3.400, .996), (3.455, 1.014), (3.612, 1.019), (3.6205, 1.014), (3.6455, .949), (3.639, .944), (3.55, .944)]
    def prism(pts, y0, y1, m):
        for y, f in ((y0, False), (y1, True)): B.poly(np.array([(s, y, z_) for s, z_ in pts])[::-1 if f else 1], m)
        q = np.array(pts + pts[:1]); B.grid(np.stack([np.c_[q[:, 0], np.full(len(q), y), q[:, 1]] for y in (y0, y1)], 1), m)
    prism(side, -.104, .104, k)
    for sg in (-1, 1): prism([(3.42, .962), (3.42, .990), (3.47, 1.006), (3.585, 1.008), (3.600, .962)], sg * .1045, sg * .116, K['ck_grey']); box(B, [3.52, sg * .117, .985], [.020, .0022, .010], k, None, .001)
    LS = Surface('lens', [3.545, 0, 1.0175], [0, 1, 0], [-1, 0, .03], 1, 1); bevel_frame(B, LS, 0, 0, .170, .096, .009, -.006, .0055, k)
    n = 9; x = np.linspace(-1, 1, n); B.grid(np.array([[(3.545 + a * .048, b * .085, 1.0178 + .0045 * (1 - a * a) * (1 - b * b)) for a in x] for b in x]), K['ck_lens'])
    L = np.linalg.norm(HUD_B1 - HUD_B0); nrm = np.cross([0, 1.0, 0], (HUD_B1 - HUD_B0) / L); nrm = nrm * np.sign(nrm[0])

    def plate(u, v, off):
        hw = lerp(.172, .168, v); r = .026 / L
        for a in (1 - v, v):
            if a < r: q = (r - a) / r; hw -= .026 * (1 - np.sqrt(max(0, 1 - q * q)))
        p = lerp(HUD_B0, HUD_B1, v); return np.array([p[0] + .016 * (u * hw / .168) ** 2, u * hw, p[2]]) + nrm * off
    us, vs = np.linspace(-1, 1, 21), np.r_[np.linspace(0, .12, 5), np.linspace(.22, .78, 6), np.linspace(.88, 1, 5)]
    F, Bk = (np.array([[plate(u, v, o) for v in vs] for u in us]) for o in (.003, -.003)); G.grid(F, 0); G.grid(Bk, 0); rm = lambda P: np.vstack([P[0], P[1:, -1], P[-1, ::-1][1:], P[::-1, 0][1:]]); G.grid(np.stack([rm(F), rm(Bk)]), 1)
    for sg in (-1, 1):                                   # arms along both edges, up to four fifths of the glass
        V = np.linspace(.03, .80, 9); rows = []
        for v in V: p = plate(sg, v, 0) + [0, sg * .003, 0]; hw = lerp(.014, .0065, v / .8); rows.append([p + [-hw, 0, .004], p + [-hw, sg * .005, .004], p + [hw, sg * .005, -.004], p + [hw, 0, -.004]])
        rows = np.array(rows); B.grid(np.concatenate([rows, rows[:, :1]], 1), k); B.poly(rows[-1], k); beam_seg(B, [3.500, sg * .112, .990], plate(sg, .05, 0) + [-.002, sg * .004, -.002], .011, .018, k)
    return B, G


def displays(B, scr):
    for name, (S, x, y, w, h, mat, m) in DISPLAYS.items():
        big = m > .018; bevel_frame(B, S, x, y, w, h, m, -.010, .010 if big else .0075, K['ck_black'], .007 if big else .004, .0045 if big else .003); z = .0055 if big else .0045
        scr.quad_uv([S.p(x - w / 2, y - h / 2, z), S.p(x + w / 2, y - h / 2, z), S.p(x + w / 2, y + h / 2, z), S.p(x - w / 2, y + h / 2, z)], [(0, 1), (1, 1), (1, 0), (0, 0)], K[mat])
        if name == 'isi' or name == 'ufd': continue
        for bx, by, vert in [(x + (i - (4 if big else 2)) * w / (9.6 if big else 5.6), y + sg * (h / 2 + m * .53), 0) for i in range(9 if big else 5) for sg in (-1, 1)] + [(x + sg * (w / 2 + m * .53), y + (i - (3 if big else 1.5)) * h / (7.6 if big else 4.6), 1) for i in range(7 if big else 4) for sg in (-1, 1)]:
            a, b = (.0082, .0050) if big else (.0058, .0036); box(B, S.p(bx, by, .0115 if big else .0088), [b if vert else a, a if vert else b, .0024], K['ck_button'], S.R, .0011)
        for sx in (-1, 1):
            for sy in (-1, 1): c = (x + sx * (w / 2 + m * .53), y + sy * (h / 2 + m * .53)); cyl(B, S.p(*c, .008 if big else .006), S.p(*c, .0116 if big else .009), .0042 if big else .0028, None, K['ck_metal'], 10, bev=.0007)


def seat():
    """K-36D-5 type seat: one-piece back shell, head box with the parachute, two boom tubes beside it, twin pull handles between the thighs."""
    B = MeshBuf(); m = K; g = m['ck_grey']; PR = np.stack([[0, 1, 0], [-.990, 0, .139], [.139, 0, .990]], 1).astype(float)
    box(B, sp(0, .36, -.052), [.205, .46, .028], m['ck_black'], SEAT_R, .010)
    for sg in (-1, 1):
        box(B, sp(sg * .212, .30, -.045), [.012, .40, .055], g, SEAT_R, .005); box(B, sp(sg * .140, .34, -.100), [.024, .56, .020], m['ck_metal'], SEAT_R, .004)          # side plates, guide rails
        box(B, sp(sg * .214, .58, .010), [.008, .110, .060], g, SEAT_R, .006)
        # booms with their stabilising parachutes: long tubes behind the head box
        cyl(B, sp(sg * .176, .36, -.072), sp(sg * .176, 1.015, -.072), .0275, None, m['ck_metal'], 20, bev=.004); cyl(B, sp(sg * .176, 1.015, -.072), sp(sg * .176, 1.050, -.072), .0235, .017, m['ck_black'], 20, bev=.003)
        for u in (.48, .70, .93): cyl(B, sp(sg * .176, u - .012, -.072), sp(sg * .176, u + .012, -.072), .0310, None, g, 20, bev=.003)
        # side of the pan with arm guard, green and red release handles
        box(B, SRP + [-.190, sg * .230, -.040], [.230, .015, .080], g, None, .008); box(B, SRP + [-.165, sg * .236, .052], [.150, .010, .016], m['ck_black'], None, .005)
        tube(B, [SRP + [-.335, sg * .242, .040], SRP + [-.365, sg * .246, .078], SRP + [-.345, sg * .246, .108], SRP + [-.300, sg * .242, .092]], .0065, m['ck_red' if sg < 0 else 'ck_olive'], 10, 16)
        # guard plates that close over the arms
        box(B, sp(sg * .222, .245, .070), [.007, .070, .055], m['ck_black'], SEAT_R, .006)
    # head box: three-part pad, edges drawn forward beside the helmet
    box(B, sp(0, .860, -.052), [.150, .115, .050], g, SEAT_R, .018); cushion(B, sp(0, .845, .008), [.088, .082, .020], SEAT_R, m['ck_cushion'], .006)
    for sg in (-1, 1): R = SEAT_R @ np.array([[np.cos(sg * .5), 0, -np.sin(sg * .5)], [0, 1, 0], [np.sin(sg * .5), 0, np.cos(sg * .5)]]); cushion(B, sp(sg * .122, .845, .014), [.042, .078, .018], R, m['ck_cushion'], .004)
    T = Surface('seat', sp(0, .952, .0005), S_RT, S_UP, .090, .022, SEAT_AT); c = [(-.045, -.011), (.045, -.011), (.045, .011), (-.045, .011)]; q = UVMesh(); q.quad_uv([T.p(*p) for p in c], [T.uv(*p) for p in c], m['ck_panel'])
    cushion(B, sp(0, .33, .000), [.180, .28, .026], SEAT_R, m['ck_cushion'], .010, 13, seams=((-.16, .006), (-.05, .006), (.06, .006), (.17, .006)))
    cushion(B, SRP + [-.225, 0, -.012], [.190, .215, .036], PR, m['ck_cushion'], .010, 13, seams=((-.07, .006), (.07, .006)))
    box(B, SRP + [-.200, 0, -.080], [.205, .226, .044], m['ck_black'], PR, .012); box(B, SRP + [-.13, 0, -.20], [.150, .170, .085], m['ck_black'], None, .015)
    # twin firing handles on the front edge of the pan
    for sg in (-1, 1): f = SRP + [-.415, sg * .034, .010]; tube(B, [f + [0, -.022, 0], f + [-.006, -.024, .050], f + [-.010, 0, .076], f + [-.006, .024, .050], f + [0, .022, 0]], .0085, m['ck_red'], 12, 26); box(B, f + [.004, 0, -.004], [.012, .030, .016], m['ck_yellow'], None, .003)
    for sg in (-1, 1): box(B, SRP + [.06, sg * .14, -.13], [.030, .022, .20], m['ck_metal'], None, .004)
    cyl(B, SRP + [-.04, -.258, -.085], SRP + [-.30, -.258, -.065], .024, None, m['ck_olive'], 16, bev=.008)
    o = UVMesh(); o.merge(B); o.merge(q); return o


def stick():
    """Centre stick: cranked column and a hand grip with a palm rest. Turns about the foot of the column."""
    B, Bs = MeshBuf(), MeshBuf(); k = K['ck_black']
    lathe(Bs, STICK_P + [0, 0, -.045], [0, 0, 1], [(0, .085), (.006, .085), (.018, .070), (.026, .076), (.036, .058), (.044, .062), (.056, .044), (.066, .034), (.080, .026)], K['ck_rubber'], 26)
    path = np.array([STICK_P, [3.628, 0, .240], [3.634, 0, .400], [3.690, 0, .520], [3.790, 0, .578], [3.852, 0, .608], GRIP]); tube(B, path, .0165, K['ck_metal'], 16, 40); cyl(B, GRIP + [-.006, 0, -.022], GRIP + [.001, 0, .004], .0225, None, k, 18, bev=.003)
    p = np.array([[0, 0, 0], [0, 0, .030], [.003, 0, .060], [-.004, 0, .090], [-.014, 0, .120], [-.026, 0, .148], [-.036, 0, .168]]); wa = [.0155, .0175, .0205, .0195, .0190, .0250, .0200]; wb = [.0165, .0210, .0265, .0240, .0230, .0310, .0250]
    t, tt = np.linspace(0, 1, 7), np.linspace(0, 1, 25); q = np.stack([spl(t, p[:, i])(tt) for i in range(3)], 1); a_, b_ = pch(t, wa)(tt), pch(t, wb)(tt); th = np.linspace(0, 2 * np.pi, 21)
    P = np.array([[GRIP + q[i] + [np.cos(x) * b_[i], np.sin(x) * a_[i], -.25 * np.cos(x) * b_[i] * (i / 24)] for x in th] for i in range(25)]); B.grid(P, k); B.fan(P[-1][:-1], k); top = GRIP + q[-1]
    box(B, GRIP + [.004, .026, .010], [.030, .016, .0045], k, None, .003)                                       # palm rest on the right
    lathe(B, top + [.006, .010, .002], [.35, .1, 1], [(0, .0068), (.006, .0050), (.007, .0085), (.011, .0078), (.012, .003)], K['ck_grey'], 14); lathe(B, top + [.004, -.011, .001], [.35, -.2, 1], [(0, .0050), (.004, .0050), (.0055, .003)], K['ck_red'], 12)
    lathe(B, top + [-.014, .000, -.003], [.35, 0, 1], [(0, .0045), (.005, .0045), (.006, .003)], K['ck_grey'], 12)
    tube(B, [GRIP + [-.033, 0, .112], GRIP + [-.050, 0, .118], GRIP + [-.055, 0, .134], GRIP + [-.048, 0, .150]], .0050, K['ck_red'], 8); tube(B, [GRIP + [-.024, 0, .052], GRIP + [-.042, 0, .040], GRIP + [-.046, 0, .012]], .0045, K['ck_metal'], 8)
    return B, Bs


def throttle(side):
    """One of the two throttle levers, turning about THR_P; together their heads make one hand rest."""
    B = MeshBuf(); y = THR_P[1] + side * .0235; beam_seg(B, [THR_P[0], y, THR_P[2]], [THR_P[0], y, THR_P[2] + .128], .0045, .012, K['ck_metal'])
    c = np.array([THR_P[0], y, THR_P[2] + .152]); th = np.linspace(0, 2 * np.pi, 19); rows = []
    for t in np.linspace(-1, 1, 11): w = np.sqrt(max(0, 1 - abs(t) ** 5)); rows.append([c + [(np.sin(a) * .034 - .004 * np.cos(a)) * w, t * .0222, np.cos(a) * .026 * w] for a in th])
    B.grid(np.array(rows), K['ck_black'])
    for k in range(3): box(B, c + [-.026 + k * .003, 0, .012 - k * .012], [.0045, .0065, .0040], K['ck_metal'] if k % 2 else K['ck_grey'], None, .0012)
    if side > 0: lathe(B, c + [-.004, .0210, .006], [0, 1, 0], [(0, .0090), (.004, .0090), (.006, .0065)], K['ck_grey'], 14); lathe(B, c + [-.020, .0205, -.008], [0, 1, 0], [(0, .0055), (.005, .005), (.006, .003)], K['ck_red'], 12)
    return B


def throttle_quadrant():
    B = MeshBuf(); z = CON_Z + .006
    for sg in (-1, 0, 1): box(B, [THR_P[0], THR_P[1] + sg * .046, z], [.110, .006 if sg else .010, .010], K['ck_black'], None, .003)
    for a in (-19, 9, 19): x = THR_P[0] - np.sin(np.radians(a)) * .128; box(B, [x, THR_P[1] - .054, z + .0105], [.0012, .008, .0008], K['ck_white'])
    return B


def gear_handle():
    B, Bs = MeshBuf(), MeshBuf(); S = GEARP; p = S.p(-.012, -.010, .006); d = S.n * .92 + S.u * .39; d /= np.linalg.norm(d); beam_seg(B, p, p + d * .052, .0035, .0060, K['ck_metal']); c = p + d * .060
    lathe(B, c - S.r * .008, S.r, [(0, .010), (.0015, .0165), (.006, .0185), (.010, .0185), (.0145, .0165), (.016, .010)], K['ck_red'], 26); box(Bs, S.p(-.012, -.008, .003), [.010, .048, .003], K['ck_black'], S.R, .001)
    for _, x, y in GEAR_LAMPS: lathe(Bs, S.p(x, y, 0), S.n, [(0, .0078), (.003, .0078), (.003, .0060)], K['ck_black'], 14, caps=False)
    return B, Bs, p


GEAR_LAMPS = (('lamp_gear_n', .036, .036), ('lamp_gear_l', .016, -.014), ('lamp_gear_r', .056, -.014))


def lamps():
    out = []
    for n, x, y in GEAR_LAMPS: B = MeshBuf(); lathe(B, GEARP.p(x, y, .0008), GEARP.n, [(0, .0061), (.0022, .0055), (.0034, .0025), (.0036, .0002)], K['ck_lamp'], 14, caps=False); out.append((n, B))
    for i, (n, _) in enumerate(STATUS): B = MeshBuf(); x, y = status_at(i); box(B, PED.p(x, y, .0030), [.0215, .0058, .0016], K['ck_lamp'], PED.R, .0008); out.append(('lamp_st_' + n, B))
    for n, x in (('lamp_caution', -.245), ('lamp_warning', -.160)): B = MeshBuf(); box(B, MAIN.p(x, .184, .006), [.030, .0090, .003], K['ck_lamp'], MAIN.R, .001); out.append((n, B))
    return out


def console_units(B):
    """Radio and navigation units on the right console, oxygen regulator and trim plate on the left: keys, windows and knobs."""
    S = RCON
    for x0, y0, nx, ny in ((-.045, .060, 3, 4), (.020, .060, 3, 4)):
        for i in range(nx):
            for j in range(ny): box(B, S.p(x0 - .012 + i * .0215, y0 + j * .0215, .0035), [.0078, .0078, .0035], K['ck_button'], S.R, .0012)
    for x, y, w in ((-.032, .172, .030), (.036, .172, .030)): box(B, S.p(x, y, .002), [w, .011, .003], K['ck_black'], S.R, .0015); box(B, S.p(x, y, .0052), [w - .004, .0075, .0006], K['ck_lens'], S.R)
    for x, y in ((-.045, .300), (.045, .300), (-.045, .360), (.000, .330), (.045, .360)): B.merge(knob(S, x, y))
    for k in range(5): box(B, S.p(-.050 + k * .025, .398, .004), [.0080, .0055, .004], K['ck_button'], S.R, .0012)
    for k in range(3): st, mv = toggle(S, -.045 + k * .045, -.040); B.merge(st); B.merge(mv)
    S = LCON
    for k in range(3): st, mv = toggle(S, -.050 + k * .030, -.045); B.merge(st); B.merge(mv)
    for x, y in ((.050, -.030), (.050, .030)): B.merge(knob(S, x, y))
    for k in range(4): box(B, S.p(-.055 + k * .022, .025, .004), [.0078, .0062, .004], K['ck_button'], S.R, .0012)
    lathe(B, S.p(-.030, .090, 0), S.n, [(0, .024), (.006, .024), (.010, .020), (.014, .020)], K['ck_grey'], 24); box(B, S.p(.040, .090, .006), [.024, .014, .006], K['ck_black'], S.R, .002)
    cyl(B, S.p(.030, .150, .004), S.p(.030, .150, .030), .012, .010, K['ck_black'], 16, bev=.003); cyl(B, S.p(-.040, .150, .004), S.p(-.040, .150, .020), .009, None, K['ck_metal'], 14, bev=.002)


def build():
    """Static mesh, screens, moving pieces with pivot and axis, glass of the head-up display."""
    st, scr = UVMesh(), UVMesh(); st.merge(tub()); st.merge(glareshield()); panel_quad(st, MAIN, MAIN_C); panel_quad(st, LCON); panel_quad(st, RCON)
    c = MAIN_C; st.grid(np.array([[MAIN.p(a, b, 0) for a, b in c + c[:1]], [MAIN.p(a, b, -.05) for a, b in c + c[:1]]]), K['ck_black'])
    for S in (GEARP, LOWR, PED, UFC): box(st, S.c - S.n * .0080, [S.w / 2, S.h / 2, .0075], K['ck_black'], S.R, .002); panel_quad(st, S)
    for S, sg in ((GEARP, -1), (LOWR, 1)):                    # housings of the two lower units down to the consoles
        a = [S.p(x, y, -.014) for x, y in ((-S.w / 2, -S.h / 2), (S.w / 2, -S.h / 2), (S.w / 2, S.h / 2), (-S.w / 2, S.h / 2))]; b = [np.array([3.60 if i > 1 else 3.79, p[1], .36]) for i, p in enumerate(a)]; st.grid(np.array([a + a[:1], b + b[:1]]), K['ck_black'])
    displays(st, scr); console_units(st)
    for i in range(len(STATUS)): x, y = status_at(i); box(st, PED.p(x, y, .0012), [.0235, .0076, .0014], K['ck_black'], PED.R, .0008)
    moving = {}
    for c in CONTROLS:
        S = c['surf']
        if c['kind'] == 'toggle': b, mv = toggle(S, c['x'], c['y'], c.get('guard', False)); st.merge(b); moving['sw_' + c['id']] = (mv, S.p(c['x'], c['y'], .005), S.r)
        elif c['kind'] == 'knob': moving['sw_' + c['id']] = (knob(S, c['x'], c['y']), S.p(c['x'], c['y'], 0), S.n)
        else: box(st, S.p(c['x'], c['y'], .005), [.009, .009, .005], K['ck_button'], S.R, .002)
    for i in range(len(ICP)): T = icp_key(i); c = [(-.0106, -.0066), (.0106, -.0066), (.0106, .0066), (-.0106, .0066)]; box(st, UFC.p(*icp_at(i), .0045), [.0115, .0075, .0045], K['ck_button'], UFC.R, .0008); st.quad_uv([T.p(*p) for p in c], [T.uv(*p) for p in c], K['ck_panel'])
    g, gs, gp = gear_handle(); st.merge(gs); moving['gear_lever'] = (g, gp, GEARP.r); sk, sb = stick(); st.merge(sb); moving['stick'] = (sk, STICK_P, np.array([0, 1.0, 0])); st.merge(throttle_quadrant())
    for n, sd in (('throttle_l', -1), ('throttle_r', 1)): moving[n] = (throttle(sd), THR_P, np.array([0, 1.0, 0]))
    h, glass = hud(); st.merge(h); return st, scr, moving, glass


def metadata():
    d = {'eye': EYE.tolist(), 'displays': {}, 'controls': [], 'srp': SRP.tolist()}
    for n, (S, x, y, w, h, m, b) in DISPLAYS.items(): d['displays'][n] = dict(c=S.p(x, y, .006).tolist(), r=S.r.tolist(), u=S.u.tolist(), w=w * SCALE, h=h * SCALE)
    for c in CONTROLS: S = c['surf']; d['controls'].append(dict(id=c['id'], kind=c['kind'], p=S.p(c['x'], c['y'], .012).tolist(), n=S.n.tolist(), states=c['states'], label=c['label']))
    for i, (id, lab, _) in enumerate(ICP): d['controls'].append(dict(id=id, kind='push', p=UFC.p(*icp_at(i), .010).tolist(), n=UFC.n.tolist(), states=None, label=lab))
    d['controls'].append(dict(id='gear', kind='lever', p=GEARP.p(-.012, .01, .05).tolist(), n=GEARP.n.tolist(), states=['UP', 'DOWN'], label='LDG GEAR')); return d
