"""
Path-traces the loading picture from the first menu viewpoint: the F-22 of this project on the wet ramp at golden hour.
Input: stage.* (tools/ui/stage.ts), scene.json, noise.raw, plate.*, c0..c4.* (tools/ui/plate.mjs), the aircraft asset and its skin maps.
usage: python tools/ui/hero.py <dir> <out.npy> [width] [samples] [x0,x1,y0,y1 crop in 0..1]
"""
import sys, os, json, math, time
import numpy as np
import bpy
from mathutils import Matrix, Quaternion, Vector
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tracer
from tracer import B, COMMON, S, TMP, aircraft, image, material, mesh, render, script, soft

IN, OUT = sys.argv[1], sys.argv[2]; WIDTH = int(sys.argv[3]) if len(sys.argv) > 3 else 956; SPP = int(sys.argv[4]) if len(sys.argv) > 4 else 48
CROP = [float(v) for v in sys.argv[5].split(',')] if len(sys.argv) > 5 else None
scene = json.load(open(f'{IN}/scene.json')); stage = json.load(open(f'{IN}/stage.json')); plate = json.load(open(f'{IN}/plate.json'))
SX, SZ = 10528.0, -11195.0; NIT = 2.0e-4 * scene['pre']                # stage point in world metres; radiance units per candela per square metre
ORG, OM = scene['origin'], scene['originMod']
root = np.array(scene['root'], float).reshape(4, 4).T; SHIFT = np.array(ORG) - np.array([SX, 0, SZ])
aircraft(IN, scene, np.array(scene['rows'], float).reshape(-1, 3, 4), root, SHIFT, NIT); NOISE = tracer.NOISE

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
# colour is stored multiplied by its weight in the multisample average, see src/render/space.ts
half = lambda k: (lambda q: q[..., :3] / np.maximum(q[..., 3:], 1e-4))((lambda j: np.fromfile(f'{IN}/{k}.raw', np.float16).reshape(j['h'], j['w'], 4).astype(np.float32))(json.load(open(f'{IN}/{k}.json'))))


def soften(a, lim):
    """limits brightness without changing the hue, so that the sun does not turn white-blue"""
    return a * np.minimum(1, lim / np.maximum(a.max(-1, keepdims=True), 1e-6))


def exr(name, a, lim):
    im = bpy.data.images.new(name, a.shape[1], a.shape[0], alpha=False, float_buffer=True); q = np.ones((a.shape[0], a.shape[1], 4), np.float32); q[..., :3] = soften(np.nan_to_num(np.maximum(a, 0), posinf=lim), lim); im.colorspace_settings.name = 'Non-Color'
    im.pixels.foreach_set(q[::-1].ravel()); im.filepath_raw = f'{TMP}/{name}.exr'; im.file_format = 'OPEN_EXR'; im.save(); return im.filepath_raw


faces = [half(f'c{k}') for k in range(5)]; n = faces[0].shape[0]; PW, PH = 2048, 1024; th = (np.arange(PH) + 0.5) / PH * math.pi; ph = ((np.arange(PW) + 0.5) / PW - 0.5) * 2 * math.pi; T, Q = np.meshgrid(th, ph, indexing='ij')
d = np.stack([np.sin(T) * np.sin(Q), np.cos(T), -np.sin(T) * np.cos(Q)], -1); pano = np.zeros((PH, PW, 3), np.float32); best = np.full((PH, PW), -1.0)
k = math.sqrt(0.5)
for f, (F, R, U) in enumerate([((0, 0, -1), (1, 0, 0), (0, 1, 0)), ((1, 0, 0), (0, 0, 1), (0, 1, 0)), ((0, 0, 1), (-1, 0, 0), (0, 1, 0)), ((-1, 0, 0), (0, 0, -1), (0, 1, 0)), ((0, 1, 0), (1, 0, 0), (0, 0, 1))]):
    z = d @ np.array(F, float); x = (d @ np.array(R, float)) / np.maximum(z, 1e-6); y = (d @ np.array(U, float)) / np.maximum(z, 1e-6); ok = (z > 0) & (np.abs(x) <= 1.0) & (np.abs(y) <= 1.0) & (z > best); best[ok] = z[ok]
    a = np.clip((x * 0.5 + 0.5) * n - 0.5, 0, n - 1.001); b = np.clip((0.5 - y * 0.5) * n - 0.5, 0, n - 1.001); i, j = a.astype(int), b.astype(int); fa, fb = (a - i)[..., None], (b - j)[..., None]; A = faces[f]; v = (A[j, i] * (1 - fa) + A[j, i + 1] * fa) * (1 - fb) + (A[j + 1, i] * (1 - fa) + A[j + 1, i + 1] * fa) * fb; pano[ok] = v[ok]
