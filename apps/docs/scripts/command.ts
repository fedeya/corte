import { Data, Effect, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

// The docs' scripts run FFmpeg and corte through Effect's ChildProcessSpawner.

/** A command failed: what it printed says why. */
export class CommandError extends Data.TaggedError("CommandError")<{
  readonly command: string
  readonly code: number
  readonly output: string
  readonly message: string
}> {}

/** Runs a command to its end, and fails with what it printed when it doesn't exit with 0. */
export const run = (command: string, args: ReadonlyArray<string>) =>
  Effect.scoped(
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
      const child = yield* spawner.spawn(ChildProcess.make(command, [...args]))
      const [output, code] = yield* Effect.all([Stream.mkString(Stream.decodeText(child.all)), child.exitCode], {
        concurrency: 2,
      })
      if (code !== 0) {
        const line = `${command} ${args.join(" ")}`
        return yield* new CommandError({
          command: line,
          code,
          output,
          message: `${line} exited with ${code}:\n${output}`,
        })
      }
    }),
  )
