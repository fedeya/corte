import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Console, Effect, FileSystem, Path, Schema, Stdio } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { corte, natives } from "./packages.ts"

// Publishes what npm doesn't have yet: the platform packages first, so corte never points at a
// native build npm doesn't have; corte from dist/, where `bun run build` writes its manifest. It
// publishes nothing unless every platform's addon is in its package (a Mac builds only the macOS
// ones: the Natives workflow builds them all, and keeps them as artifacts). npm
// publishes rather than Bun: in the release workflow it signs in with the workflow's own identity
// (trusted publishing), and here with npm's login, asking for the second factor in the browser.
//   bun scripts/publish.ts            publishes
//   bun scripts/publish.ts --stage    stages instead, as the release workflow does: nothing is
//                                     public until a maintainer approves each package with 2FA,
//                                     the platform packages before corte
// A staged version isn't on npm, and staging it again fails, as npm counts it taken; the workflow's
// token can't list what's staged either. So each package is tagged `<name>@<version>` on GitHub as
// it's staged, and a run that failed partway, run again, skips what it tagged. Rejecting a staged
// version on npm means deleting its tag to stage it again.
const order = [...natives.map(({ directory }) => directory), `${corte}/dist`]

class PublishError extends Schema.TaggedError<PublishError>()("PublishError", { message: Schema.String }) {}

/** Fails, naming them, if any native package lacks its addon: npm would take it empty. */
const everyAddon = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const missing = yield* Effect.filter(natives, ({ addon, directory }) =>
    Effect.map(fs.exists(path.join(directory, addon.file)), (exists) => !exists),
  )
  if (missing.length > 0) {
    return yield* new PublishError({
      message: `no addon in ${missing.map(({ name }) => name).join(", ")}: a release ships every platform's, as the Release workflow builds them`,
    })
  }
})

const Manifest = Schema.fromJsonString(Schema.Struct({ name: Schema.String, version: Schema.String }))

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
  const tag = `${name}@${version}`
  const git = (args: ReadonlyArray<string>, options: { readonly quiet?: boolean } = {}) =>
    spawner.exitCode(
      ChildProcess.make("git", args, options.quiet === true ? { stdout: "ignore", stderr: "ignore" } : {}),
    )
  if (
    stage &&
    (yield* git(["ls-remote", "--exit-code", "--tags", "origin", `refs/tags/${tag}`], { quiet: true })) === 0
  ) {
    return yield* Console.log(`${tag} is tagged: it is staged, waiting for a maintainer to approve it on npm`)
  }
  const command = stage ? ["stage", "publish", "--access", "public"] : ["publish", "--access", "public"]
  const status = yield* spawner.exitCode(ChildProcess.make("npm", command, { cwd: directory }))
  if (status !== 0) {
    return yield* new PublishError({ message: `npm ${command.join(" ")} failed for ${name}@${version}` })
  }
  yield* Console.log(`${stage ? "Staged" : "Published"} ${name}@${version}`)
  if (!stage) return
  const tagged = (yield* git(["tag", tag])) === 0 && (yield* git(["push", "origin", `refs/tags/${tag}`])) === 0
  if (!tagged) {
    return yield* new PublishError({
      message: `${tag} is staged but couldn't be tagged: tag it on GitHub before running the release again, or it stages again and fails`,
    })
  }
})

const program = Effect.gen(function* () {
  const stage = (yield* (yield* Stdio.Stdio).args).includes("--stage")
  yield* everyAddon
  yield* Effect.forEach(order, (directory) => publish(directory, stage), { discard: true })
})

BunRuntime.runMain(program.pipe(Effect.provide(BunServices.layer)))
