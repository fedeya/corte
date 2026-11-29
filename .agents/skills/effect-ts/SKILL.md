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

## Pick a local example

- **Resource lifetime and runtime boundary:** the [Effect UI adapter](../../../packages/core/src/effect-ui/renderer.ts)
  owns the mounted tree in a scope and captures it only after a host commit.
- **Native code and assets:** the [PNG renderer](../../../packages/core/src/render/png.ts)
  validates the font path during preparation and maps native raster errors to a
  typed failure.

## Verify the change

Run `bun run check` and `bun run test`. Use real temporary resources when testing
platform behavior. For resource changes, verify failure and interruption paths
as well as success, including that cleanup finishes before shutdown returns.
