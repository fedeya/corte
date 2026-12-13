#!/usr/bin/env bash
# Archive all first submissions together, or just the tasks resubmitted after feedback.
set -euo pipefail
run=${1:?run directory}
arm=${2:?baseline or guided}
calls=${3:?tool calls this round}
shift 3
[[ "$arm" = baseline || "$arm" = guided ]] && [[ "$calls" =~ ^[0-9]+$ ]] || exit 1
archive="$run/submissions/$arm"
round=1
while [[ -d "$archive/$round" ]]; do ((round+=1)); done
if [[ $round = 1 ]]; then
  [[ $# = 0 ]] || { echo 'Submit all six first attempts together' >&2; exit 1; }
  set -- timing layout composition views assets sound
elif [[ $round -gt 3 || $# = 0 ]]; then
  echo 'Up to two rounds of repairs. Name the tasks submitted.' >&2; exit 1
fi
for name in "$@"; do
  case "$name" in timing|layout|composition|views|assets|sound) ;; *) exit 1;; esac
done
mkdir -p "$archive/$round"
echo "$calls" > "$archive/$round/calls"
for name in "$@"; do
  src="$run/$arm/$name/Film.ts"
  # A missing delivery counts against the denominator.
  if [[ -f "$src" ]]; then cp "$src" "$archive/$round/$name.ts"; else touch "$archive/$round/$name.ts"; fi
done
