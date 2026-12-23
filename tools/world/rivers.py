"""Vector rivers traced from the simulated drainage network.

Every course has a source, keeps falling, and ends in the sea, a lake, a larger river or, over the rim, in Redstone Canyon.

usage: python rivers.py <outdir>   needs macro.npz, metro.npz and canyon.npz
writes rivers.npz: concatenated points (x km, z km, width m, level m) and offsets
"""
import heapq
import os
import sys
import numpy as np
from scipy import ndimage as ndi

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import geo as G
from geo import smooth
from macro import canyon_axis, canyon_floor

THRESH = 95.0            # rain-weighted catchment in km2 that makes a visible river
GORGE = 50.0             # steepest fall in m per km with which a tributary cuts down to a deeper river
# courses across the finely surveyed region around the city: points, width at the end, name of the course they join
CITY = [
    ('city', [(-25.6, 1.45), (-22.0, 2.6), (-18.0, 3.7), (-14.2, 2.4), (-11.0, 2.9), (-7.4, 1.7), (-5.2, 2.3), (-3.4, 1.75), (-2.1, 1.0), (-.9, 1.12), (.2, .72), (1.3, .60), (1.75, .62)], 92, None),
    ('north', [(-25.6, -21.6), (-21, -22.9), (-15, -22.4), (-8, -24.6), (0, -25.2), (6, -26.7), (11.0, -27.2), (12.7, -27.6)], 210, None),
    ('forest', [(-23.3, -27.5), (-22.2, -26.3), (-19.9, -25.6), (-18.3, -24.0), (-16.4, -23.4), (-14.6, -22.4)], 205, 'north'),
    ('belleview', [(-25.6, -10.2), (-23.4, -7.0), (-21.6, -2.4), (-19.4, 1.2), (-18.0, 3.7)], 70, 'city'),
    ('plain', [(-25.6, 9.6), (-22.2, 8.2), (-19.6, 6.0), (-18.0, 3.7)], 55, 'city'),
    ('south', [(-25.6, 20.1), (-20, 20.9), (-14.5, 21.6), (-10.5, 24.6), (-7.2, 25.4)], 80, None)]


def width(A):
    """Metres from bank to bank: a brook at the source, a broad river in the lowlands."""
    return np.clip(4.6 * np.sqrt(np.maximum(A - THRESH + 2, 0)), 6, 210)


def along(q):
    """Distance from the first point in km."""
    return np.concatenate([[0], np.cumsum(np.hypot(*np.diff(q[:, :2], axis=0).T))])


def nearest(q, e):
    """Closest point of a course to e with its width and level."""
    a, d = q[:-1], np.diff(q, axis=0); t = np.clip(((e - a[:, :2]) * d[:, :2]).sum(1) / np.maximum((d[:, :2] ** 2).sum(1), 1e-12), 0, 1)
    c = a + d * t[:, None]; return c[np.hypot(*(c[:, :2] - e).T).argmin()]


def join(q, main):
    """Let a course end in another one, at its water level and through a gorge where it comes from higher ground."""
    c = nearest(main, q[-1, :2])
    if np.hypot(*(c[:2] - q[-1, :2])) > .03: q = np.vstack([q, [*c[:2], q[-1, 2], c[3]]])
    s = along(q); q[:, 3] = np.clip(q[:, 3], c[3], c[3] + GORGE * (s[-1] - s)); return q


def meet_lakes(q):
    """The water of a river and of a lake on its way stand at the same level."""
    for x, z, a, b, ang, L in G.LAKES:
        t = np.radians(ang); dx, dz = q[:, 0] - x, q[:, 1] - z
        r = np.hypot((dx * np.cos(t) + dz * np.sin(t)) / a, (-dx * np.sin(t) + dz * np.cos(t)) / b); k = np.nonzero(r < 1.15)[0]
        if r.min() < 1: i, j = k[0], k[-1] + 1; print('through the lake at (%.0f, %.0f): river at %.1f m, lake at %.1f m' % (x, z, q[r.argmin(), 3], L)); q[:i, 3] = np.maximum(q[:i, 3], L); q[i:j, 3] = L; q[j:, 3] = np.minimum(q[j:, 3], L)
    return q


def bilinear(C, x0, z0, u, x, z):
    fx, fz = np.clip((x - x0) / u - .5, 0, C.shape[1] - 1.001), np.clip((z - z0) / u - .5, 0, C.shape[0] - 1.001); i, j = fz.astype(int), fx.astype(int); a, b = fz - i, fx - j
    return (C[i, j] * (1 - b) + C[i, j + 1] * b) * (1 - a) + (C[i + 1, j] * (1 - b) + C[i + 1, j + 1] * b) * a


