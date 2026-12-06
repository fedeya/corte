#!/bin/bash
# Joins the reel's six films into one, the band looping under them from the first frame, as the
# page plays them when each is watched through: out/reel/whole.mp4.
#   bash examples/rollo/scripts/whole.sh <the docs app's public/rollo/clac-band.wav>
set -euo pipefail
cd "$(dirname "$0")/.."
band=$1
list=out/reel/list.txt
: > "$list"
for name in 0-leader 1-corten 2-director 3-sees 4-cast 5-cut; do echo "file '$PWD/out/reel/$name.mp4'" >> "$list"; done
ffmpeg -hide_banner -loglevel error -y -f concat -safe 0 -i "$list" -c copy out/reel/joined.mp4
ffmpeg -hide_banner -loglevel error -y -i out/reel/joined.mp4 -stream_loop -1 -i "$band" \
  -filter_complex "[1:a]volume=0.8[band];[0:a][band]amix=inputs=2:duration=first:normalize=0[mix]" \
  -map 0:v -map "[mix]" -c:v copy -c:a aac -b:a 160k out/reel/whole.mp4
echo "out/reel/whole.mp4: $(ffprobe -v error -show_entries format=duration -of csv=p=0 out/reel/whole.mp4) s"
