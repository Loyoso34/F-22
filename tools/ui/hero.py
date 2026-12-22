"""
Path-traces the loading picture from the first menu viewpoint: the F-22 of this project on the wet ramp at golden hour.
Input: stage.* (tools/ui/stage.ts), scene.json, noise.raw, plate.*, c0..c4.* (tools/ui/plate.mjs), the aircraft asset and its skin maps.
usage: python tools/ui/hero.py <dir> <out.npy> [width] [samples] [x0,x1,y0,y1 crop in 0..1]
"""
import sys, os, json, math, time, hashlib, tempfile
import numpy as np
import bpy, _cycles
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__)); AIR = os.path.join(HERE, '..', 'aircraft', 'out')
IN, OUT = sys.argv[1], sys.argv[2]; WIDTH = int(sys.argv[3]) if len(sys.argv) > 3 else 956; SPP = int(sys.argv[4]) if len(sys.argv) > 4 else 48
CROP = [float(v) for v in sys.argv[5].split(',')] if len(sys.argv) > 5 else None
scene = json.load(open(f'{IN}/scene.json')); stage = json.load(open(f'{IN}/stage.json')); plate = json.load(open(f'{IN}/plate.json'))
SX, SZ = 10528.0, -11195.0; NIT = 2.0e-4 * scene['pre']                # stage point in world metres; radiance units per candela per square metre
ORG, OM = scene['origin'], scene['originMod']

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
NOISE = image('noise', np.fromfile(f'{IN}/noise.raw', np.uint8).reshape(scene['noiseN'], scene['noiseN'], 4)[..., :3])

# ------------------------------------------------------------------ aircraft
man = json.load(open(f'{AIR}/aircraft.json')); raw = open(f'{AIR}/aircraft.bin', 'rb').read(); rows = np.array(scene['rows'], float).reshape(-1, 3, 4); root = np.array(scene['root'], float).reshape(4, 4).T
matA, matB = np.array(scene['matA']), np.array(scene['matB'])


def group(name):
    g = man['groups'][name]; n, o = g['verts'], g['offset']; r = {}
    for k, c, t in (('pos', 3, np.float32), ('nrm', 3, np.float32), ('uv', 2, np.float32), ('uv1', 2, np.float32), ('id', 4, np.uint8)):
        r[k] = np.frombuffer(raw, t, n * c, o).reshape(n, c).astype(float if t is np.float32 else int); o += n * c * np.dtype(t).itemsize; o = (o + 3) & ~3
    r['idx'] = np.frombuffer(raw, np.uint32, g['tris'] * 3, o); return r


def posed(g):
    R = rows[g['id'][:, 0]]; p = np.einsum('nij,nj->ni', R[:, :, :3], g['pos']) + R[:, :, 3]; n = np.einsum('nij,nj->ni', R[:, :, :3], g['nrm']); w = p @ root[:3, :3].T + root[:3, 3] + np.array(ORG) - np.array([SX, 0, SZ])
    n = n @ root[:3, :3].T; return B(w), B(n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9))


def attributes(g):
    m = g['id'][:, 1]; ao = g['id'][:, 2] / 255
    return {'a_uv': np.stack([g['uv'][:, 0], g['uv'][:, 1], ao], 1), 'a_uv1': np.stack([g['uv1'][:, 0], g['uv1'][:, 1], ao * 0], 1), 'a_raw': g['pos'], 'a_base': matA[m, :3], 'a_prm': np.stack([matA[m, 3], matB[m, 0], matB[m, 1]], 1)}