def cascade(q, main, relief):
    """Carry a river over the rim down to the canyon floor by the easiest way, falling over every ledge."""
    u, e, c = .02, q[-1, :2], nearest(main, q[-1, :2]); o = np.minimum(e, c[:2]) - .6; nx, nz = (np.ceil((np.maximum(e, c[:2]) + .6 - o) / u)).astype(int)
    X, Z = np.meshgrid(o[0] + (np.arange(nx) + .5) * u, o[1] + (np.arange(nz) + .5) * u); h = relief(X, Z)
    cell = lambda p: (int((p[1] - o[1]) / u), int((p[0] - o[0]) / u)); f = 1 + np.clip((h - ndi.gaussian_filter(h, 4)) / 6, -.5, 6)    # water keeps to the gullies
    s, g, D, prev = cell(e), cell(c[:2]), {}, {}; heap = [(0.0, s, None)]
    while heap:
        d, k, p = heapq.heappop(heap)
        if k in prev: continue
        prev[k] = p
        if k == g: break
        for a in (-1, 0, 1):
            for b in (-1, 0, 1):
                m = (k[0] + a, k[1] + b)
                if (a or b) and m not in prev and 0 <= m[0] < nz and 0 <= m[1] < nx:
                    w = d + np.hypot(a, b) * u * f[m] + max(0.0, float(h[m] - h[k])) * .03
                    if w < D.get(m, 1e9): D[m] = w; heapq.heappush(heap, (w, m, k))
    P = [g]
    while prev[P[-1]] is not None: P.append(prev[P[-1]])
    P = np.array([(X[k], Z[k]) for k in P[::-1]]); P[0], P[-1] = e, c[:2]
    for _ in range(8): P[1:-1] = P[1:-1] * .5 + (P[:-2] + P[2:]) * .25
    t = along(P); T = np.linspace(0, t[-1], int(t[-1] / .024) + 2); P = np.stack([np.interp(T, t, P[:, 0]), np.interp(T, t, P[:, 1])], 1)
    l = np.maximum(np.minimum.accumulate(np.minimum(relief(P[:, 0], P[:, 1]) - 1.5, q[-1, 3])), c[3]); l[-1] = c[3]
    w = 13 + (q[-1, 2] - 13) * smooth(.30, 0, T) + 9 * smooth(T[-1] - .15, T[-1], T)
    print('cascade at (%.1f, %.1f): %.0f m over %.0f m, steepest %.0f degrees' % (*e, q[-1, 3] - c[3], t[-1] * 1000, np.degrees(np.arctan(-np.diff(l) / np.diff(T) / 1000).max()))); return np.vstack([q[:-1], np.column_stack([P, w, l])])


def trace(M):
    """Follow the water from every source, longest way first: (cells, index of the course joined or None)."""
    H, rec, A, order, lake = M['h'].ravel(), M['rec'], M['A'], M['order'], M['lake'].ravel(); big = (A > THRESH) & (H > 0) & (lake == 0)
    idx = np.nonzero(big)[0]; up = np.zeros(A.size, 'i4'); np.add.at(up, rec[idx], 1); heads = idx[(up[idx] == 0) & (rec[idx] != idx)]; heads = heads[np.argsort(-A[heads])]

    def reach(i):
        n = 0
        while big[i] and rec[i] != i and n < 4000: i = rec[i]; n += 1
        return n
    own = np.full(A.size, -1); out = []
    for i in sorted(heads, key=lambda k: -reach(k)):
        p, to = [], None
        while True:
            p.append(i)
            if own[i] >= 0 and len(p) > 1: to = own[i]; break
            own[i] = len(out); j = rec[i]
            if j == i or H[i] <= 0: break
            i = j
        out.append((np.array(p), to))
    return out


