"""Build the complete aircraft and write packed arrays for tools/aircraft/pack.mjs.

usage: python export.py OUTDIR      (run with the Blender-as-a-module interpreter)"""
import sys, os, json, math, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
import bpy, bmesh
import bl
from geom import *
import airframe as A
import parts_body as PB
import parts_gear as PG
import parts_cockpit as PC
import parts_pilot as PP
import assembly as AS
import skin

OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)
T0 = time.time()

# global material table: airframe, gear, cockpit palettes share one index space
MATS = PB.MAT_NAMES + PG.GEAR_MATS + PC.CK_MATS + ['formlight', 'navlight', 'hud_glass', 'hud_rim']
MOFF = {'air': 0, 'gear': len(PB.MAT_NAMES), 'ck': len(PB.MAT_NAMES) + len(PG.GEAR_MATS)}
MID = {n: i for i, n in enumerate(MATS)}

parts = {}            # name -> dict(id, pivot, axis, parent)
chunks = {}           # group -> list of arrays


def to3(p):
    """Station frame -> three.js aircraft frame (x right, y up, z aft)."""
    p = np.asarray(p, float)
    return np.stack([p[..., 1], p[..., 2] - Z_REF, p[..., 0] - S_REF], -1)


def dir3(d):
    d = np.asarray(d, float)
    d = d / np.linalg.norm(d)
    return [float(d[1]), float(d[2]), float(d[0])]


def part_id(name, p0=None, axis=None, parent=None):
    if name not in parts:
        parts[name] = dict(id=len(parts), pivot=None if p0 is None else [round(float(x), 5) for x in to3(p0)], axis=None if axis is None else [round(x, 6) for x in dir3(axis)], parent=parent)
    return parts[name]['id']


def from_whole(P, nr, whole):
    """Corner normals of cut skin panels, read from the skin before it was cut: the cuts leave vertices on the edges of their
    neighbours, where normals averaged over the pieces would show as steps in the reflections."""
    from mathutils import Vector
    tree, WP, WN, WF = whole
    T = P.reshape(-1, 3, 3); C = T.mean(1); fn = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]); fn /= np.linalg.norm(fn, axis=1)[:, None] + 1e-20
    out = nr.copy()
    for t in range(len(T)):
        if tree.find_nearest(Vector(C[t]), .004)[2] is None:
            continue
        for k in range(3):
            j = tree.find_nearest(Vector(T[t, k] * .97 + C[t] * .03), .004)[2]
            if j is None or WF[j] @ fn[t] < .9:
                continue
            a, b, c = WP[j]; e0, e1, r = b - a, c - a, T[t, k] - a
            d00, d01, d11, d20, d21 = e0 @ e0, e0 @ e1, e1 @ e1, r @ e0, r @ e1; q = d00 * d11 - d01 * d01
            if q < 1e-16:
                continue
            v = np.clip((d11 * d20 - d01 * d21) / q, 0, 1); w = np.clip((d00 * d21 - d01 * d20) / q, 0, 1 - v)
            n = WN[j, 0] * (1 - v - w) + WN[j, 1] * v + WN[j, 2] * w; n /= np.linalg.norm(n)
            if n @ fn[t] > .8:
                out[t * 3 + k] = n
    return out


def by_area(P, vi, angle, power=2):
    """Corner normals in which wide faces decide. Averaged by angle alone, the narrow faces of a rounded hinge would tilt the
    normals of the skin beside them, and light would seem to creep around the edge."""
    T = P[vi].reshape(-1, 3, 3).astype(float); fn = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]); area = np.linalg.norm(fn, axis=1); fn /= area[:, None] + 1e-20
    V = vi.reshape(-1, 3); at, lim = {}, math.cos(math.radians(angle))
    for t, q in enumerate(V):
        for k in range(3):
            at.setdefault(int(q[k]), []).append((t, k))
    out = np.zeros((len(vi), 3))
    for v, cs in at.items():
        ring = {}
        for t, k in cs:
            for o in (int(V[t, (k + 1) % 3]), int(V[t, (k + 2) % 3])):
                ring.setdefault(o, []).append(t)
        root = {t: t for t, _ in cs}

        def find(t):
            while root[t] != t:
                t = root[t]
            return t
        for ts in ring.values():
            for u in ts[1:]:
                if fn[ts[0]] @ fn[u] > lim:
                    root[find(u)] = find(ts[0])
        acc = {}
        for t, k in cs:
            a, b = T[t, (k + 1) % 3] - T[t, k], T[t, (k + 2) % 3] - T[t, k]
            c = a @ b / (np.linalg.norm(a) * np.linalg.norm(b) + 1e-20); acc[find(t)] = acc.get(find(t), 0) + fn[t] * math.acos(min(1, max(-1, c))) * area[t] ** power
        for t, k in cs:
            n = acc[find(t)]; out[t * 3 + k] = n / (np.linalg.norm(n) + 1e-20)
    return out


