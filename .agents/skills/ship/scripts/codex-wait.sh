#!/usr/bin/env bash
# Waits until Codex has reviewed a pull request's current head, then prints what it found there.
#
#   codex-wait.sh <pr> [--ask] [--timeout <minutes>]
#
# --ask comments "@codex review" first, which is how a push after the first review gets one.
# Exits 0 when Codex finished with no findings on the head, 1 when it left findings (printed
# below, one block per comment, with the thread id to resolve), 2 when it gave no verdict in time.
set -euo pipefail

pr=${1:?usage: codex-wait.sh <pr> [--ask] [--timeout <minutes>]}
shift
ask=0
minutes=20
while [ $# -gt 0 ]; do
  case $1 in
    --ask) ask=1 ;;
    --timeout) minutes=$2; shift ;;
    *) echo "unknown option $1" >&2; exit 64 ;;
  esac
  shift
done

repo=$(gh repo view --json nameWithOwner -q .nameWithOwner)
owner=${repo%/*}
name=${repo#*/}
bot='chatgpt-codex-connector[bot]'
head=$(gh pr view "$pr" --json headRefOid -q .headRefOid)

# Codex keeps one summary comment per pull request and edits it in place; a hidden marker in it
# holds the state of its last review as JSON.
state() {
  gh api "repos/$repo/issues/$pr/comments" --paginate \
    --jq "[.[] | select(.user.login == \"$bot\") | .body | select(contains(\"codex-review-state:v1\"))] | last // \"\"" |
    sed -n 's/.*codex-review-state:v1 \({.*}\) *-->.*/\1/p' | tail -1
}

if [ $ask = 1 ]; then
  gh pr comment "$pr" --body "@codex review" > /dev/null
fi

deadline=$(( $(date +%s) + minutes * 60 ))
verdict=""
while [ "$(date +%s)" -lt "$deadline" ]; do
  s=$(state)
  if [ -n "$s" ]; then
    verdict=$(printf '%s' "$s" | jq -r --arg head "$head" '
      .code_review | if .commit_sha == $head and (.status != "running" and .status != null)
      then "\(.status) \(.has_unresolved_findings)" else empty end')
    [ -n "$verdict" ] && break
  fi
  sleep 20
done

if [ -z "$verdict" ]; then
  echo "Codex gave no verdict on ${head:0:8} within $minutes minutes."
  echo "If no review was asked for this push, run again with --ask."
  exit 2
fi

status=${verdict% *}
unresolved=${verdict#* }
echo "Codex: $status on ${head:0:8}, unresolved findings: $unresolved"

# Every unresolved thread Codex opened, wherever it was left: a fix pushed since may still leave
# an older one open, and an open one blocks a clean merge as much as a new one.
threads=$(gh api graphql --paginate -F owner="$owner" -F name="$name" -F pr="$pr" -f query='
  query($owner: String!, $name: String!, $pr: Int!, $endCursor: String) {
    repository(owner: $owner, name: $name) {
      pullRequest(number: $pr) {
        reviewThreads(first: 50, after: $endCursor) {
          pageInfo { hasNextPage endCursor }
          nodes {
            id isResolved isOutdated
            comments(first: 1) { nodes { author { login } path line originalLine body } }
          }
        }
      }
    }
  }' --jq '.data.repository.pullRequest.reviewThreads.nodes[]
    | select(.isResolved | not)
    | select((.comments.nodes[0].author.login // "") == "chatgpt-codex-connector")
    | .comments.nodes[0] as $c
    | "--- thread \(.id)\(if .isOutdated then " (outdated)" else "" end) \($c.path):\($c.line // $c.originalLine)\n\($c.body | gsub("<[^>]+>"; "") | gsub("!\\[(?<b>P[0-9]) Badge\\]\\([^)]*\\)"; "[\(.b)]")
      | gsub("Useful\\? React with[^\n]*"; "") | gsub("\n{3,}"; "\n\n") | rtrimstr("\n"))\n"')

if [ -n "$threads" ]; then
  printf '%s\n' "$threads"
  exit 1
fi
[ "$status" = completed ] || exit 1

# A push while this waited leaves a verdict on a head that is no longer the pull request's.
now=$(gh pr view "$pr" --json headRefOid -q .headRefOid)
if [ "$now" != "$head" ]; then
  echo "The head moved to ${now:0:8} while Codex reviewed ${head:0:8}: wait again with --ask."
  exit 2
fi

# Findings on this head with no thread open were each answered and resolved: a finding that
# wasn't a bug keeps the head it was found on.
if [ "$unresolved" = true ]; then
  echo "Every thread Codex opened on this head is resolved."
else
  echo "No open Codex threads."
fi
