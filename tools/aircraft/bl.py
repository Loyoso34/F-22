"""Blender helpers: MeshBuf -> object, quick preview rendering."""
import bpy, bmesh, math, os
import numpy as np
from mathutils import Vector, Matrix
from geom import to_blender, MeshBuf


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


_mats = {}


def simple_mat(name, color, rough=.5, metal=0.0, emis=None):
    if name in _mats and _mats[name].name in bpy.data.materials:
        return _mats[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    if emis:
        b.inputs['Emission Color'].default_value = (*emis, 1)
        b.inputs['Emission Strength'].default_value = 1
    _mats[name] = m
    return m


def make_object(name, buf, mats, weld=2e-4, angle=32.0, pivot=None, parent=None, mirror=False):
    v, f, mi = buf.arrays()
    vb = to_blender(v)
    if mirror:
        vb = vb.copy(); vb[:, 0] *= -1
        f = [tuple(reversed(q)) for q in f]
    # drop degenerate faces after welding identical coordinates
    me = bpy.data.meshes.new(name)
    me.from_pydata(vb.tolist(), [], [list(q) for q in f])
    for m in mats:
        me.materials.append(m)
    me.polygons.foreach_set('material_index', np.asarray(mi, dtype=np.int32) % 100)
    uv = getattr(buf, 'uv', None)
    if uv:
        lay = me.uv_layers.new(name='UVMap')
        for fi, q in uv.items():
            p = me.polygons[fi]
            idx = list(p.loop_indices)
            if mirror:
                idx = idx[::-1]
            for li, t in zip(idx, q):
                lay.data[li].uv = (t[0], 1 - t[1])
    bm = bmesh.new()
    bm.from_mesh(me)
    if weld:
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=weld)
        bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=1e-5)
    bm.to_mesh(me)
    bm.free()
    me.update()
    for p in me.polygons:
        p.use_smooth = True
    if angle is not None:
        me.set_sharp_from_angle(angle=math.radians(angle))
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    if pivot is not None:
        pv = to_blender(np.asarray(pivot, float)).copy()
        if mirror:
            pv[0] *= -1
        me.transform(Matrix.Translation(-Vector(pv)))
        ob.location = pv
    if parent:
        ob.parent = parent
        ob.matrix_parent_inverse = parent.matrix_world.inverted()
    return ob


def thinned(v, f, ratio, tiny=0.0):
    """Quadric edge collapse of a triangle mesh; plain arrays in and out. tiny: edges shorter than this go first."""
    me = bpy.data.meshes.new('thin'); me.from_pydata(np.asarray(v, float).tolist(), [], np.asarray(f).tolist())
    if tiny:
        bm = bmesh.new(); bm.from_mesh(me); n0 = len(bm.faces)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=tiny); bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=tiny * .1)
        ratio = min(1.0, ratio * n0 / max(len(bm.faces), 1)); bm.to_mesh(me); bm.free()
    ob = bpy.data.objects.new('thin', me); bpy.context.scene.collection.objects.link(ob)
    d = ob.modifiers.new('d', 'DECIMATE'); d.ratio = ratio
    bpy.context.view_layer.update()
    ev = bpy.data.meshes.new_from_object(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    co = np.zeros(len(ev.vertices) * 3); ev.vertices.foreach_get('co', co)
    fa = [list(p.vertices) for p in ev.polygons]
    fa = [[q[0], q[i], q[i + 1]] for q in fa for i in range(1, len(q) - 1)]
    bpy.data.objects.remove(ob); bpy.data.meshes.remove(me); bpy.data.meshes.remove(ev)
    return co.reshape(-1, 3), np.array(fa)


def setup_preview(res=(1200, 500), samples=24, sky=True, sun=(35, 40), strength=3.0, bg=(.55, .6, .66)):
    s = bpy.context.scene
    s.render.engine = 'CYCLES'
    s.cycles.device = 'CPU'
    s.cycles.samples = samples
    s.cycles.use_denoising = True
    s.cycles.denoiser = 'OPENIMAGEDENOISE'
    s.cycles.max_bounces = 6
    s.render.resolution_x, s.render.resolution_y = res
    s.render.resolution_percentage = 100
    s.view_settings.view_transform = 'AgX'
    if not s.world:
        w = bpy.data.worlds.new('W'); s.world = w
        w.use_nodes = True
    w = s.world
    nt = w.node_tree
    b = nt.nodes['Background']
    b.inputs[0].default_value = (*bg, 1)
    b.inputs[1].default_value = 0.8
    if 'Sun' not in bpy.data.objects:
        L = bpy.data.lights.new('Sun', 'SUN'); L.energy = strength; L.angle = math.radians(0.8)
        o = bpy.data.objects.new('Sun', L); s.collection.objects.link(o)
    o = bpy.data.objects['Sun']
    az, el = math.radians(sun[0]), math.radians(sun[1])
    d = Vector((math.cos(el) * math.sin(az), math.cos(el) * math.cos(az), math.sin(el)))
    o.rotation_euler = d.to_track_quat('Z', 'Y').to_euler()
    return s


def camera(loc, target, lens=50, ortho=None, up='Y'):
    s = bpy.context.scene
    if 'Cam' in bpy.data.objects:
        o = bpy.data.objects['Cam']
    else:
        c = bpy.data.cameras.new('Cam'); o = bpy.data.objects.new('Cam', c); s.collection.objects.link(o)
    o.location = Vector(loc)
    o.rotation_euler = (Vector(target) - o.location).to_track_quat('-Z', up).to_euler()
    c = o.data
    c.clip_start = 0.01; c.clip_end = 5000
    if ortho:
        c.type = 'ORTHO'; c.ortho_scale = ortho
    else:
        c.type = 'PERSP'; c.lens = lens
    s.camera = o
    return o


def render(path):
    bpy.context.scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
