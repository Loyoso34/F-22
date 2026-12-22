"""Vector rivers traced from the simulated drainage network.

usage: python rivers.py <outdir>   writes rivers.npz: concatenated points (x km, z km, width m, level m) and offsets
"""
import os
import sys
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import geo as G
from geo import smooth
from macro import canyon_axis, canyon_floor

THRESH = 95.0            # rain-weighted catchment in km2 that makes a visible river
CITY_RIVER = np.array([(-25.6, 1.45), (-22.0, 2.6), (-18.0, 3.7), (-14.2, 2.4), (-11.0, 2.9), (-7.4, 1.7), (-5.2, 2.3), (-3.4, 1.75), (-2.1, 1.0), (-.9, 1.12), (.2, .72), (1.3, .60), (1.75, .62)])

FEEDERS = [(np.array([(-25.6, -21.6), (-21, -22.9), (-15, -22.4), (-8, -24.6), (0, -25.2), (6, -26.7), (11.0, -27.2), (12.7, -27.6)]), 115, 190),
           (np.array([(-25.6, -10.2), (-23.4, -7.0), (-21.6, -2.4), (-19.4, 1.2), (-18.0, 3.7)]), 60, 70), (np.array([(-25.6, 9.6), (-22.2, 8.2), (-19.6, 6.0), (-18.0, 3.7)]), 46, 55),
           (np.array([(-25.6, 20.1), (-20, 20.9), (-14.5, 21.6), (-10.5, 24.6), (-7.2, 25.4)]), 50, 80)]


def width(A):
    return np.clip(4.6 * np.sqrt(A), 26, 210)


def main(out):
    M = np.load(os.path.join(out, 'macro.npz')); h, rec, A, order = M['h'], M['rec'], M['A'], M['order']
    N = h.shape[1]; H = h.ravel(); wet = M['wet'].ravel(); red = M['red'].ravel(); lake = M['lake'].ravel()
    big = (A > THRESH) & (H > 0) & (lake == 0)
    # number of upstream river cells: heads have none
    up = np.zeros(A.size, 'i4'); idx = np.nonzero(big)[0]; np.add.at(up, rec[idx], 1)
    heads = idx[(up[idx] == 0) & (rec[idx] != idx)]
    heads = heads[np.argsort(-A[heads])]
    seen = np.zeros(A.size, bool); lines = []
    X = lambda i: G.MACRO_X0 + (i % N + .5) * G.MACRO_CELL
    Z = lambda i: G.MACRO_Z0 + (i // N + .5) * G.MACRO_CELL
    metro = lambda x, z: (-25.5 < x < 25) and (-27.5 < z < 22.7)
    CA = canyon_axis(G.spline(G.CANYON, 16).astype(float))
    # trace main stems first: start from the head whose path is longest
    length = np.zeros(A.size, 'i4')
    for i in order[::-1]:
        if big[i] and rec[i] != i: length[rec[i]] = max(length[rec[i]], length[i] + 1)
    for i0 in sorted(heads, key=lambda i: -_len(i, rec, big)):
        p = []; i = i0
        while True:
            p.append(i)
            if seen[i] and len(p) > 1: break
            seen[i] = True; j = rec[i]
            if j == i or H[i] <= 0: break
            i = j
        if len(p) < 14: continue
        x, z = X(np.array(p)), Z(np.array(p)); a = A[np.array(p)]
        if wet[p].mean() > .35: continue
        near = np.hypot(x[:, None] - CA[None, ::4, 0], z[:, None] - CA[None, ::4, 1]).min(1) < 1.1
        if near.any(): k = np.argmax(near); x, z, a, p = x[:k], z[:k], a[:k], p[:k]
        if len(x) < 14: continue
        inside = np.array([metro(u, v) for u, v in zip(x, z)])
        if inside.any(): k = np.argmax(inside); x, z, a, p = x[:k], z[:k], a[:k], p[:k]
        if len(x) < 14: continue
        lines.append((x, z, a, H[np.array(p)]))
    pts, off = [], [0]
    for x, z, a, hh in lines + [None]:
        if x is None: break
        P = np.stack([x, z], 1)
        for _ in range(3):                                   # relax the raster staircase, then resample
            P[1:-1] = P[1:-1] * .34 + (P[:-2] + P[2:]) * .33
        t = np.linspace(0, len(P) - 1, max(6, len(P) * 2 // 3)); ti = np.arange(len(P))
        Q = np.stack([np.interp(t, ti, P[:, 0]), np.interp(t, ti, P[:, 1])], 1)
        n = np.random.default_rng(len(off)).normal(size=Q.shape) * .022; n[0] = n[-1] = 0; Q += n
        w = width(np.interp(t, ti, a)); l = np.minimum.accumulate(np.interp(t, ti, hh)) - 2.2
        w *= .55 + .45 * smooth(0, 12, np.arange(len(w)))
        pts.append(np.column_stack([Q, w, np.maximum(l, 0)])); off.append(off[-1] + len(Q))
        if len(off) > len(lines): break
    t = np.linspace(0, 1, len(CA)); pts.append(np.column_stack([CA, 34 + 26 * t, canyon_floor(np.concatenate([[0], np.cumsum(np.hypot(*np.diff(G.spline(G.CANYON, 16), axis=0).T))]) / np.hypot(*np.diff(G.spline(G.CANYON, 16), axis=0).T).sum()) - 1.5])); pts[-1][-1, 3] = 0; off.append(off[-1] + len(CA))
    hm = np.load(os.path.join(out, 'metro.npz'))['h']
    for R, w0, w1 in [(CITY_RIVER, 52, 92)] + FEEDERS:
        C = G.spline(R, 9); d = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(C, axis=0).T))]) / 1.0
        i = np.clip(((C[:, 0] - G.METRO_X0) / G.METRO_CELL).astype(int), 0, G.METRO_N - 1); j = np.clip(((C[:, 1] - G.METRO_Z0) / G.METRO_CELL).astype(int), 0, G.METRO_N - 1)
        l = np.maximum(0, np.minimum.accumulate(hm[j, i] - 3.2)); pts.append(np.column_stack([C, w0 + (w1 - w0) * d / d[-1], l])); off.append(off[-1] + len(C))
    P = np.concatenate(pts); np.savez(os.path.join(out, 'rivers.npz'), p=P.astype('f4'), off=np.array(off, 'i4'))
    print('%d rivers, %d points, longest %.0f km' % (len(off) - 1, len(P), max(np.hypot(*np.diff(q[:, :2], axis=0).T).sum() for q in pts)))
    i = np.arange(H.size)[(np.abs(X(np.arange(H.size)) + 26) < .11) & (A > 40)]
    print('west gate crossings (z, catchment, height):', [(round(float(Z(k)), 1), int(A[k]), round(float(H[k]), 1)) for k in i if -28 < Z(k) < 23])


def _len(i, rec, big):
    n = 0
    while big[i] and rec[i] != i and n < 4000: i = rec[i]; n += 1
    return n


if __name__ == '__main__':
    main(sys.argv[1])
