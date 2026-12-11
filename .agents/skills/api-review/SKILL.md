---
name: api-review
description: Adversarial design review of corte's public API by a fresh agent that never saw how it was designed. Focuses strictly on API design and contracts — not implementation bug-hunting — asking whether the API models what a filmmaker means, holds up under revisions, compares well against film-industry conventions and comparable video tools, is idiomatic Effect and Effect UI, and expresses its contract in types. Use when designing a new API or before opening a pull request for any change that adds or changes an export of corte (a `corte-video/*` module, `Video.*`, `VideoUI.*`, an option, a signature), when the user asks whether an API is right or idiomatic, or with /api-review.
---

# API review

Whoever designed an API is the worst judge of it: they know why each compromise was made, so they
stop seeing it. This review hands the public surface to a fresh agent that tries to break the
**design** — not the implementation — and you verify what it finds before anything reaches the
user.

**Design only.** Implementation bugs, runtime edge cases, rendering glitches, and performance belong
to tests and code review (e.g. Codex in `/ship`). This review judges the public contract: names,
signatures, domain concepts, types, idiomaticity, and ergonomics.

Three forces shape the API:

- **The film's meaning** decides what the API should express and what an agent pays to revise a
  film.
- **Film-industry conventions and comparable tools** (Remotion, Motion Canvas, HyperFrames, fframes,
  NLEs, DAWs, OpenTimelineIO, CSS/Web Animations, etc.) show what problems filmmakers expect to be
  first-class and what mental models proved themselves.
- **Effect and Effect UI** decide how the API looks in TypeScript. Parity with an upstream twin is
  strong evidence, not a blind rule: a deviation with a stated reason from the film's side is fine,
  and a twin copied against the film's meaning is a finding.

[`DESIGN.md`](../../../DESIGN.md) holds what has already been decided under these forces, each
decision with the case that made it and what it cost. The review checks a design against it; it
doesn't reopen a decision without a new case, and it doesn't treat that page's "Not decided yet"
list as settled either way.

## 1. Scope the API surface

Works both on an existing branch and on a proposed API before implementation:

- **From a branch:** choose `<base>` (the user's ref, or `git merge-base HEAD origin/main`) and
  inspect `git diff <base> -- packages/core/src packages/corte/src`. List every export that is new,
  changed, or extended, with its module (`Video.during`, `Sound.play`'s overloads, …). An export
  the change extends counts whole: when a function gains an option, its entire signature is in
  scope, the parts it had before included.
- **From a proposal:** collect the proposed exports, signatures/types, and representative film
  snippets.
- **Where it's used:** list the examples, `skills/corte/` (template and references agents learn
  from), `apps/docs/src/content`, and tests that show call sites.

## 2. Spawn the reviewer, fresh

Start a **new** agent. Don't fork: a fork inherits this conversation and its reasoning, and then it
confirms your design instead of testing it. Fill in [the reviewer's brief](references/brief.md) with
the scope from step 1 and pass it as is.

- **Give it the public surface, never your case:** no rationale, no trade-offs you already
  accepted, and no verdict. Every "we did X because Y" you add is a finding it won't make.
- **Give it web access when available** so it can check primary docs of comparable video tools and
  industry references instead of relying on memory.
- **Run it in the background** if you have other work. Don't do the same review yourself while it
  runs.

## 3. Verify every finding

The reviewer's findings come back as confident as its mistakes. Before reporting one, verify it:

- **A type-level contract gap or proposed signature:** check with a temporary
  `tests/zz-review-*.test.ts` and `bun --bun tsc --noEmit`, where `@ts-expect-error` shows what
  fails and a plain line shows what compiles. Delete the file after.
- **A proposed alternative API:** check that the installed `effect` sources (`effect/ui` included)
  support it before calling it feasible.
- **A deviation from an upstream twin:** quote the twin's shape from `node_modules/effect`, with its
  file path. A twin from memory doesn't count.
- **An industry or comparable-tool contrast:** verify claims against primary documentation or specs
  before presenting them. Never forward guessed APIs or behavior from memory.
- **Out-of-scope implementation bugs:** if the reviewer drifted into runtime/code bug-hunting, drop
  those from the design findings. If one looks like a genuine bug, note it briefly at the end as
  "for code review / tests" so it isn't lost without derailing the design discussion.

Drop what doesn't hold up, and say so. Keep what does, with its evidence.

## 4. Report

Tell the user, in their language:

- **One-line design verdict:** `sound`, `sound with API tweaks`, or `rethink`, and whether to keep
  the API as-is, adjust signatures first, or redesign;
- **Design & contract findings**, ranked by impact on the public API:
  1. Film/domain contract and revision-cost issues (with short before/after film snippets),
  2. Idiomatic Effect / Effect UI and type-level contract gaps (what compiles that shouldn't, or what
     reads awkwardly),
  3. Surface area the API doesn't need (concepts better composed from existing primitives).
  For each finding: severity, exact export/location, concrete alternative signature with a few lines
  of film code, and whether it was verified feasible in installed `effect`;
- **Industry & comparable-tools contrast** in a table (API/concept, comparable tool or industry
  reference, how they model it, difference and what transfers to corte);
- **Deviations from upstream Effect / Effect UI twins** in a separate, unranked table (API, twin +
  file, difference, stated reason, suggested shape), small ones included. Don't rank them with the
  other findings: an API that works always ranks last, and that's how conventions copied from the
  repo slip through;
- **Generalization check:** what looks fitted to the repo's current examples rather than designed in
  general;
- **Against `DESIGN.md`:** which of its principles the design leans on, which it breaks, and whether
  it settles something on the "Not decided yet" list. A design that breaks a principle on purpose
  is a change to that page, to make in the same pull request; say so instead of leaving the two
  to disagree;
- **Recommended API changes** before committing to the surface. A verified finding is answered by
  changing the API, not by documenting a workaround; a workaround is a compromise to offer only next
  to the change, and "no film hits it yet" doesn't make a finding smaller.

Change nothing until the user decides, unless they already asked for the changes.
