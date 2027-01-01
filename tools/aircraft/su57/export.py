"""Build the complete Su-57 and write packed arrays for tools/aircraft/pack.mjs.

usage: python export.py OUTDIR [noao]      (run with the Blender-as-a-module interpreter)"""
import sys, os, json, math, time
import numpy as np
import shape                                   # first: sets the reference point of the shared helpers
from shape import *
import bpy, bmesh
import bl
from geom import to_blender
import parts_gear as PG
import parts_cockpit as PC
import body as B_
import gear as GR
import skin
import assembly as AS
import cockpit as CK
import pilot as PI

OUT = sys.argv[1]; os.makedirs(OUT, exist_ok=True); T0 = time.time()
AIR = [{'skin': 'skin_u', 'lens': 'irst'}.get(n, n) for n in B_.MAT_NAMES]
MATS = AIR + ['skin_l', 'skin_fo', 'skin_fi'] + PG.GEAR_MATS + PC.CK_MATS + ['formlight', 'navlight', 'hud_glass', 'hud_rim']
MID = {n: i for i, n in enumerate(MATS)}
MOFF = {'air': 0, 'gear': MATS.index(PG.GEAR_MATS[0]), 'ck': MATS.index(PC.CK_MATS[0])}
BELOW = {B_.CH[k] for k in ('lo', 'nac', 'wl', 'sl', 'fl')}; FACE = {B_.CH['fo']: 'skin_fo', B_.CH['fi']: 'skin_fi'}
parts, chunks = {}, {}


def dir3(d): d = np.asarray(d, float); d = d / np.linalg.norm(d); return [round(float(d[1]), 6), round(float(d[2]), 6), round(float(d[0]), 6)]
def at3(p): return np.round(to3(p), 5).tolist()


def part_id(name, p0=None, axis=None, parent=None):
    if name not in parts: parts[name] = dict(id=len(parts), pivot=None if p0 is None else at3(p0), axis=None if axis is None else dir3(axis), parent=parent)
    return parts[name]['id']


def from_whole(P, nr, whole):
    """Corner normals of cut panels, read from the skin before it was cut."""
    from mathutils import Vector
    tree, WP, WN, WF = whole; T = P.reshape(-1, 3, 3); C = T.mean(1); fn = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]); fn /= np.linalg.norm(fn, axis=1)[:, None] + 1e-20; out = nr.copy()
    for t in range(len(T)):
        if tree.find_nearest(Vector(C[t]), .004)[2] is None: continue
        for k in range(3):
            j = tree.find_nearest(Vector(T[t, k] * .97 + C[t] * .03), .004)[2]
            if j is None or WF[j] @ fn[t] < .9: continue
            a, b, c = WP[j]; e0, e1, r = b - a, c - a, T[t, k] - a; d00, d01, d11, d20, d21 = e0 @ e0, e0 @ e1, e1 @ e1, r @ e0, r @ e1; q = d00 * d11 - d01 * d01
            if q < 1e-16: continue
            v = np.clip((d11 * d20 - d01 * d21) / q, 0, 1); w = np.clip((d00 * d21 - d01 * d20) / q, 0, 1 - v); n = WN[j, 0] * (1 - v - w) + WN[j, 1] * v + WN[j, 2] * w; n /= np.linalg.norm(n)
            if n @ fn[t] > .8: out[t * 3 + k] = n
    return out


def by_area(P, vi, angle, power=2):
    """Corner normals in which wide faces decide, so that the narrow faces of a rounded hinge do not tilt those of the skin beside them."""
    T = P[vi].reshape(-1, 3, 3).astype(float); fn = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]); area = np.linalg.norm(fn, axis=1); fn /= area[:, None] + 1e-20
    V = vi.reshape(-1, 3); at, lim = {}, math.cos(math.radians(angle)); out = np.zeros((len(vi), 3))
    for t, q in enumerate(V):
        for k in range(3): at.setdefault(int(q[k]), []).append((t, k))
    for v, cs in at.items():
        ring, root = {}, {t: t for t, _ in cs}
        for t, k in cs:
            for o in (int(V[t, (k + 1) % 3]), int(V[t, (k + 2) % 3])): ring.setdefault(o, []).append(t)

        def find(t):
            while root[t] != t: t = root[t]
            return t
        for ts in ring.values():
            for u in ts[1:]:
                if fn[ts[0]] @ fn[u] > lim: root[find(u)] = find(ts[0])
        acc = {}
        for t, k in cs:
            a, b = T[t, (k + 1) % 3] - T[t, k], T[t, (k + 2) % 3] - T[t, k]; c = a @ b / (np.linalg.norm(a) * np.linalg.norm(b) + 1e-20); acc[find(t)] = acc.get(find(t), 0) + fn[t] * math.acos(min(1, max(-1, c))) * area[t] ** power
        for t, k in cs: n = acc[find(t)]; out[t * 3 + k] = n / (np.linalg.norm(n) + 1e-20)
    return out


