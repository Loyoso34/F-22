"""Distance-field atlas of B612 Mono (SIL OFL), the typeface used by the HUD and cockpit displays.
usage: font.py <out.rdt>   16 x 6 cells of 36 x 48 px, characters 32..126 plus the degree sign in the last cell."""
import os, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy.ndimage import distance_transform_edt as edt
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'lib'))
import rdt

CW, CH, EM, UP, RANGE = 36, 48, 40, 8, 5.0
font = ImageFont.truetype(os.path.join(os.path.dirname(__file__), '../../node_modules/@fontsource/b612-mono/files/b612-mono-latin-400-normal.woff2'), EM * UP)
adv = font.getlength('0') / UP
atlas = np.zeros((6 * CH, 16 * CW), np.uint8)
for i in range(96):
    ch = chr(32 + i) if i < 95 else '\u00b0'
    im = Image.new('L', (CW * UP, CH * UP)); d = ImageDraw.Draw(im)
    d.text(((CW - adv) / 2 * UP, 39 * UP), ch, font=font, fill=255, anchor='ls')          # baseline 39 px below the cell top
    m = np.asarray(im) > 127
    s = (edt(m) - edt(~m)) / UP if m.any() else np.full(m.shape, -99.0)
    s = s.reshape(CH, UP, CW, UP).mean((1, 3))
    atlas[(i // 16) * CH:(i // 16 + 1) * CH, (i % 16) * CW:(i % 16 + 1) * CW] = np.clip(np.round(127.5 + s / RANGE * 127.5), 0, 255)
print('advance', adv, 'bytes', rdt.save(sys.argv[1], atlas))
