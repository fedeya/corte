#!/bin/bash
# Renders the reel's six films, then makes from them what the page scrubs through (scrub.sh).
# FORMAT=tall renders the films staged for a phone held upright (reel/tall) instead, silent: the
# page plays the same sounds under either picture.
#   bash examples/rollo/scripts/reel.sh <the docs app> [part ...]
#   FORMAT=tall bash examples/rollo/scripts/reel.sh <the docs app> [part ...]
set -euo pipefail
# The docs app as a full path, before the script moves from where it was called.
docs=$(cd "$1" && pwd)
cd "$(dirname "$0")/../../.."
shift
format=${FORMAT:-wide}
case "$format" in
  wide) entries=examples/rollo/reel out=examples/rollo/out/reel silent=() ;;
  tall) entries=examples/rollo/reel/tall out=examples/rollo/out/tall silent=(--silent) ;;
  *) echo "FORMAT is wide or tall, not $format" >&2; exit 1 ;;
esac
mkdir -p "$out"
parts=("0-leader:Leader" "1-corten:Corten" "2-director:Director" "3-sees:Sees" "4-cast:Cast" "5-cut:Cut")
for part in "${parts[@]}"; do
  name=${part%%:*}
  file=${part#*:}
  if [ $# -gt 0 ] && [[ ! " $* " =~ " ${name%%-*} " ]]; then continue; fi
  bun run corte render "$entries/$file.ts" --output "$out/$name.mp4" "${silent[@]}" --json 2>&1 | tail -1 | cut -c1-60
done
FORMAT=$format bash examples/rollo/scripts/scrub.sh "$docs"
