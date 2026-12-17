#!/usr/bin/env bash
# Run from the workspace root. Keep the results, including the CLI's full JSON.
set -euo pipefail
mkdir -p out
dir=$(mktemp -d out/observations.XXXXXX)
echo "$dir"
film=benchmarks/observations/Probe.ts
probe() {
  local command=$1 sample=$2
  shift 2
  bun packages/cli/src/cli.ts "$command" "$film" --input "{\"sample\":\"$sample\"}" --json "$@"
}

# Same two intervals, once from one nest and once from two equal definitions.
for sample in same distinct; do
  probe check "$sample" > "$dir/$sample.check.json"
  probe timeline "$sample" > "$dir/$sample.timeline.json"
  probe render "$sample" --output "$dir/$sample.mp4" > "$dir/$sample.render.json"
  ffmpeg -v error -i "$dir/$sample.mp4" -map 0:v:0 -f rawvideo "$dir/$sample.video" \
    -map 0:a:0 -f f32le "$dir/$sample.audio"
done
cmp "$dir/same.video" "$dir/distinct.video"
cmp "$dir/same.audio" "$dir/distinct.audio"

# Read colour differences from the encoded planes, before the gray conversion.
for sample in colour contrast; do
  probe render "$sample" --output "$dir/$sample.mp4" > "$dir/$sample.render.json"
  probe rhythm "$sample" "$dir/$sample.mp4" > "$dir/$sample.rhythm.json"
  ffmpeg -v error -i "$dir/$sample.mp4" -vf signalstats,metadata=print:file=- -f null - > "$dir/$sample.stats"
done

probe timeline tail > "$dir/tail.timeline.json"
probe check gated-nest > "$dir/gated-nest.check.json"
probe render gate-master --output "$dir/gate-master.mp4" > "$dir/gate-master.movie.json"
bun packages/cli/src/cli.ts listen "$dir/gate-master.mp4" --json > "$dir/encoded.listen.json"
for sample in gated-nest gate-master gate-dialogue tail adjacent overlap; do
  probe render "$sample" --output "$dir/$sample.wav" > "$dir/$sample.render.json"
  probe listen "$sample" > "$dir/$sample.listen.json"
done
cmp "$dir/gate-master.wav" "$dir/gate-dialogue.wav"
# A gap in the input schedule can still contain an echo in the mix.
ffmpeg -hide_banner -f wav -i "$dir/tail.wav" -af atrim=start_sample=9600:end_sample=48000,astats \
  -f null - 2> "$dir/gap.stats"

film=benchmarks/observations/Twenty.ts
for sample in adjacent overlap; do
  probe render "$sample" --output "$dir/$sample-20.wav" > "$dir/$sample-20.render.json"
  probe listen "$sample" > "$dir/$sample-20.listen.json"
  cmp "$dir/$sample.wav" "$dir/$sample-20.wav"
done
probe listen adjacent --range 0:3 > "$dir/short.listen.json"
