import { expect, it } from "@effect/vitest"
import { Array as Arr, Effect, FileSystem, Order, Path } from "effect"
import * as Skill from "../packages/cli/src/skill.ts"
import { services } from "./support.ts"

it.effect(
  "installs the skills once in .agents/skills, linked for the agents that read them elsewhere, and replaces older ones",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const project = yield* fs.makeTempDirectoryScoped()
      const cwd = yield* fs.realPath(project)
      const from = yield* Skill.source
      const options = { cwd, scope: "project", agents: ["claude-code", "codex"] } as const

      const first = yield* Skill.install(from, options)
      expect(first.skipped).toEqual([])
      expect(
        Arr.sort(
          first.placed.map(({ skill, agent, linked }) => `${skill} ${agent} ${linked}`),
          Order.String,
        ),
      ).toEqual([
        "corte claude-code true",
        "corte codex false",
        "corte-director claude-code true",
        "corte-director codex false",
      ])
      for (const name of ["corte", "corte-director"]) {
        const skill = yield* fs.readFileString(path.join(cwd, `.agents/skills/${name}/SKILL.md`))
        expect(skill).toMatch(new RegExp(`^---\\nname: ${name}\\n`))
        expect(yield* fs.readLink(path.join(cwd, `.claude/skills/${name}`))).toBe(`../../.agents/skills/${name}`)
        expect(yield* fs.readFileString(path.join(cwd, `.claude/skills/${name}/SKILL.md`))).toBe(skill)
      }
      // Nothing for agents nobody named, and no lock file.
      expect(Arr.sort(yield* fs.readDirectory(cwd), Order.String)).toEqual([".agents", ".claude"])

      // A file left over from an older skill goes with it, and a copy an older corte left becomes a link.
      yield* fs.writeFileString(path.join(cwd, ".agents/skills/corte/stale.md"), "old")
      yield* fs.remove(path.join(cwd, ".claude/skills/corte"))
      yield* fs.makeDirectory(path.join(cwd, ".claude/skills/corte"))
      yield* fs.writeFileString(path.join(cwd, ".claude/skills/corte/SKILL.md"), "old copy")
      yield* Skill.install(from, options)
      expect(yield* fs.exists(path.join(cwd, ".agents/skills/corte/stale.md"))).toBe(false)
      expect(yield* fs.readLink(path.join(cwd, ".claude/skills/corte"))).toBe("../../.agents/skills/corte")
      expect(yield* fs.exists(path.join(cwd, ".claude/skills/corte/templates/film/Film.ts"))).toBe(true)
    }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("installs only the skills asked for", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const cwd = yield* fs.realPath(yield* fs.makeTempDirectoryScoped())
    const { placed } = yield* Skill.install(yield* Skill.source, {
      cwd,
      scope: "project",
      skills: ["corte"],
      agents: ["codex"],
    })
    expect(placed.map(({ skill }) => skill)).toEqual(["corte"])
    expect(yield* fs.readDirectory(`${cwd}/.agents/skills`)).toEqual(["corte"])
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("names the agents and skills it has when asked for one it doesn't, before writing anything", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const cwd = yield* fs.realPath(yield* fs.makeTempDirectoryScoped())
    const from = yield* Skill.source
    const agent = yield* Effect.flip(Skill.install(from, { cwd, scope: "project", agents: ["claude"] }))
    expect(agent.diagnostic).toBe("SKILLS_INVALID_AGENTS")
    expect(agent.message).toContain("claude-code")
    const skill = yield* Effect.flip(
      Skill.install(from, { cwd, scope: "project", skills: ["nope"], agents: ["codex"] }),
    )
    expect(skill.diagnostic).toBe("SKILLS_NO_MATCHING_SKILLS")
    expect(skill.message).toContain("corte-director")
    expect(yield* fs.readDirectory(cwd)).toEqual([])
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("says in a line what every skill it ships is for", () =>
  Effect.gen(function* () {
    const offered = yield* Skill.offered(yield* Skill.source)
    expect(offered).toEqual(["corte", "corte-director"])
    for (const name of offered) expect(Skill.summaries.get(name)).toBeTruthy()
  }).pipe(Effect.provide(services)),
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