ATTR = ['a_uv', 'a_uv1', 'a_raw', 'a_base', 'a_prm']; HEAD = 'vector a_uv = 0, vector a_uv1 = 0, vector a_raw = 0, vector a_base = 0, vector a_prm = 0, output color Col = 0, output float Rough = 0.5, output float Metal = 0, output normal Nor = N, output color Emit = 0, output float Coat = 0'
SKIN = COMMON + f'''shader skin({HEAD}) {{
  string LN = "{AIR}/skin_lines.png", MK = "{AIR}/skin_mask.png", NZ = "{NOISE}"; float x = a_raw[0], y = a_raw[1], z = a_raw[2], kind = a_prm[2];
  color nT = nz(NZ, x * 0.31 + y * 0.17, z * 0.31 + y * 0.17), nF = nz(NZ, x * 2.7 + y * 1.9, z * 2.7 + y * 1.3), nG = nz(NZ, x * 11.3 + y * 7.1, z * 10.7 - y * 6.3);
  float isS = fabs(kind - 1) < 0.5 ? 1 : 0, isN = fabs(kind - 2) < 0.5 ? 1 : 0, painted = max(isS, isN), ma = 0; float d = (float) texture(LN, a_uv[0], 1 - a_uv[1], "interp", "linear") * 24, dec = (float) texture(LN, a_uv1[0], 1 - a_uv1[1], "interp", "cubic"); color mk = (color) texture(MK, a_uv[0], 1 - a_uv[1], "interp", "linear", "alpha", ma);
  float seam = clamp((1.75 - d) / 0.5, 0, 1) * painted, lip = ss(9, 2, 9) * 0 + (1 - ss(2, 9, d)) * painted, tone = clamp(mk[0] + (nT[0] - 0.5) * 0.14, 0, 1);
  color p = mix(color(0.232, 0.242, 0.252), color(0.104, 0.110, 0.117), tone); p *= (nF[1] - 0.5) * 0.16 + (nG[0] - 0.5) * 0.07 + 1; p *= mk[1] * 0.13 + 0.97; p = mix(p, color(0.070, 0.066, 0.060), clamp(mk[2] * 0.42 * (nF[0] * 0.7 + 0.5), 0, 1));
  float mark = ss(0.44, 0.56, dec) * isS; p = mix(p, color(0.050, 0.053, 0.057), clamp(mark * 0.82 * (nF[0] * 0.35 + 0.75), 0, 1)); p = mix(p, color(0.012), ma * 0.9);
  color c = mix(color(a_base), p, isS); float ex = clamp((z - 5.35) / 0.95, 0, 1); c = mix(c, mix(color(0.30, 0.285, 0.265), color(0.21, 0.165, 0.135), ss(0.1, 0.8, ex + (nT[1] - 0.5) * 0.5)) * (nF[0] * 0.4 + 0.75), isN);
  c *= 1 - seam * 0.86; c *= 1 - lip * 0.10; Col = max(c, color(0.002));
  Metal = mix(a_prm[1], mix(0.46, 0.2, mk[2]), isS) * (1 - seam); Rough = mix(a_prm[0], 0.36 + mk[2] * 0.20 + (nT[1] - 0.5) * 0.20 + (nF[2] - 0.5) * 0.10 + mark * 0.14, isS); Rough = clamp(mix(Rough, 1, seam * 0.5), 0.04, 1);
  color w = nz(NZ, x * 0.83 + y * 0.6, z * 0.83 + y * 0.6); vector dn = vector(w[0] - 0.5, w[1] - 0.5, w[2] - 0.5) * 0.030 * isS; Nor = normalize(N + dn - N * dot(N, dn)); if (kind > 3.5 && kind < 4.5) Emit = color(1, 0.93, 0.82) * {2500 * NIT};
  if (fabs(kind - 5) < 0.5) Emit = color(0.33, 1.0, 0.42) * {14 * NIT};
}}'''
CKPT = COMMON + f'''shader cockpit({HEAD}) {{
  string NZ = "{NOISE}"; float kind = a_prm[2]; color n1 = nz(NZ, a_raw[0] * 3.1 + a_raw[1] * 2.3, a_raw[2] * 3.1 + a_raw[1] * 2.9), at = (color) texture("{AIR}/cockpit_atlas.png", a_uv[0], 1 - a_uv[1]); color c = color(a_base); if (fabs(kind - 6) < 0.5) c = pow(at[0], 2.2) * color(0.97, 1, 1.03);
  Col = max(c * ((n1[1] - 0.5) * 0.3 + 1), color(0.002)); Rough = clamp(a_prm[0] + (n1[0] - 0.5) * 0.2, 0.05, 1); Metal = a_prm[1]; Coat = (kind > 8.5 && kind < 9.5) || (kind > 6.5 && kind < 7.5) ? 0.9 : 0; if (kind > 6.5 && kind < 7.5) Emit = color(0.10, 0.32, 0.20) * {60 * NIT};
}}'''
GLASS = COMMON + f'''shader canopy({HEAD.replace('output color Col = 0, output float Rough = 0.5, output float Metal = 0, output normal Nor = N, output color Emit = 0, output float Coat = 0', 'output color Mir = 0, output color Thru = 0, output float Rough = 0.03')}) {{
  float nv = fabs(dot(N, I)), g = pow(1 - nv, 5), F = g * 0.93 + 0.07; color film = mix(color(1.0, 0.80, 0.47), color(1.0, 0.95, 0.86), pow(1 - nv, 3)); color sm = nz("{NOISE}", a_raw[0] * 1.9 + a_raw[1], a_raw[2] * 1.9);
  if (backfacing()) {{ Mir = F * 0.2; Thru = (1 - F * 0.2) * color(0.965, 0.955, 0.93); }} else {{ Mir = min(F + 0.11, 1.0) * film; Thru = (1 - F) * color(0.76, 0.68, 0.54); }} Rough = 0.03 + 0.03 * sm[2];
}}'''
RIM = 'shader rim(output color Col = 0.02, output float Rough = 0.5, output float Metal = 0, output normal Nor = N, output color Emit = 0, output float Coat = 0) { }'
mSkin, mCk, mGlass = material('skin', SKIN, ATTR), material('cockpit', CKPT, ATTR), material('canopy', GLASS, ATTR, principled=False)
for k in man['groups']:
    g = group(k); P, N = posed(g); mesh(k, P, N, g['idx'], attributes(g), mSkin if k in ('air', 'gear') else mGlass if k in ('glass', 'hudglass') else mCk)

