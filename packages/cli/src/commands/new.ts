import { packageName } from "@corte/core/internal/package-name"
import * as Native from "@corte/runtime/Native"
import * as Console from "effect/Console"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import * as Argument from "effect/cli/Argument"
import * as Command from "effect/cli/Command"
import * as Flag from "effect/cli/Flag"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import * as Skill from "../skill.ts"
import { answering, quoted, say } from "../terminal/report.ts"

const Manifest = Schema.fromJsonString(
  Schema.Struct({
    name: Schema.Literal(packageName),
    version: Schema.String,
    optionalDependencies: Schema.Record(Schema.String, Schema.String),
    peerDependencies: Schema.Struct({
      effect: Schema.String,
      "@effect/platform-bun": Schema.String,
      "onnxruntime-node": Schema.String,
      phonemizer: Schema.String,
    }),
  }),
)

// What a project starts from: one of the corte skill's templates, every file of it.
const template = Flag.Literals("template", ["starter", "film"]).pipe(
  Flag.withDescription(
    "What to start from: starter, one animated shot; or film, a film of four shots on a tempo map, with scripts that return the marks their pictures key to, a narrator, a score on the beat, captions and an animatic",
  ),
  Flag.withDefault("starter"),
)

// The film template's narrator is a Kokoro voice, which needs these besides its model.
const narratorPackages = ["onnxruntime-node", "phonemizer"] as const

class ProjectExists extends Schema.TaggedError<ProjectExists>("corte/cli/ProjectExists")("ProjectExists", {
  message: Schema.String,
}) {}

class ProjectInstallFailed extends Schema.TaggedError<ProjectInstallFailed>("corte/cli/ProjectInstallFailed")(
  "ProjectInstallFailed",
  { message: Schema.String, next: Schema.String },
) {}

class ProjectSkillInstallFailed extends Schema.TaggedError<ProjectSkillInstallFailed>(
  "corte/cli/ProjectSkillInstallFailed",
)("ProjectSkillInstallFailed", { message: Schema.String, next: Schema.String }) {}

const packageFromCheckout = import.meta.url.endsWith(".ts")