def paint_ids(mi):
    """Chart and local material of the skin panels -> material of the game: which side of the paint scheme a face shows."""
    o = []
    for m in mi:
        c, k = divmod(int(m), 100); o.append((MID['skin_l'] if c in BELOW else MID[FACE[c]] if c in FACE else -1 if c == 0 else 0) if k == B_.M_SKIN else k)
    return np.array(o)


def add(group, name, buf, moff, pid, mirror=False, angle=32.0, weld=2e-4, uvw=None, decimate=None, whole=None, hinged=False):
    """Weld, compute split normals, triangulate, and append corner arrays. Without a group only the triangles are returned."""
    v, f, mi = buf.arrays(); mi = np.asarray(mi, np.int64); v = v.copy(); U, W = uvw if uvw else (None, None); mi = paint_ids(mi) if moff == 'skin' else mi % 100 + moff
    if moff == 'skin':
        for k in np.flatnonzero(mi < 0): q = v[list(f[k])]; n = sum(np.cross(q[i] - q[0], q[i + 1] - q[0]) for i in range(1, len(q) - 1)); mi[k] = 0 if n[2] >= 0 else MID['skin_l']
    if mirror:
        v[:, 1] *= -1; f = [tuple(reversed(q)) for q in f]
        if U: U = [q[::-1] for q in U]; W = [q[::-1] for q in W]
    me = bpy.data.meshes.new(name); me.from_pydata((to_blender(v) * SCALE).tolist(), [], [list(q) for q in f]); a = me.attributes.new('mat', 'INT', 'FACE'); a.data.foreach_set('value', mi.astype(np.int32))
    if U is None and getattr(buf, 'uv', None):
        U = [[(0.0, 0.0)] * len(q) for q in f]
        for fi, t in buf.uv.items(): U[fi] = [(x * PC.ATLAS, y * PC.ATLAS) for x, y in t]
        W = U
    for nm, arr in (('U', U), ('W', W)):
        lay = me.uv_layers.new(name=nm); lay.data.foreach_set('uv', np.array([c for q in arr for c in q], np.float32).ravel() if arr is not None else np.zeros(len(me.loops) * 2, np.float32))
    bm = bmesh.new(); bm.from_mesh(me)
    if weld: bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=weld); bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=2e-5)
    bmesh.ops.triangulate(bm, faces=bm.faces, quad_method='BEAUTY', ngon_method='BEAUTY'); bm.to_mesh(me); bm.free(); me.update(); me.polygons.foreach_set('use_smooth', np.ones(len(me.polygons), bool))
    if decimate:
        ob = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(ob); d = ob.modifiers.new('d', 'DECIMATE'); d.ratio = decimate; bpy.context.view_layer.update()
        me = bpy.data.meshes.new_from_object(ob.evaluated_get(bpy.context.evaluated_depsgraph_get())); bpy.data.objects.remove(ob); me.polygons.foreach_set('use_smooth', np.ones(len(me.polygons), bool))
    me.set_sharp_from_angle(angle=math.radians(angle)); nt = len(me.polygons)
    if nt == 0: return
    get = lambda src, key, n, tp: (lambda o: (src.foreach_get(key, o), o)[1])(np.zeros(n, tp))
    co = get(me.vertices, 'co', len(me.vertices) * 3, np.float32).reshape(-1, 3); vi = get(me.loops, 'vertex_index', nt * 3, np.int32); nr = get(me.corner_normals, 'vector', nt * 9, np.float32).reshape(-1, 3)
    uv, u2 = get(me.uv_layers['U'].data, 'uv', nt * 6, np.float32), get(me.uv_layers['W'].data, 'uv', nt * 6, np.float32); mt = get(me.attributes['mat'].data, 'value', nt, np.int32); P = co[vi]
    if hinged: nr = by_area(co, vi, angle).astype(np.float32)
    bpy.data.meshes.remove(me)
    if group is None: return P.astype(float), nr.astype(float)
    if whole: nr = from_whole(P.astype(float), nr.astype(float), whole).astype(np.float32)
    P3 = np.stack([P[:, 0], P[:, 2], -P[:, 1]], 1); N3 = np.stack([nr[:, 0], nr[:, 2], -nr[:, 1]], 1); ids = np.full(nt * 3, pid, np.int32)
    if name in ('bodyR', 'bodyL'):
        for nm, tree in EDGES.items(): ids[tree.query(P3 * [-1 if mirror else 1, 1, 1], distance_upper_bound=6e-4)[0] < 6e-4] = part_id(nm)
    chunks.setdefault(group, []).append(dict(p=P3, n=N3, u=uv.reshape(-1, 2), w=u2.reshape(-1, 2), m=np.repeat(mt, 3), i=ids)); return nt