# ------------------------------------------------------------------ hangar, vehicles, masts
sb = open(f'{IN}/stage.bin', 'rb').read(); n, m = stage['verts'], stage['idx']; o = 0
sp = np.frombuffer(sb, np.float32, n * 3, o).reshape(n, 3).copy(); o += n * 12; sn = np.frombuffer(sb, np.float32, n * 3, o).reshape(n, 3); o += n * 12; su = np.frombuffer(sb, np.float32, n * 2, o).reshape(n, 2); o += n * 8; sid = np.frombuffer(sb, np.uint8, n * 4, o).reshape(n, 4).astype(int); o += n * 4; si = np.frombuffer(sb, np.uint32, m, o)
sp[:, 1] += stage['elev']; pal = np.array(stage['palette'])
STRUCT = COMMON + f'''shader structure(vector s_uv = 0, vector s_id = 0, vector s_col = 0, output color Col = 0, output float Rough = 0.85, output float Metal = 0, output normal Nor = N, output color Emit = 0, output float Coat = 0) {{
  string NZ = "{NOISE}"; int M = (int) round(s_id[0]); float ext = s_id[1], a = s_uv[0], b = s_uv[1]; int up = fabs(N[2]) > 0.6; float wa = P[0] * N[1] - P[1] * N[0]; color g1 = up ? nz(NZ, P[0] / 31, P[1] / 31) : nz(NZ, wa / 23, P[2] / 41), g2 = up ? nz(NZ, P[0] / 3.1, P[1] / 3.1) : nz(NZ, wa / 2.3, P[2] / 2.3), g3 = nz(NZ, wa / 1.1, P[2] / 9.0);
  color c = color(s_col);
  if (M == {9}) {{ float x = mod(a / 0.42, 1); vector t = normalize(cross(vector(0, 0, 1), N)); float k = x < 0.18 ? 1 : x > 0.32 && x < 0.5 ? -1 : 0; Nor = normalize(N + t * k * 0.75); c *= (1 + (g1[0] - 0.5) * 0.4) * (1 + (g3[1] - 0.5) * 0.25); c *= line(b / 7.3, 0.004) > 0.5 ? 0.6 : 1; Rough = 0.42 + (g2[0] - 0.5) * 0.2; Metal = 0.25; }}
  else if (M == {11}) {{ c *= (1 + (g1[0] - 0.5) * 0.35 + (g2[1] - 0.5) * 0.25); c *= max(line(a / 2.4, 0.01), line(b / 2.4, 0.01)) > 0.5 ? 0.6 : 1; Rough = 0.45; }}
  else if (M == {18}) {{ c *= 1 + (g1[0] - 0.5) * 0.1; Rough = 0.28; Coat = 0.6; }}
  else if (M == {19}) {{ c = color(0.012, 0.014, 0.016); Rough = 0.06; Coat = 1; }}
  else if (M == {14}) {{ c *= 1 + (g1[0] - 0.5) * 0.35; Rough = 0.5; }}
  else if (M == {25}) {{ if (ext > 79) {{ Emit = color(1, 0.86, 0.66) * {42000 * NIT}; }} c = 0.8; }}
  else c *= 1 + (g1[0] - 0.5) * 0.4 + (g2[1] - 0.5) * 0.2;
  if (!up) c *= mix(1, g1[0] * 0.5 + 0.72, 0.8); Col = max(c, color(0.002));
}}'''
mesh('stage', B(sp), B(sn), si, {'s_uv': np.stack([su[:, 0], su[:, 1], su[:, 0] * 0], 1), 's_id': np.stack([sid[:, 0], sid[:, 3], sid[:, 2]], 1), 's_col': pal[np.minimum(sid[:, 1], len(pal) - 1)]}, material('structure', STRUCT, ['s_uv', 's_id', 's_col']))

