"""Preview of the crew station: python preview_cockpit.py OUT view"""
import sys, os, time, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
import bpy
import bl
from geom import *
import assembly as AS
import parts_cockpit as PC
import parts_pilot as PP

OUT, what = sys.argv[1], sys.argv[2].split(',')
opts = set(os.environ.get('OPTS', '').split(','))
os.makedirs(OUT, exist_ok=True)
bl.reset()
PAL = {'ck_panel': ((.05, .05, .055), .55, 0), 'ck_black': ((.022, .022, .024), .5, 0), 'ck_grey': ((.10, .105, .11), .55, 0), 'ck_metal': ((.45, .45, .46), .35, .9),
       'ck_knob': ((.03, .03, .032), .4, 0), 'ck_rubber': ((.02, .02, .02), .8, 0), 'ck_cushion': ((.055, .065, .045), .9, 0), 'ck_strap': ((.12, .13, .09), .9, 0),
       'ck_lens': ((.02, .05, .04), .05, .2), 'ck_yellow': ((.75, .55, .03), .5, 0), 'ck_red': ((.45, .03, .02), .45, 0), 'ck_lamp': ((.15, .5, .15), .3, 0),
       'ck_button': ((.06, .06, .065), .5, 0), 'ck_olive': ((.10, .13, .06), .5, 0), 'ck_glare': ((.012, .012, .013), .9, 0), 'ck_white': ((.75, .75, .72), .5, 0),
       'suit': ((.115, .125, .080), .9, 0), 'gsuit': ((.060, .070, .046), .9, 0), 'vest': ((.055, .058, .040), .9, 0), 'glove': ((.085, .095, .065), .8, 0), 'boot': ((.02, .02, .02), .5, 0),
       'helmet': ((.42, .43, .43), .5, 0), 'visor': ((.01, .01, .012), .06, .3), 'mask': ((.05, .055, .06), .6, 0), 'hose': ((.06, .065, .06), .7, 0), 'harness': ((.16, .155, .115), .85, 0)}
for n in ('scr_pmfd', 'scr_smfd_l', 'scr_smfd_r', 'scr_smfd_c', 'scr_ufd_l', 'scr_ufd_r'):
    PAL[n] = ((.004, .01, .008), .12, 0)
mats = [bl.simple_mat(n, *PAL[n]) for n in PC.CK_MATS]
atlas = os.path.join(OUT, 'cockpit_atlas.png')
if 'main' in what or not os.path.exists(atlas):
    PC.draw_atlas(atlas)
nt = mats[0].node_tree
im = nt.nodes.new('ShaderNodeTexImage'); im.image = bpy.data.images.load(atlas)
nt.links.new(im.outputs[0], nt.nodes['Principled BSDF'].inputs[0])
t0 = time.time()
st, scr, mov, glass = PC.build()
bl.make_object('ck_static', st, mats)
bl.make_object('ck_screens', scr, mats, weld=None)
for n, (b, p, a) in mov.items():
    bl.make_object(n, b, mats)
bl.make_object('seat', PC.seat(), mats, angle=40)
g = bl.simple_mat('hudglass', (.02, .05, .04), .02, 0)
g.node_tree.nodes['Principled BSDF'].inputs['Transmission Weight'].default_value = 1
g.node_tree.nodes['Principled BSDF'].inputs['IOR'].default_value = 1.05
bl.make_object('hud_glass', glass, [g, mats[PC.K['ck_metal']]])
tri = {'cockpit': sum(len(q) - 2 for q in st.f), 'moving': sum(len(q) - 2 for b, _, _ in mov.values() for q in b.f)}
if 'nopilot' not in opts:
    def obj(name, v, f, m, ratio):
        B = MeshBuf(); B.add_verts(v); B.f = [tuple(q) for q in f]; B.m = m.tolist()
        o = bl.make_object(name, B, mats, weld=None, angle=60)
        d = o.modifiers.new('d', 'DECIMATE'); d.ratio = ratio
        bpy.context.view_layer.update()
        dg = bpy.context.evaluated_depsgraph_get()
        tri[name] = len(o.evaluated_get(dg).data.polygons)
        return o
    body = [PP.body(), *PP.hands()]
    for i, (v, f, m) in enumerate(body):
        print('pilot part', i, len(f), round(time.time() - t0, 1)); obj('pilot%d' % i, v, f, m, 1)
    bl.make_object('kneeboard', PP.kneeboard(), mats); bl.make_object('tubes', PP.hoses(), mats, angle=60)
    if 'fp' not in opts:
        v, f, m, hb, piv = PP.head(); obj('head', v, f, m, .25); bl.make_object('hose', hb, mats)
    bl.make_object('straps', PP.straps(PP.Skin(*body[0][:2])), mats)
print('tris', tri, 'seat', sum(len(q) - 2 for q in PC.seat().f))
if 'shell' in opts:
    COL = {'skin': ((.27, .28, .29), .42, .25), 'frame': ((.36, .37, .38), .45, .2), 'dark': ((.03, .03, .03), .6, 0)}
    parts = {p.name: p for p in AS.oriented(AS.exterior())}
    for n in ('body', 'canopy_frame'):
        p = parts[n]
        b = AS.pose_part(p, True, 'canopy' in opts, False)
        w = MeshBuf(); w.merge(b); w.merge(b.mirrored())
        bl.make_object(n, w, [bl.simple_mat('x_' + q, *COL.get(q, COL['skin'])) for q in p.pal])
print('built', round(time.time() - t0, 1))
s = bl.setup_preview(samples=int(os.environ.get('SPP', 10)), sun=(-60, 50), strength=5, bg=(.8, .85, .9))
s.view_settings.exposure = float(os.environ.get("EXP", 1.2))
E = to_blender(PC.EYE)
tb = lambda p: tuple(to_blender(np.array(p, float)))
V = {'eye': (tuple(E), tb([3.3, 0, 1.02]), 20), 'panel': (tb([4.12, 0, 1.16]), tb([3.56, 0, .84]), 30), 'left': (tuple(E), tb([3.95, -.40, .70]), 24), 'right': (tuple(E), tb([3.95, .40, .70]), 24),
     'down': (tuple(E + np.array([0, 0, .05])), tb([3.75, 0, .55]), 20), 'ext': (tb([2.0, -2.2, 1.9]), tb([4.1, 0, .95]), 50), 'extr': (tb([5.6, 2.4, 2.1]), tb([4.1, 0, .95]), 50),
     'lap': (tuple(E + np.array([0, 0, .03])), tb([3.86, 0, .50]), 24), 'handr': (tb([4.02, .16, 1.10]), tb([3.88, .385, .80]), 60), 'handl': (tb([4.05, -.14, 1.12]), tb([3.91, -.385, .80]), 60),
     'sidev': (tb([4.1, -3.0, 1.1]), tb([4.1, 0, .9]), 60), 'face': (tb([3.3, -.55, 1.45]), tb([4.25, 0, 1.22]), 55), 'main': (tuple(E), tb([3.3, 0, 1.0]), 18)}
for w in what:
    l, tg, lens = V[w]
    s.render.resolution_x, s.render.resolution_y = 1400, 760
    t = time.time()
    bl.camera(l, tg, lens=lens)
    bl.render(os.path.join(OUT, w + '.png'))
    print(w, round(time.time() - t, 1))
