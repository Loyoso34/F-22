"""Overlay the public three-view drawing (red) on orthographic model renders."""
import sys
import numpy as np
from PIL import Image, ImageChops
prev, ref = sys.argv[1], sys.argv[2]
PX = 60.0
im = Image.open(ref).convert('L')
R = 255 - np.asarray(im).astype(float)
R = Image.fromarray(R.astype('uint8'))


def comp(view, box, nose_px, ref_sx, ref_sy, model_nose, flipx=False):
    m = Image.open(f'{prev}/{view}.png').convert('RGB')
    x0, y0, x1, y1 = box
    c = R.crop(box)
    if flipx:
        c = c.transpose(Image.FLIP_LEFT_RIGHT)
        nose_px = (x0 + x1 - nose_px[0], nose_px[1])
    kx, ky = PX / ref_sx, PX / ref_sy
    c = c.resize((int(c.width * kx), int(c.height * ky)), Image.LANCZOS)
    ox = int(round(model_nose[0] - (nose_px[0] - x0) * kx)); oy = int(round(model_nose[1] - (nose_px[1] - y0) * ky))
    layer = Image.new('L', m.size, 0)
    layer.paste(c, (ox, oy))
    a = np.asarray(m).astype(float); l = np.asarray(layer).astype(float)[..., None] / 255
    out = a * (1 - l * .85) + np.array([255, 20, 20]) * l * .85
    Image.fromarray(out.astype('uint8')).save(f'{prev}/{view}_ov.png')


W, H = 19.6 * PX, 14.2 * PX
# top: nose at left, model nose at x = (19.6-18.9)/2
comp('top', (825, 25, 1990, 890), (831, 457.5), 1152 / 18.90, 843 / 13.56, (0.35 * PX, H / 2))
comp('side', (10, 600, 1160, 870), (18.6, 813.1), 59.78, 59.78, (0.35 * PX, 2.6 * PX + 1.45 * PX))
comp('front', (95, 70, 915, 315), (504, 307), 59.44, 59.44, (7.1 * PX, 2.5 * PX + 1.3 * PX + (0.10 + 0.707) * PX))
