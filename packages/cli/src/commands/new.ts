import { packageName } from "@corte/core/internal/package-name"
import * as Console from "effect/Console"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import * as Argument from "effect/cli/Argument"
import * as Command from "effect/cli/Command"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"
import * as Skill from "../skill.ts"
import { answering, quoted, say } from "../terminal/report.ts"

const Manifest = Schema.fromJsonString(
  Schema.Struct({
    name: Schema.Literal(packageName),
    version: Schema.String,
    peerDependencies: Schema.Struct({ effect: Schema.String, "@effect/platform-bun": Schema.String }),
  }),
)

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
  },
  Effect.fn("CLI.new")(
    function* ({ directory }) {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
      const output = path.resolve(directory)
      const changeDirectory = `cd -- ${quoted(output)}`

      const skillSource = yield* Skill.source
      const starter = path.join(skillSource, "corte", "templates", "starter")
      const [film, tsconfig] = yield* Effect.all([
        fs.readFileString(path.join(starter, "Film.ts")),
        fs.readFileString(path.join(starter, "tsconfig.json")),
      ])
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

      // A checkout needs a tarball so the build resolves its peers in the new project.
      const archive = `${packageName}-${manifest.version}.tgz`
      const staging = packageFromCheckout ? yield* fs.makeTempDirectoryScoped() : undefined
      if (staging !== undefined) {
        const code = yield* bun(["pm", "pack", "--destination", staging], distribution)
        if (code !== 0) {
          return yield* new ProjectInstallFailed({
            message: `Could not pack the local corte build: bun pm pack exited with code ${code}`,
            next: `cd -- ${quoted(distribution)} && bun pm pack --dry-run`,
          })
        }
      }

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

      if (staging !== undefined) yield* fs.copyFile(path.join(staging, archive), path.join(output, archive))

      const project = {
        private: true,
        type: "module",
        scripts: {
          preview: "corte preview Film.ts",
          render: "corte render Film.ts --output film.mp4",
          check: "tsc --noEmit",
        },
        dependencies: {
          [packageName]: staging === undefined ? manifest.version : `file:./${archive}`,
          ...manifest.peerDependencies,
        },
        devDependencies: { typescript: "^5.9.3", "@types/node": "^26.6.11" },
      }
      const entry = path.join(output, "Film.ts")
      yield* fs.writeFileString(entry, film, { flag: "wx" })
      yield* fs.writeFileString(path.join(output, "tsconfig.json"), tsconfig, { flag: "wx" })
      yield* fs.writeFileString(path.join(output, ".gitignore"), "/node_modules/\n/film.mp4\n", { flag: "wx" })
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
      const next = `${changeDirectory} && bun run preview`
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
  Command.withExamples([{ command: "corte new my-film", description: "Start a project with one animated shot" }]),
)