def add(group, name, buf, moff, pid, mirror=False, angle=32.0, weld=2e-4, uvw=None, decimate=None, whole=None, hinged=False):
    """Weld, compute split normals, triangulate, and append corner arrays. Without a group only the triangles are returned."""
    v, f, mi = buf.arrays()
    mi = np.asarray(mi, np.int64)
    v = v.copy()
    U, W = uvw if uvw else (None, None)
    if mirror:
        v[:, 1] *= -1
        f = [tuple(reversed(q)) for q in f]
        if U: U = [q[::-1] for q in U]; W = [q[::-1] for q in W]
    vb = to_blender(v)
    me = bpy.data.meshes.new(name)
    me.from_pydata(vb.tolist(), [], [list(q) for q in f])
    a = me.attributes.new('mat', 'INT', 'FACE'); a.data.foreach_set('value', (mi % 100 + moff).astype(np.int32))
    if U is None and getattr(buf, 'uv', None):
        U = [[(0.0, 0.0)] * len(q) for q in f]
        for fi, t in buf.uv.items():
            U[fi] = [(x * PC.ATLAS, y * PC.ATLAS) for x, y in t]
        W = U
    for nm, arr in (('U', U), ('W', W)):
        lay = me.uv_layers.new(name=nm)
        nl = len(me.loops)
        lay.data.foreach_set('uv', np.array([c for q in arr for c in q], np.float32).ravel() if arr is not None else np.zeros(nl * 2, np.float32))
    bm = bmesh.new(); bm.from_mesh(me)
    if weld:
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=weld)
        bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=2e-5)
    bmesh.ops.triangulate(bm, faces=bm.faces, quad_method='BEAUTY', ngon_method='BEAUTY')
    bm.to_mesh(me); bm.free(); me.update()
    me.polygons.foreach_set('use_smooth', np.ones(len(me.polygons), bool))
    if decimate:
        ob = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(ob)
        d = ob.modifiers.new('d', 'DECIMATE'); d.ratio = decimate
        bpy.context.view_layer.update()
        me = bpy.data.meshes.new_from_object(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()))
        bpy.data.objects.remove(ob)
        me.polygons.foreach_set('use_smooth', np.ones(len(me.polygons), bool))
    me.set_sharp_from_angle(angle=math.radians(angle))
    nt = len(me.polygons)
    if nt == 0:
        return
    co = np.zeros(len(me.vertices) * 3, np.float32); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
    vi = np.zeros(nt * 3, np.int32); me.loops.foreach_get('vertex_index', vi)
    nr = np.zeros(nt * 9, np.float32); me.corner_normals.foreach_get('vector', nr); nr = nr.reshape(-1, 3)
    uv = np.zeros(nt * 6, np.float32); me.uv_layers['U'].data.foreach_get('uv', uv)
    u2 = np.zeros(nt * 6, np.float32); me.uv_layers['W'].data.foreach_get('uv', u2)
    mt = np.zeros(nt, np.int32); me.attributes['mat'].data.foreach_get('value', mt)
    P = co[vi]
    if hinged:
        nr = by_area(co, vi, angle).astype(np.float32)
    if group is None:
        bpy.data.meshes.remove(me)
        return P.astype(float), nr.astype(float)
    if whole:
        nr = from_whole(P.astype(float), nr.astype(float), whole).astype(np.float32)
    # blender (x, y, z) -> three (x, z, -y)
    P3 = np.stack([P[:, 0], P[:, 2], -P[:, 1]], 1); N3 = np.stack([nr[:, 0], nr[:, 2], -nr[:, 1]], 1)
    ids = np.full(nt * 3, pid, np.int32)
    if name in ('bodyR', 'bodyL'):
        on = {k: tree.query(P3 * [-1 if mirror else 1, 1, 1], distance_upper_bound=6e-4)[0] < 6e-4 for k, tree in EDGES.items()}
        side = '_L' if mirror else '_R'
        for nm, sel in ((n, on[n]) for n in ('gap_fwd', 'gap_aft')):
            ids[sel] = part_id(nm)
        ids[on['gap_up']] = part_id('gap_up' + side); ids[on['gap_up'] & on['gap_aft']] = part_id('gap_corner' + side)
    chunks.setdefault(group, []).append(dict(p=P3, n=N3, u=uv.reshape(-1, 2), w=u2.reshape(-1, 2), m=np.repeat(mt, 3), i=ids))
    bpy.data.meshes.remove(me)
    return nt


