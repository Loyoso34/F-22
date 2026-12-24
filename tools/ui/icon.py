"""
Path-traces the application icon: the F-22 of this project from above in a climbing turn against an evening sky.
Input: pose.json (tools/ui/pose.ts), scene.json and noise.raw (tools/ui/plate.mjs). usage: python tools/ui/icon.py <dir> <outDir> [size] [samples]
"""
import sys, os, json, math
import numpy as np
import bpy
from mathutils import Matrix, Vector
from PIL import Image
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from tracer import B, S, aircraft, render, soft

IN, OUT = sys.argv[1:3]; N = int(sys.argv[3]) if len(sys.argv) > 3 else 1024; SPP = int(sys.argv[4]) if len(sys.argv) > 4 else 64
scene = json.load(open(f'{IN}/scene.json')); rows = np.array(json.load(open(f'{IN}/pose.json')), float).reshape(-1, 3, 4)
# nose to the upper right, rolled towards the viewer; the camera looks straight down
rot = lambda ax, d: np.array(Matrix.Rotation(math.radians(d), 4, ax)); root = rot('Y', -42) @ rot('X', 13) @ rot('Z', -24)
aircraft(IN, scene, rows, root, [0, 0, 0], 1e-3)
soft('sun', [-40, 10, 30], [0, 0, 0], 7, 7, 6.5, (1.0, 0.66, 0.36)); soft('sky', [30, 34, -30], [0, 0, 0], 40, 40, 0.85, (0.55, 0.74, 1.0)); soft('rim', [-10, -16, 38], [0, 0, 0], 26, 5, 5.0, (1.0, 0.74, 0.46))
W = bpy.data.worlds.new('w'); W.use_nodes = True; W.node_tree.nodes['Background'].inputs[0].default_value = (0.035, 0.07, 0.14, 1); S.world = W
c = bpy.data.cameras.new('cam'); o = bpy.data.objects.new('cam', c); S.collection.objects.link(o); S.camera = o; o.location = B([-0.6, 62, -0.1]); o.rotation_euler = (0, 0, 0); c.angle = math.radians(17.7)
a = render(N, N, SPP, transparent=True); rgb, al = a[..., :3], a[..., 3:4]
y, x = (np.mgrid[0:N, 0:N] + 0.5) / N; mix = lambda p, q, t: p * (1 - t) + q * t; t = np.clip((x + (1 - y)) / 2, 0, 1)[..., None]
bg = mix(np.array([0.52, 0.20, 0.070]), np.array([0.034, 0.090, 0.185]), np.clip(t * 2.1, 0, 1) ** 0.6); bg = mix(bg, np.array([0.006, 0.016, 0.042]), np.clip(t * 1.7 - 0.62, 0, 1)); g = np.exp(-(((x - 0.06) ** 2 + (y - 0.96) ** 2) / 0.085))[..., None]; bg = bg + g * np.array([0.80, 0.42, 0.13])
v = rgb + bg * (1 - al); IA = np.array([[0.59719, 0.35458, 0.04823], [0.076, 0.90834, 0.01566], [0.0284, 0.13383, 0.83777]]); OA = np.array([[1.60475, -0.53108, -0.07367], [-0.10208, 1.10813, -0.00605], [-0.00327, -0.07276, 1.07602]])
v = v * 1.9 @ IA.T; v = np.clip(((v * (v + 0.0245786) - 0.000090537) / (v * (v * 0.983729 + 0.432951) + 0.238081)) @ OA.T, 0, 1); s = np.where(v <= 0.0031308, v * 12.92, np.maximum(v, 1e-6) ** (1 / 2.4) * 1.055 - 0.055)
im = Image.fromarray((s * 255 + 0.5).astype(np.uint8)); im.save(f'{OUT}/icon-full.png')
for k in (512, 192, 180): im.resize((k, k), Image.LANCZOS).save(f'{OUT}/icon-{k}.png', optimize=True)
