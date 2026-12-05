#!/bin/bash
# Generates every pose in poses.tsv as two takes and keeps each take sheet as out/keys/<name>-takes.png.
#   bash scripts/poses.sh [name ...]   (run from examples/rollo; no names: all of them)
cd "$(dirname "$0")/.."
full="Draw exactly the same character as in Image 1, the same design, proportions and details, in one new pose: alone, full body, centered, large in the frame, on a plain flat medium grey background (#808080). Same brush-inked 1928-1930 black-and-white rubber hose cartoon style as Image 1: solid black ink lines of varying thickness, black, white and one soft grey, rubber hose limbs without elbows or knees, white four-finger gloves. Anatomically clear: every hand shows the side it would show in that pose, legs go into the shoes' openings. No ground shadow, no motion lines, no text, no color."
close="Draw exactly the same character as in Image 1, the same design, proportions and details: alone, centered, large in the frame, on a plain flat medium grey background (#808080). Same brush-inked 1928-1930 black-and-white rubber hose cartoon style as Image 1: solid black ink lines of varying thickness, black, white and one soft grey, white four-finger gloves. No ground shadow, no motion lines, no text, no color."
object="Alone, centered, large in the frame, on a plain flat medium grey background (#808080). Brush-inked 1928-1930 black-and-white cartoon style: solid black ink lines of varying thickness, black, white and one soft grey. No ground shadow, no motion lines, no text, no color."
prompt() { local framing=$1 pose=$2; case $framing in full) echo "$pose $full";; close) echo "$pose $close";; object) echo "$pose $object";; esac; }
while IFS=$'\t' read -r name ref framing pose; do
  if [ $# -gt 0 ] && [[ ! " $* " =~ " $name " ]]; then continue; fi
  if [ "${MODE:-takes}" = takes ]; then
    timeout 900 bun ../../packages/cli/src/cli.ts generate image "$(prompt $framing "$pose")" --ref "$ref" --size 1024x1024 --takes 2 --json 2>&1 | grep '"ok"' | python3 -c "import json,sys,shutil; d=json.loads(sys.stdin.read()); shutil.copy(d['sheet'], 'out/keys/$name-takes.png'); print('$name ok')"
  else
    take=$MODE
    timeout 600 bun ../../packages/cli/src/cli.ts generate image "$(prompt $framing "$pose")" --ref "$ref" --size 1024x1024 --take $take --output out/keys/src/$name.png --json 2>&1 | grep -o '"generated":[a-z]*' | sed "s/^/$name /"
    "${PYTHON:-python3}" scripts/trace.py out/keys/src/$name.png out/keys/traced 1 1 $name
  fi
done < scripts/poses.tsv
