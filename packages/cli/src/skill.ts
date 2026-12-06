import * as Arr from "effect/Array"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Order from "effect/Order"
import * as Path from "effect/Path"
import * as CliError from "effect/cli/CliError"

// corte's agent skills: `corte`, how to make a film with corte, and `corte-director`, how to take an
// idea to a film, experimental. They ship in the package, so the skills a project installs always
// describe the corte the project has.

/** Where this copy of corte keeps its skills: beside the CLI once published, at the root of a checkout. */
export const source = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const here = path.dirname(yield* path.fromFileUrl(new URL(import.meta.url)))
  const candidates = [path.join(here, "skills"), path.resolve(here, "..", "..", "..", "skills")]
  for (const candidate of candidates) {
    if (yield* fs.exists(path.join(candidate, "corte", "SKILL.md"))) return candidate
  }
  return yield* new CliError.UserError({
    userMessage: "This copy of corte has no skills to install",
    cause: candidates,
  })
})

/**
 * Installs every skill in a project: each in `.agents/skills/<name>`, where most coding agents look
 * for skills, and linked from `.claude/skills/<name>` for Claude Code. Where links can't be made,
 * Claude Code gets a copy. An earlier install is replaced, since the skills belong to corte's version.
 */
export const install = Effect.fn("Skill.install")(function* (from: string, root: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const names: Array<string> = []
  for (const name of Arr.sort(yield* fs.readDirectory(from), Order.String)) {
    if (yield* fs.exists(path.join(from, name, "SKILL.md"))) names.push(name)
  }
  const skills = []
  for (const name of names) {
    const shared = path.join(root, ".agents", "skills", name)
    const claude = path.join(root, ".claude", "skills", name)
    const replaced = (yield* fs.exists(shared)) || (yield* fs.exists(claude))
    for (const target of [shared, claude]) {
      yield* fs.remove(target, { recursive: true, force: true })
      yield* fs.makeDirectory(path.dirname(target), { recursive: true })
    }
    yield* fs.copy(path.join(from, name), shared)
    const linked = yield* fs.symlink(path.relative(path.dirname(claude), shared), claude).pipe(
      Effect.as(true),
      Effect.catch(() => fs.copy(path.join(from, name), claude).pipe(Effect.as(false))),
    )
    skills.push({ name, shared, claude, linked, replaced })
  }
  return skills
})
