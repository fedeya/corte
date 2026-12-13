import * as ReaderInstall from "../reading/reader-install.ts"
import * as SpeechInstall from "@corte/speech/internal/install"
import * as Arr from "effect/Array"
import * as Config from "effect/Config"
import * as Console from "effect/Console"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Order from "effect/Order"
import * as Path from "effect/Path"
import * as Argument from "effect/cli/Argument"
import * as Command from "effect/cli/Command"
import * as Flag from "effect/cli/Flag"
import * as Prompt from "effect/cli/Prompt"
import * as TerminalCapabilities from "effect/cli/TerminalCapabilities"
import * as Speech from "@corte/speech/Speech"
import * as Reading from "../reading/reader.ts"
import { answering, Json, say } from "../terminal/report.ts"
import * as Skill from "../skill.ts"

// Like `playwright install`: optional models come down on purpose, into corte's cache, once.
export const megabytes = (bytes: number) => `${Math.round(bytes / 1e6)} MB`

/** Whether to ask: at a terminal, unless the answer is JSON or the defaults were asked for. */
const asking = (yes: boolean) =>
  Effect.gen(function* () {
    const terminal = yield* TerminalCapabilities.TerminalCapabilities
    return terminal.canPrompt && !(yield* Json) && !yes
  })

const askForModels = Effect.gen(function* () {
  const installed = yield* Effect.forEach(SpeechInstall.models, (model) => SpeechInstall.installed(model.name))
  return yield* Prompt.run(
    Prompt.MultiSelect<Speech.Model>({
      message: "Which speech models should corte install?",
      choices: SpeechInstall.models.map((model, index) => ({
        title: model.name,
        value: model.name,
        description: `${model.description} · ${megabytes(model.size)} · ${model.license}${installed[index] === true ? " · installed" : ""}`,
        selected: model.name === "supertonic-3",
      })),
      min: 1,
    }),
  )
})

// Whether the project can import a package, as the library will when a line is said.
const resolves = (name: string) =>
  Effect.try({ try: () => import.meta.resolve(name), catch: () => undefined }).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  )

// The runtimes are npm packages of their own, which only projects that speak or listen need.
const missingPackages = (packages: ReadonlyArray<string>) =>
  Effect.filter([...new Set(packages)], (name) => resolves(name).pipe(Effect.map((found) => !found)))

const installSpeech = Command.make(
  "speech",
  {
    models: Argument.Literals("model", Speech.Model.literals).pipe(
      Argument.variadic(),
      Argument.withDescription(
        `Which: ${SpeechInstall.models.map((model) => `${model.name} (${megabytes(model.size)})`).join(", ")}. Without one, corte asks; without a terminal to ask in, supertonic-3`,
      ),
    ),
  },
  Effect.fn("CLI.installSpeech")(function* ({ models }) {
    const chosen: ReadonlyArray<Speech.Model> =
      models.length > 0
        ? models
        : (yield* asking(false))
          ? yield* askForModels
          : Speech.Model.literals.filter((name) => name === "supertonic-3")
    const speakers = SpeechInstall.models.filter((model) => chosen.includes(model.name))
    const installed: Array<{ readonly name: string; readonly path: string }> = []
    for (const model of speakers) {
      yield* Console.error(`${model.title}: ${megabytes(model.size)}, ${model.license}`)
      installed.push({ name: model.name, path: yield* SpeechInstall.install(model.name) })
    }
    const missing = yield* missingPackages(speakers.flatMap((model) => model.packages))
    yield* say({ installed, ...(missing.length === 0 ? {} : { next: `bun add ${missing.join(" ")}` }) }, [
      ...installed.map(({ name, path }) => `Installed ${name} in ${path}`),
      ...(missing.length === 0
        ? []
        : [`It also needs ${missing.join(" and ")} in your project: bun add ${missing.join(" ")}`]),
    ])
  }, answering),
).pipe(
  Command.withDescription("Download the models behind Speech.model's voices once, into corte's cache"),
  Command.withExamples([{ command: "corte install speech kokoro", description: "The Kokoro voices" }]),
)

const installHearing = Command.make(
  "hearing",
  {},
  Effect.fn("CLI.installHearing")(function* () {
    const ears = SpeechInstall.hearing
    yield* Console.error(`${ears.title}: ${megabytes(ears.size)}, ${ears.license}`)
    const installed = [{ name: "hearing", path: yield* SpeechInstall.installHearing }]
    const missing = yield* missingPackages(ears.packages)
    yield* say({ installed, ...(missing.length === 0 ? {} : { next: `bun add ${missing.join(" ")}` }) }, [
      ...installed.map(({ name, path }) => `Installed ${name} in ${path}`),
      ...(missing.length === 0
        ? []
        : [`It also needs ${missing.join(" and ")} in your project: bun add ${missing.join(" ")}`]),
    ])
  }, answering),
).pipe(
  Command.withDescription(
    `Download the ears behind corte listen once, ${SpeechInstall.hearing.title} (${megabytes(SpeechInstall.hearing.size)})`,
  ),
)

