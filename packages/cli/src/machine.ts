import * as Effect from "effect/Effect"
import * as Stream from "effect/Stream"
import * as ChildProcess from "effect/process/ChildProcess"
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner"

// Running another program to its end, for the generators that are programs of the user's.

/** What a finished program printed, and how it ended. */
export interface Ran {
  readonly stdout: string
  readonly stderr: string
  readonly code: number
}

/** Runs a program to its end, collecting both of its outputs. Fails only when it can't start. */
export const run = Effect.fnUntraced(function* (
  command: string,
  args: ReadonlyArray<string>,
  options: { readonly cwd?: string } = {},
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const child = yield* spawner.spawn(ChildProcess.make(command, args, { ...options, stdin: "ignore" }))
  const [stdout, stderr] = yield* Effect.all(
    [child.stdout.pipe(Stream.decodeText(), Stream.mkString), child.stderr.pipe(Stream.decodeText(), Stream.mkString)],
    { concurrency: 2 },
  )
  const code = yield* child.exitCode
  const ran: Ran = { stdout, stderr, code }
  return ran
}, Effect.scoped)

/** The last lines of what a program said, to show when it failed. */
export const tail = (text: string, lines = 12) => text.trim().split("\n").slice(-lines).join("\n")
