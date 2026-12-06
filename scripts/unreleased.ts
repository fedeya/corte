import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Console, Effect, FileSystem, Path, Schema } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { corte, natives, npmName } from "./packages.ts"

// Whether the repo's version still has to go to npm, asked before anything is built: the release
// workflow asks it on Linux, and starts the runners that build and stage only when it does. A
// version has to go while a package of it isn't on npm and the workflow hasn't tagged it yet: the
// workflow tags a version once it has staged it, and a staged version isn't on npm until a
// maintainer approves it.
// Prints `publish=true` or `publish=false`, for $GITHUB_OUTPUT, and why on stderr.
//   bun scripts/unreleased.ts >> "$GITHUB_OUTPUT"

const Manifest = Schema.fromJsonString(Schema.Struct({ name: Schema.String, version: Schema.String }))

const program = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const root = path.resolve(import.meta.dirname, "..")
  const read = (directory: string) =>
    Effect.flatMap(fs.readFileString(path.join(root, directory, "package.json")), Schema.decodeEffect(Manifest))
  const succeeds = (command: string, args: ReadonlyArray<string>) =>
    Effect.map(
      spawner.exitCode(ChildProcess.make(command, args, { stdout: "ignore", stderr: "ignore" })),
      (status) => status === 0,
    )
  const platformPackages = yield* Effect.forEach(natives, ({ directory }) => read(directory))
  // The repo's manifest names corte for the workspace; npm knows it by npmName.
  const { version } = yield* read(corte)
  const packages = [...platformPackages, { name: npmName, version }]
  const missing = yield* Effect.filter(packages, ({ name, version }) =>
    Effect.map(succeeds("npm", ["view", `${name}@${version}`, "version"]), (listed) => !listed),
  )
  if (missing.length === 0) return yield* Console.log("publish=false")
  const tag = `v${version}`
  if (yield* succeeds("git", ["ls-remote", "--exit-code", "--tags", "origin", `refs/tags/${tag}`])) {
    yield* Console.error(`${tag} is tagged: it is staged, waiting for a maintainer to approve it on npm`)
    return yield* Console.log("publish=false")
  }
  for (const { name, version } of missing) yield* Console.error(`${name}@${version} is not on npm`)
  yield* Console.log("publish=true")
})

BunRuntime.runMain(program.pipe(Effect.provide(BunServices.layer)))
