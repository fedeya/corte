---
name: ship
description: Takes a finished change in corte from the working tree to main without asking at each step. Checks it locally, has Codex review it before and after the pull request opens, fixes what Codex finds by class with a bounded number of rounds, resolves the threads and squash-merges. Use when the user says ship, merge it, "fix Codex's comments until it's happy", "hacé un PR y mergealo", or with /ship, and for a stack of pull requests.
---

# Ship

The path from a finished change to `main`, so the user doesn't have to say each step. Saying
"ship it" or `/ship` authorizes every step here, merging included, and only the steps here. Stop
and ask only where this file says to.

The rule that matters most is the bound in step 6. Codex finds one to three new edge cases on
every push to a large pull request, so "until Codex is happy" never ends by itself: on Dec 6,
#183 and #186 took 18 and 19 rounds and 26 and 28 comments. The bound turns that into two rounds
and an issue.

## 1. Size

Measure the change against its base (`origin/main`, or the branch below it in a stack):

```sh
git diff --shortstat origin/main...HEAD -- . ':!bun.lock' ':!**/*.snap' ':!**/__snapshots__/**'
```

Past about 1,500 changed lines, split it before pushing, not after a review asks for it. Make one
pull request per idea that stands alone (an engine, then the API on it, then the examples moved
to it) and stack them with `gh stack`. A migration of examples or docs that follows mechanically
can go in a pull request of its own, however long.

## 2. Local checks

Run them one at a time and read each exit code: piped into `tail`, a failure looks like success.

```sh
bun run format
bun run check; echo "check $?"
bun run lint; echo "lint $?"
bun run test; echo "test $?"
```

Add `bun run build` and `bun run pack:check` when exports change, and `bun run build:native` first
in a fresh worktree. GitHub Actions may not run (the account's minutes can run out); then these
checks are the CI, and the pull request's Verification says so.

## 3. Codex before the push

Commit, then have Codex review the whole change locally. Its findings come back all at once,
instead of one push at a time:

```sh
.agents/skills/ship/scripts/codex-local.sh                # against origin/main
.agents/skills/ship/scripts/codex-local.sh <branch-below> # in a stack
```

It takes under a minute for a thousand lines. On #230 it found, before any push, the finding
GitHub's Codex left and three more. Fix what it finds the way step 6 says, commit, and run it
once more. Two local passes are enough: what's left is GitHub's to find. Skip this step for a
change that only touches docs.

## 4. The pull request

Commit and open it ready for review, not as a draft: Codex reviews a pull request when it opens
or leaves draft. Write the title by Conventional Commits and the body by
[visual-pr](../visual-pr/SKILL.md). A change to corte's public API takes the
[API review](../api-review/SKILL.md) before this step, not after the merge.

## 5. Wait for Codex

```sh
.agents/skills/ship/scripts/codex-wait.sh <pr>          # the first review, which opening asked for
.agents/skills/ship/scripts/codex-wait.sh <pr> --ask    # after a push: asks with "@codex review"
```

It waits until Codex has reviewed the pull request's current head and prints every open thread
Codex left, with its id, file, line and priority. It exits with 0 when nothing is open, 1 when
something is, and 2 when Codex gave no verdict in 20 minutes. Run it in the background and tell
the user it's waiting; don't poll with `sleep`.

## 6. Fix by class, in at most two rounds

A round is: fix, run the local checks, push, `codex-wait.sh <pr> --ask`.

For each finding:

- **If it's a bug, fix the class, not the case.** Name the mistake under it (an offset applied
  twice, a parameter defaulted where `null` was valid) and look for it everywhere in the diff.
  Add a test that would have caught the class: an oracle test when there is a slow but obviously
  right way to compute the answer, against random inputs.
- **If it's not a bug**, say why in the reply.
- **Then close the thread** with what was done: the commit and test, the issue, or the reason.

  ```sh
  .agents/skills/ship/scripts/resolve-thread.sh <thread-id> "Fixed in abc1234; tests/mix.test.ts covers any offset."
  ```

After the second round, stop fixing:

- Fix a P1 finding, whatever the round.
- File the P2 findings left in one issue, linked from the pull request, then resolve their
  threads with the link.
- If three or more findings land in the same part of the code, the design there is wrong, not
  the cases. Stop patching it and tell the user what the part should be instead.

The user's own comments on the pull request are not bounded: answer and fix every one of them.

## 7. Merge

Merge once the local checks pass, no P1 finding and no thread is open, the branch merges cleanly
with its base, and every P2 left is filed. Name the commit that was checked and reviewed, so
GitHub refuses the merge if anything was pushed since:

```sh
gh pr merge <pr> --squash --delete-branch --match-head-commit <sha>
```

If `main` moved and the branch conflicts, rebase it on `origin/main`, run the checks again and
push with `--force-with-lease`. The rebased branch has a new head, so it takes a new review
(`codex-wait.sh <pr> --ask`) before the merge; that review counts as a round.

For a stack, `gh stack merge <pr> --squash --yes` merges every pull request up to `<pr>` in one
all-or-nothing step, and it has no `--match-head-commit`. So run `codex-wait.sh` on each pull
request in it right before, and merge only if each one exits 0 on its current head. `gh stack
rebase` and `gh stack push` keep the branches above on their new base.

## 8. Report

Say it in a few plain lines in the user's language: what merged, with its link; the issue the P2
findings went to, if any; and anything you stopped on and why. Don't use names the user hasn't
seen, such as a step's label or an internal term; say what each thing does.

The next task starts in a fresh session or after `/clear`. Put what it needs to know in the
issue or the pull request, not in this conversation.

## When to ask

- A fix would change corte's public API in a way the pull request didn't already plan.
- Step 6 found a part whose design is wrong.
- A force-push to a branch other than this pull request's own, or a merge into anything but
  `main` or the stack's base.
