"""Turn the pictures of the 13 flights into the two sizes the menu uses.

Take them at the phone's own resolution, with the shadow sizes of the application:
  npm run dev
  node tools/dev/shoot.mjs <dir> tools/ui/previews.json --page fly.html --size 2868x1320 --gl --query full=1
  python3 tools/ui/previews.py <dir> public/assets/ui/presets        (needs Pillow)
"""
import json
import os
import sys

from PIL import Image

SIZES = (("", (954, 440)), ("-wide", (1912, 880)))

src, out = sys.argv[1], sys.argv[2]
scenes = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "previews.json")))
os.makedirs(out, exist_ok=True)
total = 0
for scene in scenes:
    name = scene["name"]
    picture = Image.open(os.path.join(src, name + ".png")).convert("RGB")
    assert picture.size == (2868, 1320), f"{name}: {picture.size}"
    for suffix, size in SIZES:
        path = os.path.join(out, name + suffix + ".webp")
        picture.resize(size, Image.LANCZOS, reducing_gap=3).save(path, quality=80, method=6)
        total += os.path.getsize(path)
print(f"{2 * len(scenes)} pictures, {total // 1024} KB")