def whole_of(buf):
    """Search tree over a skin and its mirror image, with its smooth normals."""
    from mathutils.bvhtree import BVHTree
    from mathutils import Vector
    B = MeshBuf(); B.merge(buf); v, f, m = B.arrays(); b = B.add_verts(v * [1, -1, 1]); B.f = list(f) + [tuple(b + i for i in reversed(q)) for q in f]; B.m = list(m) + list(m); wp, wn = add(None, 'whole', B, 0, 0)
    T = wp.reshape(-1, 3, 3); fn = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]); fn /= np.linalg.norm(fn, axis=1)[:, None] + 1e-20
    return BVHTree.FromPolygons([Vector(q) for q in wp], [(3 * i, 3 * i + 1, 3 * i + 2) for i in range(len(T))]), T, wn.reshape(-1, 3, 3), fn


def hinge_edges():
    """Edges of the fixed wing along the hinge gaps: they move across the gap when it falls below the size of a pixel."""
    from scipy.spatial import cKDTree
    out = {}
    for nm, a, b, line, k in (('gap_fwd', B_.LEF_A[1], B_.LEF_Y1, B_.lef_hinge, 1), ('gap_aft', B_.FLAP_Y0, B_.AIL_Y1, B_.te_hinge, -1)):
        y = np.linspace(a, b, int((b - a) / 4e-4)); s = line(y) + k * B_.G; out[nm] = cKDTree(to3(np.concatenate([np.stack([s, y, f(s, y)], 1) for f in (W_up, W_lo)])))
    return out


bl.reset(); print('geometry ...', flush=True)
P = AS.exterior() + AS.undercarriage()
import orient
# every doubtful patch is turned to the side from which it can be seen, in flight and on the ground
MOVE = dict(lef=-25, flaperon=22, aileron=18, fin=15, stab=-18, levcon=-20, nozzle=12)
def pose(down):
    def f(p):
        if p.name == 'hood_frame' or p.name == 'hood': return AS.shift(p.buf, [1.02, 0, .17]) if down else p.buf
        if p.parent == 'nozzle': return AS.rot_about(p.buf, p.p0, p.p1 - p.p0, math.radians(0 if down else 12))
        if p.name.startswith(('ng_', 'mg_')) and p.name not in AS.DOOR_OPEN and not down: return None
        return AS.posed(p, 1.0 if down else 0.0, 1.0 if down else 0.0, None if down else MOVE)
    return f