# ------------------------------------------------------------------ trees
tj = json.load(open(f'{IN}/trees.json')); tb = open(f'{IN}/trees.bin', 'rb').read(); n, m = tj['verts'], tj['idx']; o = 0
tp = np.frombuffer(tb, np.float32, n * 3, o).reshape(n, 3); o += n * 12; tn = np.frombuffer(tb, np.float32, n * 3, o).reshape(n, 3); o += n * 12; tu = np.frombuffer(tb, np.float32, n * 2, o).reshape(n, 2); o += n * 8; tc = np.frombuffer(tb, np.float32, n * 4, o).reshape(n, 4); o += n * 16; ti = np.frombuffer(tb, np.uint32, m, o)
lv = np.fromfile(f'{IN}/leaves.raw', np.uint8); q = int(math.sqrt(len(lv) / 4)); lv = lv.reshape(q, q, 4); LV, LA = image('leaf', lv[..., :3]), image('leafa', lv[..., 3])
LEAF = f'''shader leaf(vector t_uv = 0, vector t_col = 0, output color Col = 0, output color Thru = 0, output float Alpha = 1) {{
  float tx = t_uv[0], ty = t_uv[1], wood = tx >= 1.5 ? 1 : 0; color t = (color) texture("{LV}", tx, 1 - ty, "interp", "linear"); float a = (float) texture("{LA}", tx, 1 - ty, "interp", "linear"); color b = color(t_col);
  color c = b * (t[0] * 1.5 + 0.12) * mix(color(0.90, 1.02, 0.95), color(1.22, 1.0, 0.72), t[1]); Col = max(mix(c, b, wood), color(0.002)); Thru = (1 - wood) * c * color(1.55, 1.35, 0.55) * 1.6; Alpha = wood > 0.5 ? 1 : smoothstep(0.36, 0.48, a);
}}'''
lm = bpy.data.materials.new('leaf'); lm.use_nodes = True; nt = lm.node_tree; nt.nodes.clear(); N_ = nt.nodes.new; L_ = nt.links.new; sc = script(nt, LEAF, [('Col', 'Color'), ('Thru', 'Color'), ('Alpha', 'Float')], [('t_uv', 'Vector'), ('t_col', 'Vector')])
for a in ('t_uv', 't_col'):
    q = N_('ShaderNodeAttribute'); q.attribute_name = a; L_(q.outputs['Vector'], sc.inputs[a])
