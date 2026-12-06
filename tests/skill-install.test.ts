import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path } from "effect"
import * as Skill from "../packages/cli/src/skill.ts"
import { services } from "./support.ts"

it.effect("installs corte's skills once for every agent, linked for Claude Code, and replaces older ones", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const project = yield* fs.makeTempDirectoryScoped()
    const from = yield* Skill.source

    const first = yield* Skill.install(from, project)
    expect(first.map((skill) => skill.name)).toEqual(["corte", "corte-director"])
    expect(first.every((skill) => skill.linked && !skill.replaced)).toBe(true)
    for (const name of ["corte", "corte-director"]) {
      const skill = yield* fs.readFileString(path.join(project, `.agents/skills/${name}/SKILL.md`))
      expect(skill).toMatch(new RegExp(`^---\\nname: ${name}\\n`))
      expect(yield* fs.readLink(path.join(project, `.claude/skills/${name}`))).toBe(`../../.agents/skills/${name}`)
      expect(yield* fs.readFileString(path.join(project, `.claude/skills/${name}/SKILL.md`))).toBe(skill)
    }

    // A file left over from an older skill goes with it.
    yield* fs.writeFileString(path.join(project, ".agents/skills/corte/stale.md"), "old")
    const second = yield* Skill.install(from, project)
    expect(second.every((skill) => skill.linked && skill.replaced)).toBe(true)
    expect(yield* fs.exists(path.join(project, ".agents/skills/corte/stale.md"))).toBe(false)
    expect(yield* fs.exists(path.join(project, ".claude/skills/corte/templates/film/Film.ts"))).toBe(true)
    expect(yield* fs.exists(path.join(project, ".claude/skills/corte-director/references/writers-room.md"))).toBe(true)
  }).pipe(Effect.scoped, Effect.provide(services)),
)

// A skill names files by the path it has inside its own folder, or inside the other skill's: every
// `references/…`, `scripts/…` and `templates/…` it names has to be there.
it.effect("every file a skill names is in that skill or the other", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const from = yield* Skill.source
    const missing: Array<string> = []
    for (const skill of ["corte", "corte-director"]) {
      const folder = path.join(from, skill)
      const documents = [
        "SKILL.md",
        ...(yield* fs.readDirectory(path.join(folder, "references"))).map((name) => `references/${name}`),
      ]
      for (const document of documents) {
        const text = yield* fs.readFileString(path.join(folder, document))
        for (const match of text.matchAll(/`((?:references|scripts|templates)\/[\w./-]+?)`/g)) {
          const named = match[1]!.replace(/\/$/, "")
          const before = text
            .slice(Math.max(0, match.index - 40), match.index)
            .replaceAll(/\s+/g, " ")
            .toLowerCase()
          const owner = before.endsWith("the corte-director skill's ")
            ? "corte-director"
            : before.endsWith("the corte skill's ")
              ? "corte"
              : skill
          if (!(yield* fs.exists(path.join(from, owner, named)))) missing.push(`${skill}/${document}: ${named}`)
        }
      }
    }
    expect(missing).toEqual([])
  }).pipe(Effect.provide(services)),
)
