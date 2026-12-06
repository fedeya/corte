#!/usr/bin/env bash
# Replies to a review thread, then resolves it.
#
#   resolve-thread.sh <thread-id> "<reply>"
#
# The thread id is the `PRRT_…` codex-wait.sh prints. Say in the reply what was done: the commit
# that fixes it and the test that covers it, the issue it was filed in, or why it isn't a bug.
# The thread is resolved only once the reply is posted, so it never closes without one.
set -euo pipefail

thread=${1:?usage: resolve-thread.sh <thread-id> "<reply>"}
reply=${2:?usage: resolve-thread.sh <thread-id> "<reply>"}

# -f, not -F: a reply such as "1234567" stays a string instead of becoming a number.
url=$(gh api graphql -f thread="$thread" -f body="$reply" -f query='
  mutation($thread: ID!, $body: String!) {
    addPullRequestReviewThreadReply(input: { pullRequestReviewThreadId: $thread, body: $body }) {
      comment { url }
    }
  }' --jq '.data.addPullRequestReviewThreadReply.comment.url // empty')
if [ -z "$url" ]; then
  echo "The reply wasn't posted, so the thread stays open." >&2
  exit 1
fi

gh api graphql -f thread="$thread" -f query='
  mutation($thread: ID!) { resolveReviewThread(input: { threadId: $thread }) { thread { isResolved } } }
  ' --jq '"resolved: \(.data.resolveReviewThread.thread.isResolved)  '"$url"'"'