for p in P: p.parent = getattr(p, 'parent', None)
fl = orient.orient_parts(P, [pose(True), pose(False)]); print('orientation: flipped %d of %d patches; weak:' % fl, [(p.name, len(p.weak)) for p in P if p.weak], '%.1fs' % (time.time() - T0), flush=True)
def face_inside(p):
    """The voting cannot judge the walls up the jet pipe, which few paths reach: they look at the axis, the turbine exit looks aft."""
    v, f, m = p.buf.arrays(); ax = B_.NOZ_DIR
    for i, q in enumerate(f):
        if m[i] not in (B_.M_PETIN, B_.M_HOT): continue
        P3 = v[list(q)]; n = np.cross(P3[1] - P3[0], P3[2] - P3[0]) + (np.cross(P3[2] - P3[0], P3[3] - P3[0]) if len(q) > 3 else 0); c = P3.mean(0) - B_.NOZ_C; x = c @ ax; r = c - ax * x; R = np.linalg.norm(r); n = n / (np.linalg.norm(n) + 1e-12)
        out = n @ r / (R + 1e-9); aft = n @ ax; good = aft + out > 0 if m[i] == B_.M_HOT and R < .178 else aft > 0 if m[i] == B_.M_HOT and abs(aft) > .9 and x < -1.7 else out < 0 if abs(out) > .05 else True
        if not good: p.buf.f[i] = tuple(reversed(q))


for p in P:
    if p.name == 'nozzle' or p.name.startswith('petal'): face_inside(p)
part_id('body'); EDGES = hinge_edges(); STATIC = {'body', 'bays', 'bays_m', 'pods', 'duct', 'metal', 'hatches', 'screen_frame', 'screen', 'irst', 'probes', 'grille', 'blisters'}
merge = AS.merge
WHOLE = {'body': whole_of(merge(B_.body_upper(), B_.body_lower(), B_.nacelle_skin()[0], B_.strake_lower(), B_.side_bay(), B_.boom(), B_.deck_between(), B_.tail_sting(), B_.wing_fixed(), B_.pylon()))}
for n in AS.DOOR_OPEN: WHOLE[n] = WHOLE['body']
for p in P:
    charted = p.pal is B_.MAT_NAMES and any(m >= 100 for m in p.buf.m); gearish = p.pal is not B_.MAT_NAMES; plain = p.buf
    buf, tag = skin.cut_decals(p.buf) if charted else (p.buf, None)
    if charted and any(tag) and p.name not in WHOLE: WHOLE[p.name] = whole_of(plain)
    group = 'glass' if p.group in ('glass', 'canopyglass') else 'gear' if (p.group == 'gear' and p.name not in AS.DOOR_OPEN) or p.name in ('bays', 'bays_m') else 'air'; moff = MOFF['gear'] if gearish else 'skin'
    nm = 'hood' if p.name.startswith('hood') else p.name; ax = None if p.p0 is None else p.p1 - p.p0; m = np.array([1, -1, 1.0])
    for sd in {'S': 'RL', 'R': 'RL', 'C': 'C'}[p.side]:
        left = sd == 'L'
        if p.name in STATIC: pid = 0
        elif nm == 'hood': pid = part_id('hood')
        elif p.side == 'R': pid = part_id(p.name + '_' + sd, p.p0 * (m if left else 1), -(ax * m) if left else ax, p.parent and p.parent + '_' + sd)      # the same angle moves both sides alike
        else: pid = part_id(nm, p.p0, ax, p.parent)
        add(group, p.name + sd, buf, moff, pid, mirror=left, angle=38 if gearish else 32, uvw=skin.face_uvs(buf, tag, left) if charted else None, whole=WHOLE.get(p.name), hinged=p.name in ('lef', 'flaperon', 'aileron'))
print('exterior %.1fs' % (time.time() - T0), flush=True)

# ---------------------------------------------------------------- cockpit
st, scr, mov, glass = CK.build(); seat = CK.seat(); crew = PI.build(); hv, hf, hm, hb, piv = PI.head()
inner = [AS.Part(n, b) for n, b in [('ck_static', st), ('seat', seat), ('hose', hb)] + [(n, b) for n, b, _ in crew if n in ('straps', 'kneeboard', 'hoses')] + [(n, b) for n, (b, _, _) in mov.items()]]
fl = orient.orient_parts(inner, [lambda p: pose(True)(p), lambda p: pose(False)(p)], [p for p in P if p.name in ('body', 'screen_frame', 'hood_frame')], [CK.EYE + d for d in ([0, 0, 0], [.02, .10, -.02], [.02, -.10, -.02], [-.10, 0, .02])])
print('crew station: flipped %d of %d patches; weak:' % fl, [(p.name, len(p.weak)) for p in inner if p.weak], flush=True); o = MOFF['ck']
add('cockpit', 'ck_static', st, o, 0); add('cockpit', 'seat', seat, o, 0, angle=40)
for n, (b, pv, axs) in mov.items(): add('cockpit', n, b, o, part_id(n, pv, axs))
for n, b in CK.lamps(): add('cockpit', n, b, o, part_id(n))
add('screens', 'screens', scr, o, 0, weld=None); hg = MeshBuf(); hg.merge(glass); hg.m = [MID['hud_glass'] if m == 0 else MID['hud_rim'] for m in hg.m]; add('hudglass', 'hudglass', hg, 0, 0)
for n, b, pt in crew:
    soft = n not in ('straps', 'kneeboard', 'hoses'); add('pilot', n, b, o, part_id(pt) if pt else 0, weld=1e-5 if soft else 2e-4, angle=70 if soft else 60 if n == 'hoses' else 32)
