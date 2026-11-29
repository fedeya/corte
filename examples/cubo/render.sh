#!/bin/bash
# Renders Cubo scene by scene, several at once, since each 3D scene draws on one core: then joins
# the parts without encoding them again, and lays the whole soundtrack under them in one piece.
#   examples/cubo/render.sh [output] [scenes at once]
set -euo pipefail
cd "$(dirname "$0")/../.."
output=${1:-out/cubo.mp4}
jobs=${2:-8}
parts=out/cubo-parts
mkdir -p "$parts"
scenes=$(bun -e 'import { parts } from "./examples/cubo/timeline.ts"; console.log(parts.map(({ name }, index) => `${String(index).padStart(2, "0")}-${name}`).join("\n"))')
echo "$scenes" | xargs -P "$jobs" -I {} bash -c '
  name=${1#*-}
  if [ ! -s "$2/$1.mp4" ]; then
    bun packages/cli/src/cli.ts render examples/cubo/Cubo.ts --scene "$name" --output "$2/$1.mp4" --backend skia-cpu --concurrency 2 > "$2/$1.log" 2>&1 && echo "done $1"
  fi
' _ {} "$parts"
bun examples/cubo/soundtrack.ts "$parts/soundtrack.wav"
echo "$scenes" | sed "s|.*|file '$PWD/$parts/&.mp4'|" > "$parts/list.txt"
ffmpeg -v error -y -f concat -safe 0 -i "$parts/list.txt" -i "$parts/soundtrack.wav" -map 0:v -map 1:a -c:v copy -c:a aac -b:a 256k -movflags +faststart "$output"
echo "Wrote $output"
