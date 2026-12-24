"""
Shared by the scripts that path-trace this project's own F-22 with Cycles (bpy): scene start-up, open shading language materials that
repeat the simulator's aircraft shaders, and the aircraft itself in any pose.
"""
import os, json, math, hashlib, tempfile
import numpy as np
import bpy, _cycles
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__)); AIR = os.path.join(HERE, '..', 'aircraft', 'out')
bpy.ops.wm.read_factory_settings(use_empty=True)
S = bpy.context.scene; S.render.engine = 'CYCLES'; S.cycles.device = 'CPU'; S.cycles.shading_system = True
TMP = tempfile.mkdtemp()


def B(p):
    """engine axes (x east, y up, z south) to Blender axes"""
    p = np.asarray(p, float); return np.stack([p[..., 0], -p[..., 2], p[..., 1]], -1)


def script(nt, src, outs, ins=()):
    h = hashlib.md5(src.encode()).hexdigest(); a = f'{TMP}/{h}.osl'; o = f'{TMP}/{h}.oso'; open(a, 'w').write(src)
    if not _cycles.osl_compile(a, o): raise SystemExit('shader does not compile')
    n = nt.nodes.new('ShaderNodeScript'); n.mode = 'INTERNAL'; code = open(o).read(); n.bytecode = code; n.bytecode_hash = hashlib.md5(code.encode()).hexdigest()
    for k, t in ins: n.inputs.new(type='NodeSocket' + t, name=k, identifier=k)
    for k, t in outs: n.outputs.new(type='NodeSocket' + t, name=k, identifier=k)
    return n


def image(name, a, mode=None):
    from PIL import Image
    p = f'{TMP}/{name}.png'; Image.fromarray(a, mode).save(p); return p


def material(name, src, attrs, principled=True, extra=()):
    m = bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree; P = nt.nodes['Principled BSDF']; out = nt.nodes['Material Output']
    outs = [('Col', 'Color'), ('Rough', 'Float'), ('Metal', 'Float'), ('Nor', 'Vector'), ('Emit', 'Color'), ('Coat', 'Float')] if principled else [('Mir', 'Color'), ('Thru', 'Color'), ('Rough', 'Float')]
    n = script(nt, src, outs, [(a, 'Vector') for a in attrs])
    for a in attrs:
        q = nt.nodes.new('ShaderNodeAttribute'); q.attribute_name = a; nt.links.new(q.outputs['Vector'], n.inputs[a])
    if principled:
        L = nt.links.new; L(n.outputs['Col'], P.inputs['Base Color']); L(n.outputs['Rough'], P.inputs['Roughness']); L(n.outputs['Metal'], P.inputs['Metallic']); L(n.outputs['Nor'], P.inputs['Normal']); L(n.outputs['Emit'], P.inputs['Emission Color']); P.inputs['Emission Strength'].default_value = 1
        L(n.outputs['Coat'], P.inputs['Coat Weight']); P.inputs['Coat Roughness'].default_value = 0.03
        for k, v in extra: P.inputs[k].default_value = v
    else:
        g, t, a = nt.nodes.new('ShaderNodeBsdfGlossy'), nt.nodes.new('ShaderNodeBsdfTransparent'), nt.nodes.new('ShaderNodeAddShader'); L = nt.links.new; L(n.outputs['Mir'], g.inputs['Color']); L(n.outputs['Rough'], g.inputs['Roughness']); L(n.outputs['Thru'], t.inputs['Color']); L(g.outputs[0], a.inputs[0]); L(t.outputs[0], a.inputs[1]); L(a.outputs[0], out.inputs['Surface'])
    return m


def mesh(name, P, N, I, attrs, mat):
    me = bpy.data.meshes.new(name); n, t = len(P), len(I) // 3
    me.vertices.add(n); me.vertices.foreach_set('co', np.asarray(P, np.float32).ravel()); me.loops.add(t * 3); me.loops.foreach_set('vertex_index', np.asarray(I, np.int32)); me.polygons.add(t); me.polygons.foreach_set('loop_start', np.arange(0, t * 3, 3, dtype=np.int32))
    me.update(calc_edges=True); me.polygons.foreach_set('use_smooth', np.ones(t, bool)); me.materials.append(mat)
    for k, v in attrs.items():
        a = me.attributes.new(k, 'FLOAT_VECTOR', 'POINT'); a.data.foreach_set('vector', np.asarray(v, np.float32).ravel())
    if N is not None: me.normals_split_custom_set_from_vertices(np.asarray(N, float).tolist())
    o = bpy.data.objects.new(name, me); S.collection.objects.link(o); return o


