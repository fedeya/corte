#!/usr/bin/env bash
# Replies to a review thread and resolves it.
#
#   resolve-thread.sh <thread-id> "<reply>"
#
# The thread id is the `PRRT_…` codex-wait.sh prints. Say in the reply what was done: the commit
# that fixes it and the test that covers it, the issue it was filed in, or why it isn't a bug.
set -euo pipefail

thread=${1:?usage: resolve-thread.sh <thread-id> "<reply>"}
reply=${2:?usage: resolve-thread.sh <thread-id> "<reply>"}

# -f, not -F: a reply such as "1234567" stays a string instead of becoming a number.
gh api graphql -f thread="$thread" -f body="$reply" -f query='
  mutation($thread: ID!, $body: String!) {
    addPullRequestReviewThreadReply(input: { pullRequestReviewThreadId: $thread, body: $body }) {
      comment { url }
    }
    resolveReviewThread(input: { threadId: $thread }) { thread { isResolved } }
  }' --jq '"resolved: \(.data.resolveReviewThread.thread.isResolved)  \(.data.addPullRequestReviewThreadReply.comment.url)"'
