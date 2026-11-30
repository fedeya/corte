#!/bin/bash
# Renders the film scene by scene, several at once, joins the scenes without encoding them again,
# and lays one soundtrack under them. Only for films whose shots meet on hard cuts: a transition's
# frames belong to both shots it joins, so joined parts would play them twice. With transitions,
# it stops and says to run `bunx corte render Film.ts` instead.
#   ./render.sh [output] [scenes at once] [scene ...]
# A part is rendered again only when a .ts file or an asset is newer than it, or when named.
set -euo pipefail
cd "$(dirname "$0")"
output=${1:-out/film.mp4}
jobs=${2:-4}
shift $(( $# > 2 ? 2 : $# ))
parts=out/parts
mkdir -p "$parts"
if bun -e 'import { shots } from "./timeline.ts"; process.exit(shots.some((shot) => "transition" in shot) ? 1 : 0)'; then :; else
  echo "This film has transitions: render it whole with bunx corte render Film.ts --output $output" >&2
  exit 1
fi
# Say every line once, so the scenes don't all synthesize the same takes at the same time.
bunx corte timeline Film.ts > "$parts/timeline.txt"
scenes=$(bun -e 'import { shots } from "./timeline.ts"; console.log(shots.map(({ name }, index) => `${String(index).padStart(2, "0")}-${name}`).join("\n"))')
stale() {
  local part=$1
  [ ! -s "$parts/$part.mp4" ] && return 0
  [ -n "$(find . -path ./out -prune -o -newer "$parts/$part.mp4" \( -name '*.ts' -o -path './assets/*' \) -print -quit)" ] && return 0
  return 1
}
named=" $* "
todo=$(echo "$scenes" | while read -r part; do
  if [ $# -gt 0 ]; then [[ "$named" == *" ${part#*-} "* ]] && echo "$part"; elif stale "$part"; then echo "$part"; fi
done)
if [ -n "$todo" ]; then
  echo "$todo" | xargs -P "$jobs" -I {} bash -c '
    bunx corte render Film.ts --scene "${1#*-}" --output "$2/$1.mp4" --concurrency 2 > "$2/$1.log" 2>&1 && echo "rendered $1" || { echo "failed $1: see $2/$1.log" >&2; exit 1; }
  ' _ {} "$parts"
fi
bun soundtrack.ts "$parts/soundtrack.wav"
echo "$scenes" | sed "s|.*|file '$PWD/$parts/&.mp4'|" > "$parts/list.txt"
ffmpeg -v error -y -f concat -safe 0 -i "$parts/list.txt" -i "$parts/soundtrack.wav" \
  -map 0:v -map 1:a -c:v copy -c:a aac -b:a 192k -movflags +faststart "$output"
echo "Wrote $output"