bl.reset()
print('geometry ...')
P = AS.oriented(AS.exterior())
part_id('body')
PARENT = {'ng_oleo': 'ng_leg', 'ng_wheel': 'ng_oleo', 'mg_oleo': 'mg_leg', 'mg_wheel': 'mg_oleo'}
GROUP = {'gear': 'gear', 'bay_nose': 'gear', 'bay_main': 'gear'}
STATIC = {'body', 'intake', 'nozzle_fixed', 'bay_nose', 'bay_main'}

def whole_skin():
    from mathutils.bvhtree import BVHTree
    from mathutils import Vector
    B = AS.merge(AS.PB.body_upper(), AS.PB.body_lower_fore(), AS.PB.body_lower_main())
    v, f, m = B.arrays()
    b = B.add_verts(v * [1, -1, 1]); B.f += [tuple(b + i for i in reversed(q)) for q in f]; B.m = list(m) + list(m)
    wp, wn = add(None, 'whole', B, 0, 0)
    T = wp.reshape(-1, 3, 3); fn = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]); fn /= np.linalg.norm(fn, axis=1)[:, None] + 1e-20
    return BVHTree.FromPolygons([Vector(q) for q in wp], [(3 * i, 3 * i + 1, 3 * i + 2) for i in range(len(T))]), T, wn.reshape(-1, 3, 3), fn


WHOLE = whole_skin()
CUT = {'body', 'ng_door', 'mg_door_u', 'mg_door_l'}
HINGED = {'lef', 'flaperon', 'aileron', 'rudder'}


def hinge_edges():
    """Edges of the fixed skin along the hinge gaps and below the rudder, right side: they move across the gap when it falls below the size of a pixel."""
    d = lambda a, b: np.linspace(a, b, int((b - a) / 4e-4)); out = {'gap_fwd': [], 'gap_aft': [], 'gap_up': []}
    for nm, a, b, line, k in (('gap_fwd', PB.LEF_Y0, PB.Y_TIP, PB.L1, 1), ('gap_aft', PB.FL_Y0, PB.FL_Y1, PB.L2, -1), ('gap_aft', PB.AI_Y0, PB.AI_Y1, PB.L3, -1)):
        y = d(a, b); s = line(y) + k * PB.G
        out[nm] += [np.stack([s, y, f(s, y)], 1) for f in (PB.W_up, PB.W_lo)]
    h = d(A.RUD_H0 - .008, A.FIN_H)
    out['gap_aft'] += [A.fin_point(A.fin_hinge(h) - PB.G, h, side) for side in (1, -1)]
    h0 = A.RUD_H0 - .008; s = d(float(A.fin_hinge(h0)) - PB.G, float(A.fin_te(h0)))
    out['gap_up'] += [A.fin_point(s, np.full(len(s), h0), side) for side in (1, -1)]
    from scipy.spatial import cKDTree
    return {k: cKDTree(to3(np.concatenate(v))) for k, v in out.items()}


