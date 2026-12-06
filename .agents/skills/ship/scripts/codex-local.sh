#!/usr/bin/env bash
# Has Codex review the committed change against its base, all at once, before it is pushed.
#
#   codex-local.sh [base]      # base defaults to origin/main; in a stack, the branch below
#
# The diff goes to Codex on stdin, so the review needs none of Codex's tools: `codex review
# --base` makes Codex read the diff with its own tools, which fail on a machine without
# `codex-code-mode-host` ("code-mode host timed out"). Prints Codex's answer, and its log only
# when it fails. A diff of about 1,000 lines takes under a minute.
set -euo pipefail

base=${1:-origin/main}
range="$base...HEAD"

if ! git rev-parse --verify --quiet "$base^{commit}" > /dev/null; then
  echo "No commit named $base: pass the branch this change is based on." >&2
  exit 1
fi
changed=$(git diff --name-only "$range")
if [ -z "$changed" ]; then
  echo "Nothing committed since $base."
  exit 0
fi
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "warning: uncommitted changes are not reviewed; commit them first." >&2
fi

log=$(mktemp)
{
  echo "Review this change's diff for bugs. List every finding at once, each with its priority"
  echo "(P1 or P2), file and line, and an input that breaks it; or say there are none."
  echo
  git log --format='%s%n%n%b' "$range"
  git diff "$range"
} | codex review --disable code_mode_host - 2> "$log" || {
  cat "$log" >&2
  exit 1
}
rm -f "$log"