export const newProject = Command.make(
  "new",
  {
    directory: Argument.String("directory").pipe(
      Argument.withSchema(Schema.NonEmptyString),
      Argument.withDescription("Path to a new project directory; its parent must exist"),
    ),
    template,
  },
  Effect.fn("CLI.new")(
    function* ({ directory, template }) {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
      const output = path.resolve(directory)
      const changeDirectory = `cd -- ${quoted(output)}`

      const skillSource = yield* Skill.source
      const source = path.join(skillSource, "corte", "templates", template)
      const files = yield* Effect.forEach((yield* fs.readDirectory(source)).sort(), (name) =>
        Effect.map(fs.readFileString(path.join(source, name)), (text) => ({ name, text })),
      )
      const packageRoot = path.dirname(skillSource)
      const distribution = packageFromCheckout ? path.join(packageRoot, "packages", "corte", "dist") : packageRoot
      const manifest = yield* fs.readFileString(path.join(distribution, "package.json")).pipe(
        Effect.mapError((error) =>
          packageFromCheckout && error.reason._tag === "NotFound"
            ? new ProjectInstallFailed({
                message: "Build the corte package before creating a project from a checkout",
                next: "bun run build",
              })
            : error,
        ),
        Effect.flatMap(Schema.decodeEffect(Manifest)),
      )

      const bun = (args: ReadonlyArray<string>, cwd: string) =>
        spawner.exitCode(ChildProcess.make(process.execPath, args, { cwd, stdin: "ignore", stderr: "inherit" }))

      // Pack both halves of a checkout. An optional dependency can be silently skipped
      // or resolve to an older binary on npm with the very same version.
      const packCheckout = Effect.gen(function* () {
        const host = yield* Native.nativePlatform
        const name = Native.nativePackageName(host)
        const directory = path.join(packageRoot, Native.nativeDirectory(host))
        if (manifest.optionalDependencies[name] !== manifest.version) {
          return yield* new ProjectInstallFailed({
            message: `The local corte build has no matching renderer for ${host}`,
            next: "Rebuild with bun run build on a supported platform",
          })
        }
        if (!(yield* fs.exists(path.join(directory, Native.nativeFilename)))) {
          return yield* new ProjectInstallFailed({
            message: `Build the local renderer for ${host} before creating a project from a checkout`,
            next: "bun run build:native",
          })
        }
        const staging = yield* fs.makeTempDirectoryScoped()
        const pack = Effect.fnUntraced(function* (pkg: string, cwd: string) {
          const archive = `${pkg}-${manifest.version}.tgz`
          const code = yield* bun(["pm", "pack", "--filename", path.join(staging, archive)], cwd)
          if (code !== 0) {
            return yield* new ProjectInstallFailed({
              message: `Could not pack ${pkg}: bun pm pack exited with code ${code}`,
              next: `cd -- ${quoted(cwd)} && bun pm pack --dry-run`,
            })
          }
          return archive
        })
        const library = yield* pack(packageName, distribution)
        const renderer = yield* pack(name, directory)
        return { staging, library, renderer, native: { [name]: `file:./${renderer}` } }
      })
      const local = packageFromCheckout ? yield* packCheckout : undefined

      // A non-recursive mkdir claims the destination without following symlinks or reusing a directory.
      yield* fs
        .makeDirectory(output)
        .pipe(
          Effect.mapError((error) =>
            error.reason._tag === "AlreadyExists"
              ? new ProjectExists({ message: `${output} already exists. Choose a new project directory.` })
              : error,
          ),
        )

      if (local !== undefined) {
        for (const file of [local.library, local.renderer]) {
          yield* fs.copyFile(path.join(local.staging, file), path.join(output, file))
        }
      }

      const film = template === "film"
      const { effect, "@effect/platform-bun": platform, ...optional } = manifest.peerDependencies
      const project = {
        private: true,
        type: "module",
        scripts: {
          preview: "corte preview Film.ts",
          render: "corte render Film.ts --output film.mp4 --loudness -14",
          check: "tsc --noEmit",
          ...(film ? { animatic: "./animatic.sh" } : {}),
        },
        dependencies: {
          [packageName]: local === undefined ? manifest.version : `file:./${local.library}`,
          // Require the archive even when Bun skips optional dependencies.
          ...local?.native,
          effect,
          "@effect/platform-bun": platform,
          ...(film ? Object.fromEntries(narratorPackages.map((name) => [name, optional[name]])) : {}),
        },
        // Resolve corte's transitive dependency to the same build, even if npm has that version.
        ...(local === undefined ? {} : { overrides: local.native }),
        devDependencies: { typescript: "^5.9.3", "@types/node": "^26.6.11" },
      }
      const entry = path.join(output, "Film.ts")
      for (const { name, text } of files) {
        const file = path.join(output, name)
        yield* fs.writeFileString(file, text, { flag: "wx" })
        // A script of the template's runs as a command.
        if (name.endsWith(".sh")) yield* fs.chmod(file, 0o755)
      }
      yield* fs.writeFileString(path.join(output, ".gitignore"), "/node_modules/\n/out/\n/film.mp4\n", { flag: "wx" })
      yield* fs.writeFileString(path.join(output, "package.json"), `${JSON.stringify(project, null, 2)}\n`, {
        flag: "wx",
      })

      yield* Console.error("Installing project dependencies…")
      const installSkill = "bunx corte install skill -s corte -y"
      const installFailed = (detail: string) =>
        new ProjectInstallFailed({
          message: `Created ${output}, but could not install its dependencies: ${detail}`,
          next: `${changeDirectory} && bun install && ${installSkill}`,
        })
      const code = yield* bun(["install"], output).pipe(Effect.mapError((error) => installFailed(error.message)))
      if (code !== 0) return yield* installFailed(`bun install exited with code ${code}`)

      const { placed } = yield* Skill.install(skillSource, { cwd: output, scope: "project", skills: ["corte"] }).pipe(
        Effect.mapError(
          (error) =>
            new ProjectSkillInstallFailed({
              message: `Created ${output}, but could not install the corte skill: ${error.message}`,
              next: `${changeDirectory} && ${installSkill}`,
            }),
        ),
      )
      const skills = [...new Set(placed.map(({ path }) => path))]
      // The film's narrator speaks once its model is downloaded, into corte's cache.
      const next = `${changeDirectory} && ${film ? "bunx corte install speech kokoro && " : ""}bun run preview`
      yield* say({ directory: output, entry, skills, next }, [
        `Created ${output}`,
        ...skills.map((folder) => `Installed the corte skill in ${folder}`),
        `Next: ${next}`,
      ])
    },
    Effect.scoped,
    answering,
  ),
).pipe(
  Command.withDescription("Create a new corte project and install its dependencies and coding skill"),
  Command.withExamples([
    { command: "corte new my-film", description: "Start a project with one animated shot" },
    {
      command: "corte new my-film --template film",
      description: "Start from a film of four shots: tempo map, scripts, narrator, score, captions, animatic",
    },
  ]),
)