COMMON = '''
float ss(float a, float b, float x) { float t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
float hash21(float x, float y) { vector q = vector(mod(x * 0.1031, 1), mod(y * 0.1030, 1), mod(x * 0.0973, 1)); q += dot(q, vector(q[1], q[2], q[0]) + 33.33); return mod((q[0] + q[1]) * q[2], 1); }
color nz(string f, float u, float v) { return (color) texture(f, u - floor(u), 1 - (v - floor(v)), "interp", "cubic"); }
float line(float x, float w) { float f = mod(x, 1); return min(f, 1 - f) < w * 0.5 ? 1 : 0; }
'''


def noise(folder, scene):
    return image('noise', np.fromfile(f'{folder}/noise.raw', np.uint8).reshape(scene['noiseN'], scene['noiseN'], 4)[..., :3])


def aircraft(folder, scene, rows, root, offset, nit):
    """Adds the aircraft: `rows` are its part matrices, `root` the 4x4 matrix of the model and `offset` a translation, all in engine axes."""
    global NOISE
    NOISE = noise(folder, scene); man = json.load(open(f'{AIR}/aircraft.json')); raw = open(f'{AIR}/aircraft.bin', 'rb').read(); matA, matB = np.array(scene['matA']), np.array(scene['matB'])

    def group(name):
        g = man['groups'][name]; n, o = g['verts'], g['offset']; r = {}
        for k, c, t in (('pos', 3, np.float32), ('nrm', 3, np.float32), ('uv', 2, np.float32), ('uv1', 2, np.float32), ('id', 4, np.uint8)):
            r[k] = np.frombuffer(raw, t, n * c, o).reshape(n, c).astype(float if t is np.float32 else int); o += n * c * np.dtype(t).itemsize; o = (o + 3) & ~3
        t = np.frombuffer(raw, np.uint32, g['tris'] * 3, o).reshape(-1, 3); r['idx'] = t[r['id'][t[:, 0], 1] != man['materials'].index('web')].ravel(); return r      # the webs only belong into views from afar


    def posed(g):
        R = rows[g['id'][:, 0]]; p = np.einsum('nij,nj->ni', R[:, :, :3], g['pos']) + R[:, :, 3]; n = np.einsum('nij,nj->ni', R[:, :, :3], g['nrm']); w = p @ root[:3, :3].T + root[:3, 3] + np.asarray(offset, float)
        n = n @ root[:3, :3].T; return B(w), B(n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9))


    def attributes(g):
        m = g['id'][:, 1]; ao = g['id'][:, 2] / 255
        return {'a_uv': np.stack([g['uv'][:, 0], g['uv'][:, 1], ao], 1), 'a_uv1': np.stack([g['uv1'][:, 0], g['uv1'][:, 1], ao * 0], 1), 'a_raw': g['pos'], 'a_base': matA[m, :3], 'a_prm': np.stack([matA[m, 3], matB[m, 0], matB[m, 1]], 1)}


    ATTR = ['a_uv', 'a_uv1', 'a_raw', 'a_base', 'a_prm']; HEAD = 'vector a_uv = 0, vector a_uv1 = 0, vector a_raw = 0, vector a_base = 0, vector a_prm = 0, output color Col = 0, output float Rough = 0.5, output float Metal = 0, output normal Nor = N, output color Emit = 0, output float Coat = 0'
    SKIN = COMMON + f'''shader skin({HEAD}) {{
      string LN = "{AIR}/skin_lines.png", MK = "{AIR}/skin_mask.png", NZ = "{NOISE}"; float x = a_raw[0], y = a_raw[1], z = a_raw[2], kind = a_prm[2];
      color nT = nz(NZ, x * 0.31 + y * 0.17, z * 0.31 + y * 0.17), nF = nz(NZ, x * 2.7 + y * 1.9, z * 2.7 + y * 1.3), nG = nz(NZ, x * 11.3 + y * 7.1, z * 10.7 - y * 6.3);
      float isS = fabs(kind - 1) < 0.5 ? 1 : 0, isN = fabs(kind - 2) < 0.5 ? 1 : 0, painted = max(isS, isN), ma = 0; float d = (float) texture(LN, a_uv[0], 1 - a_uv[1], "interp", "linear") * 24, dec = (float) texture(LN, a_uv1[0], 1 - a_uv1[1], "interp", "cubic"); color mk = (color) texture(MK, a_uv[0], 1 - a_uv[1], "interp", "linear", "alpha", ma);
      float seam = clamp((0.65 + 1.1 * ss(0.6, 0.72, mk[1]) - d) / 0.5, 0, 1) * painted, lip = ss(9, 2, 9) * 0 + (1 - ss(2, 9, d)) * painted, tone = clamp(mk[0] + (nT[0] - 0.5) * 0.14, 0, 1);
      color p = mix(color(0.232, 0.242, 0.252), color(0.104, 0.110, 0.117), tone); p *= (nF[1] - 0.5) * 0.16 + (nG[0] - 0.5) * 0.07 + 1; p *= min(mk[1], 0.8) * 0.1625 + 0.97; p = mix(p, color(0.070, 0.066, 0.060), clamp(mk[2] * 0.42 * (nF[0] * 0.7 + 0.5), 0, 1));
      float mark = ss(0.44, 0.56, dec) * isS; p = mix(p, color(0.050, 0.053, 0.057), clamp(mark * 0.82 * (nF[0] * 0.35 + 0.75), 0, 1)); p = mix(p, color(0.012), ma * 0.9);
      color c = mix(color(a_base), p, isS); float ex = clamp((z - 5.35) / 0.95, 0, 1); c = mix(c, mix(color(0.30, 0.285, 0.265), color(0.21, 0.165, 0.135), ss(0.1, 0.8, ex + (nT[1] - 0.5) * 0.5)) * (nF[0] * 0.4 + 0.75), isN);
      c *= 1 - seam * 0.86; c *= 1 - lip * 0.10; Col = max(c, color(0.002));
      Metal = mix(a_prm[1], mix(0.46, 0.2, mk[2]), isS) * (1 - seam); Rough = mix(a_prm[0], 0.36 + mk[2] * 0.20 + (nT[1] - 0.5) * 0.20 + (nF[2] - 0.5) * 0.10 + mark * 0.14, isS); Rough = clamp(mix(Rough, 1, seam * 0.5), 0.04, 1);
      color w = nz(NZ, x * 0.83 + y * 0.6, z * 0.83 + y * 0.6); vector dn = vector(w[0] - 0.5, w[1] - 0.5, w[2] - 0.5) * 0.030 * isS; Nor = normalize(N + dn - N * dot(N, dn)); if (kind > 3.5 && kind < 4.5) Emit = color(1, 0.93, 0.82) * {2500 * nit};
      if (fabs(kind - 5) < 0.5) Emit = color(0.33, 1.0, 0.42) * {14 * nit};
    }}'''
    CKPT = COMMON + f'''shader cockpit({HEAD}) {{
      string NZ = "{NOISE}"; float kind = a_prm[2]; color n1 = nz(NZ, a_raw[0] * 3.1 + a_raw[1] * 2.3, a_raw[2] * 3.1 + a_raw[1] * 2.9), at = (color) texture("{AIR}/cockpit_atlas.png", a_uv[0], 1 - a_uv[1]); color c = color(a_base); if (fabs(kind - 6) < 0.5) c = pow(at[0], 2.2) * color(0.97, 1, 1.03);
      Col = max(c * ((n1[1] - 0.5) * 0.3 + 1), color(0.002)); Rough = clamp(a_prm[0] + (n1[0] - 0.5) * 0.2, 0.05, 1); Metal = a_prm[1]; Coat = (kind > 8.5 && kind < 9.5) || (kind > 6.5 && kind < 7.5) ? 0.9 : 0; if (kind > 6.5 && kind < 7.5) Emit = color(0.10, 0.32, 0.20) * {60 * nit};
    }}'''
    GLASS = COMMON + f'''shader canopy({HEAD.replace('output color Col = 0, output float Rough = 0.5, output float Metal = 0, output normal Nor = N, output color Emit = 0, output float Coat = 0', 'output color Mir = 0, output color Thru = 0, output float Rough = 0.03')}) {{
      float nv = fabs(dot(N, I)), g = pow(1 - nv, 5), F = g * 0.93 + 0.07; color film = mix(color(1.0, 0.80, 0.47), color(1.0, 0.95, 0.86), pow(1 - nv, 3)); color sm = nz("{NOISE}", a_raw[0] * 1.9 + a_raw[1], a_raw[2] * 1.9);
      if (backfacing()) {{ Mir = F * 0.2; Thru = (1 - F * 0.2) * color(0.965, 0.955, 0.93); }} else {{ Mir = min(F + 0.11, 1.0) * film; Thru = (1 - F) * color(0.76, 0.68, 0.54); }} Rough = 0.03 + 0.03 * sm[2];
    }}'''
    RIM = 'shader rim(output color Col = 0.02, output float Rough = 0.5, output float Metal = 0, output normal Nor = N, output color Emit = 0, output float Coat = 0) { }'
    mSkin, mCk, mGlass = material('skin', SKIN, ATTR), material('cockpit', CKPT, ATTR), material('canopy', GLASS, ATTR, principled=False)
    for k in man['groups']:
        g = group(k); P, N = posed(g); mesh(k, P, N, g['idx'], attributes(g), mSkin if k in ('air', 'gear') else mGlass if k in ('glass', 'hudglass') else mCk)


