#!/bin/bash
# Renders the film scene by scene, several at once, joins the scenes without encoding them again,
# and lays one soundtrack under them. A scene is a shot's own frames, a transition's included, so
# the joined scenes are the film. For a film rendered once, `bunx corte render Film.ts --processes 4`
# does the same; this script also keeps each scene, and renders again only the ones that changed.
#   ./render.sh [output] [scenes at once] [scene ...]
# A part is rendered again only when a .ts file or an asset is newer than it, or when named.
set -euo pipefail
cd "$(dirname "$0")"
output=${1:-out/film.mp4}
jobs=${2:-4}
shift $(( $# > 2 ? 2 : $# ))
parts=out/parts
mkdir -p "$parts"
# Lay the film out and say every line once, so the scenes don't all synthesize the same takes at once.
bunx corte timeline Film.ts --json > "$parts/timeline.json"
scenes=$(bun -e '
const { scenes } = await Bun.file("'"$parts"'/timeline.json").json()
console.log(scenes.map(({ name }, index) => `${String(index).padStart(2, "0")}-${name}`).join("\n"))
')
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
    bunx corte render Film.ts --scene "${1#*-}" --silent --output "$2/$1.mp4" --concurrency 2 > "$2/$1.log" 2>&1 && echo "rendered $1" || { echo "failed $1: see $2/$1.log" >&2; exit 1; }
  ' _ {} "$parts"
fi
bun soundtrack.ts "$parts/soundtrack.wav"
echo "$scenes" | sed "s|.*|file '$PWD/$parts/&.mp4'|" > "$parts/list.txt"
ffmpeg -v error -y -f concat -safe 0 -i "$parts/list.txt" -i "$parts/soundtrack.wav" \
  -map 0:v -map 1:a -c:v copy -c:a aac -b:a 192k -movflags +faststart "$output"
echo "Wrote $output"
