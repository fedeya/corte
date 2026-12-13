#!/usr/bin/env bash
# Run at the root of the pinned checkout, after bun install --frozen-lockfile.
set -euo pipefail
run=${1:?new run directory outside this repository}
model=${2:?model and reasoning setting common to the pair}
root=$(pwd -P)
here="$root/benchmarks/authoring"
mkdir "$run"
run=$(cd "$run" && pwd -P)
case "$run/" in "$root/"*) rmdir "$run"; echo "Keep runs outside the checkout" >&2; exit 1;; esac
bun run build >&2
{
  git rev-parse HEAD
  echo "$model"
  bun --version
  bun --bun tsc --version
  ffmpeg -version | sed -n '1p'
} > "$run/version.txt"
cp "$here/starters/badge.svg" "$run/"
for arm in baseline guided; do
  project="$run/$arm"
  mkdir -p "$project"/{timing,layout,composition,views,assets,sound,docs,node_modules/@effect}
  cp "$here/BRIEF.md" "$project/"
  for task in timing assets sound; do
    cp "$here/starters/$task.txt" "$project/$task/Film.ts"
  done
  cp "$here/starters/badge.svg" "$project/assets/"
  cp "$root"/apps/docs/src/content/*.md "$project/docs/"
  cp -R "$root/skills/corte" "$project/skill"
  printf '%s\n' '{"private":true,"type":"module"}' > "$project/package.json"
  cp -R "$root/packages/corte/dist" "$project/node_modules/corte-video"
  ln -s "$root/packages/corte/node_modules" "$project/node_modules/corte-video/node_modules"
  ln -s "$root/node_modules/effect" "$project/node_modules/effect"
  ln -s "$root/node_modules/@effect/platform-bun" "$project/node_modules/@effect/platform-bun"
done

# Select checked examples from this version of the guides and public API.
section() {
  awk -v title="$2" '$0==title {show=1; print; next} show && /^##+ / {exit} show {print}
    END {if(!show) exit 1}' "$run/guided/docs/$1.md"
}
{
  section films "### How long a shot lasts"
  section text-and-layout "## Rows, columns and grids"
  section films "## Nests"
  section films "## Props"
  section films "## The moment"
  section drawing "## Images"
  echo "## Stopping a sound"
  sed -n '/^ \* A sound playing in the film:/,/^ \* @category models/{ /@category/d; s/^ \* //; s/^ \*$//; p; }' "$root/packages/core/src/sound.ts"
} > "$run/guided/EXAMPLES.md"
