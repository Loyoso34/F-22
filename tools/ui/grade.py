"""
Develops a linear render the way the simulator develops its frames: bloom, white balance, ACES-style curve, vignette, then fine grain.
usage: python tools/ui/grade.py <in.npy> <out.webp|png> [exposure] [width] [quality]
"""
import sys
import numpy as np
from PIL import Image

src, out = sys.argv[1:3]; EXP = float(sys.argv[3]) if len(sys.argv) > 3 else 0.85; W = int(sys.argv[4]) if len(sys.argv) > 4 else 0; Q = int(sys.argv[5]) if len(sys.argv) > 5 else 84
LUMA = np.array([0.2126, 0.7152, 0.0722], np.float32); BALANCE = np.array([0.88, 1.02, 1.42], np.float32)
IN = np.array([[0.59719, 0.35458, 0.04823], [0.076, 0.90834, 0.01566], [0.0284, 0.13383, 0.83777]], np.float32); OUT = np.array([[1.60475, -0.53108, -0.07367], [-0.10208, 1.10813, -0.00605], [-0.00327, -0.07276, 1.07602]], np.float32)


def aces(c):
    v = c @ IN.T; a = v * (v + 0.0245786) - 0.000090537; b = v * (v * 0.983729 + 0.432951) + 0.238081; return np.clip((a / b) @ OUT.T, 0, 1)


def blur(a, s):
    """wide Gaussian through a reduced copy"""
    k = max(1, int(s / 3)); h, w = a.shape[0] // k * k, a.shape[1] // k * k; q = a[:h, :w].reshape(h // k, k, w // k, k, 3).mean((1, 3)); r = int(3 * s / k) + 1; x = np.arange(-r, r + 1); g = np.exp(-0.5 * (x * k / s) ** 2); g /= g.sum()
    for ax in (0, 1): p = np.pad(q, [(r, r) if i == ax else (0, 0) for i in range(3)], 'edge'); q = sum(g[i] * np.take(p, range(i, i + q.shape[ax]), ax) for i in range(2 * r + 1))
    im = [np.asarray(Image.fromarray(q[..., c].astype(np.float32)).resize((a.shape[1], a.shape[0]), Image.BICUBIC)) for c in range(3)]; return np.maximum(np.stack(im, -1), 0)


a = np.load(src).astype(np.float32); h, w = a.shape[:2]; limit = lambda a, m: a * np.minimum(1, m / np.maximum(a.max(-1, keepdims=True), 1e-6)); a = limit(np.maximum(a, 0), 60); L = a.mean(); print('mean', L, 'exposure', EXP)
glow = sum(blur(limit(a, 40), w * s) * k for s, k in ((0.0022, 0.45), (0.009, 0.32), (0.035, 0.23)))
c = a * 0.945 + glow * 0.055; y, x = np.mgrid[0:h, 0:w]; d2 = ((x / w - 0.5) ** 2 + (y / h - 0.5) ** 2)[..., None]; c = c * EXP * BALANCE * (1 - d2 * 0.42)
l = (c @ LUMA)[..., None]; c = np.maximum(l + (c - l) * 1.04, 0); t = aces(c * 1.55); s = np.where(t <= 0.0031308, t * 12.92, np.maximum(t, 1e-6) ** (1 / 2.4) * 1.055 - 0.055)
rng = np.random.default_rng(22); n = rng.normal(0, 1, (h, w, 1)).astype(np.float32); s = s + n * 0.0055 * (1 - np.abs(2 * s - 1) ** 2 * 0.6); im = Image.fromarray((np.clip(s, 0, 1) * 255 + 0.5).astype(np.uint8))
if W and W != w: im = im.resize((W, round(h * W / w)), Image.LANCZOS)
im.save(out, **({'quality': Q, 'method': 6} if out.endswith('.webp') else {})); print(out, im.size)
