import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Console, Effect, FileSystem, Path, Schema } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { corte, natives } from "./packages.ts"

// Whether the repo's version needs a release drafted, asked by the release workflow after each
// push to main: while a package of it isn't on npm and GitHub has no release v<version> yet, draft
// or published. Publishing the draft is what publishes the packages on npm.
// Prints `draft=true` or `draft=false`, for $GITHUB_OUTPUT, and why on stderr.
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
  const corteManifest = yield* read(corte)
  const { version } = corteManifest
  const packages = [...platformPackages, corteManifest]
  const missing = yield* Effect.filter(packages, ({ name, version }) =>
    Effect.map(succeeds("npm", ["view", `${name}@${version}`, "version"]), (listed) => !listed),
  )
  if (missing.length === 0) {
    yield* Console.error(`corte ${version} is on npm`)
    return yield* Console.log("draft=false")
  }
  const tag = `v${version}`
  if (yield* succeeds("gh", ["release", "view", tag])) {
    yield* Console.error(`${tag} has a release on GitHub: publishing it publishes corte ${version} on npm`)
    return yield* Console.log("draft=false")
  }
  for (const { name, version } of missing) yield* Console.error(`${name}@${version} is not on npm`)
  yield* Console.log("draft=true")
})

BunRuntime.runMain(program.pipe(Effect.provide(BunServices.layer)))
