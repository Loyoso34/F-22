"""Register of every part of the Su-57: geometry, side, hinge."""
import numpy as np
import body as B
import gear as GR
from body import *
from parts_gear import GEAR_MATS


class Part:
    """side S: symmetric, both halves rigid; R: right-hand moving part with a mirrored left copy; C: single."""

    def __init__(self, name, buf, side='C', p0=None, p1=None, group='ext', parent=None, pal=None):
        self.name, self.buf, self.side = name, buf, side
        self.p0 = None if p0 is None else np.asarray(p0, float); self.p1 = None if p1 is None else np.asarray(p1, float)
        self.group, self.parent, self.pal = group, parent, MAT_NAMES if pal is None else pal


def merge(*bufs):
    o = MeshBuf()
    for b in bufs: o.merge(b)
    return o


def shift(buf, d):
    v, f, m = buf.arrays(); o = MeshBuf(); o.v = [v + np.asarray(d, float)]; o.n = len(v); o.f = f; o.m = m; return o


def rot_about(buf, p0, axis, ang):
    v, f, m = buf.arrays(); k = np.asarray(axis, float); k = k / np.linalg.norm(k); q = v - p0; c, s = np.cos(ang), np.sin(ang)
    o = MeshBuf(); o.v = [q * c + np.cross(k, q) * s + k * (q @ k)[:, None] * (1 - c) + p0]; o.n = len(v); o.f = f; o.m = m; return o


def petals():
    """The flaps of one nozzle, every one on its own hinge: a positive turn about p1 - p0 opens the nozzle."""
    o = []; d, e1, e2 = B.noz_frame()
    for k in range(2 * B.N_PET):
        a = np.pi * k / B.N_PET; r = np.cos(a) * e1 + np.sin(a) * e2; h = B.NOZ_C + d * B.PETAL_HINGE[0] + r * B.PETAL_HINGE[1]
        o.append(Part('petal%02d' % k, rot_about(B.petal(k % 2 == 0), B.NOZ_C, np.cross(e1, e2), a), 'R', h, h + np.cross(d, r), parent='nozzle'))
    return o


METAL_EDGE = np.array([[14.23, .98], [14.39, .78], [14.39, 2.02], [14.23, 1.86]])      # the bare metal reaches further forward on the crown of the nacelle


def skins_up():
    """Upper skin with the cockpit opening and the slanted border of the bare metal."""
    import cockpit
    up = clip_outside_convex(B.body_upper(), cockpit.opening(), PLAN); o = clip_outside_convex(up, METAL_EDGE, PLAN); k = keep_inside_convex(up, METAL_EDGE, PLAN)
    k.m = [B.ch(B.M_RIB, 'eng')] * len(k.m); o.merge(k); return o


def exterior():
    P = []
    up, low = skins_up(), GR.cut_belly(B.body_lower())
    nac, lip = B.nacelle_skin(); nac0, strake0 = nac, B.strake_lower()
    P.append(Part('body', merge(up, low, GR.cut_nacelle(nac0), GR.cut_strake(strake0), B.side_bay(), B.boom(), B.deck_between(), B.tail_sting(), B.wing_fixed(), B.levcon_wall(), B.pylon()), 'S'))
    P.append(Part('bays', merge(GR.nose_bay()), 'C')); P.append(Part('bays_m', GR.main_bay(), 'S'))
    for k, (buf, h0, h1) in GR.doors(nac0, strake0, B.body_lower()).items(): P.append(Part(k, buf, 'R', h0, h1, 'gear'))
    pods = MeshBuf(); B.pod(pods, 14.20, 16.02, 3.75, .135, .24); B.pod(pods, 14.50, 15.93, 5.50, .105, .17); P.append(Part('pods', pods, 'S'))
    P.append(Part('duct', B.duct(lip, GR.squash), 'S')); P.append(Part('metal', B.nacelle_metal(), 'S'))
    hc = B.hatch()
    P.append(Part('hatches', merge(shift(hc, [0, float(shape._ncy(15.05)), 0]), shift(hc, [0, -float(shape._ncy(15.05)), 0])), 'C'))
    P.append(Part('fan', shift(B.fan_face(), [B.FAN_S, B._ncy_at(B.FAN_S), .085]), 'R', [B.FAN_S, B._ncy_at(B.FAN_S), .085], [B.FAN_S - 1, B._ncy_at(B.FAN_S), .085]))
    b, a, c = B.lef(); P.append(Part('lef', b, 'R', a, c))
    b, a, c = B.levcon(); P.append(Part('levcon', b, 'R', a, c))
    b, a, c = B.te_flap(B.FLAP_Y0, B.FLAP_Y1, 15); P.append(Part('flaperon', b, 'R', a, c))
    b, a, c = B.te_flap(B.FLAP_Y1, B.AIL_Y1, 11); P.append(Part('aileron', b, 'R', a, c))
    b, a, c = B.fin(); P.append(Part('fin', b, 'R', a, c))
    P.append(Part('stab', B.stab(), 'R', [STAB_S, 2.5, STAB_Z], [STAB_S, 3.5, STAB_Z]))
    P.append(Part('nozzle', merge(B.nozzle_body(), B.nozzle_inner()), 'R', B.NOZ_C, B.NOZ_C + B.NOZ_AXIS))
    P += petals()
    c = B.canopy()
    P.append(Part('screen_frame', merge(c['screen_frame'], c['tail']), 'S')); P.append(Part('screen', c['screen'], 'S', group='glass'))
    P.append(Part('hood_frame', c['hood_frame'], 'S', group='canopy')); P.append(Part('hood', c['hood'], 'S', group='canopyglass'))
    P.append(Part('irst', B.irst(), 'C')); P.append(Part('probes', B.probes(), 'S'))
    P.append(Part('grille', merge(B.grille((9.46, 1.315), (9.55, .85), (9.66, 1.335), (9.88, .83), 14, pitch=.72)), 'S')); P.append(Part('blisters', B.blisters(), 'C'))
    return P


