"""Registry of every airframe part: geometry, palette, pivot, hinge axis."""
import numpy as np
from geom import *
import airframe as A
import parts_body as PB
import parts_gear as PG

PAL_AIR = PB.MAT_NAMES
PAL_GEAR = PG.GEAR_MATS


class Part:
    def __init__(self, name, buf, pal, side='C', p0=None, p1=None, group='ext', parent=None, extra=None):
        self.name, self.buf, self.pal, self.side = name, buf, pal, side
        self.p0 = None if p0 is None else np.asarray(p0, float)
        self.p1 = None if p1 is None else np.asarray(p1, float)
        self.group, self.parent = group, parent
        self.extra = extra or {}


def merge(*bufs):
    B = MeshBuf()
    for b in bufs:
        B.merge(b)
    return B


def shift(buf, d):
    v, f, m = buf.arrays()
    B = MeshBuf(); B.v = [v + np.asarray(d, float)]; B.n = len(v); B.f = f; B.m = m
    return B


def exterior(open_cockpit=True):
    P = []
    up, lof, lom = PB.body_upper(), PB.body_lower_fore(), PB.body_lower_main()
    doors = PG.gear_doors(lof, lom)
    up2, lof2, lom2 = PG.apply_openings(up, lof, lom)
    body = merge(up2, lof2, lom2, PB.wing_fixed(), PB.fin_fixed(), PB.boom(), PB.root_web(), PB.beam())
    P.append(Part('body', body, PAL_AIR, 'S'))                      # S: symmetric, both halves in one object
    P.append(Part('intake', PB.intake(), PAL_AIR, 'S'))
    P.append(Part('nozzle_fixed', PB.nozzle_static(), PAL_AIR, 'S'))
    b, a, c = PB.leading_edge_flap(); P.append(Part('lef', b, PAL_AIR, 'R', a, c))
    b, a, c = PB.te_surface(PB.FL_Y0, PB.FL_Y1, PB.L2, 16); P.append(Part('flaperon', b, PAL_AIR, 'R', a, c))
    b, a, c = PB.te_surface(PB.AI_Y0, PB.AI_Y1, PB.L3, 12); P.append(Part('aileron', b, PAL_AIR, 'R', a, c))
    b, a, c = PB.rudder(); P.append(Part('rudder', b, PAL_AIR, 'R', a, c))
    P.append(Part('stab', PB.stabilator(), PAL_AIR, 'R', A.STAB_PIVOT, A.STAB_PIVOT + np.array([0, 1.0, 0])))
    yc = 0.5 * (PB.NOZ_Y0 + PB.NOZ_Y1)
    P.append(Part('noz_u', PB.nozzle_flap(True), PAL_AIR, 'R', [PB.NOZ_HINGE_S, yc, 0.42], [PB.NOZ_HINGE_S, yc + 1, 0.42]))
    P.append(Part('noz_l', PB.nozzle_flap(False), PAL_AIR, 'R', [PB.NOZ_HINGE_S, yc, -0.14], [PB.NOZ_HINGE_S, yc + 1, -0.14]))
    P.append(Part('fan', shift(PB.fan_face(), [PB.FACE_S, PB.ENG_Y, PB.ENG_Z]), PAL_AIR, 'R', [PB.FACE_S, PB.ENG_Y, PB.ENG_Z], [PB.FACE_S - 1, PB.ENG_Y, PB.ENG_Z]))
    glass, frame, inner = PG.canopy()
    piv = [5.86, 0.0, 1.02]
    P.append(Part('canopy_frame', merge(frame, inner), PAL_AIR, 'S', piv, [5.86, 1.0, 1.02], 'canopy'))
    P.append(Part('canopy_glass', glass, PAL_AIR, 'S', piv, [5.86, 1.0, 1.02], 'canopy'))
    # --- landing gear -------------------------------------------------
    P.append(Part('bay_nose', PG.nose_bay(lof, lom), PAL_AIR + [], 'C', group='bay'))
    P.append(Part('bay_main', PG.main_bay(), PAL_AIR + [], 'S', group='bay'))
    b, a, c = doors['ng_door']; P.append(Part('ng_door', b, PAL_AIR, 'R', a, c, 'bay'))
    b, a, c = doors['mg_door_u']; P.append(Part('mg_door_u', b, PAL_AIR, 'R', a, c, 'bay'))
    b, a, c = doors['mg_door_l']; P.append(Part('mg_door_l', b, PAL_AIR, 'R', a, c, 'bay'))
    ng = PG.nose_gear()
    P.append(Part('ng_leg', ng['ng_leg'], PAL_GEAR, 'C', PG.NG_PIVOT, PG.NG_PIVOT + [0, 1, 0], 'gear'))
    P.append(Part('ng_oleo', ng['ng_oleo'], PAL_GEAR, 'C', PG.NG_PIVOT, PG.NG_AXLE, 'gear', 'ng_leg'))
    P.append(Part('ng_wheel', shift(ng['ng_wheel'], PG.NG_AXLE), PAL_GEAR, 'C', PG.NG_AXLE, PG.NG_AXLE + [0, 1, 0], 'gear', 'ng_oleo'))
    mg = PG.main_gear()
    whl = np.array([PG.MG_AXLE[0], PG.MG_WHEEL_Y, PG.MG_AXLE[2]])
    P.append(Part('mg_leg', mg['mg_leg'], PAL_GEAR, 'R', PG.MG_PIVOT, PG.MG_PIVOT + [1, 0, 0], 'gear'))
    P.append(Part('mg_oleo', mg['mg_oleo'], PAL_GEAR, 'R', PG.MG_PIVOT, PG.MG_AXLE, 'gear', 'mg_leg'))
    P.append(Part('mg_wheel', shift(mg['mg_wheel'], whl), PAL_GEAR, 'R', whl, whl + [0, 1, 0], 'gear', 'mg_oleo'))
    return P