B = MeshBuf(); B.add_verts(hv); B.f = [tuple(q) for q in hf]; B.m = hm.tolist(); hid = part_id('pilot_head', piv, [0, 0, 1.0]); add('head', 'head', B, o, hid, weld=None, angle=60, decimate=.14); add('head', 'hose', hb, o, hid)
print('cockpit %.1fs' % (time.time() - T0), flush=True)

# ---------------------------------------------------------------- lights
LIGHTS = {}; yt = float(Y_TIP); s0 = float(wing_le(yt)) + .42; zc = float(.5 * (W_up(s0, yt - .02) + W_lo(s0, yt - .02)))
for sd, sg in (('R', 1), ('L', -1)):
    B = MeshBuf(); PG.box(B, [s0 + .02, sg * (yt + .002), zc], [.105, .013, .012], MID['navlight'], None, .005); add('air', 'nav' + sd, B, 0, 0, angle=30); LIGHTS['nav_' + sd] = at3([s0, sg * (yt + .03), zc])
for nm, c, d in (('beacon_top', [8.35, 0, float(U(8.35, 0)) - .002], [0, 0, 1]), ('beacon_bot', [8.55, 0, float(L_fore(8.55, 0)) + .003], [0, 0, -1])):
    B = MeshBuf(); PG.lathe(B, np.asarray(c, float), d, [(0, .046), (.018, .040), (.030, .021), (.034, .001)], MID['navlight'], 16, caps=False); add('air', nm, B, 0, 0); LIGHTS[nm] = at3(np.array(c) + np.array(d) * .05)
fe = lambda h: fin_point(fin_te(h), h, 0)                       # white tail light on the trailing edge of the starboard fin, below its dielectric tip
q = np.asarray(fe(np.array(1.40)), float).reshape(-1); B = MeshBuf(); PG.box(B, q + [-.004, 0, 0], [.014, .009, .022], MID['navlight'], None, .004); add('air', 'nav_tail', B, 0, parts['fin_R']['id']); LIGHTS['nav_tail'] = at3(q + [.03, 0, 0])
d = GR.NG_X - GR.NG_P; d = d / np.linalg.norm(d); LIGHTS['landing'] = at3(GR.NG_P + d * .36 + [-.20, 0, 0])


