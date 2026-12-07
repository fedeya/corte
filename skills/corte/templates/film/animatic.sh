#!/bin/bash
# The animatic, or pose reel: each shot's key poses, each held until the next, over the whole
# soundtrack. It shows the film's timing, voices and music, and the staging inside each shot,
# before anything moves, and takes seconds however heavy the film: only the poses are drawn.
#   ./animatic.sh [output]
# The shots and where they fall come from the film laid out (`corte timeline --json`). A shot's
# poses are the moments timeline.ts lists for it in `shots`, as `poses`, in seconds from its start;
# a shot without them shows its middle.
set -euo pipefail
cd "$(dirname "$0")"
output=${1:-out/animatic.mp4}
boards=out/boards
mkdir -p "$boards"
rm -f "$boards"/*.png
bunx corte timeline Film.ts --json > "$boards/timeline.json"
plan=$(bun -e '
// A film whose timeline.ts lists no shots, as one led by its voice may not, takes each middle.
const shots = await import("./timeline.ts").then((module) => module.shots ?? [], () => [])
const { scenes } = await Bun.file("'"$boards"'/timeline.json").json()
const rows = scenes.flatMap((scene, index) => {
  const length = scene.endSeconds - scene.startSeconds
  const shot = shots.find(({ name }) => name === scene.name)
  const listed = shot !== undefined && "poses" in shot ? [...shot.poses] : []
  const poses = [...new Set(listed.filter((at) => at >= 0 && at < length))].sort((a, b) => a - b)
  if (listed.length > poses.length) console.error(`${scene.name}: poses past its ${length} seconds, or repeated, left out`)
  if (poses.length === 0) poses.push(Number((length / 2).toFixed(3)))
  // The first pose holds from the shot start, and the last to its end, so the reel keeps the film
  // length.
  return poses.map((pose, n) => {
    const held = (poses[n + 1] ?? length) - (n === 0 ? 0 : pose)
    return `${String(index).padStart(2, "0")}-${String(n).padStart(2, "0")}-${scene.name} ${scene.name} ${pose}s ${held.toFixed(4)}`
  })
})
console.log(rows.join("\n"))
')
echo "$plan" | while read -r part name at seconds; do
  bunx corte frame Film.ts --scene "$name" --at "$at" --output "$boards/$part.png" < /dev/null > /dev/null
  echo "pose $part (at $at)"
done
# The film's own rate, for FFmpeg: 30, or 29.97… for NTSC's.
rate=$(bun -e 'const { video } = await Bun.file("'"$boards"'/timeline.json").json(); console.log(video.fps)')
# The sound alone, mixed as the film's would be, without drawing a frame.
bunx corte render Film.ts --output "$boards/soundtrack.wav" > /dev/null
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