def soft(name, p, t, w, h, power, col, seen=True):
    """Rectangular soft light at p facing t (engine axes); `power` is the irradiance at t in radiance units times pi."""
    p, t = np.asarray(p, float), np.asarray(t, float); r = np.linalg.norm(t - p); l = bpy.data.lights.new(name, 'AREA'); l.shape = 'RECTANGLE'; l.size, l.size_y = w, h; l.energy = power * r * r * math.pi; l.color = col
    o = bpy.data.objects.new(name, l); S.collection.objects.link(o); o.location = B(p); o.rotation_euler = Vector(B(p - t)).to_track_quat('Z', 'Y').to_euler(); o.visible_camera = False; o.visible_glossy = seen; return o


def render(width, height, samples, crop=None, transparent=False):
    """Renders to a linear array, top row first."""
    S.render.resolution_x, S.render.resolution_y, S.render.resolution_percentage = width, height, 100
    if crop: S.render.use_border = S.render.use_crop_to_border = True; S.render.border_min_x, S.render.border_max_x, S.render.border_min_y, S.render.border_max_y = crop
    C = S.cycles; C.samples = samples; C.use_adaptive_sampling = True; C.adaptive_threshold = 0.012; C.use_denoising = True; C.denoiser = 'OPENIMAGEDENOISE'; C.denoising_input_passes = 'RGB_ALBEDO_NORMAL'; C.denoising_prefilter = 'ACCURATE'
    C.max_bounces, C.diffuse_bounces, C.glossy_bounces, C.transmission_bounces, C.transparent_max_bounces = 8, 4, 5, 4, 12; C.sample_clamp_indirect = 8; C.sample_clamp_direct = 0; C.caustics_reflective = C.caustics_refractive = False; C.blur_glossy = 0.4; C.pixel_filter_type = 'BLACKMAN_HARRIS'; C.filter_width = 1.5
    S.view_settings.view_transform = 'Raw'; S.render.image_settings.file_format = 'OPEN_EXR'; S.render.image_settings.color_mode = 'RGBA'; S.render.image_settings.color_depth = '16'; S.render.film_transparent = transparent; S.render.filepath = f'{TMP}/out.exr'; bpy.ops.render.render(write_still=True)
    im = bpy.data.images.load(f'{TMP}/out.exr'); im.colorspace_settings.name = 'Non-Color'; w, h = im.size; a = np.empty(w * h * 4, np.float32); im.pixels.foreach_get(a); return a.reshape(h, w, 4)[::-1]
