#!/bin/bash
# Renders the reel's six films, then makes from them what the page scrubs through (scrub.sh).
#   bash examples/rollo/scripts/reel.sh <the docs app> [part ...]
set -euo pipefail
cd "$(dirname "$0")/../../.."
docs=$1
shift
mkdir -p examples/rollo/out/reel
parts=("0-leader:Leader" "1-corten:Corten" "2-director:Director" "3-sees:Sees" "4-cast:Cast" "5-cut:Cut")
for part in "${parts[@]}"; do
  name=${part%%:*}
  file=${part#*:}
  if [ $# -gt 0 ] && [[ ! " $* " =~ " ${name%%-*} " ]]; then continue; fi
  bun run corte render "examples/rollo/reel/$file.ts" --output "examples/rollo/out/reel/$name.mp4" --json 2>&1 | tail -1 | cut -c1-60
done
bash examples/rollo/scripts/scrub.sh "$docs"