def rot_about(buf, p0, axis, ang):
    """Rigidly rotate a buffer about an axis through p0 (station frame, right-handed in s,y,z)."""
    v, f, m = buf.arrays()
    k = np.asarray(axis, float); k = k / np.linalg.norm(k)
    q = v - p0
    c, s = np.cos(ang), np.sin(ang)
    r = q * c + np.cross(k, q) * s + k * (q @ k)[:, None] * (1 - c)
    B = MeshBuf(); B.v = [r + p0]; B.n = len(v); B.f = f; B.m = m
    return B


DOOR_OPEN = {'ng_door': 88, 'mg_door_u': 105, 'mg_door_l': -92}
DEFLECT = {'lef': -28, 'flaperon': 25, 'aileron': 20, 'rudder': 25, 'stab': -20}


def pose_part(p, gear=True, canopy=False, deflect=False):
    """Rigid preview pose of the moving parts; None hides the part."""
    b = p.buf
    rad = np.radians
    if p.name in DOOR_OPEN and gear:
        b = rot_about(b, p.p0, p.p1 - p.p0, rad(DOOR_OPEN[p.name]))
    if p.group == 'gear' and not gear:
        return None
    if canopy and p.group == 'canopy':
        b = rot_about(b, p.p0, p.p1 - p.p0, rad(42))
    if deflect and p.name in DEFLECT:
        b = rot_about(b, p.p0, p.p1 - p.p0, rad(DEFLECT[p.name]))
    return b


def oriented_inside(named, shell, eyes):
    """Crew station: the visible side is the one seen through the open canopy or from the pilot's eye."""
    import orient
    parts = [Part(n, b, []) for n, b in named]
    around = [p for p in shell if p.name in ('body', 'canopy_frame')]
    fl = orient.orient_parts(parts, [lambda p: pose_part(p, True, False, False), lambda p: pose_part(p, True, True, False)], around, eyes)
    print('crew station: flipped %d of %d patches; weak:' % fl, [(p.name, len(p.weak)) for p in parts if p.weak])


def oriented(parts):
    import orient
    fl = orient.orient_parts(parts, [lambda p: pose_part(p, True, False, False), lambda p: pose_part(p, True, True, True)])
    print('orientation: flipped %d of %d patches; weak:' % fl, [(p.name, p.weak) for p in parts if p.weak])
    return parts
