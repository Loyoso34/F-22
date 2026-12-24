"""RDT: tiny lossless container for data textures and height grids.

Layout (little endian): magic 'RDT1', u16 width, u16 height, u8 channels, u8 bytes per sample, u8 filter, u8 0,
then a zlib stream of the planes. Filter 1 stores each sample as the difference to the MED/gradient
prediction from its left, upper and upper-left neighbours, which suits smooth fields. Filter 2 is the
same with signed residuals folded to small non-negative numbers, which keeps the high byte plane empty."""
import struct, zlib
import numpy as np


def encode(a, filt=1, level=9):
    a = np.asarray(a)
    if a.ndim == 2:
        a = a[..., None]
    h, w, c = a.shape
    bps = a.dtype.itemsize
    assert a.dtype in (np.uint8, np.uint16), a.dtype
    out = []
    for k in range(c):
        p = a[..., k]
        if filt:
            q = np.pad(p.astype(np.int64), ((1, 0), (1, 0)))
            q[0, 1:] = 0; q[1:, 0] = 0
            pred = q[1:, :-1] + q[:-1, 1:] - q[:-1, :-1]
            r = (p.astype(np.int64) - pred) & (0xFF if bps == 1 else 0xFFFF)
            if filt == 2:
                r = np.where(r >= 32768, r - 65536, r) if bps == 2 else np.where(r >= 128, r - 256, r)
                r = np.where(r < 0, -2 * r - 1, 2 * r)
        else:
            r = p
        r = r.astype(np.uint8 if bps == 1 else '<u2')
        if bps == 2:                                  # split bytes: high plane compresses far better
            b = r.tobytes()
            v = np.frombuffer(b, np.uint8).reshape(-1, 2)
            out += [v[:, 1].tobytes(), v[:, 0].tobytes()]
        else:
            out.append(r.tobytes())
    return struct.pack('<4sHHBBBB', b'RDT1', w, h, c, bps, filt, 0) + zlib.compress(b''.join(out), level)


def save(path, a, **k):
    b = encode(a, **k)
    open(path, 'wb').write(b)
    return len(b)
