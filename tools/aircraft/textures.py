"""Aircraft data textures -> public/assets/aircraft/*.rdt"""
import os, sys
here = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [here, os.path.join(here, '../lib')]
import numpy as np
from PIL import Image
import rdt, skin
import parts_cockpit as PC
out = sys.argv[1]
dst = os.path.join(here, '../../public/assets/aircraft')
os.makedirs(dst, exist_ok=True); os.makedirs(out, exist_ok=True)
skin.build_sheets(out)
PC.draw_atlas(os.path.join(out, 'cockpit_atlas.png'))
for n in ('skin_lines', 'skin_mask', 'cockpit_atlas'):
    a = np.asarray(Image.open(os.path.join(out, n + '.png')))
    if n == 'cockpit_atlas':
        # grey albedo + backlight mask are enough: the panels are painted in neutral greys
        a = np.stack([a[..., :3].mean(-1).round().astype('uint8'), a[..., 3]], -1)
    print(n, a.shape, rdt.save(os.path.join(dst, n + '.rdt'), a) // 1024, 'KB')
