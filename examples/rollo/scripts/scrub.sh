#!/bin/bash
# Makes the reel the home page scrubs through, from the six films reel.sh rendered: the films as
# stills, twelve a second, their sounds as one track, and the times each sound starts at.
#   bash examples/rollo/scripts/scrub.sh <the docs app>
set -euo pipefail
cd "$(dirname "$0")/.."
docs=$1
list=out/reel/list.txt
: > "$list"
for name in 0-leader 1-corten 2-director 3-sees 4-cast 5-cut; do echo "file '$PWD/out/reel/$name.mp4'" >> "$list"; done
ffmpeg -hide_banner -loglevel error -y -f concat -safe 0 -i "$list" -c copy out/reel/joined.mp4
ffmpeg -hide_banner -loglevel error -y -i out/reel/joined.mp4 -vn -af aresample=async=1 -c:a libmp3lame -b:a 128k "$docs/public/rollo/reel/reel.mp3"
# The same reel as stills, twelve a second as it is drawn on twos, for the page that draws them itself.
# AVIF at full size: sharper than the video, and lighter than JPEG at a third of the size. Pillow
# encodes it: PYTHON names a Python that has it.
rm -rf "$docs/public/rollo/frames" out/reel/stills
mkdir -p "$docs/public/rollo/frames" out/reel/stills
ffmpeg -hide_banner -loglevel error -i out/reel/joined.mp4 -vf fps=12 -start_number 0 out/reel/stills/%04d.png
"${PYTHON:-python3}" scripts/stills.py out/reel/stills "$docs/public/rollo/frames" 45
(cd ../.. && bun examples/rollo/scripts/cues.ts) > "$docs/src/rollo/reel.ts"
echo "reel.mp3 $(du -h "$docs/public/rollo/reel/reel.mp3" | cut -f1)"