def strip(fn, nu, nv, out):
    """Electroluminescent formation strip: a thin patch a little above the skin."""
    G = np.array([[fn(u, v) for v in np.linspace(0, 1, nv)] for u in np.linspace(0, 1, nu)]); B = MeshBuf(); B.grid(G, MID['formlight']); v, f, m = B.arrays(); q = f[len(f) // 2]
    if np.cross(v[q[1]] - v[q[0]], v[q[2]] - v[q[0]]) @ np.asarray(out, float) < 0: B.f = [tuple(reversed(q)) for q in f]
    return B


def nose_pt(u, v): s = lerp(3.30, 3.92, u); y = float(edge_y(s)) - lerp(.045, .085, v); return np.array([s, y, float(U(s, y)) + .0022])
def fin_pt(u, v): h = lerp(.98, 1.42, u); return fin_point(np.array(float(fin_le(h)) + .34 + .045 * v), np.array(h), 1).reshape(3) + FIN_N * .0025
def tip_pt(u, v): y = lerp(6.45, 6.90, u); s = float(wing_le(y)) + .30 + .045 * v; return np.array([s, y, float(W_up(s, y)) + .0022])


for nm, fn, out, pn in (('form_nose', nose_pt, [0, .3, 1], None), ('form_fin', fin_pt, FIN_N, 'fin'), ('form_tip', tip_pt, [0, 0, 1], None)):
    B = strip(fn, 10, 3, out)
    for sd in 'RL': add('air', nm + sd, B, 0, parts[pn + '_' + sd]['id'] if pn else 0, mirror=sd == 'L')


# ---------------------------------------------------------------- merge, AO, write
def dedupe(L):
    A_ = {k: np.concatenate([c[k] for c in L]) for k in L[0]}; q = np.c_[np.round(A_['p'] * 20000), np.round(A_['n'] * 120), np.round(A_['u'] * 4), np.round(A_['w'] * 8), A_['m'], A_['i']].astype(np.int64)
    _, first, inv = np.unique(q, axis=0, return_index=True, return_inverse=True); return {k: a[first] for k, a in A_.items()}, inv.reshape(-1).astype(np.uint32)


M = {}
for g, L in chunks.items():
    a, idx = dedupe(L); t = idx.reshape(-1, 3); M[g] = (a, t[(t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 0] != t[:, 2])])
print('meshes', {g: (len(a['p']), len(t)) for g, (a, t) in M.items()}, '%.1fs' % (time.time() - T0), flush=True)
DOORS = {n + s: AS.DOOR_OPEN[n] for n in AS.DOOR_OPEN for s in ('_R', '_L')}


def ao_all(nray=28, dist=2.2, up=False):
    """Per-vertex ambient occlusion against the whole aircraft, glass excluded: gear extended, or stowed behind closed doors. Vertices
    inside another body, whose rays meet its walls from behind, are marked with -1."""
    from mathutils.bvhtree import BVHTree
    from mathutils import Vector
    import multiprocessing as mp
    posed, V, F, off = {}, [], [], 0; occ = [g for g in M if g not in ('glass', 'hudglass') and not (up and g == 'gear')]
    for g in occ:
        a, t = M[g]; pp, nn = a['p'].astype(np.float64).copy(), a['n'].astype(np.float64).copy()
        for nm, deg in ({} if up else DOORS).items():
            d = parts[nm]; s = a['i'] == d['id']; k = np.array(d['axis']); an = math.radians(deg)
            for arr, o_ in ((pp, np.array(d['pivot'])), (nn, np.zeros(3))): q = arr[s] - o_; arr[s] = q * math.cos(an) + np.cross(k, q) * math.sin(an) + k * (q @ k)[:, None] * (1 - math.cos(an)) + o_
        posed[g] = (pp, nn); V.append(pp); F.append(t + off); off += len(pp)
    # the sliding hood darkens neither the sill it closes on nor the cockpit, and gets no shade from them
    lid = parts['hood']['id']; pts = [Vector(p) for p in np.concatenate(V)]; tri = np.concatenate(F); of = np.concatenate([M[g][0]['i'] for g in occ])[tri[:, 0]] == lid
    tree = BVHTree.FromPolygons(pts, tri[~of].tolist(), epsilon=0.0); tree_lid = BVHTree.FromPolygons(pts, tri[of].tolist(), epsilon=0.0); is_lid = {g: M[g][0]['i'] == lid for g in occ}
    u1 = (np.arange(nray) + .5) / nray; ph = np.arange(nray) * 2.399963; loc = np.stack([np.sqrt(u1) * np.cos(ph), np.sqrt(u1) * np.sin(ph), np.sqrt(1 - u1)], 1)
    deep = {g: np.isin(M[g][0]['m'], [MID['duct'], MID['fan']]) for g in occ}; m = np.arange(224) + .5; fine = np.stack([np.sqrt(m / 224) * np.cos(m * 2.399963), np.sqrt(m / 224) * np.sin(m * 2.399963), np.sqrt(1 - m / 224)], 1)
    w = CK.opening(); zs = (w[:, 0].min() - CG_S - .1, w[:, 0].max() - CG_S + .1); lift = {g: np.where((posed[g][0][:, 2] > zs[0]) & (posed[g][0][:, 2] < zs[1]) & (np.abs(posed[g][0][:, 0]) < .62) & (posed[g][0][:, 1] > .5) & (g == 'air'), .014, .003) for g in occ}
    global _work

    def _work(args):
        g, lo, hi = args; pp, nn = posed[g]; out = np.zeros(hi - lo, np.float32)
        for i in range(lo, hi):
            n = nn[i] / (np.linalg.norm(nn[i]) + 1e-9); a = np.array([0, 1.0, 0]) if abs(n[1]) < .9 else np.array([1.0, 0, 0]); t = np.cross(a, n); t /= np.linalg.norm(t); b = np.cross(n, t); r = (i * 0.754877) % 1 * 6.283; c, s = math.cos(r), math.sin(r)
            D = (loc[:, :1] * c - loc[:, 1:2] * s) * t + (loc[:, :1] * s + loc[:, 1:2] * c) * b + loc[:, 2:] * n; o = Vector(pp[i] + n * lift[g][i]); acc = 0.0
            if deep[g][i]: seen = sum(tree.ray_cast(o, Vector(q[0] * t + q[1] * b + q[2] * n), 12.0)[3] is None for q in fine) / len(fine); acc = nray * min(1.0, seen / (1 - 0.6 * (1 - seen)) + 0.012)        # light thrown on from wall to wall
            else:
                near = tree_lid if is_lid[g][i] else tree; behind = 0
                for d in D: h = near.ray_cast(o, Vector(d), dist); acc += 1.0 if h[3] is None else min(1.0, h[3] / dist) ** .8; behind += h[3] is not None and h[1].dot(Vector(d)) > 0
                if g == 'air' and behind > nray * .5: acc = -nray
            out[i - lo] = acc / nray
        return g, lo, out
    jobs = [(g, lo, min(lo + 1500, len(posed[g][0]))) for g in (['air'] if up else occ) for lo in range(0, len(posed[g][0]), 1500)]
    with mp.get_context('fork').Pool(4) as pool: res = pool.map(_work, jobs, chunksize=1)
    ao = {g: np.ones(len(M[g][0]['p']), np.float32) for g in M}
    for g, lo, o in res: ao[g][lo:lo + len(o)] = o
    ao['air'] = unbury(*M['air'], ao['air']); return ao