EDGES = hinge_edges()
for p in P:
    skinny = p.pal is PB.MAT_NAMES and any(m >= 100 for m in p.buf.m)
    buf, tag = (skin.cut_decals(p.buf) if skinny else (p.buf, None))
    group = 'glass' if p.name == 'canopy_glass' else ('gear' if p.group == 'gear' or p.name in GROUP else 'air')
    moff = MOFF['gear'] if p.pal is AS.PAL_GEAR else MOFF['air']
    nm = 'canopy' if p.name.startswith('canopy') else p.name
    sides = {'S': 'RL', 'R': 'RL', 'C': 'C'}[p.side]
    ax = None if p.p0 is None else p.p1 - p.p0
    for sd in sides:
        left = sd == 'L'
        if p.name in STATIC:
            pid = 0
        elif p.side == 'R':
            par = PARENT.get(p.name)
            m = np.array([1, -1, 1.0])
            a2 = None if ax is None else (ax * m if not left else ax * np.array([1, -1, 1]) * 1.0)
            # hinge axis is stored for the right side; the left copy mirrors the geometry and keeps the sense "same angle = same motion"
            a_ = ax if not left else -(ax * m)
            pid = part_id(p.name + '_' + sd, p.p0 if not left else p.p0 * m, a_, None if par is None else (par + '_' + sd if par.startswith('mg') else par))
        else:
            pid = part_id(nm, p.p0, ax, PARENT.get(p.name))
        uvw = None
        if skinny:
            uvw = skin.face_uvs(buf, tag, left)
        add(group, p.name + sd, buf, moff, pid, mirror=left, angle=32 if moff == 0 else 38, uvw=uvw, whole=WHOLE if p.name in CUT else None, hinged=p.name in HINGED)

for nm, buf in PB.webs():
    for sd in 'RL':
        add('air', nm + sd, buf, 0, 0 if nm == 'body' else part_id(nm + '_' + sd), mirror=sd == 'L')

print('exterior %.1fs' % (time.time() - T0))
# ---------------------------------------------------------------- cockpit
st, scr, mov, glass = PC.build()
body = [PP.body(), *PP.hands()]
seat, straps, kbd, tubes, (hv, hf, hm, hb, piv) = PC.seat(), PP.straps(PP.Skin(*body[0][:2])), PP.kneeboard(), PP.hoses(), PP.head()
AS.oriented_inside([('ck_static', st), ('seat', seat), ('straps', straps), ('kneeboard', kbd), ('tubes', tubes), ('hose', hb)] + [(n, b) for n, (b, _, _) in mov.items()], P, [PC.EYE + d for d in ([0, 0, 0], [.02, .10, -.02], [.02, -.10, -.02], [-.10, 0, .02])])
o = MOFF['ck']
add('cockpit', 'ck_static', st, o, 0)
add('cockpit', 'seat', seat, o, 0, angle=40)
for n, (b, pv, axs) in mov.items():
    add('cockpit', n, b, o, part_id(n, pv, axs))
for n, b in PC.lamps():
    add('cockpit', n, b, o, part_id(n))
add('screens', 'screens', scr, o, 0, weld=None)
hg = MeshBuf(); hg.merge(glass); hg.m = [MID['hud_glass'] if m == 0 else MID['hud_rim'] for m in hg.m]
add('hudglass', 'hudglass', hg, 0, 0)
for v, f, m in body:
    B = MeshBuf(); B.add_verts(v); B.f = [tuple(q) for q in f]; B.m = m.tolist()
    add('pilot', 'pilot', B, o, 0, weld=1e-5, angle=70)
add('pilot', 'straps', straps, o, 0); add('pilot', 'kneeboard', kbd, o, 0); add('pilot', 'tubes', tubes, o, 0, angle=60)
B = MeshBuf(); B.add_verts(hv); B.f = [tuple(q) for q in hf]; B.m = hm.tolist()
hid = part_id('pilot_head', piv, [0, 0, 1.0])
add('head', 'head', B, o, hid, weld=None, angle=60, decimate=.14)
add('head', 'hose', hb, o, hid)
print('cockpit %.1fs' % (time.time() - T0))


