#!/usr/bin/env bash
# Rebuild an audited delivery with the installed dependencies and no previous outputs.
# Run from the repo root in an isolated project whose delivery script you have reviewed.
set -euo pipefail
brief=${1:?brief}
version=${2:?initial, revision, retake or repair}
project=$(cd "${3:?original run}" && pwd -P)
replay=${4:?new replay directory}
here="$PWD/benchmarks/agents"

case "$version" in
  initial)
    commit=$(git -C "$project" log -1 --format=%H --grep='^initial delivery$')
    ;;
  revision | retake)
    commit=$(git -C "$project" log -1 --format=%H --grep='^revision request$')
    ;;
  repair)
    commit=$(git -C "$project" log -1 --format=%H --grep='^broken starter$')
    ;;
  *) echo "Unexpected version: $version" >&2; exit 1 ;;
esac
[ -n "$commit" ] || { echo "No saved $version sources for $project" >&2; exit 1; }
if [ "$version" = retake ] && [ "$brief" != dialogue ]; then
  echo "The asset-only retake is defined for dialogue" >&2
  exit 1
fi

mkdir "$replay"
replay=$(cd "$replay" && pwd -P)
git -C "$project" archive "$commit" | tar -xf - -C "$replay"
if [ "$version" != initial ]; then
  git -C "$project" diff --binary "$commit" > "$replay/revision.patch"
  if [ -s "$replay/revision.patch" ]; then
    (cd "$replay" && git apply --binary revision.patch)
  fi
  while IFS= read -r -d '' file; do
    mkdir -p "$replay/$(dirname "$file")"
    cp -Pp "$project/$file" "$replay/$file"
  done < <(git -C "$project" ls-files --others --exclude-standard -z)
fi

if [ -d "$project/node_modules" ]; then
  if [ "$(uname -s)" = Darwin ]; then
    cp -cR "$project/node_modules" "$replay/"
  else
    cp -R "$project/node_modules" "$replay/"
  fi
fi
if [ -d "$project/.bench/cargo" ]; then
  export CARGO_HOME="$project/.bench/cargo" CARGO_NET_OFFLINE=true
fi
if [ "$version" = retake ]; then
  bun "$here/fixtures.ts" "$brief" "$version" "$replay/assets" >/dev/null
fi
mkdir -p "$replay/out"
(
  cd "$replay"
  bash delivery.sh
) > "$replay/out/render.log" 2>&1
if [ "$brief" = captions ]; then
  python3 "$here/caption_mix.py" check "$version" "$replay/out/film.mp4" > "$replay/out/score.json"
else
  phase="$version"
  [ "$version" != repair ] || phase=initial
  bun "$here/check.ts" "$brief" "$phase" "$replay/out/film.mp4" > "$replay/out/score.json"
fi
