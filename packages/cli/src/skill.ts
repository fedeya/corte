import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as CliError from "effect/cli/CliError"

// corte's agent skill: how to make a film with corte, from the brief to the render. It ships in the
// package, so the skill a project installs always describes the corte the project has.

/** Where this copy of corte keeps its skill: beside the CLI once published, at the root of a checkout. */
export const source = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const here = path.dirname(yield* path.fromFileUrl(new URL(import.meta.url)))
  const candidates = [path.join(here, "skills", "corte"), path.resolve(here, "..", "..", "..", "skills", "corte")]
  for (const candidate of candidates) {
    if (yield* fs.exists(path.join(candidate, "SKILL.md"))) return candidate
  }
  return yield* new CliError.UserError({ userMessage: "This copy of corte has no skill to install", cause: candidates })
})

/**
 * Installs the skill in a project: in `.agents/skills/corte`, where most coding agents look for
 * skills, and linked from `.claude/skills/corte` for Claude Code. Where links can't be made, Claude
 * Code gets a copy. An earlier install is replaced, since the skill belongs to corte's version.
 */
export const install = Effect.fn("Skill.install")(function* (from: string, root: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const shared = path.join(root, ".agents", "skills", "corte")
  const claude = path.join(root, ".claude", "skills", "corte")
  const replaced = (yield* fs.exists(shared)) || (yield* fs.exists(claude))
  for (const target of [shared, claude]) {
    yield* fs.remove(target, { recursive: true, force: true })
    yield* fs.makeDirectory(path.dirname(target), { recursive: true })
  }
  yield* fs.copy(from, shared)
  const linked = yield* fs.symlink(path.relative(path.dirname(claude), shared), claude).pipe(
    Effect.as(true),
    Effect.catch(() => fs.copy(from, claude).pipe(Effect.as(false))),
  )
  return { shared, claude, linked, replaced }
})