const recommendedReaders = ReaderInstall.readers.filter((reader) => reader.recommended).map((reader) => reader.name)

const askForReaders = Effect.gen(function* () {
  const installed = yield* Effect.forEach(ReaderInstall.readers, (reader) => ReaderInstall.readerInstalled(reader.name))
  return yield* Prompt.run(
    Prompt.MultiSelect<Reading.Name>({
      message: "Which readers should corte find --text read with?",
      choices: ReaderInstall.readers.map((reader, index) => ({
        title: `${reader.name}${reader.recommended ? " (recommended)" : ""}`,
        value: reader.name,
        description: `${reader.description} · ${megabytes(reader.size)} · ${reader.license}${installed[index] === true ? " · installed" : ""}`,
        selected: reader.recommended,
      })),
      min: 1,
    }),
  )
})

const installReading = Command.make(
  "reading",
  {
    readers: Argument.Literals("reader", Reading.Name.literals).pipe(
      Argument.variadic(),
      Argument.withDescription(
        `Which: ${ReaderInstall.readers.map((reader) => `${reader.name} (${megabytes(reader.size)}${reader.recommended ? ", recommended" : ""})`).join(", ")}. Without one, corte asks; without a terminal to ask in, ${recommendedReaders.join(", ")}`,
      ),
    ),
  },
  Effect.fn("CLI.installReading")(function* ({ readers }) {
    const chosen: ReadonlyArray<Reading.Name> =
      readers.length > 0 ? readers : (yield* asking(false)) ? yield* askForReaders : recommendedReaders
    const picked = ReaderInstall.readers.filter((reader) => chosen.includes(reader.name))
    const installed: Array<{ readonly name: string; readonly path: string }> = []
    for (const reader of picked) {
      yield* Console.error(`${reader.title}: ${megabytes(reader.size)}, ${reader.license}`)
      const where = yield* ReaderInstall.installReader(reader.name)
      installed.push({ name: reader.name, path: where.recognizer })
    }
    const missing = yield* missingPackages(picked.flatMap((reader) => reader.packages))
    yield* say({ installed, ...(missing.length === 0 ? {} : { next: `bun add ${missing.join(" ")}` }) }, [
      ...installed.map(({ name, path }) => `Installed ${name} in ${path}`),
      ...(missing.length === 0
        ? []
        : [`It also needs ${missing.join(" and ")} in your project: bun add ${missing.join(" ")}`]),
    ])
  }, answering),
).pipe(
  Command.withDescription(
    "Download the readers behind corte find --text once, PP-OCRv6 in 50 languages: the most accurate, recommended, or the fastest",
  ),
  Command.withExamples([
    { command: "corte install reading", description: "Asks which, the recommended one chosen" },
    { command: "corte install reading pp-ocrv6-tiny", description: "The fastest, 6 MB" },
  ]),
)

// A folder as a person reads it: in this project from its root, in the home folder from `~`.
const shown = Effect.fn("CLI.shown")(function* (folder: string) {
  const path = yield* Path.Path
  const root = path.resolve(".")
  const home = yield* Config.option(Config.String("HOME")).pipe(Effect.orElseSucceed(() => Option.none<string>()))
  if (folder.startsWith(`${root}${path.sep}`)) return path.relative(root, folder)
  if (Option.isSome(home) && folder.startsWith(`${home.value}${path.sep}`)) return `~${folder.slice(home.value.length)}`
  return folder
})

const askForSkills = (names: ReadonlyArray<string>) =>
  Prompt.run(
    Prompt.MultiSelect({
      message: "Which skills?",
      choices: names.map((name) => ({
        title: name,
        value: name,
        description: Skill.summaries.get(name) ?? "",
        selected: true,
      })),
      min: 1,
    }),
  )

const askForScope = Prompt.run(
  Prompt.Select<Skill.Scope>({
    message: "Where?",
    choices: [
      { title: "This project", value: "project", description: "beside its code, for whoever works on it" },
      { title: "Every project", value: "global", description: "in your home folder, for you alone" },
    ],
  }),
)

