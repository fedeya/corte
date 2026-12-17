#!/usr/bin/env bash
# From the repository root. Keep the raw reports and renders for inspection.
set -euo pipefail
mkdir -p out
dir=$(mktemp -d out/attribution.XXXXXX)
echo "$dir"
# Recognition is independent of these measurements. Keep local speech models out of the probe.
export CORTE_CACHE="$PWD/$dir/cache"
cli() {
  bun packages/cli/src/cli.ts "$@" --json
}

printf 'case\tfirst\tmargin\tnext\tbed margin\twarnings for first\n'
for process in dry level together duck; do
  for rate in 20 10; do
    film=benchmarks/attribution/Audio.ts
    if [[ $rate == 20 ]]; then film=benchmarks/attribution/Twenty.ts; fi
    for route in direct group nest; do
      input="{\"route\":\"$route\",\"process\":\"$process\"}"
      stem="$dir/$process-$rate-$route"
      cli render "$film" --input "$input" --output "$stem.wav" > "$stem.render.json"
      cli listen "$film" --input "$input" > "$stem.json"
      cmp "$dir/$process-20-direct.wav" "$stem.wav"
      jq -er --arg run "$process-$rate-$route" '
        if .ok and .lines[0].name == "first" and .lines[1].name == "next" then
          [$run, .lines[0].balance._tag, (.lines[0].balance.margin // "—"),
           .lines[1].balance._tag, .sounds[0].balance.margin, (.warnings | map(select(.message | contains("\"first\""))) | length)] | @tsv
        else error("expected two recordings") end' "$stem.json"
    done
  done
done

# Same source interval, now selected within a shot. Keep the insert's entire history.
printf 'selection\tfirst\tmargin\n'
for process in level together; do
  for route in direct group nest; do
    stem="$dir/$process-20-$route"
    input="{\"route\":\"$route\",\"process\":\"$process\"}"
    cli listen benchmarks/attribution/Twenty.ts --input "$input" --range 0:3 > "$stem.cut.json"
    jq -er --arg run "$process-20-$route-cut" '[$run, .lines[0].balance._tag, (.lines[0].balance.margin // "—")] | @tsv' "$stem.cut.json"
  done
done

printf 'change\tpath 1 px\tpath 2 px\tjumps\n'
film=benchmarks/attribution/Picture.ts
for change in still order position both; do
  input="{\"change\":\"$change\"}"
  cli motion "$film" --input "$input" --view Tile > "$dir/$change.json"
  cli render "$film" --input "$input" --output "$dir/$change.mp4" > "$dir/$change.render.json"
  ffmpeg -v error -i "$dir/$change.mp4" -map 0:v -pix_fmt rgb24 -f rawvideo "$dir/$change.rgb"
  jq -er --arg run "$change" '[$run, .views[0].paths[].travelled, (.views[0].events | map(select(.kind == "jump")) | length)] | @tsv' "$dir/$change.json"
done
cmp "$dir/still.rgb" "$dir/order.rgb"
cmp "$dir/position.rgb" "$dir/both.rgb"
# Sample the left tile's center at frames 4 and 5. Allow for encoding noise.
tile() {
  local offset=$(( ($2 * 160 * 90 + 40 * 160 + 30) * 3 ))
  od -An -j "$offset" -N 3 -t u1 "$1" | awk 'NF == 3 { print ($1 > $3 ? "red" : "blue") }'
}
for change in still position; do
  [[ $(tile "$dir/$change.rgb" 4) == red ]]
done
[[ $(tile "$dir/still.rgb" 5) == red ]]
[[ $(tile "$dir/position.rgb" 5) == blue ]]

bun benchmarks/attribution/Recognition.ts | tee "$dir/recognition.jsonl"

# The audit can be replayed before and after a fix. Only strict mode requires the
# properties to hold. Both modes fail if the audio or video controls above differ.
if [[ ${1:-} == --verify ]]; then
  status=0
  check() {
    local file=$1 property=$2
    if ! jq -es "$property" "$file" >/dev/null; then
      echo "Review $file" >&2
      status=1
    fi
  }
  for route in direct group nest; do
    for rate in 10 20; do
      check "$dir/dry-$rate-$route.json" '.[0].lines[0].balance.margin == 0'
      check "$dir/duck-$rate-$route.json" '.[0].lines[0].balance.margin | type == "number" and . > 10'
      check "$dir/together-$rate-$route.json" '.[0].lines | map(.balance._tag) == ["Shared","Shared"]'
    done
    check "$dir/together-20-$route.cut.json" '.[0].lines[0].balance._tag == "Shared"'
  done
  # Only one recording feeds the level insert. The bed sees the same samples from the other side.
  for file in "$dir"/level-*.json; do
    [[ $file == *.render.json ]] && continue
    check "$file" '.[0] | .lines[0].balance as $b |
      $b._tag == "Measured" and $b.margin < -5.7 and $b.margin > -5.9 and
      (($b.margin + .sounds[0].balance.margin) | fabs < 0.01) and
      any(.warnings[]; .message | contains("first"))'
  done
  for change in still order; do
    check "$dir/$change.json" '.[0].views[0] | [.paths[].travelled] == [0,0] and .events == []'
  done
  for change in position both; do
    check "$dir/$change.json" '.[0].views[0] | [.paths[].travelled] == [100,100] and
      [.events[] | select(.kind == "jump") | .frame] == [5,5]'
  done
  check "$dir/recognition.jsonl" 'length == 2 and .[0].requests[0].peak > 0 and
    all(.[].requests[]; .peak > 0)'
  exit "$status"
fi
