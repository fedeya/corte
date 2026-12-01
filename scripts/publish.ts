import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Console, Effect, FileSystem, Path, Schema } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

// The platform packages first, so corte never points at a native build npm doesn't have yet.
// corte publishes from dist/, where `bun run build` writes its manifest.
const order = ["packages/skia-darwin-arm64", "packages/space-darwin-arm64", "packages/corte/dist"]

const Manifest = Schema.fromJsonString(Schema.Struct({ name: Schema.String, version: Schema.String }))

class PublishError extends Schema.TaggedError<PublishError>()("PublishError", { message: Schema.String }) {}

const publish = Effect.fn("Publish.package")(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const { name, version } = yield* Schema.decodeUnknownEffect(Manifest)(
    yield* fs.readFileString(path.join(directory, "package.json")),
  )
  const listed = yield* spawner.exitCode(
    ChildProcess.make("npm", ["view", `${name}@${version}`, "version"], { stdout: "ignore", stderr: "ignore" }),
  )
  if (listed === 0) return yield* Console.log(`${name}@${version} is already on npm`)
  const status = yield* spawner.exitCode(
    ChildProcess.make("bun", ["publish", "--access", "public"], { cwd: directory }),
  )
  if (status !== 0) return yield* new PublishError({ message: `bun publish failed for ${name}@${version}` })
  yield* Console.log(`Published ${name}@${version}`)
})

BunRuntime.runMain(Effect.forEach(order, publish, { discard: true }).pipe(Effect.provide(BunServices.layer)))