def unbury(a, t, ao):
    """Skin that runs on inside another body would spread its darkness into the visible part: it takes over the occlusion of its visible neighbours."""
    at = np.unique(np.c_[np.round(a['p'] * 1e4), a['m']], axis=0, return_inverse=True)[1].ravel(); n = at.max() + 1; hid = ao < 0; s, c = np.zeros(n), np.zeros(n); np.add.at(s, at[~hid], ao[~hid]); np.add.at(c, at[~hid], 1)
    e = at[np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]])]; e = np.concatenate([e, e[:, ::-1]]); left = hid.sum()
    for _ in range(12): known = c > 0; v = s / np.maximum(c, 1); go = known[e[:, 0]] & ~known[e[:, 1]]; np.add.at(s, e[go, 1], v[e[go, 0]]); np.add.at(c, e[go, 1], 1)
    print('occlusion: %d vertices inside other bodies, %d without a visible neighbour' % (left, (c[at[hid]] == 0).sum())); out = ao.copy(); out[hid] = (s / np.maximum(c, 1))[at[hid]]; return out


full = {g: np.ones(len(a['p'])) for g, (a, t) in M.items()}; ao = ao_all() if 'noao' not in sys.argv else full; ao_up = {**ao, 'air': ao_all(up=True)['air']} if 'noao' not in sys.argv else full; print('ao %.1fs' % (time.time() - T0), flush=True)
mid = lambda s, y: [s, y, float(.5 * (W_up(s, y) + W_lo(s, y)))]; F = GR.fold(); _, rows = skin.decal_layout(); deg = math.degrees
hinges = [[mid(float(B_.lef_hinge(y)), y) for y in (B_.LEF_A[1], B_.LEF_Y1)], [mid(float(B_.te_hinge(y)), y) for y in (B_.FLAP_Y0, B_.AIL_Y1)]]
manifest = dict(parts=parts, materials=MATS, groups={}, lights=LIGHTS, cockpit=CK.metadata(), sref=CG_S, zref=CG_Z, scale=SCALE, gap=dict(shift=(2 * B_.G + .005) * SCALE, hinges=to3(hinges).tolist()),
    gear=dict(ng_pivot=at3(GR.NG_P), ng_axle=at3(GR.NG_X), ng_radius=GR.NG_R * SCALE, ng_fold=deg(AS.NG_FOLD), ng_slide=AS.NG_SLIDE * SCALE, mg_pivot=at3(GR.MG_P), mg_axle=at3(GR.MG_X), mg_radius=GR.MG_R * SCALE,
              mg_fold=deg(F['angle']), mg_slide=F['slide'] * SCALE, mg_dir=dir3(F['dir']), mg_twist=deg(F['twist']), mg_twist_axis=dir3(F['twist_axis']), mg_offset=GR.MG_F * SCALE, ng_brace=[at3(p) for p in GR.brace('ng')], mg_brace=[at3(p) for p in GR.brace('mg')], brace_pole=dir3(GR.BRACE_POLE), doors=AS.DOOR_OPEN, ground=(Z_GROUND - CG_Z) * SCALE),
    nozzle=dict(pivot=at3(B_.NOZ_C), dir=dir3(B_.NOZ_DIR), plane=dir3(B_.NOZ_PLANE), axis=dir3(B_.NOZ_AXIS), flaps=2 * B_.N_PET, hinge=[x * SCALE for x in B_.PETAL_HINGE], length=.965 * SCALE, exit_r=.340 * SCALE),
    hood=dict(slide=(np.array([0, .17, 1.02]) * SCALE).tolist()), arms={k: [at3(p) for p in v] for k, v in PI.arms().items()}, throttle=at3(CK.THR_P), stick=at3(CK.STICK_P), eye=at3(CK.EYE),
    marks=dict(rows=[[float(y), [[s, float(x)] for s, x in c]] for y, c in rows], stars={d.name: [skin.decal_layout()[0][d.name][0], skin.decal_layout()[0][d.name][2], d.reach, {.17: 1, .13: .77}.get(round(d.reach, 2), .5)] for d in skin.DECALS if d.style == 'star'}, spread=skin.SPREAD, size=skin.SIZE),
    camo=dict(cs=__import__('livery').CS, cy=__import__('livery').CY, cf=__import__('livery').CF, w=__import__('livery').WIDTH, h=__import__('livery').HEIGHT, fin_x=__import__('livery').FIN_X, fin_s0=__import__('livery').FIN_S0, rows={f + ('R' if s > 0 else 'L'): r for (f, s), r in __import__('livery').FIN_ROW.items()}, fin_y=float(FIN_Y), fin_z=float(FIN_Z), fin_e=[float(x) for x in FIN_E]))
