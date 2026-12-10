---
name: effect-ts
description: Use when writing, refactoring, reviewing, or testing Effect v4 code in corte. Covers typed errors, runtime boundaries, cancellation, and scoped resources.
---

# Effect in corte

## Sources of truth

1. Before writing Effect code, read `node_modules/effect/AGENTS.md` completely
   and follow the linked examples relevant to the task. For APIs the guide
   doesn't cover, inspect `node_modules/effect/src` at the installed version.
2. Read the [Effect conventions](../../../AGENTS.md#effect-conventions) and the
   relevant references in the sibling [Effect skill](../effect/SKILL.md).
3. If dependencies are missing, run `bun install --frozen-lockfile`. Keep
   compatible Effect versions pinned in `package.json` and `bun.lock`.

## Match variants and handle absence

- Use `Match.valueTags(value, handlers)` for an exhaustive mapping from an existing `_tag` union.
  Use `Match.typeTags<T>()(handlers)` when the same mapping is reused. Reach for `Match.when` when
  the branch depends on a pattern across fields. Keep a `switch` where it makes control flow easier
  to follow. [Timeline outcomes in Film](../../../packages/core/src/film.ts)
- When the schema already exposes `.match`, use it to dispatch on the typed value. The schema
  supplies the cases and checks coverage. [Audio filters](../../../packages/core/src/render/soundtrack.ts)
- Use `Option.match` when presence and absence each have a handler. Use `Option.getOrUndefined`
  where the surrounding code expects an optional JavaScript value. [Parent spans](../../../packages/cli/src/measure.ts)
- Use `Effect.catchTag` or `Effect.catchTags` to recover from selected typed errors. Use
  `Effect.catchReason` or `Effect.catchReasons` when recovery depends on a tagged reason inside
  one of those errors. [Frame error handling](../../../packages/cli/src/commands/frame.ts)

## Pick a local example

- **Resource lifetime and runtime boundary:** the [Effect UI adapter](../../../packages/core/src/effect-ui/renderer.ts)
  owns the mounted tree in a scope and captures it only after a host commit.
- **Native code and assets:** the Skia adapter opens the native bindings and maps raster failures
  to typed errors. [Skia adapter](../../../packages/skia/src/index.ts)

## Verify the change

Run `bun run check` and `bun run test`. Use real temporary resources when testing
platform behavior. For resource changes, verify failure and interruption paths
as well as success, including that cleanup finishes before shutdown returns.
