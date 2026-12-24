"""Tile screenshots into one sheet.  usage: sheet.py out.png cols image..."""
import sys
from PIL import Image
o, c, f = sys.argv[1], int(sys.argv[2]), sys.argv[3:]
im = [Image.open(x).convert('RGB') for x in f]; w, h = im[0].size; r = -(-len(im) // c)
s = Image.new('RGB', (w * c + 4 * (c - 1), h * r + 4 * (r - 1)))
for i, m in enumerate(im): s.paste(m, ((i % c) * (w + 4), (i // c) * (h + 4)))
s.save(o)
