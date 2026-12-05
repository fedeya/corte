"""The reel as AVIF stills for the page that draws them itself: the PNGs ffmpeg cut, each encoded at
full size. Needs Pillow with AVIF (Pillow 11.2 or later).
    python scripts/stills.py <png dir> <out dir> [quality]"""
import os
import sys
from concurrent.futures import ProcessPoolExecutor

from PIL import Image

source, out = sys.argv[1], sys.argv[2]
quality = int(sys.argv[3]) if len(sys.argv) > 3 else 45


def encode(name: str) -> int:
    path = os.path.join(out, name.replace(".png", ".avif"))
    Image.open(os.path.join(source, name)).convert("RGB").save(path, "AVIF", quality=quality, speed=6)
    return os.path.getsize(path)


if __name__ == "__main__":
    os.makedirs(out, exist_ok=True)
    names = sorted(name for name in os.listdir(source) if name.endswith(".png"))
    with ProcessPoolExecutor() as pool:
        total = sum(pool.map(encode, names, chunksize=8))
    print(f"{len(names)} stills, {total / 1e6:.1f} MB")