d1, d2, ad, tr, mx, ou = N_('ShaderNodeBsdfDiffuse'), N_('ShaderNodeBsdfTranslucent'), N_('ShaderNodeAddShader'), N_('ShaderNodeBsdfTransparent'), N_('ShaderNodeMixShader'), N_('ShaderNodeOutputMaterial')
L_(sc.outputs['Col'], d1.inputs['Color']); L_(sc.outputs['Thru'], d2.inputs['Color']); L_(d1.outputs[0], ad.inputs[0]); L_(d2.outputs[0], ad.inputs[1]); L_(sc.outputs['Alpha'], mx.inputs[0]); L_(tr.outputs[0], mx.inputs[1]); L_(ad.outputs[0], mx.inputs[2]); L_(mx.outputs[0], ou.inputs['Surface'])
mesh('trees', B(tp), B(tn), ti, {'t_uv': np.stack([tu[:, 0], tu[:, 1], tu[:, 0] * 0], 1), 't_col': tc[:, :3]}, lm)

# ------------------------------------------------------------------ wet concrete
WET = float(os.environ.get('WET', scene['wet'])); LEAD, STOP = (-62, 52), 4.78; BX, BY, BR, BD = stage['basin'][0] * 1000 - SX, SZ - stage['basin'][1] * 1000, stage['basin'][2], stage['basin'][3]                      # metres ahead of the aircraft's reference point
GROUND = COMMON + f'''shader pavement(output color Col = 0.2, output float Rough = 0.5, output float Metal = 0, output normal Nor = N, output color Emit = 0, output float Coat = 0) {{
  string NZ = "{NOISE}"; float X = P[0] + {SX - ORG[0] + OM[0]}, Y = -P[1] + {SZ - ORG[2] + OM[1]}; color g1 = nz(NZ, X / 53, Y / 53), g2 = nz(NZ, X / 6.3, Y / 6.3), g17 = nz(NZ, X / 17, Y / 17), g27 = nz(NZ, X / 27, Y / 27), f1 = nz(NZ, X / 1.13, Y / 1.13), f2 = nz(NZ, X / 0.31, Y / 0.31), g71 = nz(NZ, X / 71, Y / 71);
  float a = X / 6.1, w = Y / 6.1, h = hash21(floor(a), floor(w)), da = min(mod(a, 1), 1 - mod(a, 1)) * 6.1, dw = min(mod(w, 1), 1 - mod(w, 1)) * 6.1, e = min(da, dw) + (f1[0] - 0.5) * 0.005, j = 1 - ss(0.010, 0.016, e), spall = 1 - ss(0.01, 0.03 + 0.07 * f1[1], e);
  // broom finish across each slab, fine aggregate, trowel marks
  float turn = hash21(floor(a) + 7, floor(w)) > 0.5 ? 1 : 0, br = turn > 0.5 ? X : Y, bl = turn > 0.5 ? Y : X; float broom = noise("perlin", br * 160, bl * 2.3) + 0.6 * noise("perlin", br * 71, bl * 1.1), agg = noise("perlin", P * 210), agg2 = noise("cell", P * 330);
  float tint = (h - 0.5) * 0.22 + 1 + (h > 0.95 ? 0.16 : 0) - (h < 0.03 ? 0.16 : 0); color c = color(0.300, 0.290, 0.268) * tint * ((g1[0] - 0.5) * 0.45 + (g2[1] - 0.5) * 0.40 + (f1[0] - 0.5) * 0.45 + (f2[0] - 0.5) * 0.35 + broom * 0.05 + agg * 0.16 + 1); c *= 1 - j * 0.85; c *= 1 - spall * 0.22;
  c *= ss(0.56, 0.86, g27[1]) * ss(0.52, 0.78, g1[1]) * -0.34 + 1; float cr = (1 - ss(0.0006, 0.0020, fabs(g71[0] - 0.5))) * (h > 0.66 ? 1 : 0); c *= 1 - cr * 0.6;
  float stain = ss(0.60, 0.74, f1[2] * 0.4 + g2[0] * 0.6); c *= 1 - stain * 0.18;
  // lead-in line of this parking place
  float ex = fabs(P[1] + (f2[1] - 0.5) * 0.012), along = P[0], wear = ss(0.28, 0.52, f1[0] * 0.5 + f2[1] * 0.35 + 0.12), on = along > {LEAD[0]} && along < {LEAD[1]} ? 1 : 0, yel = (1 - ss(0.074, 0.080, ex)) * on, blk = (1 - ss(0.146, 0.156, ex)) * on, tx = fabs(along - {STOP}), ty = fabs(P[1]); if (tx < 0.16 && ty < 1.0) blk = max(blk, 1); if (tx < 0.08 && ty < 0.92) yel = max(yel, 1);
  c = mix(c, color(0.030, 0.030, 0.031), blk * 0.85 * wear); c = mix(c, color(0.50, 0.30, 0.025) * (1 + (f2[0] - 0.5) * 0.4), yel * wear);
  float low = g1[0] * 0.55 + g17[1] * 0.45 + (g2[0] - 0.5) * 0.10 - j * 0.05 + {BD} * exp(-(pow(P[0] - {BX}, 2) + pow(P[1] - {BY}, 2)) / {BR * BR}), lv = low + {WET * 0.16} + (f1[0] - 0.5) * 0.012 + (f2[0] - 0.5) * 0.004, pud = ss(0.606, 0.628, lv), damp = ss(0.46, 0.60, lv);
  c *= mix(0.62, 0.36, damp); c = mix(c, c * color(0.60, 0.63, 0.66), pud); Col = max(c, color(0.003));
  Rough = clamp(mix(mix(0.66, 0.36, damp) + (f1[1] - 0.5) * 0.16 + agg * 0.05, 0.010, pud), 0.01, 1); Coat = 0;
  vector grain = vector(f2[0] - 0.5 + (f1[0] - 0.5) * 0.6, f2[1] - 0.5 + (f1[1] - 0.5) * 0.6, 0) * 0.05 + (turn > 0.5 ? vector(broom, 0, 0) : vector(0, broom, 0)) * 0.11 + vector(agg, noise("perlin", P * 190 + 40), 0) * 0.10, rip = vector(g2[0] - 0.5, g2[1] - 0.5, 0) * 0.0030 + vector(f1[0] - 0.5, f1[1] - 0.5, 0) * 0.0022; Nor = normalize(vector(0, 0, 1) + mix(grain * mix(1, 0.55, damp), rip, pud));
}}'''
gp = [(x, z) for x, z in stage['apron']]; gz = stage['elev'] + 0.02
from mathutils.geometry import tessellate_polygon
tri = tessellate_polygon([[Vector((x, -z, 0)) for x, z in gp]]); mesh('ground', np.array([(x, -z, gz) for x, z in gp]), None, np.array([i for t in tri for i in (t if (Vector((gp[t[1]][0] - gp[t[0]][0], -(gp[t[1]][1] - gp[t[0]][1]))).cross(Vector((gp[t[2]][0] - gp[t[0]][0], -(gp[t[2]][1] - gp[t[0]][1])))) > 0) else t[::-1])]), {}, material('pavement', GROUND, [], extra=[('IOR', 1.36)]))

