#!/usr/bin/env bash
# Turns a run's delivered film into the start of its revision: commits what the agent made, keeps its
# film as out/initial.mp4, puts the new takes in assets/ and the change request in REVISION.md.
#
#   benchmarks/agents/revise.sh dialogue /path/to/run
set -euo pipefail

brief=${1:?brief: dialogue, beat, footage or captions}
run=${2:?the directory of the run}
here="$(pwd)/benchmarks/agents"
[ -f "$run/out/film.mp4" ] && cp "$run/out/film.mp4" "$run/out/initial.mp4"
(cd "$run" && git add -A && git -c user.name=pilot -c user.email=pilot@localhost commit -qm "initial delivery" --allow-empty)
if [ "$brief" = captions ]; then
  python3 "$here/caption_mix.py" assets revision "$run/assets"
else
  bun "$here/fixtures.ts" "$brief" revision "$run/assets" >/dev/null
fi
cp "$here/briefs/$brief-revision.md" "$run/REVISION.md"
(cd "$run" && git add -A && git -c user.name=pilot -c user.email=pilot@localhost commit -qm "revision request")
