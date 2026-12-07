import * as Arr from "effect/Array"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Order from "effect/Order"
import * as Path from "effect/Path"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import * as CliError from "effect/cli/CliError"

// corte's agent skills: `corte`, how to make a film with corte, and `corte-director`, how to take an
// idea to a film, experimental. They ship in the package, so the skills a project installs always
// describe the corte the project has. Where each agent reads them from, in a project or the home
// folder, is the `skills` library's to know (the one behind `npx skills add`): it keeps the agents.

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

/** What each skill is for, in a line: what `corte install skill` offers. */
export const summaries = new Map<string, string>([
  ["corte", "make, check and render films with corte"],
  ["corte-director", "experimental: take an idea to a film, from competing pilots screened for you to the final cut"],
])

/** The skills this copy of corte ships, by name. */
export const offered = Effect.fn("Skill.offered")(function* (from: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const names = yield* Effect.filter(yield* fs.readDirectory(from), (name) =>
    fs.exists(path.join(from, name, "SKILL.md")),
  )
  return Arr.sort(names, Order.String)
})

/** Where skills go: in this project, or in the home folder, for every project. */
export type Scope = "project" | "global"

/** A coding agent the `skills` library knows, and where it reads skills from. */
export interface Agent {
  readonly id: string
  readonly name: string
  readonly projectSkillsDir: string
  readonly globalSkillsDir: string | null
}

/** The `skills` library refused or failed: its code (`SKILLS_INVALID_AGENTS`), what happened and how to fix it. */
export class SkillsError extends Schema.TaggedError<SkillsError>("corte/cli/SkillsError")("SkillsError", {
  diagnostic: Schema.String,
  message: Schema.String,
}) {}

const failed = (cause: unknown) => {
  const text = (key: string) =>
    Predicate.hasProperty(cause, key) && Predicate.isString(cause[key]) ? cause[key] : undefined
  const fix = text("fix")
  return new SkillsError({
    diagnostic: text("code") ?? "SKILLS_FAILED",
    message: `${text("message") ?? String(cause)}${fix === undefined ? "" : `\n${fix}`}`,
  })
}

// Loaded when skills are installed, not on every command.
const library = Effect.tryPromise({ try: () => import("skills"), catch: failed })

/** Every agent skills can be installed for, and those found on this machine or in `cwd`. */
export const agents = Effect.fn("Skill.agents")(function* (cwd: string) {
  const skills = yield* library
  const detected = yield* Effect.tryPromise({ try: (signal) => skills.detectAgents({ cwd, signal }), catch: failed })
  // `universal` isn't an agent but the folder every universal one reads, `.agents/skills`.
  const supported: ReadonlyArray<Agent> = skills.getSupportedAgents().filter((agent) => agent.id !== "universal")
  return { supported, detected: detected.agents.map((agent) => agent.id) }
})

/** One skill in one agent's folder, linked to the shared copy or copied. */
export interface Placed {
  readonly skill: string
  readonly agent: string
  readonly path: string
  readonly linked: boolean
}

/**
 * Installs skills from `from` for agents, in the project at `cwd` or in the home folder: one shared
 * copy in `.agents/skills`, and a link from each agent that reads skills from another folder. An
 * earlier install is replaced, since the skills belong to corte's version. Without `agents`, the
 * agent that runs this and the ones found on this machine; when none is found, `.agents/skills`
 * and Claude Code, never every agent there is. Without `skills`, all of them.
 */
export const install = Effect.fn("Skill.install")(function* (
  from: string,
  options: {
    readonly cwd: string
    readonly scope: Scope
    readonly skills?: ReadonlyArray<string> | undefined
    readonly agents?: ReadonlyArray<string> | undefined
  },
) {
  const skills = yield* library
  const named =
    options.agents === undefined || options.agents.length === 0
      ? (yield* agents(options.cwd)).detected.length === 0
        ? ["universal", "claude-code"]
        : undefined
      : options.agents
  const result = yield* Effect.tryPromise({
    try: (signal) =>
      skills.installSkills(from, {
        cwd: options.cwd,
        scope: options.scope,
        ...(options.skills === undefined || options.skills.length === 0 ? {} : { skills: options.skills }),
        ...(named === undefined ? {} : { agents: named }),
        // The skills come from this package, and a reinstall replaces them: nothing to lock or report.
        lockfile: false,
        telemetry: false,
        signal,
      }),
    catch: failed,
  })
  if (result.failed.length > 0) {
    return yield* new SkillsError({
      diagnostic: result.failed[0]?.code ?? "SKILLS_INSTALL_FAILED",
      message: result.failed.map((failure) => `${failure.skill} for ${failure.agent}: ${failure.message}`).join("\n"),
    })
  }
  const placed: ReadonlyArray<Placed> = result.installed.map((target) => ({
    skill: target.skill,
    agent: target.agent,
    path: target.path,
    linked: target.mode === "symlink" && target.canonicalPath !== undefined && target.canonicalPath !== target.path,
  }))
  return { placed, skipped: result.skipped.map(({ skill, agent }) => ({ skill, agent })) }
})
