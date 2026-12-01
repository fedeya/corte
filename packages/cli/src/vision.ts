import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import * as Stream from "effect/Stream"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"

// Apple's Vision, through `native/vision.swift`, which ships as source and runs with `swift -O`.
// The services that see with it, Cutout and Faces, each make a helper once per layer.

/** Vision couldn't run here, or refused the picture. */
export class VisionFailed extends Schema.TaggedError<VisionFailed>()("VisionFailed", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

/** What the helper printed, and its exit code: 0, or 3 when it found nothing. */
export interface Answer {
  readonly stdout: string
  readonly code: 0 | 3
}

/** The helper, its platform's services captured: which platform this is, and how to run it. */
export const helper = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const platform = `${process.platform}-${process.arch}`
  const here = path.dirname(yield* path.fromFileUrl(new URL(import.meta.url)))
  // Beside the CLI once published, in packages/cli/native in a checkout.
  const source = yield* Effect.cached(
    Effect.gen(function* () {
      const candidates = [path.join(here, "native", "vision.swift"), path.resolve(here, "..", "native", "vision.swift")]
      for (const candidate of candidates) {
        if (yield* fs.exists(candidate).pipe(Effect.orElseSucceed(() => false))) return candidate
      }
      return yield* new VisionFailed({ message: "This copy of corte has no native/vision.swift: reinstall corte" })
    }),
  )
  const run = Effect.fn("Vision.run")(function* (args: ReadonlyArray<string>) {
    if (!platform.startsWith("darwin-")) {
      return yield* new VisionFailed({ message: `Apple's Vision runs on macOS only, not ${platform}` })
    }
    const child = yield* spawner
      .spawn(ChildProcess.make("swift", ["-O", yield* source, ...args], { stdin: "ignore" }))
      .pipe(
        Effect.mapError(
          (cause) =>
            new VisionFailed({
              message: "Vision needs Swift: install Xcode's command line tools with xcode-select --install",
              cause,
            }),
        ),
      )
    const [stdout, stderr, code] = yield* Effect.all(
      [
        child.stdout.pipe(Stream.decodeText(), Stream.mkString),
        child.stderr.pipe(Stream.decodeText(), Stream.mkString),
        child.exitCode,
      ],
      { concurrency: "unbounded" },
    ).pipe(Effect.mapError((cause) => new VisionFailed({ message: "Vision stopped halfway", cause })))
    if (code === 0 || code === 3) {
      const answer: Answer = { stdout: stdout.trim(), code: code === 0 ? 0 : 3 }
      return answer
    }
    // The helper's own lines say what went wrong; anything else is Swift's, such as a compile error.
    const lines = stderr.trim().split("\n")
    const said = lines.filter((line) => line.startsWith("vision: ")).map((line) => line.slice("vision: ".length))
    return yield* new VisionFailed({
      message: said.length > 0 ? said.join("\n") : `Vision failed (exit code ${code}):\n${lines.slice(-12).join("\n")}`,
    })
  }, Effect.scoped)
  return { platform, run }
})