pano[best < 0] = pano[int(PH * 0.72):int(PH * 0.75)].mean((0, 1))
fPano, fPlate = exr('pano', pano, 30), exr('plate', half('plate'), 60)
qx, qy, qz, qw = plate['q']
RM = Quaternion((qw, qx, qy, qz)).to_matrix(); CR, CU, CB = [B(np.array(RM.col[i])) for i in range(3)]; CF = -CB; TY = math.tan(math.radians(plate['fov'] / 2)); TX = TY * plate['aspect']; vec = lambda q: 'vector(%.9g, %.9g, %.9g)' % tuple(q)
SKY = f'''shader sky(output color Col = 0) {{
  vector d = normalize(P); float z = dot(d, {vec(CF)}), x = dot(d, {vec(CR)}) / max(z, 1e-4) / {TX}, y = dot(d, {vec(CU)}) / max(z, 1e-4) / {TY}; color c = (color) texture("{fPano}", atan2(d[0], d[1]) / {2 * math.pi} + 0.5, 1 - acos(clamp(d[2], -1, 1)) / {math.pi}, "interp", "linear");
  if (z > 0) {{ float e = max(fabs(x), fabs(y)), k = raytype("camera") ? 1 : 1 - smoothstep(0.90, 0.99, e); if (k > 0) {{ color q = (color) texture("{fPlate}", clamp(x, -0.9999, 0.9999) * 0.5 + 0.5, 0.5 + clamp(y, -0.9999, 0.9999) * 0.5, "interp", "cubic"); if (!raytype("camera")) q = min(q, color(6)); c = mix(c, q, k); }} }}
  Col = max(c, color(0));
}}'''
W = bpy.data.worlds.new('sky'); W.use_nodes = True; nt = W.node_tree; nt.nodes.clear(); wo = nt.nodes.new('ShaderNodeOutputWorld'); bg = nt.nodes.new('ShaderNodeBackground'); nt.links.new(script(nt, SKY, [('Col', 'Color')]).outputs[0], bg.inputs['Color']); nt.links.new(bg.outputs[0], wo.inputs['Surface']); S.world = W; W.cycles.sampling_method = 'MANUAL'; W.cycles.sample_map_resolution = 1024

sun = bpy.data.lights.new('sun', 'SUN'); E = np.array(scene['sunE']) * float(os.environ.get('SUN', 1)); sun.energy = float(E.max()); sun.color = (E / E.max()).tolist(); sun.angle = 0.0098; so = bpy.data.objects.new('sun', sun); S.collection.objects.link(so); so.rotation_euler = Vector(B(scene['sun'])).to_track_quat('Z', 'Y').to_euler()
# large soft sources on the camera's side, as a photographer would bring to the ramp: they shape the shaded half of the aircraft
place = lambda p: root[:3, :3] @ np.array(p, float) + root[:3, 3] + SHIFT
K = float(os.environ.get('FILM', 1))
soft('key', place([-34, 11, -30]), place([0, 0, -2]), 26, 9, 8800 * K * NIT, (1.0, 0.90, 0.80)); soft('low', place([-22, 0.6, -14]), place([0, 0, 0]), 22, 3.0, 4400 * K * NIT, (0.72, 0.87, 1.0))

# ------------------------------------------------------------------ camera and render
c = bpy.data.cameras.new('cam'); co = bpy.data.objects.new('cam', c); S.collection.objects.link(co); S.camera = co; pos = np.array(plate['pos']) - np.array([SX, 0, SZ])
co.matrix_world = Matrix.Translation(B(pos).tolist()) @ Matrix((CR, CU, CB)).transposed().to_4x4(); c.sensor_fit = 'VERTICAL'; c.sensor_height = 24; c.angle_y = math.radians(plate['fov']); c.clip_start = 0.05; c.clip_end = 5000
c.dof.use_dof = True; c.dof.focus_distance = 25.5; c.dof.aperture_fstop = 5.6; c.dof.aperture_blades = 9
t0 = time.time(); a = render(WIDTH, round(WIDTH / plate['aspect']), SPP, CROP); np.save(OUT, a[..., :3].astype(np.float16)); print('rendered', a.shape[1], a.shape[0], round(time.time() - t0, 1), 's')