// The agents found here first, chosen already; then every other one the skills library knows.
const askForAgents = Effect.fn("CLI.askForAgents")(function* (scope: Skill.Scope) {
  const path = yield* Path.Path
  const { supported, detected } = yield* Skill.agents(path.resolve("."))
  const usable = supported.filter((agent) => scope === "project" || agent.globalSkillsDir !== null)
  const ordered = [
    ...usable.filter((agent) => detected.includes(agent.id)),
    ...Arr.sort(
      usable.filter((agent) => !detected.includes(agent.id)),
      Order.mapInput(Order.String, (agent: Skill.Agent) => agent.name.toLowerCase()),
    ),
  ]
  const choices = yield* Effect.forEach(ordered, (agent) =>
    Effect.map(
      scope === "project" ? Effect.succeed(agent.projectSkillsDir) : shown(agent.globalSkillsDir ?? ""),
      (folder) => ({
        title: agent.name,
        value: agent.id,
        description: `${folder}${detected.includes(agent.id) ? " · found here" : ""}`,
        selected: detected.includes(agent.id),
      }),
    ),
  )
  return yield* Prompt.run(
    Prompt.MultiSelect({ message: "Which agents should read them?", choices, min: 1, maxPerPage: 12 }),
  )
})

const installSkill = Command.make(
  "skill",
  {
    skills: Flag.String("skill").pipe(
      Flag.withAlias("s"),
      Flag.atLeast(0),
      Flag.withDescription("A skill to install, corte or corte-director; again for another. Without one, all"),
    ),
    agents: Flag.String("agent").pipe(
      Flag.withAlias("a"),
      Flag.atLeast(0),
      Flag.withDescription(
        "An agent to install them for, as npx skills names it: claude-code, codex, cursor, opencode, …; again for another. Without one, the agents found on this machine",
      ),
    ),
    global: Flag.Boolean("global").pipe(
      Flag.withAlias("g"),
      Flag.withDescription("In your home folder, for every project, instead of this project"),
      Flag.optional,
    ),
    yes: Flag.Boolean("yes").pipe(
      Flag.withAlias("y"),
      Flag.withDescription("Ask nothing: what the flags don't say, the defaults"),
      Flag.withDefault(false),
    ),
  },
  Effect.fn("CLI.installSkill")(function* ({ skills, agents, global, yes }) {
    const path = yield* Path.Path
    const from = yield* Skill.source
    const ask = yield* asking(yes)
    const chosen = skills.length > 0 || !ask ? skills : yield* askForSkills(yield* Skill.offered(from))
    const scope: Skill.Scope = Option.isSome(global)
      ? global.value
        ? "global"
        : "project"
      : ask
        ? yield* askForScope
        : "project"
    const targets = agents.length > 0 || !ask ? agents : yield* askForAgents(scope)
    const { placed, skipped } = yield* Skill.install(from, {
      cwd: path.resolve("."),
      scope,
      skills: chosen,
      agents: targets,
    })
    // Each skill by folder: the agents that read it there, the shared copy or a link to it.
    const names = [...new Set(placed.map((one) => one.skill))]
    const installed = yield* Effect.forEach(names, (name) =>
      Effect.map(
        Effect.forEach([...new Set(placed.filter((one) => one.skill === name).map((one) => one.path))], (folder) =>
          Effect.map(shown(folder), (where) => {
            const here = placed.filter((one) => one.skill === name && one.path === folder)
            return { path: where, linked: here.some((one) => one.linked), agents: here.map((one) => one.agent) }
          }),
        ),
        (folders) => ({ name, folders }),
      ),
    )
    const few = (agents: ReadonlyArray<string>) =>
      agents.length <= 4 ? agents.join(", ") : `${agents.slice(0, 3).join(", ")} and ${agents.length - 3} more`
    yield* say({ installed: "skill", scope, skills: installed, ...(skipped.length === 0 ? {} : { skipped }) }, [
      ...installed.flatMap(({ name, folders }) =>
        folders.map(
          (folder) => `${folder.linked ? "Linked" : "Installed"} ${name} in ${folder.path}, for ${few(folder.agents)}`,
        ),
      ),
      ...skipped.map(({ skill, agent }) => `Skipped ${skill} for ${agent}: it isn't installed here`),
      `Ask your agent to "use the corte skill to make a video about …", or type /corte in Claude Code${names.includes("corte-director") ? "; corte-director, experimental, takes an idea from competing pilots to a film" : ""}`,
    ])
  }, answering),
).pipe(
  Command.withDescription(
    "Install corte's skills for coding agents, in this project or for every project: asks which skills, where and for which agents, or reads it from the flags",
  ),
  Command.withExamples([
    { command: "corte install skill", description: "Asks which skills, where, and for which agents" },
    {
      command: "corte install skill -a claude-code -a codex -y",
      description: "Both skills, in this project, for Claude Code and Codex",
    },
    { command: "corte install skill --global -s corte -y", description: "The corte skill, for every project" },
  ]),
)

export const install = Command.make("install").pipe(
  Command.withDescription(
    "Download optional models once, or add corte's skills for coding agents: corte install speech [models], corte install hearing, corte install reading, corte install skill",
  ),
  Command.withSubcommands([installSpeech, installHearing, installReading, installSkill]),
)
