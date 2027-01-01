"""Data maps of the Su-57 -> public/assets/aircraft/su57_*.rdt      usage: python textures.py [PREVIEW_DIR]"""
import os, sys
here = os.path.dirname(os.path.abspath(__file__)); sys.path[:0] = [here]; sys.path.append(os.path.join(here, '../../lib'))
import numpy as np
import rdt, skin, livery, cockpit

dst = os.path.join(here, '../../../public/assets/aircraft'); os.makedirs(dst, exist_ok=True)
lines, mask = skin.build_sheets(); atlas = cockpit.draw_atlas()
maps = {'su57_lines': lines, 'su57_mask': mask, 'su57_camo': livery.build(), 'su57_cockpit': np.stack([atlas[..., :3].mean(-1).round().astype('uint8'), atlas[..., 3]], -1)}
for n, a in maps.items(): print(n, a.shape, rdt.save(os.path.join(dst, n + '.rdt'), a) // 1024, 'KB')
if len(sys.argv) > 1:
    from PIL import Image
    Image.fromarray(lines).save(os.path.join(sys.argv[1], 'su57_lines.png')); Image.fromarray(mask, 'RGBA').save(os.path.join(sys.argv[1], 'su57_mask.png'))
