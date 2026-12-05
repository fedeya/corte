# Trace a model sheet into SVGs: cut a grid of drawings into cells, key out the flat grey ground
# from the border, snap every pixel to the film's three tones, and trace each drawing with vtracer.
#
#   python scripts/trace.py <sheet.png> <out dir> <columns> <rows> <name,name,...>
#
# Needs `pip install vtracer pillow numpy`. The sheet must have each drawing alone on a flat ground.
import os
import sys
import tempfile

import numpy as np
import vtracer
from PIL import Image, ImageDraw

src, out, cols, rows = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
names = sys.argv[5].split(",")
tones = np.array([(0x14, 0x13, 0x11), (0xC9, 0xC4, 0xB8), (0xF1, 0xEE, 0xE6)], dtype=np.float32)
os.makedirs(out, exist_ok=True)
sheet = Image.open(src).convert("RGB")
cw, ch = sheet.width // cols, sheet.height // rows
for index, name in enumerate(names):
    col, row = index % cols, index // cols
    cell = sheet.crop((col * cw, row * ch, (col + 1) * cw, (row + 1) * ch))
    cell = cell.resize((cell.width * 3, cell.height * 3), Image.LANCZOS)
    # The ground: every grey pixel the border reaches.
    marked = cell.copy()
    for seed in [(0, 0), (marked.width - 1, 0), (0, marked.height - 1), (marked.width - 1, marked.height - 1)]:
        ImageDraw.floodfill(marked, seed, (255, 0, 255), thresh=40)
    m = np.array(marked)
    ground = (m[..., 0] == 255) & (m[..., 1] == 0) & (m[..., 2] == 255)
    px = np.array(cell, dtype=np.float32)
    nearest = np.argmin(((px[..., None, :] - tones[None, None]) ** 2).sum(-1), axis=-1)
    rgba = np.dstack([tones[nearest].astype(np.uint8), np.where(ground, 0, 255).astype(np.uint8)])
    ys, xs = np.nonzero(~ground)
    pad = 6
    x0, x1 = max(xs.min() - pad, 0), min(xs.max() + pad, cell.width)
    y0, y1 = max(ys.min() - pad, 0), min(ys.max() + pad, cell.height)
    piece = Image.fromarray(rgba[y0:y1, x0:x1])
    with tempfile.TemporaryDirectory() as scratch:
        png = os.path.join(scratch, f"{name}.png")
        piece.save(png)
        config = vtracer.Config()
        config.filter_speckle = 8
        config.layer_difference = 24
        config.corner_threshold = 70
        vtracer.convert_file(png, os.path.join(out, f"{name}.svg"), config)
    print(name, piece.size)
