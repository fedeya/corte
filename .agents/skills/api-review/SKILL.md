---
name: api-review
description: Adversarial review of a change to corte's public API by a fresh agent that never saw how it was designed. It asks whether the change is idiomatic Effect and Effect UI, whether it holds under the type checker, whether it helps an agent writing films, or whether it was fitted to the repo's current examples. Use before merging any change that adds or changes an export of corte (a `corte/*` module, `Video.*`, `VideoUI.*`, an option, a signature), when the user asks whether an API is right or idiomatic, or with /api-review.
---

# API review

Whoever designed an API is the worst judge of it: they know why each compromise was made, so
they stop seeing it. This review hands the change to an agent that only gets the code. That agent
tries to break it, and you check what it finds before anything reaches the user.

## 1. Scope the change

- **Base:** the user's ref, or `git merge-base HEAD origin/main`.
- **What changed in the public surface:** `git diff <base> -- packages/core/src packages/corte/src`.
  List every export that is new or changed, with its module (`Video.during`, `VideoUI.shot`'s
  overloads, …). An export the change extends counts whole: when a function gains an option, its
  whole signature is in scope, the parts it had before included.
- **Where it's used:** the examples, `skills/corte/` (the template and references agents learn
  from), `apps/docs/src/content`, and the tests that exercise it.

## 2. Spawn the reviewer, fresh

Start a **new** agent. Don't fork: a fork inherits this conversation and its reasoning, and
then it confirms your design instead of testing it. Fill in
[the reviewer's brief](references/brief.md) with the scope from step 1 and pass it as is.

- **Give it the code, never your case:** no rationale, no trade-offs you already accepted, and
  no verdict. Every "we did X because Y" you add is a finding it won't make.
- **Run it in the background** if you have other work. Don't do the same review yourself while it
  runs.

## 3. Verify every finding

Its findings come back as confident as its mistakes. Before reporting one, reproduce it:

- **A type hole:** a temporary `tests/zz-review-*.test.ts` and `bun --bun tsc --noEmit`, where
  `@ts-expect-error` shows what fails and a plain line shows what compiles. Delete the file after.
- **Runtime behavior:** a script under `out/review/`, which git ignores.
- **A proposed alternative:** check that the installed `effect` sources, `effect/ui` included, support
  it before you call it feasible.
- **A deviation from an upstream twin:** quote the twin's shape from the installed sources, with
  its file. A twin from memory doesn't count.

Drop what doesn't reproduce, and say so. Keep what does, with its evidence.

## 4. Report

Tell the user, in their language:

- a one-line verdict: sound, sound with fixes, or rethink;
- findings ranked by severity, each with what it is, the repro, and the fix, verified feasible
  or not;
- every deviation from an upstream twin, in a table of its own (API, twin, difference, stated
  reason, fix), small ones included. Don't rank them with the findings: an API that works always
  ranks last, and it's how one copied from the repository's conventions gets through;
- what was fitted to the current examples rather than designed in general;
- what you'd change before merging.

Change nothing until the user decides, unless they already asked for the fixes.
