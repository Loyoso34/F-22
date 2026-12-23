"""Distance-field atlas of shop, hotel and company names for the signs of the city. All names are invented or generic.
usage: signs.py <folder with unpacked @fontsource packages> <out.rdt> [preview.png]
packages (all SIL OFL): bebas-neue oswald righteous playfair-display pacifico
4 x 16 cells of 256 x 32 px; cells 0..39 shops, 40..54 hotels and clubs, 55..59 offices, 60..63 named places."""
import os, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy.ndimage import distance_transform_edt as edt
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'lib'))
import rdt

CW, CH, UP, RANGE = 256, 32, 8, 4.0
F = {'B': ('bebas-neue', 400), 'O': ('oswald', 500), 'R': ('righteous', 400), 'F': ('playfair-display', 700), 'P': ('pacifico', 400)}
T = """B PHARMACY|P Cafe Sol|F BAKERY|F PALM BOOKS|R SURF & SAIL|O OPTICIAN|P Gelato|R TACOS|P La Playa|P Flowers
R DINER|F GALLERY|O SWIMWEAR|F CIGARS|B BARBER|R LAUNDRY|B MERCADO|O SEAFOOD|F VINTAGE|R RECORDS
F JEWELRY|R PIZZA|B SUSHI|P Nails|B HARDWARE|R TOYS|O SHOES|R PET SHOP|O BICYCLES|F TAILOR
P Wine Bar|R JUICE BAR|B FITNESS|O TRAVEL|F ANTIQUES|P Ice Cream|B COFFEE|B BURGERS|O DENTIST|B SUPERMARKET
R HALCYON|F SOLANA GRAND|R HOTEL CORAL|P Ocean Club|R CLUB NOVA|F LANTERN HOUSE|P Palmetto Inn|R EL FARO|R AZUL|O HOTEL LUMEN|F THE OSPREY|R MIRADOR|P Seagrape|P Flamingo|R STARLITE
B HARBOR TRUST|O MARLIN MUTUAL|B TIDEWATER|B GULFLINE|R NORTHLIGHT|B SOLANA ARENA|B SOLANA STADIUM|O SOLANA INTERNATIONAL|O PORT OF SOLANA"""
words = [w.strip().split(' ', 1) for line in T.splitlines() for w in line.split('|')]
assert len(words) == 64, len(words)
root, atlas = sys.argv[1], np.zeros((16 * CH, 4 * CW), np.uint8)
for i, (k, text) in enumerate(words):
    name, weight = F[k]; path = f'{root}/{name}/files/{name}-latin-{weight}-normal.woff2'; size = 30 * UP
    while True:                                                                            # largest size that fits the cell with room for the field
        font = ImageFont.truetype(path, size); x0, y0, x1, y1 = font.getbbox(text, anchor='ls')
        if x1 - x0 <= (CW - 12) * UP and y1 - y0 <= (CH - 7) * UP: break
        size -= UP // 2
    im = Image.new('L', (CW * UP, CH * UP)); ImageDraw.Draw(im).text(((CW * UP - (x1 - x0)) / 2 - x0, (CH * UP - (y1 - y0)) / 2 - y0), text, font=font, fill=255, anchor='ls'); m = np.asarray(im) > 127
    s = ((edt(m) - edt(~m)) / UP).reshape(CH, UP, CW, UP).mean((1, 3))
    atlas[(i // 4) * CH:(i // 4 + 1) * CH, (i % 4) * CW:(i % 4 + 1) * CW] = np.clip(np.round(127.5 + s / RANGE * 127.5), 0, 255)
print('bytes', rdt.save(sys.argv[2], atlas))
if len(sys.argv) > 3: Image.fromarray(np.where(atlas > 127, 255, atlas // 3).astype(np.uint8)).save(sys.argv[3])
