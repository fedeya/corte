import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Console, Effect, FileSystem, Path, Schema } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { addons, corte, natives } from "./packages.ts"

// Publishes what npm doesn't have yet: the platform packages first, so corte never points at a
// native build npm doesn't have; corte from dist/, where `bun run build` writes its manifest. It
// publishes nothing unless both addons are in every platform's package (a Mac builds only the macOS
// ones: the Natives workflow builds them all, and keeps them as artifacts). npm publishes rather
// than Bun: in the release workflow it signs in with the workflow's own identity (trusted
// publishing), and here with npm's login, asking for the second factor in the browser. Run again
// after a failure, it skips what it published.
//   bun scripts/publish.ts
const order = [...natives.map(({ directory }) => directory), `${corte}/dist`]

const Manifest = Schema.fromJsonString(Schema.Struct({ name: Schema.String, version: Schema.String }))

class PublishError extends Schema.TaggedError<PublishError>()("PublishError", { message: Schema.String }) {}

/** Fails with the path of each missing addon before publishing any package. */
const everyAddon = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const files = natives.flatMap(({ directory }) => addons.map(({ file }) => path.join(directory, file)))
  const missing = yield* Effect.filter(files, (file) => Effect.map(fs.exists(file), (exists) => !exists))
  if (missing.length > 0) {
    return yield* new PublishError({
      message: `missing addons: ${missing.join(", ")}. A release ships both addons for every platform.`,
    })
  }
})

const publish = Effect.fn("Publish.package")(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const { name, version } = yield* Schema.decodeEffect(Manifest)(
    yield* fs.readFileString(path.join(directory, "package.json")),
  )
  const listed = yield* spawner.exitCode(
    ChildProcess.make("npm", ["view", `${name}@${version}`, "version"], { stdout: "ignore", stderr: "ignore" }),
  )
  if (listed === 0) return yield* Console.log(`${name}@${version} is already on npm`)
  const status = yield* spawner.exitCode(
    ChildProcess.make("npm", ["publish", "--access", "public"], { cwd: directory }),
  )
  if (status !== 0) return yield* new PublishError({ message: `npm publish failed for ${name}@${version}` })
  yield* Console.log(`Published ${name}@${version}`)
})

const program = Effect.gen(function* () {
  yield* everyAddon
  yield* Effect.forEach(order, publish, { discard: true })
})

BunRuntime.runMain(program.pipe(Effect.provide(BunServices.layer)))
