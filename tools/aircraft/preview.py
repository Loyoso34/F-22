"""Assemble the aircraft and render orthographic overlays / beauty checks."""
import sys, os, time, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
import bpy
import bl
from geom import *
import airframe as A
import parts_body as PB
import parts_gear as PG
import assembly as AS

OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)
what = sys.argv[2].split(',')
opts = set(sys.argv[3].split(',')) if len(sys.argv) > 3 else set(os.environ.get('OPTS', 'gear').split(','))

bl.reset()
COL = {'skin': ((.27, .28, .29), .42, .25), 'edge': ((.40, .41, .42), .45, .2), 'duct': ((.62, .62, .61), .5, 0), 'dark': ((.03, .03, .03), .6, 0),
       'nozzle': ((.20, .19, .18), .45, .7), 'nozzle_in': ((.10, .09, .085), .55, .6), 'bay': ((.72, .72, .69), .5, 0), 'glass': ((.05, .04, .02), .05, .6),
       'frame': ((.36, .37, .38), .45, .2), 'fan': ((.35, .35, .36), .3, .9), 'hot': ((.12, .09, .07), .5, .7),
       'gear_paint': ((.75, .75, .73), .4, 0), 'chrome': ((.7, .7, .72), .15, 1), 'rubber': ((.025, .025, .027), .8, 0), 'gear_dark': ((.10, .10, .11), .5, .3),
       'hub': ((.72, .73, .74), .35, .3), 'lens': ((.9, .9, .85), .05, 0), 'hose': ((.05, .05, .05), .5, 0)}


def mats(pal):
    return [bl.simple_mat(n, COL[n][0], COL[n][1], COL[n][2]) for n in pal]


t0 = time.time()
parts = {p.name: p for p in AS.exterior()}
GEAR = 'gear' in opts


def pose(p):
    """Rigid preview pose of the moving parts."""
    b = p.buf
    d = lambda a: math.radians(a)
    if p.name in ('ng_door', 'mg_door_u', 'mg_door_l') and GEAR:
        ang = {'ng_door': 88, 'mg_door_u': 105, 'mg_door_l': -92}[p.name]
        b = AS.rot_about(b, p.p0, p.p1 - p.p0, d(ang))
    if p.group == 'gear' and not GEAR:
        return None
    if 'canopy' in opts and p.name.startswith('canopy'):
        b = AS.rot_about(b, p.p0, p.p1 - p.p0, d(42))
    if 'deflect' in opts:
        an = {'lef': -28, 'flaperon': 25, 'aileron': 20, 'rudder': 25, 'stab': -20}.get(p.name)
        if an:
            b = AS.rot_about(b, p.p0, p.p1 - p.p0, d(an))
    return b


for p in parts.values():
    if 'nocanopy' in opts and p.name.startswith('canopy'):
        continue
    b = pose(p)
    if b is None:
        continue
    ang = 32 if p.pal is AS.PAL_AIR else 38
    if p.side == 'S':
        m = b.mirrored()
        w = MeshBuf(); w.merge(b); w.merge(m)
        bl.make_object(p.name, w, mats(p.pal), angle=ang)
    elif p.side == 'R':
        bl.make_object(p.name + '_R', b, mats(p.pal), angle=ang)
        bl.make_object(p.name + '_L', b, mats(p.pal), angle=ang, mirror=True)
    else:
        bl.make_object(p.name, b, mats(p.pal), angle=ang)

if 'backface' in opts:
    # red = we are looking at the back side of a face
    for m in bpy.data.materials:
        nt = m.node_tree
        g = nt.nodes.new('ShaderNodeNewGeometry'); mix = nt.nodes.new('ShaderNodeMixShader'); e = nt.nodes.new('ShaderNodeEmission')
        e.inputs[0].default_value = (1, 0, 0, 1)
        out = nt.nodes['Material Output']; b = nt.nodes['Principled BSDF']
        nt.links.new(g.outputs['Backfacing'], mix.inputs[0]); nt.links.new(b.outputs[0], mix.inputs[1]); nt.links.new(e.outputs[0], mix.inputs[2]); nt.links.new(mix.outputs[0], out.inputs[0])