def main(out):
    M = np.load(os.path.join(out, 'macro.npz')); H, A, wet = M['h'].ravel(), M['A'], M['wet'].ravel(); N = M['h'].shape[1]
    X = lambda i: G.MACRO_X0 + (i % N + .5) * G.MACRO_CELL
    Z = lambda i: G.MACRO_Z0 + (i // N + .5) * G.MACRO_CELL
    axis = G.spline(G.CANYON, 16).astype(float); t = along(axis); CA = canyon_axis(axis); s = along(CA)
    canyon = np.column_stack([CA, (34 + 26 * np.linspace(0, 1, len(CA))) * (.15 + .85 * smooth(0, 7, s)), canyon_floor(t / t[-1]) - 1.5]); canyon[-1, 3] = 0
    fine = np.load(os.path.join(out, 'canyon.npz'))['h']; done, gates = {}, []

    def relief(x, z):                                                            # as the game blends the two rasters
        e = np.minimum(np.minimum(x - G.CANYON_X0, G.CANYON_X0 + G.CANYON_N * G.CANYON_CELL - x), np.minimum(z - G.CANYON_Z0, G.CANYON_Z0 + G.CANYON_N * G.CANYON_CELL - z)); k = smooth(.2, 1.4, e)
        return bilinear(M['h'], G.MACRO_X0, G.MACRO_Z0, G.MACRO_CELL, x, z) * (1 - k) + bilinear(fine, G.CANYON_X0, G.CANYON_Z0, G.CANYON_CELL, x, z) * k
    for k, (p, to) in enumerate(trace(M)):
        if len(p) < 14 or wet[p].mean() > .8: continue                          # the marshes have waters enough of their own
        x, z, a, n = X(p), Z(p), A[p].astype(float), len(p); end = 'river' if to is not None else 'sea'
        if to is not None: a[-1] = a[-2]                                         # the last cell belongs to the river it joins
        rim = np.hypot(x[:, None] - CA[None, ::4, 0], z[:, None] - CA[None, ::4, 1]).min(1) < 1.1
        city = (x > -25.5) & (x < 25) & (z > -27.5) & (z < 22.7)
        for cut, name in ((rim, 'canyon'), (city, 'city')):
            if cut[:n].any(): n, end = int(np.argmax(cut)), name
        if n < 14: continue
        P = np.stack([x[:n], z[:n]], 1)
        for _ in range(3): P[1:-1] = P[1:-1] * .34 + (P[:-2] + P[2:]) * .33     # relax the raster staircase, then resample
        t = np.linspace(0, n - 1, max(6, n * 2 // 3)); ti = np.arange(n); Q = np.stack([np.interp(t, ti, P[:, 0]), np.interp(t, ti, P[:, 1])], 1)
        j = np.random.default_rng(int(p[0])).normal(size=Q.shape) * .022; j[0] = j[-1] = 0; w = width(np.interp(t, ti, a[:n]))
        for _ in range(3): w[1:-1] = (w[:-2] + w[1:-1] * 2 + w[2:]) / 4
        w *= 1 - .35 * np.interp(t, ti, wet[p[:n]])
        hh = H[p[:n]]; hh = hh + (.30 + .16 * hh - hh) * wet[p[:n]] * smooth(9, 5, hh)   # the marshes lie lower than the raster says, see WorldShape.finish
        l = np.minimum.accumulate(np.interp(t, ti, hh)) - (.5 + 1.7 * smooth(0, 10, np.arange(len(t))))
        q = meet_lakes(np.column_stack([Q + j, w, np.maximum(np.minimum.accumulate(l), 0)]))
        if end == 'canyon': q = cascade(q, canyon, relief)
        elif end == 'city': gates.append(q[-1])
        elif end == 'river': q = join(q, done[to]) if to in done else q
        if end == 'river' and to not in done: print('lost junction at', np.round(q[-1], 1))
        done[k] = q
    # --- the surveyed region: each course takes over from the river that arrives at its gate, or has a source of its own
    hm, named = np.load(os.path.join(out, 'metro.npz'))['h'], {}
    for name, pts, w1, to in CITY:
        R = np.array(pts, float); g = min(gates, key=lambda v: np.hypot(*(v[:2] - R[0]))); fed = np.hypot(*(g[:2] - R[0])) < 1.6
        if fed: R[0] = g[:2]
        C = G.spline(R, 9); d = along(C); i, j = (np.clip(((C[:, k] - o) / G.METRO_CELL).astype(int), 0, G.METRO_N - 1) for k, o in ((0, G.METRO_X0), (1, G.METRO_Z0)))
        w0 = max(g[2], w1 * .55) if fed else w1 * .7; w = w0 + (w1 - w0) * d / d[-1]; w = w + (g[2] - w0) * smooth(4, 0, d) if fed else w * (.1 + .9 * smooth(0, 5, d))
        l = np.minimum.accumulate(np.minimum(hm[j, i] - 3.2, g[3] if fed else 1e9)); q = np.column_stack([C, w, np.maximum(l, 0)])
        named[name] = join(q, named[to]) if to else q; print('%-10s %s' % (name, 'takes over %.0f m wide at level %.1f' % (g[2], g[3]) if fed else 'rises here'))
    all_ = [*done.values(), canyon, *named.values()]; off = np.concatenate([[0], np.cumsum([len(q) for q in all_])])
    np.savez(os.path.join(out, 'rivers.npz'), p=np.concatenate(all_).astype('f4'), off=off.astype('i4'))
    print('%d rivers, %d points, longest %.0f km' % (len(all_), off[-1], max(along(q)[-1] for q in all_)))


if __name__ == '__main__':
    main(sys.argv[1])
