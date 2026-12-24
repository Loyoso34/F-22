"""Encode world rasters for the runtime. usage: python bake.py <outdir> <public/assets/world>"""
import os
import sys
import numpy as np

here = os.path.dirname(os.path.abspath(__file__)); sys.path[:0] = [here, os.path.join(here, '../lib')]
import rdt


def enc(h, z0, fine, coarse):
    """Heights as 16-bit codes: `fine` metres per step above -z0, `coarse` below (the deep sea needs little precision)."""
    c0 = int(np.ceil((-z0 - min(h.min(), -z0)) / coarse)) + 1
    v = np.where(h >= -z0, c0 + (h + z0) / fine, c0 - (-z0 - h) / coarse)
    assert v.min() >= 0 and v.max() < 65535, (v.min(), v.max())
    return np.round(v).astype(np.uint16), dict(z0=z0, fine=fine, coarse=coarse, c0=c0)


def rivers(out, dst):
    R = np.load(os.path.join(out, 'rivers.npz')); p, off = R['p'], R['off']
    w = np.zeros((len(p), 4), np.float32); w[:, :2] = p[:, :2] * 1000; w[:, 2:] = p[:, 2:]
    with open(os.path.join(dst, 'rivers.bin'), 'wb') as f:
        f.write(np.array([len(off) - 1, len(p)], '<u4').tobytes()); f.write(off.astype('<u4').tobytes()); f.write(w.astype('<f4').tobytes())


def main(out, dst):
    import json
    import geo as G
    os.makedirs(dst, exist_ok=True); meta = {}
    M = np.load(os.path.join(out, 'macro.npz')); H = {'macro': M['h'], 'metro': np.load(os.path.join(out, 'metro.npz'))['h'], 'canyon': np.load(os.path.join(out, 'canyon.npz'))['h']}
    for k, a in dict(macro=(60., .5, 12.), metro=(26., .04, 2.), canyon=(60., 1.0, 12.)).items():
        v, m = enc(H[k], *a); rdt.save(os.path.join(dst, k + '.rdt'), v, filt=2)
        n, cell, x0, z0 = {'macro': (G.MACRO_N, G.MACRO_CELL, G.MACRO_X0, G.MACRO_Z0), 'metro': (G.METRO_N, G.METRO_CELL, G.METRO_X0, G.METRO_Z0), 'canyon': (G.CANYON_N, G.CANYON_CELL, G.CANYON_X0, G.CANYON_Z0)}[k]
        meta[k] = dict(n=n, cell=cell * 1000, x0=x0 * 1000, z0=z0 * 1000, enc=[m['z0'], m['fine'], m['coarse'], m['c0']])
    z2 = lambda a: a.reshape(1024, 2, 1024, 2).mean((1, 3))
    q = lambda a, s: (np.round(np.clip(a, 0, 1) * s) * (255 / s)).astype(np.uint8)
    third = np.where(z2(M['red']) > .02, 128 + np.round(z2(M['red']) * 31) * 4, np.round(z2(M['wet']) * 31) * 4).clip(0, 255).astype(np.uint8)
    rdt.save(os.path.join(dst, 'biome.rdt'), np.stack([q(z2(M['moist']), 51), q(z2(M['tree']), 51), third, q(z2(M['murk']), 25)], -1))
    meta['biome'] = dict(n=1024, cell=400., x0=G.MACRO_X0 * 1000, z0=G.MACRO_Z0 * 1000)
    rivers(out, dst)
    json.dump(meta, open(os.path.join(dst, 'terrain.json'), 'w'))
    for f in sorted(os.listdir(dst)): print('%-16s %8.0f KB' % (f, os.path.getsize(os.path.join(dst, f)) / 1024))


if __name__ == '__main__':
    rivers(*sys.argv[1:3]) if 'rivers' in sys.argv[3:] else main(*sys.argv[1:3])
