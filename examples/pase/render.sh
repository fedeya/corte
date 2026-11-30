#!/bin/bash
# Renders Pase scene by scene, several at once, to keep every core busy: then joins
# the parts without encoding them again, and lays the whole soundtrack under them in one piece.
#   examples/pase/render.sh [output] [scenes at once]
set -euo pipefail
cd "$(dirname "$0")/../.."
output=${1:-out/pase.mp4}
jobs=${2:-8}
parts=out/pase-parts
mkdir -p "$parts"
scenes=$(bun -e 'import { parts } from "./examples/pase/timeline.ts"; console.log(parts.map(({ name }, index) => `${String(index).padStart(2, "0")}-${name}`).join("\n"))')
echo "$scenes" | xargs -P "$jobs" -I {} bash -c '
  name=${1#*-}
  if [ ! -s "$2/$1.mp4" ]; then
    bun packages/cli/src/cli.ts render examples/pase/Pase.ts --scene "$name" --output "$2/$1.mp4" --backend skia-cpu --concurrency 2 > "$2/$1.log" 2>&1 && echo "done $1"
  fi
' _ {} "$parts"
bun examples/pase/soundtrack.ts "$parts/soundtrack.wav"
echo "$scenes" | sed "s|.*|file '$PWD/$parts/&.mp4'|" > "$parts/list.txt"
ffmpeg -v error -y -f concat -safe 0 -i "$parts/list.txt" -i "$parts/soundtrack.wav" -map 0:v -map 1:a -c:v copy -c:a aac -b:a 256k -movflags +faststart "$output"
echo "Wrote $output"
