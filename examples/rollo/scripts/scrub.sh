#!/bin/bash
# Makes the reel the home page scrubs through, from the six films reel.sh rendered: the films as
# stills, twelve a second, their sounds as one track, and the times each sound starts at. With
# FORMAT=tall, only the tall films' stills, at a phone's size, into frames-tall: the sounds and
# their times are the wide reel's, the same.
#   bash examples/rollo/scripts/scrub.sh <the docs app>
set -euo pipefail
# The docs app as a full path, before the script moves from where it was called.
docs=$(cd "$1" && pwd)
cd "$(dirname "$0")/.."
format=${FORMAT:-wide}
case "$format" in
  wide) films=out/reel frames="$docs/public/rollo/frames" size=1440:1050 ;;
  tall) films=out/tall frames="$docs/public/rollo/frames-tall" size=720:1280 ;;
  *) echo "FORMAT is wide or tall, not $format" >&2; exit 1 ;;
esac
list=$films/list.txt
: > "$list"
for name in 0-leader 1-corten 2-director 3-sees 4-cast 5-cut; do echo "file '$PWD/$films/$name.mp4'" >> "$list"; done
ffmpeg -hide_banner -loglevel error -y -f concat -safe 0 -i "$list" -c copy "$films/joined.mp4"
if [ "$format" = wide ]; then
  ffmpeg -hide_banner -loglevel error -y -i "$films/joined.mp4" -vn -af aresample=async=1 -c:a libmp3lame -b:a 128k "$docs/public/rollo/reel/reel.mp3"
fi
# The same reel as stills, twelve a second as it is drawn on twos, for the page that draws them itself.
# AVIF: sharper than the video, and lighter than JPEG at a third of the size. Pillow encodes it:
# PYTHON names a Python that has it.
rm -rf "$frames" "$films/stills"
mkdir -p "$frames" "$films/stills"
ffmpeg -hide_banner -loglevel error -i "$films/joined.mp4" -vf "fps=12,scale=$size:flags=lanczos" -start_number 0 "$films/stills/%04d.png"
"${PYTHON:-python3}" scripts/stills.py "$films/stills" "$frames" 45
if [ "$format" = wide ]; then
  (cd ../.. && bun examples/rollo/scripts/cues.ts) > "$docs/src/rollo/reel.ts"
  echo "reel.mp3 $(du -h "$docs/public/rollo/reel/reel.mp3" | cut -f1)"
fi
