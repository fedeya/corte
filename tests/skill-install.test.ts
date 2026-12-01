import { BunServices } from "@effect/platform-bun"
import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path } from "effect"
import * as Skill from "../packages/cli/src/skill.ts"

it.effect("installs corte's skill once for every agent, linked for Claude Code, and replaces an older one", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const project = yield* fs.makeTempDirectoryScoped()
    const from = yield* Skill.source
    expect(yield* fs.exists(path.join(from, "SKILL.md"))).toBe(true)

    const first = yield* Skill.install(from, project)
    expect(first).toMatchObject({ linked: true, replaced: false })
    const skill = yield* fs.readFileString(path.join(project, ".agents/skills/corte/SKILL.md"))
    expect(skill).toMatch(/^---\nname: corte\n/)
    expect(yield* fs.readLink(path.join(project, ".claude/skills/corte"))).toBe("../../.agents/skills/corte")
    expect(yield* fs.readFileString(path.join(project, ".claude/skills/corte/SKILL.md"))).toBe(skill)

    // A file left over from an older skill goes with it.
    yield* fs.writeFileString(path.join(project, ".agents/skills/corte/stale.md"), "old")
    const second = yield* Skill.install(from, project)
    expect(second).toMatchObject({ linked: true, replaced: true })
    expect(yield* fs.exists(path.join(project, ".agents/skills/corte/stale.md"))).toBe(false)
    expect(yield* fs.exists(path.join(project, ".claude/skills/corte/templates/film/Film.ts"))).toBe(true)
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
)
