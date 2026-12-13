#!/bin/bash
# Renders the hero's two loops, the stage before the show and Clac once you know, in both formats,
# for the page: wide at full size, tall at a phone's, each with its first frame as the poster.
#   bash examples/rollo/scripts/hero.sh <the docs app>
set -euo pipefail
# The docs app as a full path, before the script moves from where it was called.
docs=$(cd "$1" && pwd)
cd "$(dirname "$0")/../../.."
out=examples/rollo/out/hero
mkdir -p "$out" "$docs/public/rollo/hero"
for loop in "Hero:stage" "HeroKnown:known"; do
  file=${loop%%:*}
  name=${loop#*:}
  bun run corte render "examples/rollo/reel/$file.ts" --silent --output "$out/$name.mp4" --json 2>&1 | tail -1 | cut -c1-60
  bun run corte render "examples/rollo/reel/$file.ts" --input examples/rollo/reel/tall.json --silent --output "$out/$name-tall.mp4" --json 2>&1 | tail -1 | cut -c1-60
  for kind in ":1440:1050" "-tall:720:1280"; do
    suffix=${kind%%:*}
    size=${kind#*:}
    ffmpeg -hide_banner -loglevel error -y -i "$out/$name$suffix.mp4" -vf "scale=$size:flags=lanczos" \
      -c:v libx264 -crf 23 -pix_fmt yuv420p -movflags +faststart -an "$docs/public/rollo/hero/$name$suffix.mp4"
  done
  for kind in "" "-tall"; do
    ffmpeg -hide_banner -loglevel error -y -i "$docs/public/rollo/hero/$name$kind.mp4" -frames:v 1 -q:v 3 "$docs/public/rollo/hero/$name$kind.jpg"
  done
done