# ------------------------------------------------------------------ sky, sea and skyline captured from the simulator
half = lambda k: (lambda j: np.fromfile(f'{IN}/{k}.raw', np.float16).reshape(j['h'], j['w'], 4)[..., :3].astype(np.float32))(json.load(open(f'{IN}/{k}.json')))


def exr(name, a, lim):
    im = bpy.data.images.new(name, a.shape[1], a.shape[0], alpha=False, float_buffer=True); q = np.ones((a.shape[0], a.shape[1], 4), np.float32); q[..., :3] = np.clip(np.nan_to_num(a, posinf=lim), 0, lim); im.colorspace_settings.name = 'Non-Color'
    im.pixels.foreach_set(q[::-1].ravel()); im.filepath_raw = f'{TMP}/{name}.exr'; im.file_format = 'OPEN_EXR'; im.save(); return im.filepath_raw


faces = [half(f'c{k}') for k in range(5)]; n = faces[0].shape[0]; PW, PH = 2048, 1024; th = (np.arange(PH) + 0.5) / PH * math.pi; ph = ((np.arange(PW) + 0.5) / PW - 0.5) * 2 * math.pi; T, Q = np.meshgrid(th, ph, indexing='ij')
d = np.stack([np.sin(T) * np.sin(Q), np.cos(T), -np.sin(T) * np.cos(Q)], -1); pano = np.zeros((PH, PW, 3), np.float32); best = np.full((PH, PW), -1.0)
k = math.sqrt(0.5)
for f, (F, R, U) in enumerate([((0, 0, -1), (1, 0, 0), (0, 1, 0)), ((1, 0, 0), (0, 0, 1), (0, 1, 0)), ((0, 0, 1), (-1, 0, 0), (0, 1, 0)), ((-1, 0, 0), (0, 0, -1), (0, 1, 0)), ((0, 1, 0), (1, 0, 0), (0, 0, 1))]):
    z = d @ np.array(F, float); x = (d @ np.array(R, float)) / np.maximum(z, 1e-6); y = (d @ np.array(U, float)) / np.maximum(z, 1e-6); ok = (z > 0) & (np.abs(x) <= 1.0) & (np.abs(y) <= 1.0) & (z > best); best[ok] = z[ok]
    a = np.clip((x * 0.5 + 0.5) * n - 0.5, 0, n - 1.001); b = np.clip((0.5 - y * 0.5) * n - 0.5, 0, n - 1.001); i, j = a.astype(int), b.astype(int); fa, fb = (a - i)[..., None], (b - j)[..., None]; A = faces[f]; v = (A[j, i] * (1 - fa) + A[j, i + 1] * fa) * (1 - fb) + (A[j + 1, i] * (1 - fa) + A[j + 1, i + 1] * fa) * fb; pano[ok] = v[ok]
