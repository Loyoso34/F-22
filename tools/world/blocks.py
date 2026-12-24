"""Packs the block map written by blocks.ts into the project's texture container, with an optional preview."""
import sys, os
import numpy as np
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'lib'))
import rdt
R = sys.argv[1]
a = np.fromfile(R + '/tools/world/out/blocks.raw', np.uint8).reshape(520, 288, 4)
print('blocks.rdt', rdt.save(R + '/public/assets/world/blocks.rdt', a, filt=0), 'bytes')
if len(sys.argv) > 2:
    from PIL import Image
    C = np.array([[20, 40, 70], [150, 170, 120], [90, 130, 70], [40, 140, 50], [120, 200, 80], [170, 120, 200], [180, 190, 130], [240, 190, 120], [220, 150, 70], [230, 110, 60], [230, 40, 40], [200, 40, 120], [90, 200, 230], [250, 200, 220], [240, 230, 90], [130, 130, 130], [210, 180, 120], [170, 190, 80], [100, 150, 230], [80, 80, 90], [200, 200, 200]], np.uint8)
    Image.fromarray(C[a[..., 0]]).resize((288 * 3, 520 * 2), Image.NEAREST).save(sys.argv[2])