# ---------------------------------------------------------------- exterior lights (lens geometry)
def lens(name, c, axis, r, h):
    B = MeshBuf()
    PG.lathe(B, np.asarray(c, float), axis, [(0, r), (h * .55, r * .86), (h * .9, r * .45), (h, r * .02)], 0, 14, caps=False)
    return B


LIGHTS = {}
yt = A.Y_TIP
sL = float(PB.L1(yt)) - .10
for sd, sg in (('R', 1), ('L', -1)):
    # wing-tip navigation lights: slim fairing on the tip edge
    s0 = float(A.wing_le(yt)) + .30
    zc = float(A.wing_camber(s0, yt))
    B = MeshBuf()
    PG.box(B, [s0 + .02, sg * (yt + .006), zc], [.10, .012, .012], MID['navlight'], None, .004)
    add('air', 'nav' + sd, B, 0, part_id('lef_' + sd), angle=30)
    LIGHTS['nav_' + sd] = [float(x) for x in to3([s0, sg * (yt + .02), zc])]
B = MeshBuf()
PG.box(B, [17.668, 0, .292], [.012, .008, .006], MID['navlight'], None, .002); add('air', 'nav_tail', B, 0, 0)
LIGHTS['nav_tail'] = [float(x) for x in to3([17.69, 0, .292])]
for nm, c, d in (('beacon_top', [7.05, 0, float(A.U_body(7.05, 0)) - .002], [0, 0, 1]), ('beacon_bot', [6.72, 0, float(A.L_body(6.8, 0)) + .004], [0, 0, -1])):
    B = lens(nm, c, d, .042, .030); B.m = [MID['navlight']] * len(B.m)
    add('air', nm, B, 0, 0)
    LIGHTS[nm] = [float(x) for x in to3(np.array(c) + np.array(d) * .05)]
LIGHTS['landing'] = [float(x) for x in to3(PG.NG_PIVOT + (PG.NG_AXLE - PG.NG_PIVOT) * .28 + [-.18, 0, 0])]

# electroluminescent formation strips: thin patches offset from the skin
def strip_on(pts_fn, nu, nv, name):
    G = np.array([[pts_fn(u, v) for v in np.linspace(0, 1, nv)] for u in np.linspace(0, 1, nu)])
    B = MeshBuf(); B.grid(G, MID['formlight'])
    return B


def orient_out(B, out):
    v, f, m = B.arrays()
    q = f[len(f) // 2]
    n = np.cross(v[q[1]] - v[q[0]], v[q[2]] - v[q[0]])
    if n @ np.asarray(out, float) < 0:
        B.f = [tuple(reversed(q)) for q in f]
    return B


def fin_pt(u, v):
    h = lerp(1.72, 2.62, u); s = float(A.fin_le(h)) + .30 + .055 * v
    return A.fin_point(np.array(s), np.array(h), 1) + A.FIN_N * .0025


def fus_pt(u, v):
    s = lerp(3.86, 4.36, u); c, d = skin._table('F', s)
    a = skin.arc_at_z('F', s, lerp(.125, .172, v) + (s - 3.86) * .02)
    y, z = np.interp(a, d, c[:, 0]), np.interp(a, d, c[:, 1])
    return np.array([s, y + .0025, z])


def aft_pt(u, v):
    s = lerp(14.55, 15.05, u); c, d = skin._table('B', s)
    a = lerp(.10, .15, v) + .02
    return np.array([s, np.interp(a, d, c[:, 0]) + .002, np.interp(a, d, c[:, 1]) - .002])


def tip_pt(u, v):
    y = lerp(6.42, 6.70, u); s = lerp(13.10, 13.16, v) + (y - 6.42) * .55
    return np.array([s, y, float(A.W_up(s, y)) + .002])


for nm, fn, out in (('form_fin', fin_pt, A.FIN_N), ('form_fus', fus_pt, [0, 1, 0]), ('form_aft', aft_pt, [0, .6, -.8]), ('form_tip', tip_pt, [0, 0, 1])):
    B = orient_out(strip_on(fn, 10, 3, nm), out)
    add('air', nm + 'R', B, 0, 0); add('air', nm + 'L', B, 0, 0, mirror=True)


# ---------------------------------------------------------------- merge, AO, write
def dedupe(L):
    A_ = {k: np.concatenate([c[k] for c in L]) for k in L[0]}
    q = np.c_[np.round(A_['p'] * 20000), np.round(A_['n'] * 120), np.round(A_['u'] * 4), np.round(A_['w'] * 8), A_['m'], A_['i']].astype(np.int64)
    _, first, inv = np.unique(q, axis=0, return_index=True, return_inverse=True)
    return {k: a[first] for k, a in A_.items()}, inv.reshape(-1).astype(np.uint32)


M = {}
for g, L in chunks.items():
    a, idx = dedupe(L)
    t = idx.reshape(-1, 3)
    t = t[(t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 0] != t[:, 2])]
    M[g] = (a, t)