tris = {o.name: sum(len(p.vertices) - 2 for p in o.data.polygons) for o in bpy.data.objects if o.type == 'MESH'}
print('built', round(time.time() - t0, 1), 's; tris', sum(tris.values()))
if 'tris' in opts:
    for k, v in sorted(tris.items(), key=lambda t: -t[1]):
        print('  ', k, v)
if 'ground' in opts or GEAR:
    me = bpy.data.meshes.new('ground'); z = PG.Z_GROUND - Z_REF
    me.from_pydata([(-60, -60, z), (60, -60, z), (60, 60, z), (-60, 60, z)], [], [(0, 1, 2, 3)]); me.materials.append(bl.simple_mat('ground', (.28, .28, .27), .9))
    if not any(w in ('top', 'side', 'front', 'bottom', 'p4', 'belly') for w in what):
        bpy.context.scene.collection.objects.link(bpy.data.objects.new('ground', me))
s = bl.setup_preview(samples=int(os.environ.get('SPP', 10)))
D = 100
cs = S_REF - 9.45
PX = 60.0

VIEWS = {
    'top': ((19.6, 14.2), lambda: setattr(bl.camera((0, cs, D), (0, cs, 0), ortho=19.6), 'rotation_euler', (0, 0, math.radians(-90)))),
    'side': ((19.6, 5.2), lambda: bl.camera((-D, cs, 1.35), (0, cs, 1.35), ortho=19.6, up='Y')),
    'front': ((14.2, 5.0), lambda: bl.camera((0, D, 1.3), (0, 0, 1.3), ortho=14.2)),
    'bottom': ((19.6, 14.2), lambda: setattr(bl.camera((0, cs, -D), (0, cs, 0), ortho=19.6), 'rotation_euler', (math.radians(180), 0, math.radians(-90)))),
}
PERSP = {
    'p1': ((-9.5, 17.5, 2.2), (0.3, 1.8, 0.2), 52), 'p2': ((-8.5, -16.5, 6.0), (0, -1.5, 0.3), 48), 'p3': ((-6.0, 9.5, 0.4), (-0.6, 4.0, 0.0), 50),
    'p4': ((-9, 13, -5.5), (0, 1.0, 0), 42), 'noseg': ((-3.4, 8.2, -.75), (0, 4.75, -.85), 55), 'maing': ((-5.2, 1.6, -.9), (-1.3, -1.25, -.7), 55),
    'rear': ((-2.6, -13.5, .9), (0, -5.6, .1), 50), 'cock': ((-2.4, 7.6, 2.6), (0, 6.3, .7), 50), 'full': ((-13.5, 13.0, 1.2), (0, .6, .35), 40),
    'belly': ((-2.0, 6.0, -7.5), (0, 0.4, 0), 35), 'top3': ((-9, 9, 11), (0, -.5, 0), 40), 'photo': ((-21, 9.6, .3), (0, 2.1, .25), 85), 'inta': ((-3.6, 9.0, .1), (-1.0, 4.6, -.1), 60)}
for w in what:
    t = time.time()
    if w in VIEWS:
        (a, b), f = VIEWS[w]
        s.render.resolution_x, s.render.resolution_y = int(a * PX), int(b * PX)
        f()
        if w == 'bottom':
            bpy.data.objects['Sun'].rotation_euler = (math.radians(150), 0, 0)
    else:
        l, tg, lens = PERSP[w]
        s.render.resolution_x, s.render.resolution_y = 1400, 760
        bl.camera(l, tg, lens=lens)
        if w in ('p4', 'belly'):
            bpy.data.objects['Sun'].rotation_euler = (math.radians(120), math.radians(-35), 0)
    bl.render(os.path.join(OUT, w + '.png'))
    print(w, round(time.time() - t, 1))
