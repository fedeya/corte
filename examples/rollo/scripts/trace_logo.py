# Traces a logo drawing lean enough to ship on every page: the white ground keyed out from the
# border, every pixel snapped to ink or paper (or a third, grey, tone with --grey), at a modest size.
#
#   python scripts/trace_logo.py <drawing.png> <out.svg> [--grey] [--size 640] [--sticker 14]
#
# With --sticker, the drawing gets a paper border that many pixels wide all round, as a die-cut
# sticker: on a dark ground its black reads against the paper, on a light one the border vanishes.
# With --tile, the ground is kept, as a tile with rounded corners: for a drawing on black.
import os
import sys
import tempfile

import numpy as np
import vtracer
from PIL import Image, ImageDraw, ImageFilter

src, out = sys.argv[1], sys.argv[2]
grey = "--grey" in sys.argv
size = int(sys.argv[sys.argv.index("--size") + 1]) if "--size" in sys.argv else 640
sticker = int(sys.argv[sys.argv.index("--sticker") + 1]) if "--sticker" in sys.argv else 0
tile = "--tile" in sys.argv
tones = [(0x14, 0x13, 0x11), (0xF1, 0xEE, 0xE6)] + ([(0xA9, 0xA4, 0x98)] if grey else [])
tones = np.array(tones, dtype=np.float32)
image = Image.open(src).convert("RGB")
image = image.resize((size, round(image.height * size / image.width)), Image.LANCZOS)
marked = image.copy()
for seed in [(0, 0), (marked.width - 1, 0), (0, marked.height - 1), (marked.width - 1, marked.height - 1)]:
    ImageDraw.floodfill(marked, seed, (255, 0, 255), thresh=60)
m = np.array(marked)
ground = (m[..., 0] == 255) & (m[..., 1] == 0) & (m[..., 2] == 255)
if tile:
    # The whole square, its corners rounded off.
    h_, w_ = ground.shape
    r = round(min(h_, w_) * 0.2)
    yy, xx = np.mgrid[0:h_, 0:w_]
    cx = np.clip(xx, r, w_ - 1 - r)
    cy = np.clip(yy, r, h_ - 1 - r)
    ground = (xx - cx) ** 2 + (yy - cy) ** 2 > r * r
px = np.array(image, dtype=np.float32)
nearest = np.argmin(((px[..., None, :] - tones[None, None]) ** 2).sum(-1), axis=-1)
rgb = tones[nearest].astype(np.uint8)
if sticker > 0:
    # The border: the drawing's shape grown by `sticker` pixels, in paper, under the drawing.
    pad = sticker + 4
    rgb = np.pad(rgb, ((pad, pad), (pad, pad), (0, 0)))
    ground = np.pad(ground, pad, constant_values=True)
    shape = Image.fromarray(np.where(ground, 0, 255).astype(np.uint8))
    grown = np.array(shape.filter(ImageFilter.MaxFilter(sticker * 2 + 1))) > 127
    border = grown & ground
    rgb[border] = tones[1].astype(np.uint8)
    ground = ~grown
rgba = np.dstack([rgb, np.where(ground, 0, 255).astype(np.uint8)])
ys, xs = np.nonzero(~ground)
piece = Image.fromarray(rgba[max(ys.min() - 4, 0) : ys.max() + 4, max(xs.min() - 4, 0) : xs.max() + 4])
with tempfile.TemporaryDirectory() as scratch:
    png = os.path.join(scratch, "logo.png")
    piece.save(png)
    config = vtracer.Config()
    config.filter_speckle = 10
    config.layer_difference = 40
    config.corner_threshold = 60
    config.length_threshold = 6
    config.splice_threshold = 45
    config.path_precision = 1
    vtracer.convert_file(png, out, config)
print(os.path.basename(out), piece.size, f"{os.path.getsize(out) / 1024:.0f} KB")
