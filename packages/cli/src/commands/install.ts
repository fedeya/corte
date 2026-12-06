import * as Console from "effect/Console"
import * as Effect from "effect/Effect"
import * as Path from "effect/Path"
import * as Argument from "effect/cli/Argument"
import * as CliError from "effect/cli/CliError"
import * as Command from "effect/cli/Command"
import * as Prompt from "effect/cli/Prompt"
import * as TerminalCapabilities from "effect/cli/TerminalCapabilities"
import * as Speech from "@corte/core/Speech"
import { answering, Json, say } from "../terminal/report.ts"
import * as Skill from "../skill.ts"
import * as SpeechInstall from "@corte/core/internal/speech-install"

// Like `playwright install`: optional models come down on purpose, into corte's cache, once.
export const megabytes = (bytes: number) => `${Math.round(bytes / 1e6)} MB`

const askForModels = Effect.gen(function* () {
  const terminal = yield* TerminalCapabilities.TerminalCapabilities
  // Without a terminal to ask in, the default model.
  if (!terminal.canPrompt) return Speech.Model.literals.filter((name) => name === "supertonic-3")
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

// The skills teach a coding agent to make a film with this version of corte, and, experimentally, to
// take an idea to one.
const installSkill = Effect.gen(function* () {
  const path = yield* Path.Path
  const root = path.resolve(".")
  const skills = (yield* Skill.install(yield* Skill.source, root)).map((skill) => ({
    name: skill.name,
    path: path.relative(root, skill.shared),
    claude: path.relative(root, skill.claude),
    linked: skill.linked,
    replaced: skill.replaced,
  }))
  yield* say({ installed: "skill", skills }, [
    ...skills.map(
      (skill) =>
        `${skill.replaced ? "Replaced" : "Installed"} ${skill.name} in ${skill.path}, ${skill.linked ? "linked" : "copied"} to ${skill.claude} for Claude Code`,
    ),
    `Ask your agent to "use the corte skill to make a video about …", or type /corte in Claude Code; corte-director, experimental, takes an idea from pitches to a film`,
  ])
})

export const install = Command.make(
  "install",
  {
    what: Argument.Literals("what", ["speech", "hearing", "skill"]).pipe(
      Argument.withDescription(
        `speech: the models behind Speech.model's voices; hearing: the ears behind corte listen, ${SpeechInstall.hearing.title} (${megabytes(SpeechInstall.hearing.size)}); skill: corte's skills for coding agents, in this project`,
      ),
    ),
    models: Argument.Literals("model", Speech.Model.literals).pipe(
      Argument.variadic(),
      Argument.withDescription(
        `Which: ${SpeechInstall.models.map((model) => `${model.name} (${megabytes(model.size)})`).join(", ")}. Without one, corte asks`,
      ),
    ),
  },
  Effect.fn("CLI.install")(function* ({ what, models }) {
    if (what === "skill") {
      if (models.length > 0) {
        return yield* new CliError.UserError({ userMessage: "corte install skill takes no models", cause: models })
      }
      return yield* installSkill
    }
    // Without a terminal, or with --json, nothing to ask: the default model.
    const json = yield* Json
    const chosen: ReadonlyArray<Speech.Model> =
      what === "hearing"
        ? []
        : models.length > 0
          ? models
          : json
            ? Speech.Model.literals.filter((name) => name === "supertonic-3")
            : yield* askForModels
    const speakers = SpeechInstall.models.filter((model) => chosen.includes(model.name))
    const installed: Array<{ readonly name: string; readonly path: string }> = []
    for (const model of speakers) {
      yield* Console.error(`${model.title}: ${megabytes(model.size)}, ${model.license}`)
      installed.push({ name: model.name, path: yield* SpeechInstall.install(model.name) })
    }
    if (what === "hearing") {
      const ears = SpeechInstall.hearing
      yield* Console.error(`${ears.title}: ${megabytes(ears.size)}, ${ears.license}`)
      installed.push({ name: "hearing", path: yield* SpeechInstall.installHearing })
    }
    // The runtimes are npm packages of their own, which only projects that speak or listen need.
    const packages = [
      ...new Set([
        ...speakers.flatMap((model) => model.packages),
        ...(what === "hearing" ? SpeechInstall.hearing.packages : []),
      ]),
    ]
    const missing = yield* Effect.filter(packages, (name) => resolves(name).pipe(Effect.map((found) => !found)))
    yield* say({ installed, ...(missing.length === 0 ? {} : { next: `bun add ${missing.join(" ")}` }) }, [
      ...installed.map(({ name, path }) => `Installed ${name} in ${path}`),
      ...(missing.length === 0
        ? []
        : [`It also needs ${missing.join(" and ")} in your project: bun add ${missing.join(" ")}`]),
    ])
  }, answering),
).pipe(
  Command.withDescription(
    "Download optional models once, or add corte's skills for coding agents: corte install speech [models], corte install hearing, corte install skill",
  ),
  Command.withExamples([
    { command: "corte install speech kokoro", description: "The Kokoro voices" },
    { command: "corte install skill", description: "corte's skills, for the coding agent in this project" },
  ]),
)