pano[best < 0] = pano[int(PH * 0.72):int(PH * 0.75)].mean((0, 1))
fPano, fPlate = exr('pano', pano, 30), exr('plate', half('plate'), 60)
qx, qy, qz, qw = plate['q']; from mathutils import Quaternion
RM = Quaternion((qw, qx, qy, qz)).to_matrix(); CR, CU, CB = [B(np.array(RM.col[i])) for i in range(3)]; CF = -CB; TY = math.tan(math.radians(plate['fov'] / 2)); TX = TY * plate['aspect']; vec = lambda q: 'vector(%.9g, %.9g, %.9g)' % tuple(q)
SKY = f'''shader sky(output color Col = 0) {{
  vector d = normalize(P); float z = dot(d, {vec(CF)}), x = dot(d, {vec(CR)}) / max(z, 1e-4) / {TX}, y = dot(d, {vec(CU)}) / max(z, 1e-4) / {TY}; color c = (color) texture("{fPano}", atan2(d[0], d[1]) / {2 * math.pi} + 0.5, 1 - acos(clamp(d[2], -1, 1)) / {math.pi}, "interp", "linear");
  if (z > 0) {{ float e = max(fabs(x), fabs(y)), k = raytype("camera") ? 1 : 1 - smoothstep(0.90, 0.99, e); if (k > 0) {{ color q = (color) texture("{fPlate}", clamp(x, -0.9999, 0.9999) * 0.5 + 0.5, 0.5 + clamp(y, -0.9999, 0.9999) * 0.5, "interp", "cubic"); if (!raytype("camera")) q = min(q, color(6)); c = mix(c, q, k); }} }}
  Col = max(c, color(0));
}}'''
W = bpy.data.worlds.new('sky'); W.use_nodes = True; nt = W.node_tree; nt.nodes.clear(); wo = nt.nodes.new('ShaderNodeOutputWorld'); bg = nt.nodes.new('ShaderNodeBackground'); nt.links.new(script(nt, SKY, [('Col', 'Color')]).outputs[0], bg.inputs['Color']); nt.links.new(bg.outputs[0], wo.inputs['Surface']); S.world = W; W.cycles.sampling_method = 'MANUAL'; W.cycles.sample_map_resolution = 1024

