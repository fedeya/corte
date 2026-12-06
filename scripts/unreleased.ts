import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Console, Effect, FileSystem, Path, Schema } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { corte, npmName, platforms } from "./packages.ts"

// Whether the versions in the repo are on npm yet, before anything is built: the release workflow
// asks it on Linux, and starts the macOS runner that builds and publishes only when one is missing.
// Prints `publish=true` or `publish=false`, for $GITHUB_OUTPUT, and what is missing on stderr.
//   bun scripts/unreleased.ts >> "$GITHUB_OUTPUT"

const Manifest = Schema.fromJsonString(Schema.Struct({ name: Schema.String, version: Schema.String }))

const program = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const root = path.resolve(import.meta.dirname, "..")
  const read = (directory: string) =>
    Effect.flatMap(fs.readFileString(path.join(root, directory, "package.json")), Schema.decodeEffect(Manifest))
  const natives = yield* Effect.forEach(platforms, read)
  // The repo's manifest names corte for the workspace; npm knows it by npmName.
  const { version } = yield* read(corte)
  const packages = [...natives, { name: npmName, version }]
  const missing = yield* Effect.filter(packages, ({ name, version }) =>
    Effect.map(
      spawner.exitCode(
        ChildProcess.make("npm", ["view", `${name}@${version}`, "version"], { stdout: "ignore", stderr: "ignore" }),
      ),
      (status) => status !== 0,
    ),
  )
  for (const { name, version } of missing) yield* Console.error(`${name}@${version} is not on npm`)
  yield* Console.log(`publish=${missing.length > 0}`)
})

BunRuntime.runMain(program.pipe(Effect.provide(BunServices.layer)))