def undercarriage():
    G = GR.nose_gear(); X, Pn = GR.NG_X, GR.NG_P; d = X - Pn; F = GR.fold()
    P = [Part('ng_leg', G['ng_leg'], 'C', Pn, Pn + [0, 1, 0], 'gear', pal=GEAR_MATS), Part('ng_oleo', G['ng_oleo'], 'C', Pn, Pn + d, 'gear', 'ng_leg', GEAR_MATS),
         Part('ng_wheel', shift(G['ng_wheel'], X), 'C', X, X + [0, 1, 0], 'gear', 'ng_oleo', GEAR_MATS)]
    G = GR.main_gear(); X, Pm = GR.MG_X, GR.MG_P
    P += [Part('mg_leg', G['mg_leg'], 'R', Pm, Pm + F['axis'], 'gear', pal=GEAR_MATS), Part('mg_oleo', G['mg_oleo'], 'R', Pm, Pm + F['dir'], 'gear', 'mg_leg', GEAR_MATS),
          Part('mg_wheel', shift(G['mg_wheel'], X), 'R', X, X + [0, 1, 0], 'gear', 'mg_oleo', GEAR_MATS)]
    for side, n in (('C', 'ng'), ('R', 'mg')):              # braces that break in the middle on the way up
        for k, (buf, at) in zip('ul', GR.brace_links(n)): P.append(Part(f'{n}_brace_{k}', buf, side, at, at + [0, 1, 0], 'gear', pal=GEAR_MATS))
    return P


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)


DOOR_OPEN = dict(ng_door=88, ng_door_r=88, mg_door_l=-140, mg_door_u=92, mg_door_c=90)
NG_FOLD = float(np.arctan2(np.linalg.norm(np.cross(GR.NG_X - GR.NG_P, GR.NG_STOW - GR.NG_P)), (GR.NG_X - GR.NG_P) @ (GR.NG_STOW - GR.NG_P)))
NG_SLIDE = float(np.linalg.norm(GR.NG_STOW - GR.NG_P) - np.linalg.norm(GR.NG_X - GR.NG_P))


def posed(p, leg=1.0, door=1.0, move=None):
    """Geometry of one (right-hand) part for a gear and door position; leg 1 = down. For previews and for the ray-cast shading."""
    n, b = p.name, p.buf; F = GR.fold(); up = 1 - leg
    if n in DOOR_OPEN:
        k = door if n != 'ng_door' else door * (1 - smooth(.72, 1, leg)); return rot_about(b, p.p0, p.p1 - p.p0, np.radians(DOOR_OPEN[n]) * k)
    if 'brace' in n:
        A_, E_, Q_ = GR.brace(n[:2]); q = MeshBuf(); q.v = [Q_[None]]; q.n = 1; q.f = []; q.m = []
        q = (rot_about(q, GR.NG_P, [0, 1, 0], NG_FOLD * up) if n[0] == 'n' else rot_about(q, GR.MG_P, F['axis'], F['angle'] * up)).v[0][0]; Ru, Rl, e1 = GR.fold_links(A_, E_, Q_, q)
        v, f, m = b.arrays(); o = MeshBuf(); o.n = len(v); o.f = f; o.m = m; o.v = [(v - A_) @ Ru.T + A_ if n[-1] == 'u' else (v - E_) @ Rl.T + e1]; return o
    if n.startswith('ng_') :
        d = (GR.NG_X - GR.NG_P); d = d / np.linalg.norm(d)
        if n != 'ng_leg': b = shift(b, d * NG_SLIDE * up)
        return rot_about(b, GR.NG_P, [0, 1, 0], NG_FOLD * up)
    if n.startswith('mg_'):
        if n == 'mg_wheel': b = rot_about(b, GR.MG_X - [0, GR.MG_F, 0], F['twist_axis'], F['twist'] * up)           # the axle turns on the end of the strut
        if n != 'mg_leg': b = shift(b, F['dir'] * F['slide'] * up)
        return rot_about(b, GR.MG_P, F['axis'], F['angle'] * up)
    if move and n in move: return rot_about(b, p.p0, p.p1 - p.p0, np.radians(move[n]))
    return b