print('meshes', {g: (len(a['p']), len(t)) for g, (a, t) in M.items()}, '%.1fs' % (time.time() - T0))


def ao_all(nray=28, dist=2.2, up=False):
    """Per-vertex ambient occlusion against the whole aircraft, glass excluded: gear extended, or stowed behind closed doors. Vertices
    inside another body, whose rays meet its walls from behind, are marked with -1."""
    from mathutils.bvhtree import BVHTree
    from mathutils import Vector
    import multiprocessing as mp
    pose = {}
    V, F, off = [], [], 0
    occ = [g for g in M if g not in ('glass', 'hudglass') and not (up and g == 'gear')]
    dk = {} if up else AS.DOOR_OPEN
    for g in occ:
        a, t = M[g]
        pp = a['p'].astype(np.float64).copy()
        nn = a['n'].astype(np.float64).copy()
        for nm, d in parts.items():
            base = nm[:-2] if nm[-2:] in ('_R', '_L') else nm
            if base in dk and d['pivot']:
                k = np.array(d['axis']); pv = np.array(d['pivot']); an = math.radians(dk[base])
                s = a['i'] == d['id']
                for arr, o_ in ((pp, pv), (nn, np.zeros(3))):
                    q = arr[s] - o_
                    arr[s] = q * math.cos(an) + np.cross(k, q) * math.sin(an) + k * (q @ k)[:, None] * (1 - math.cos(an)) + o_
        pose[g] = (pp, nn)
        V.append(pp); F.append(t + off); off += len(pp)
    # the canopy opens, so it darkens neither the sill it closes on nor the cockpit, and gets no shade from them
    lid = parts['canopy']['id']; pts = [Vector(p) for p in np.concatenate(V)]; tri = np.concatenate(F); tri = tri[np.concatenate([M[g][0]['m'] for g in occ])[tri[:, 0]] != MID['web']]; of = np.concatenate([M[g][0]['i'] for g in occ])[tri[:, 0]] == lid
    tree = BVHTree.FromPolygons(pts, tri[~of].tolist(), epsilon=0.0); tree_lid = BVHTree.FromPolygons(pts, tri[of].tolist(), epsilon=0.0); is_lid = {g: M[g][0]['i'] == lid for g in occ}
    rng = np.random.default_rng(1)
    # cosine-weighted directions, fixed set per vertex via random rotation about the normal
    u1 = (np.arange(nray) + .5) / nray; ph = np.arange(nray) * 2.399963
    loc = np.stack([np.sqrt(u1) * np.cos(ph), np.sqrt(u1) * np.sin(ph), np.sqrt(1 - u1)], 1)
    # inside the ducts only the open mouth counts, however far away it is
    deep = {g: np.isin(M[g][0]['m'], [k for k, m in enumerate(MATS) if (m if isinstance(m, str) else m.get('name', '')).split('/')[-1] in ('duct', 'fan')]) for g in occ}
    # beside the intake the shadow edge is sharper than the mesh: average over the neighbourhood of a vertex
    soft = {g: (pose[g][0][:, 2] > 3.6 - S_REF) & (pose[g][0][:, 2] < 6.4 - S_REF) & (np.abs(pose[g][0][:, 0]) < 1.0) & (pose[g][0][:, 1] < 0.36 - Z_REF) & ~deep[g] & (g == 'air') for g in occ}
    # the seal strip lies a few millimetres above the skin along the cockpit opening: look over it
    lift = {g: np.where((pose[g][0][:, 2] > 2.4 - S_REF) & (pose[g][0][:, 2] < 5.8 - S_REF) & (np.abs(pose[g][0][:, 0]) < .62) & (pose[g][0][:, 1] > .74 - Z_REF) & (g == 'air'), .014, .003) for g in occ}
    m = np.arange(224) + .5; fine = np.stack([np.sqrt(m / 224) * np.cos(m * 2.399963), np.sqrt(m / 224) * np.sin(m * 2.399963), np.sqrt(1 - m / 224)], 1)
    global _work

    def _work(args):
        g, lo, hi = args
        pp, nn = pose[g]
        out = np.zeros(hi - lo, np.float32)
        for i in range(lo, hi):
            n = nn[i] / (np.linalg.norm(nn[i]) + 1e-9)
            a = np.array([0, 1.0, 0]) if abs(n[1]) < .9 else np.array([1.0, 0, 0])
            t = np.cross(a, n); t /= np.linalg.norm(t); b = np.cross(n, t)
            r = (i * 0.754877) % 1 * 6.283
            c, s = math.cos(r), math.sin(r)
            D = (loc[:, :1] * c - loc[:, 1:2] * s) * t + (loc[:, :1] * s + loc[:, 1:2] * c) * b + loc[:, 2:] * n
            o = Vector(pp[i] + n * lift[g][i])
            acc = 0.0
            if deep[g][i]:
                seen = sum(tree.ray_cast(o, Vector(q[0] * t + q[1] * b + q[2] * n), 12.0)[3] is None for q in fine) / len(fine)
                acc = nray * min(1.0, seen / (1 - 0.6 * (1 - seen)) + 0.012)        # light thrown on from wall to wall
            elif soft[g][i]:
                for k, d in enumerate(D):
                    q = 0.075 * math.sqrt((k * 0.618034 + r) % 1)
                    h = tree.ray_cast(Vector(pp[i] + n * .015 + (t * math.cos(k * 1.7) + b * math.sin(k * 1.7)) * q), Vector(d), dist)
                    acc += 1.0 if h[3] is None else min(1.0, h[3] / dist) ** .8
            else:
                near = tree_lid if is_lid[g][i] else tree; behind = 0
                for d in D:
                    h = near.ray_cast(o, Vector(d), dist)
                    acc += 1.0 if h[3] is None else min(1.0, h[3] / dist) ** .8; behind += h[3] is not None and h[1].dot(Vector(d)) > 0
                if g == 'air' and behind > nray * .5:
                    acc = -nray
            out[i - lo] = acc / nray
        return g, lo, out
    jobs = [(g, lo, min(lo + 1500, len(pose[g][0]))) for g in (['air'] if up else occ) for lo in range(0, len(pose[g][0]), 1500)]
    with mp.get_context('fork').Pool(4) as pool:
        res = pool.map(_work, jobs, chunksize=1)
    ao = {g: np.ones(len(M[g][0]['p']), np.float32) for g in M}
    for g, lo, o in res:
        ao[g][lo:lo + len(o)] = o
    ao['air'] = unbury(*M['air'], ao['air'])
    return ao


