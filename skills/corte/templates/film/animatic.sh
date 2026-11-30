#!/bin/bash
# The animatic: one still per shot, held for the shot's length, over the whole soundtrack. It shows
# the film's timing, voices and music before anything moves, and takes seconds, however heavy the
# film: one frame per shot is drawn, not every frame.
#   ./animatic.sh [output]
# Each shot's still is its middle frame, unless timeline.ts gives the shot a `board` frame.
set -euo pipefail
cd "$(dirname "$0")"
output=${1:-out/animatic.mp4}
boards=out/boards
mkdir -p "$boards"
plan=$(bun -e '
import { fps, shots, startOf, total } from "./timeline.ts"
const rows = shots.map((shot, index) => {
  const start = startOf(shot.name)
  const end = index + 1 < shots.length ? startOf(shots[index + 1]!.name) : total
  const board = "board" in shot && typeof shot.board === "number" ? shot.board : Math.floor((end - start) / 2)
  return `${String(index).padStart(2, "0")}-${shot.name} ${shot.name} ${board} ${((end - start) / fps).toFixed(4)}`
})
console.log(rows.join("\n"))
')
echo "$plan" | while read -r part name at seconds; do
  bunx corte frame Film.ts --scene "$name" --at "$at" --output "$boards/$part.png" < /dev/null > /dev/null
  echo "board $part (frame $at)"
done
bun soundtrack.ts "$boards/soundtrack.wav" > /dev/null
: > "$boards/list.txt"
last=""
while read -r part name at seconds; do
  printf "file '%s/%s/%s.png'\nduration %s\n" "$PWD" "$boards" "$part" "$seconds" >> "$boards/list.txt"
  last=$part
done <<< "$plan"
# The concat demuxer needs the last picture listed once more to hold it for its duration.
printf "file '%s/%s/%s.png'\n" "$PWD" "$boards" "$last" >> "$boards/list.txt"
ffmpeg -v error -y -f concat -safe 0 -i "$boards/list.txt" -i "$boards/soundtrack.wav" \
  -vf "fps=30,format=yuv420p" -c:v libx264 -preset veryfast -crf 23 -c:a aac -b:a 192k -shortest -movflags +faststart "$output"
echo "Wrote $output"
