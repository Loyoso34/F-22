"""Consistent face orientation by visibility voting.

Patches come from many parametrisations, so their winding is not reliable. Diffuse paths are
traced from outside the aircraft; every hit votes for the side of the patch it arrived on. The
majority side is what a viewer can see, hence the front face."""
import hashlib, json, os
import numpy as np
from geom import MeshBuf

CACHE = os.path.join(os.path.dirname(os.path.abspath(__file__)), '.cache')


def components(buf):
    v, f, m = buf.arrays()
    parent = np.arange(len(v))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a
    for q in f:
        r = find(q[0])
        for i in q[1:]:
            s = find(i)
            if s != r:
                parent[s] = r
    ids = {}
    return np.array([ids.setdefault(find(q[0]), len(ids)) for q in f], int), len(ids)


def vote(meshes, n_paths=26000, bounces=7, seed=3, want=None, eyes=()):
    """meshes: list of (verts, faces, comp_ids_global). Returns signed votes per component.
    want: only components below this number are aimed at, the rest just stands in the way;
    eyes: points inside the aircraft from which every other path starts."""
    from mathutils.bvhtree import BVHTree
    from mathutils import Vector
    V, F, C = [], [], []
    b = 0
    for v, f, c in meshes:
        V.append(v)
        for q, k in zip(f, c):
            for i in range(1, len(q) - 1):
                F.append((q[0] + b, q[i] + b, q[i + 1] + b)); C.append(k)
        b += len(v)
    V = np.concatenate(V)
    C = np.array(C)
    F = np.array(F)
    e1 = V[F[:, 1]] - V[F[:, 0]]; e2 = V[F[:, 2]] - V[F[:, 0]]
    N = np.cross(e1, e2)
    ar = np.linalg.norm(N, axis=1)
    keep = ar > 1e-10
    F, C, N, ar = F[keep], C[keep], N[keep] / ar[keep][:, None], ar[keep]
    tree = BVHTree.FromPolygons([Vector(p) for p in V], F.tolist(), epsilon=0.0)
    votes = np.zeros(C.max() + 1)
    rng = np.random.default_rng(seed)
    want = C.max() + 1 if want is None else want
    # half the primary targets by area, half evenly by component so small parts get votes
    aim = ar * (C < want)
    pa = np.cumsum(aim) / aim.sum()
    order = np.argsort(C)
    starts = np.searchsorted(C[order], np.arange(C.max() + 2))
    cen = V[F].mean(1)
    for k in range(n_paths):
        if k & 1:
            t = int(np.searchsorted(pa, rng.random()))
        else:
            c = int(rng.integers(0, want))
            if starts[c] == starts[c + 1]:
                continue
            t = int(order[rng.integers(starts[c], starts[c + 1])])
        d = rng.normal(size=3); d /= np.linalg.norm(d)
        o = Vector(cen[t] - d * 40.0)
        if len(eyes) and k & 2:
            o = np.asarray(eyes[k // 4 % len(eyes)], float) + rng.normal(size=3) * .02
            if k & 1:                                       # look at the part instead of anywhere
                d = cen[t] - o; d /= np.linalg.norm(d)
            o = Vector(o)
        dv = Vector(d)
        for bn in range(bounces):
            loc, nrm, idx, dist = tree.ray_cast(o, dv)
            if idx is None:
                break
            n = N[idx]
            s = -1.0 if n @ np.array(dv) > 0 else 1.0       # +1: arrived on the geometric front
            votes[C[idx]] += s * (1.0 if bn else 2.0)
            ns = n * s
            w = rng.normal(size=3); w /= np.linalg.norm(w)
            w = w + ns * 1.02
            w /= np.linalg.norm(w)
            o = loc + Vector(ns * 2e-4); dv = Vector(w)
    return votes


def orient_parts(parts, poses, around=(), eyes=()):
    """parts: list of Part. poses: list of callables part->MeshBuf|None (posed geometry).
    around: parts already right that only stand in the way; eyes: see `vote`."""
    h = hashlib.sha1()
    h.update(repr([tuple(np.round(e, 4)) for e in eyes]).encode() if len(eyes) else b'')
    for p in [*parts, *around]:
        v, f, m = p.buf.arrays()
        h.update(p.name.encode()); h.update(np.round(v, 5).tobytes()); h.update(str(len(f)).encode())
        h.update(np.array([i for q in f for i in q], np.int32).tobytes())
    os.makedirs(CACHE, exist_ok=True)
    fn = os.path.join(CACHE, 'orient_%s.json' % h.hexdigest()[:16])
    comps, off = [], 0
    for p in parts:
        c, n = components(p.buf)
        comps.append((c + off, n)); off += n
    if os.path.exists(fn):
        votes = np.array(json.load(open(fn)))
    else:
        votes = np.zeros(off)
        for pi, pose in enumerate(poses):
            ms = []
            for p, (c, n) in zip(parts, comps):
                b = pose(p)
                if b is None:
                    continue
                v, f, m = b.arrays()
                ms.append((v, f, c))
                if p.side in 'SR':
                    w = v.copy(); w[:, 1] *= -1
                    ms.append((w, [tuple(reversed(q)) for q in f], c))
            for p in around:
                v, f, m = pose(p).arrays()
                ms.append((v, f, np.full(len(f), off)))
                if p.side in 'SR':
                    w = v.copy(); w[:, 1] *= -1
                    ms.append((w, [tuple(reversed(q)) for q in f], np.full(len(f), off)))
            r = vote(ms, seed=3 + pi, want=off if len(around) else None, eyes=eyes)[:off]
            votes[:len(r)] += r
        json.dump(votes.tolist(), open(fn, 'w'))
    flips = 0
    for p, (c, n) in zip(parts, comps):
        fl = votes[c] < (-2.5 if len(around) else 0)        # parts nobody sees keep the side they were built with
        flips += len(set(c[fl]))
        p.buf.f = [tuple(reversed(q)) if x else q for q, x in zip(p.buf.f, fl)]
        for k, u in getattr(p.buf, 'uv', {}).items():
            if fl[k]:
                p.buf.uv[k] = u[::-1]
        p.weak = [int(k) for k in set(c) if abs(votes[k]) < 3]
    return flips, off