def unbury(a, t, ao):
    """Skin that runs on inside another body, like the foot of a fin, would spread its darkness into the visible part of the faces that
    leave it: it takes over the occlusion of its visible neighbours."""
    at = np.unique(np.c_[np.round(a['p'] * 1e4), a['m']], axis=0, return_inverse=True)[1].ravel(); n = at.max() + 1; hid = ao < 0
    s, c = np.zeros(n), np.zeros(n); np.add.at(s, at[~hid], ao[~hid]); np.add.at(c, at[~hid], 1)
    e = at[np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]])]; e = np.concatenate([e, e[:, ::-1]]); left = hid.sum()
    for _ in range(12):
        known = c > 0; v = s / np.maximum(c, 1); go = known[e[:, 0]] & ~known[e[:, 1]]
        np.add.at(s, e[go, 1], v[e[go, 0]]); np.add.at(c, e[go, 1], 1)
    print('occlusion: %d vertices inside other bodies, %d without a visible neighbour' % (left, (c[at[hid]] == 0).sum())); out = ao.copy(); out[hid] = (s / np.maximum(c, 1))[at[hid]]
    return out


full = {g: np.ones(len(a['p'])) for g, (a, t) in M.items()}
ao = ao_all() if 'noao' not in sys.argv else full
ao_up = {**ao, 'air': ao_all(up=True)['air']} if 'noao' not in sys.argv else full
print('ao %.1fs' % (time.time() - T0))
on = lambda line, y: [line(y), y, .5 * (PB.W_up(line(y), y) + PB.W_lo(line(y), y))]
hinges = [[on(PB.L1, PB.LEF_Y0), on(PB.L1, PB.Y_TIP)], [on(PB.L2, PB.FL_Y0), on(PB.L3, PB.AI_Y1)], [A.fin_point(A.fin_hinge(h), h, 0) for h in (A.RUD_H0, A.FIN_H)]]
manifest = dict(parts=parts, materials=MATS, groups={}, lights=LIGHTS, cockpit=PC.metadata(), sref=S_REF, zref=Z_REF, gap=dict(shift=PB.G + .005, up=(to3(A.fin_point(A.fin_hinge(A.RUD_H0 + .002), A.RUD_H0 + .002, 0)) - to3(A.fin_point(A.fin_hinge(A.RUD_H0 - .008), A.RUD_H0 - .008, 0))).tolist(), hinges=to3(hinges).tolist()),
                gear=dict(ng_pivot=to3(PG.NG_PIVOT).tolist(), ng_axle=to3(PG.NG_AXLE).tolist(), mg_pivot=to3(PG.MG_PIVOT).tolist(), mg_axle=to3([PG.MG_AXLE[0], PG.MG_WHEEL_Y, PG.MG_AXLE[2]]).tolist(),
                          ng_radius=PG.NG_R, mg_radius=PG.MG_R, ground=PG.Z_GROUND - Z_REF),
                nozzle=dict(hinge=to3([PB.NOZ_HINGE_S, .6725, .14]).tolist(), exit=to3([16.80, .6725, .14]).tolist()), eye=to3(PC.EYE).tolist())
