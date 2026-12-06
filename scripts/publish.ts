import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Console, Effect, FileSystem, Path, Schema, Stdio } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { corte, platforms } from "./packages.ts"

// Publishes what npm doesn't have yet: the platform packages first, so corte never points at a
// native build npm doesn't have; corte from dist/, where `bun run build` writes its manifest. npm
// publishes rather than Bun: in the release workflow it signs in with the workflow's own identity
// (trusted publishing), and here with npm's login, asking for the second factor in the browser.
//   bun scripts/publish.ts            publishes
//   bun scripts/publish.ts --stage    stages instead, as the release workflow does: nothing is
//                                     public until a maintainer approves each package with 2FA,
//                                     the platform packages before corte
const order = [...platforms, `${corte}/dist`]

const Manifest = Schema.fromJsonString(Schema.Struct({ name: Schema.String, version: Schema.String }))

class PublishError extends Schema.TaggedError<PublishError>()("PublishError", { message: Schema.String }) {}

const publish = Effect.fn("Publish.package")(function* (directory: string, stage: boolean) {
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
  const command = stage ? ["stage", "publish", "--access", "public"] : ["publish", "--access", "public"]
  const status = yield* spawner.exitCode(ChildProcess.make("npm", command, { cwd: directory }))
  if (status !== 0) {
    return yield* new PublishError({ message: `npm ${command.join(" ")} failed for ${name}@${version}` })
  }
  yield* Console.log(`${stage ? "Staged" : "Published"} ${name}@${version}`)
})

const program = Effect.gen(function* () {
  const stage = (yield* (yield* Stdio.Stdio).args).includes("--stage")
  yield* Effect.forEach(order, (directory) => publish(directory, stage), { discard: true })
})

BunRuntime.runMain(program.pipe(Effect.provide(BunServices.layer)))
