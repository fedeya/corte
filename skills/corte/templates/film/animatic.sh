#!/bin/bash
# The animatic, or pose reel: each shot's key poses, each held until the next, over the whole
# soundtrack. It shows the film's timing, voices and music, and the staging inside each shot,
# before anything moves, and takes seconds however heavy the film: only the poses are drawn.
#   ./animatic.sh [output]
# The shots and their lengths come from the film laid out (`corte timeline --json`). A shot's poses
# are the frames timeline.ts lists for it in `shots`, as `poses`; a shot without them shows its
# middle frame.
set -euo pipefail
cd "$(dirname "$0")"
output=${1:-out/animatic.mp4}
boards=out/boards
mkdir -p "$boards"
rm -f "$boards"/*.png
bunx corte timeline Film.ts --json > "$boards/timeline.json"
plan=$(bun -e '
// A film whose timeline.ts lists no shots, as one led by its voice may not, takes each middle frame.
const shots = await import("./timeline.ts").then((module) => module.shots ?? [], () => [])
const { video, scenes } = await Bun.file("'"$boards"'/timeline.json").json()
// Each pose held from its frame to the next pose, or to the shot end, in seconds rounded where they
// fall in the film, so the rounding never adds up over the shots, at 30000 / 1001 as at 30.
const at = (frame) => Number((frame / video.fps).toFixed(4))
const rows = scenes.flatMap((scene, index) => {
  const shot = shots.find(({ name }) => name === scene.name)
  const listed = shot !== undefined && "poses" in shot ? [...shot.poses] : []
  const poses = [...new Set(listed.filter((frame) => frame >= 0 && frame < scene.durationInFrames))].sort((a, b) => a - b)
  if (listed.length > poses.length) console.error(`${scene.name}: poses past its ${scene.durationInFrames} frames, or repeated, left out`)
  if (poses.length === 0) poses.push(Math.floor(scene.durationInFrames / 2))
  // The first pose holds from the shot start, so the reel keeps the film length.
  return poses.map((pose, n) => {
    const from = scene.startFrame + (n === 0 ? 0 : pose)
    const to = scene.startFrame + (poses[n + 1] ?? scene.durationInFrames)
    const seconds = at(to) - at(from)
    return `${String(index).padStart(2, "0")}-${String(n).padStart(2, "0")}-${scene.name} ${scene.name} ${pose} ${seconds.toFixed(4)}`
  })
})
console.log(rows.join("\n"))
')
echo "$plan" | while read -r part name at seconds; do
  bunx corte frame Film.ts --scene "$name" --at "$at" --output "$boards/$part.png" < /dev/null > /dev/null
  echo "pose $part (frame $at)"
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