ck = manifest['cockpit']
for d in ck['displays'].values():
    d['c'] = to3(d['c']).tolist(); d['r'] = dir3(d['r']); d['u'] = dir3(d['u'])
for c in ck['controls']:
    c['p'] = to3(c['p']).tolist(); c['n'] = dir3(c['n'])
ck['eye'] = to3(ck['eye']).tolist(); ck['srp'] = to3(ck['srp']).tolist()
SZ = {'cockpit': PC.ATLAS, 'pilot': PC.ATLAS}
blob = open(os.path.join(OUT, 'aircraft.bin'), 'wb')
pos = 0
for g, (a, t) in M.items():
    n = len(a['p'])
    uvs = 1.0 if g == 'screens' else 1.0 / (PC.ATLAS if g in SZ else skin.SIZE)
    u = a['u'] * uvs if g != 'screens' else a['u'] / PC.ATLAS
    rec = dict(verts=n, tris=len(t), offset=pos)
    for arr, tp in ((a['p'], np.float32), (a['n'], np.float32), (u, np.float32), (a['w'] / skin.SIZE, np.float32),
                    (np.stack([a['i'], a['m'], np.clip(ao[g] * 255, 0, 255).astype(int), np.clip(ao_up[g] * 255, 0, 255).astype(int)], 1), np.uint8), (t, np.uint32)):
        b = np.ascontiguousarray(arr, tp).tobytes(); b += b'\0' * (-len(b) % 4)
        blob.write(b); pos += len(b)
    manifest['groups'][g] = rec
blob.close()
json.dump(manifest, open(os.path.join(OUT, 'aircraft.json'), 'w'))
print('done %.1fs' % (time.time() - T0), 'parts', len(parts), 'mats', len(MATS))
