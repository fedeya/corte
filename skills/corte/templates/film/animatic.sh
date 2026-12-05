#!/bin/bash
# The animatic: one still per shot, held for the shot's length, over the whole soundtrack. It shows
# the film's timing, voices and music before anything moves, and takes seconds, however heavy the
# film: one frame per shot is drawn, not every frame.
#   ./animatic.sh [output]
# The shots and their lengths come from the film laid out (`corte timeline --json`). Each shot's
# still is its middle frame, unless timeline.ts lists the shot in `shots` with a `board` frame.
set -euo pipefail
cd "$(dirname "$0")"
output=${1:-out/animatic.mp4}
boards=out/boards
mkdir -p "$boards"
bunx corte timeline Film.ts --json > "$boards/timeline.json"
plan=$(bun -e '
// A film whose timeline.ts lists no shots, as one led by its voice may not, takes each middle frame.
const shots = await import("./timeline.ts").then((module) => module.shots ?? [], () => [])
const { video, scenes } = await Bun.file("'"$boards"'/timeline.json").json()
// Each still held from its shot's start to its end, in seconds rounded where they fall in the film,
// so the rounding never adds up over the shots, at 30000 / 1001 as at 30.
const at = (frame) => Number((frame / video.fps).toFixed(4))
const rows = scenes.map((scene, index) => {
  const shot = shots.find(({ name }) => name === scene.name)
  const board = shot !== undefined && "board" in shot ? shot.board : Math.floor(scene.durationInFrames / 2)
  const seconds = at(scene.startFrame + scene.durationInFrames) - at(scene.startFrame)
  return `${String(index).padStart(2, "0")}-${scene.name} ${scene.name} ${board} ${seconds.toFixed(4)}`
})
console.log(rows.join("\n"))
')
echo "$plan" | while read -r part name at seconds; do
  bunx corte frame Film.ts --scene "$name" --at "$at" --output "$boards/$part.png" < /dev/null > /dev/null
  echo "board $part (frame $at)"
done
# The film's own rate, as FFmpeg writes it: 30, or 30000/1001 for NTSC's 29.97.
rate=$(bun -e 'const { video } = await Bun.file("'"$boards"'/timeline.json").json(); console.log(video.rate ?? video.fps)')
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
  -vf "fps=$rate,format=yuv420p" -c:v libx264 -preset veryfast -crf 23 -c:a aac -b:a 192k -shortest -movflags +faststart "$output"
echo "Wrote $output"