ck = manifest['cockpit']
for d in ck['displays'].values(): d['c'] = at3(d['c']); d['r'] = dir3(d['r']); d['u'] = dir3(d['u'])
for c in ck['controls']: c['p'] = at3(c['p']); c['n'] = dir3(c['n'])
ck['eye'], ck['srp'] = at3(ck['eye']), at3(ck['srp']); blob = open(os.path.join(OUT, 'aircraft.bin'), 'wb'); pos = 0
for g, (a, t) in M.items():
    u = a['u'] / (PC.ATLAS if g in ('cockpit', 'pilot', 'screens') else skin.SIZE); rec = dict(verts=len(a['p']), tris=len(t), offset=pos)
    for arr, tp in ((a['p'], np.float32), (a['n'], np.float32), (u, np.float32), (a['w'] / skin.SIZE, np.float32), (np.stack([a['i'], a['m'], np.clip(ao[g] * 255, 0, 255).astype(int), np.clip(ao_up[g] * 255, 0, 255).astype(int)], 1), np.uint8), (t, np.uint32)):
        b = np.ascontiguousarray(arr, tp).tobytes(); b += b'\0' * (-len(b) % 4); blob.write(b); pos += len(b)
    manifest['groups'][g] = rec
blob.close(); json.dump(manifest, open(os.path.join(OUT, 'aircraft.json'), 'w')); print('done %.1fs' % (time.time() - T0), 'parts', len(parts), 'mats', len(MATS))