sun = bpy.data.lights.new('sun', 'SUN'); E = np.array(scene['sunE']) * float(os.environ.get('SUN', 1)); sun.energy = float(E.max()); sun.color = (E / E.max()).tolist(); sun.angle = 0.0098; so = bpy.data.objects.new('sun', sun); S.collection.objects.link(so); so.rotation_euler = Vector(B(scene['sun'])).to_track_quat('Z', 'Y').to_euler()
# large soft sources on the camera's side, as a photographer would bring to the ramp: they shape the shaded half of the aircraft
R3 = root[:3, :3]; place = lambda p: R3 @ np.array(p, float) + root[:3, 3] + np.array(ORG) - np.array([SX, 0, SZ])


def soft(name, at, to, w, h, lux, col):
    p, t = place(at), place(to); r = np.linalg.norm(t - p); l = bpy.data.lights.new(name, 'AREA'); l.shape = 'RECTANGLE'; l.size, l.size_y = w, h; l.energy = lux * NIT * r * r * math.pi; l.color = col
    o = bpy.data.objects.new(name, l); S.collection.objects.link(o); o.location = B(p); o.rotation_euler = Vector(B(p - t)).to_track_quat('Z', 'Y').to_euler(); o.visible_camera = False


K = float(os.environ.get('FILM', 1))
soft('key', [-34, 11, -30], [0, 0, -2], 26, 9, 5200 * K, (1.0, 0.90, 0.80)); soft('low', [-22, 0.6, -14], [0, 0, 0], 22, 3.0, 2600 * K, (0.72, 0.87, 1.0))

# ------------------------------------------------------------------ camera and render
c = bpy.data.cameras.new('cam'); co = bpy.data.objects.new('cam', c); S.collection.objects.link(co); S.camera = co; pos = np.array(plate['pos']) - np.array([SX, 0, SZ])
co.matrix_world = Matrix.Translation(B(pos).tolist()) @ Matrix((CR, CU, CB)).transposed().to_4x4(); c.sensor_fit = 'VERTICAL'; c.sensor_height = 24; c.angle_y = math.radians(plate['fov']); c.clip_start = 0.05; c.clip_end = 5000
c.dof.use_dof = True; c.dof.focus_distance = 25.5; c.dof.aperture_fstop = 5.6; c.dof.aperture_blades = 9
H = round(WIDTH / plate['aspect']); S.render.resolution_x = WIDTH; S.render.resolution_y = H; S.render.resolution_percentage = 100
if CROP: S.render.use_border = True; S.render.use_crop_to_border = True; S.render.border_min_x, S.render.border_max_x, S.render.border_min_y, S.render.border_max_y = CROP
C = S.cycles; C.samples = SPP; C.use_adaptive_sampling = True; C.adaptive_threshold = 0.012; C.use_denoising = True; C.denoiser = 'OPENIMAGEDENOISE'; C.denoising_input_passes = 'RGB_ALBEDO_NORMAL'; C.denoising_prefilter = 'ACCURATE'; C.max_bounces = 8; C.diffuse_bounces = 4; C.glossy_bounces = 5; C.transmission_bounces = 4; C.transparent_max_bounces = 12; C.sample_clamp_indirect = 8; C.sample_clamp_direct = 0; C.caustics_reflective = False; C.caustics_refractive = False; C.blur_glossy = 0.4; C.pixel_filter_type = 'BLACKMAN_HARRIS'; C.filter_width = 1.5
S.view_settings.view_transform = 'Raw'; S.render.image_settings.file_format = 'OPEN_EXR'; S.render.image_settings.color_depth = '16'; S.render.film_transparent = False
t0 = time.time(); S.render.filepath = f'{TMP}/out.exr'; bpy.ops.render.render(write_still=True)
im = bpy.data.images.load(f'{TMP}/out.exr'); im.colorspace_settings.name = 'Non-Color'; w, h = im.size; a = np.empty(w * h * 4, np.float32); im.pixels.foreach_get(a); np.save(OUT, a.reshape(h, w, 4)[::-1, :, :3].astype(np.float16)); print('rendered', w, h, round(time.time() - t0, 1), 's')
