"""Convert the OFL-licensed B612 webfonts from node_modules to TTF for PIL."""
import os
from fontTools.ttLib import TTFont
here = os.path.dirname(os.path.abspath(__file__))
nm = os.path.join(here, '../../node_modules/@fontsource')
os.makedirs(os.path.join(here, '.cache'), exist_ok=True)
for a, b in (('b612/files/b612-latin-700-normal.woff2', 'b612-700.ttf'), ('b612/files/b612-latin-400-normal.woff2', 'b612-400.ttf'), ('b612-mono/files/b612-mono-latin-700-normal.woff2', 'b612mono-700.ttf')):
    f = TTFont(os.path.join(nm, a)); f.flavor = None; f.save(os.path.join(here, '.cache', b))
