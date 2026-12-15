import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Console, Effect, FileSystem, Path, Schedule, Schema } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { addon, corte, natives } from "./packages.ts"

// Publishes what npm doesn't have yet: the platform packages first, so corte never points at a
// native build npm doesn't have; corte from dist/, where `bun run build` writes its manifest. It
// requires the addon for every platform (a Mac builds only the macOS
// ones: the Natives workflow builds them all, and keeps them as artifacts). npm publishes rather
// than Bun: in the release workflow it signs in with the workflow's own identity (trusted
// publishing), and here with npm's login, asking for the second factor in the browser. Run again
// after a failure, it skips what it published.
//   bun scripts/publish.ts
const Manifest = Schema.fromJsonString(Schema.Struct({ name: Schema.String, version: Schema.String }))

class PublishError extends Schema.TaggedError<PublishError>()("PublishError", { message: Schema.String }) {}

/** Fails with the path of each missing addon before publishing any package. */
const everyAddon = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const files = natives.map(({ directory }) => path.join(directory, addon.file))
  const missing = yield* Effect.filter(files, (file) => Effect.map(fs.exists(file), (exists) => !exists))
  if (missing.length > 0) {
    return yield* new PublishError({ message: `missing native builds: ${missing.join(", ")}` })
  }
})

const read = Effect.fn("Publish.read")(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const { name, version } = yield* Schema.decodeEffect(Manifest)(
    yield* fs.readFileString(path.join(directory, "package.json")),
  )
  return { directory, spec: `${name}@${version}` }
})

type Package = Effect.Success<ReturnType<typeof read>>

// npm can accept a publish and spend several minutes scanning it before the version is available.
// Submit the whole batch first so the scans overlap. Only the registry reads are retried.
export const release = <E>(
  platforms: ReadonlyArray<Package>,
  library: Package,
  npm: {
    readonly listed: (spec: string) => Effect.Effect<boolean, E>
    readonly publish: (directory: string) => Effect.Effect<boolean, E>
  },
) => {
  const submit = Effect.fnUntraced(function* ({ directory, spec }: Package) {
    if (yield* npm.listed(spec)) {
      yield* Console.log(`${spec} is already on npm`)
      return
    }
    if (!(yield* npm.publish(directory))) return yield* new PublishError({ message: `npm publish failed for ${spec}` })
    yield* Console.log(`Waiting for npm to list ${spec}`)
    return spec
  })
  const available = Effect.fnUntraced(
    function* (spec: string | undefined) {
      if (spec === undefined) return
      if (!(yield* npm.listed(spec))) {
        return yield* new PublishError({
          message: `${spec} is still unavailable. Check its status on npm before rerunning the release.`,
        })
      }
      yield* Console.log(`Published ${spec}`)
    },
    Effect.retry({ schedule: Schedule.spaced("30 seconds"), times: 40 }),
  )
  return Effect.gen(function* () {
    const pending = yield* Effect.forEach(platforms, submit)
    yield* Effect.forEach(pending, available, { concurrency: "unbounded", discard: true })
    yield* available(yield* submit(library))
  })
}

const program = Effect.gen(function* () {
  yield* everyAddon
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const platforms = yield* Effect.forEach(natives, ({ directory }) => read(directory))
  const library = yield* read(`${corte}/dist`)
  yield* release(platforms, library, {
    listed: (spec) =>
      spawner
        .exitCode(
          ChildProcess.make("npm", ["view", spec, "version", "--prefer-online"], {
            stdout: "ignore",
            stderr: "ignore",
          }),
        )
        .pipe(Effect.map((status) => status === 0)),
    publish: (cwd) =>
      spawner
        .exitCode(ChildProcess.make("npm", ["publish", "--access", "public"], { cwd }))
        .pipe(Effect.map((status) => status === 0)),
  })
})

if (import.meta.main) BunRuntime.runMain(program.pipe(Effect.provide(BunServices.layer)))
