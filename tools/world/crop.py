"""Preview a window of the macro terrain. usage: crop.py out.png x0 z0 size_km [file.npz]"""
import sys, os
import numpy as np
from PIL import Image
from scipy import ndimage as ndi
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import geo as G
from macro import shade
d = np.load('tools/world/out/macro.npz'); x0, z0, s = map(float, sys.argv[2:5])
i, j, n = int((x0 - G.MACRO_X0) / .2), int((z0 - G.MACRO_Z0) / .2), int(s / .2)
f = max(1, 1100 // n); c = lambda k: ndi.zoom(d[k][j:j + n, i:i + n], f, order=3 if k == 'h' else 1)
shade(c('h'), c('moist'), c('tree'), c('red'), 200 / f).save(sys.argv[1])
