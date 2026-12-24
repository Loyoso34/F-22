"""Numba kernels: noise, distance to polylines, priority-flood routing and stream-power erosion."""
import numpy as np
from numba import njit, prange


@njit(cache=True)
def _h(ix, iz, s):
    n = np.uint32(ix * 374761393 + iz * 668265263 + s * 1274126177)
    n = np.uint32((n ^ (n >> np.uint32(13))) * np.uint32(1274126177))
    return n ^ (n >> np.uint32(16))


@njit(cache=True)
def gnoise(x, z, s):
    ix, iz = int(np.floor(x)), int(np.floor(z)); fx, fz = x - ix, z - iz
    u, v = fx * fx * fx * (fx * (fx * 6 - 15) + 10), fz * fz * fz * (fz * (fz * 6 - 15) + 10)
    r = 0.0
    for j in range(2):
        for i in range(2):
            a = _h(ix + i, iz + j, s) / 4294967296.0 * 6.283185307179586
            r += ((fx - i) * np.cos(a) + (fz - j) * np.sin(a)) * (u if i else 1 - u) * (v if j else 1 - v)
    return r * 1.6


@njit(cache=True, parallel=True)
def fbm(X, Z, octaves, freq, gain, seed, ridged=False):
    out = np.empty(X.shape); f = X.ravel(); g = Z.ravel(); o = out.ravel()
    for i in prange(f.size):
        a, s, w, t = 1.0, 0.0, freq, 0.0
        for k in range(octaves):
            n = gnoise(f[i] * w + 17.3 * k, g[i] * w - 9.1 * k, seed + k)
            s += a * (1 - 2 * abs(n) if ridged else n); t += a; a *= gain; w *= 2.03
        o[i] = s / t if ridged else s
    return out


@njit(cache=True, parallel=True)
def dist_polyline(X, Z, P):
    """Distance to a polyline and the arc parameter (0..1) of the closest point."""
    D = np.empty(X.shape); T = np.empty(X.shape); x = X.ravel(); z = Z.ravel(); d = D.ravel(); t = T.ravel()
    n = len(P) - 1; L = np.zeros(n + 1)
    for k in range(n):
        L[k + 1] = L[k] + np.hypot(P[k + 1, 0] - P[k, 0], P[k + 1, 1] - P[k, 1])
    for i in prange(x.size):
        b, bt = 1e30, 0.0
        for k in range(n):
            ax, az = P[k, 0], P[k, 1]; dx, dz = P[k + 1, 0] - ax, P[k + 1, 1] - az; q = dx * dx + dz * dz
            u = 0.0 if q == 0 else min(1.0, max(0.0, ((x[i] - ax) * dx + (z[i] - az) * dz) / q))
            e = (ax + u * dx - x[i]) ** 2 + (az + u * dz - z[i]) ** 2
            if e < b: b = e; bt = L[k] + u * (L[k + 1] - L[k])
        d[i] = np.sqrt(b); t[i] = bt / L[n]
    return D, T


@njit(cache=True)
def _push(hk, hi, n, k, i):
    j = n
    while j > 0:
        p = (j - 1) >> 1
        if hk[p] <= k: break
        hk[j] = hk[p]; hi[j] = hi[p]; j = p
    hk[j] = k; hi[j] = i


@njit(cache=True)
def _pop(hk, hi, n):
    k0, i0 = hk[0], hi[0]; k, i = hk[n - 1], hi[n - 1]; m = n - 1; j = 0
    while True:
        c = 2 * j + 1
        if c >= m: break
        if c + 1 < m and hk[c + 1] < hk[c]: c += 1
        if hk[c] >= k: break
        hk[j] = hk[c]; hi[j] = hi[c]; j = c
    hk[j] = k; hi[j] = i
    return k0, i0


@njit(cache=True)
def route(h, sea):
    """Priority flood from the sea. Returns receiver of every cell and the visiting order (downstream first)."""
    n = h.size; N = h.shape[1]; H = h.ravel(); S = sea.ravel()
    rec = np.arange(n); order = np.empty(n, np.int64); done = np.zeros(n, np.uint8)
    hk = np.empty(n * 2); hi = np.empty(n * 2, np.int64); m = 0; c = 0
    for i in range(n):
        if S[i]:
            done[i] = 1; _push(hk, hi, m, H[i], i); m += 1
    dx = (-1, 1, 0, 0, -1, -1, 1, 1); dz = (0, 0, -1, 1, -1, 1, -1, 1)
    M = h.shape[0]; F = H.copy()
    while m > 0:
        k, i = _pop(hk, hi, m); m -= 1; order[c] = i; c += 1
        x, z = i % N, i // N
        for q in range(8):
            a, b = x + dx[q], z + dz[q]
            if a < 0 or b < 0 or a >= N or b >= M: continue
            j = b * N + a
            if done[j]: continue
            done[j] = 1; rec[j] = i; e = H[j] if H[j] > k else k + 1e-4
            F[j] = e; _push(hk, hi, m, e, j); m += 1
    # steepest descent on the filled surface removes the axis bias of the flood order
    for y in range(c):
        i = order[y]
        if S[i]: continue
        x, z = i % N, i // N; best = 0.0
        for q in range(8):
            a, b = x + dx[q], z + dz[q]
            if a < 0 or b < 0 or a >= N or b >= M: continue
            j = b * N + a; g = (F[i] - F[j]) * (1.0 if q < 4 else 0.70710678) * (0.86 + 0.28 * (_h(i, q, 7) / 4294967296.0))
            if g > best: best = g; rec[i] = j
    return rec, order[:c]


@njit(cache=True)
def accumulate(rec, order, w):
    A = w.ravel().copy()
    for c in range(order.size - 1, -1, -1):
        i = order[c]
        if rec[i] != i: A[rec[i]] += A[i]
    return A


@njit(cache=True)
def spl_step(h, up, K, rec, order, A, dt, m, cell):
    """Implicit stream-power update (n = 1), downstream to upstream."""
    N = h.shape[1]; H = h.ravel(); U = up.ravel(); k = K.ravel()
    for c in range(order.size):
        i = order[c]; r = rec[i]
        if r == i: continue
        d = cell if (abs(i - r) == 1 or abs(i - r) == N) else cell * 1.41421356
        f = k[i] * dt * A[i] ** m / d
        H[i] = (H[i] + U[i] * dt + f * H[r]) / (1 + f)


@njit(cache=True, parallel=True)
def diffuse(h, sea, k, talus, cell, n):
    """Hillslope creep plus landsliding above the talus gradient."""
    M, N = h.shape
    for _ in range(n):
        g = h.copy()
        for z in prange(1, M - 1):
            for x in range(1, N - 1):
                if sea[z, x]: continue
                c = g[z, x]; s = 0.0
                for q in range(4):
                    e = g[z + (q == 0) - (q == 1), x + (q == 2) - (q == 3)] - c
                    ex = abs(e) / cell - talus
                    s += e * (k + (0.22 if ex > 0 else 0.0) * min(1.0, ex / talus if ex > 0 else 0.0))
                h[z, x] = c + s
    return h
