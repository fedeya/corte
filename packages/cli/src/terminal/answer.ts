import * as Config from "effect/Config"
import * as Console from "effect/Console"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as Stdio from "effect/Stdio"
import * as CliOutput from "effect/cli/CliOutput"
import type * as Cards from "./cards/index.ts"
import * as Monitor from "./monitor.ts"
import { Json, say, shownErrors } from "./report.ts"
import { Terminal } from "./terminal.ts"

// How a command answers a person at a terminal: a card in the scrollback, in place of the lines a
// program reads. With --json, or without a terminal, the answer is as it always was.

/** Answers with `result` under --json; at a terminal, with the card `card` makes; else with `lines`. */
export const answer = Effect.fnUntraced(function* <Answer extends object, R>(
  result: Answer,
  lines: ReadonlyArray<string>,
  card: Effect.Effect<Cards.Shown, never, R>,
) {
  if (yield* Json) return yield* say(result, lines)
  if (!(yield* Monitor.detect).cards) return yield* say(result, lines)
  const terminal = yield* Terminal
  if (!(yield* terminal.leave(yield* card))) yield* say(result, lines)
})

/** A PNG's size, from its header; nothing if it isn't one. */
export const pngSize = (png: Uint8Array) => {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (png.length < 24 || signature.some((byte, index) => png[index] !== byte)) return Option.none()
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  return Option.some({ width: view.getUint32(16), height: view.getUint32(20) })
}

/** A PNG for a card, with its size; nothing if it isn't one. */
export const picture = (png: Uint8Array) => Option.map(pngSize(png), (size) => ({ png, ...size }))

/** A path as a person reads it: from the working folder, when it's in it. */
export const near = Effect.fnUntraced(function* (file: string) {
  const path = yield* Path.Path
  const relative = path.relative(path.resolve("."), file)
  return relative.startsWith("..") || path.isAbsolute(relative) ? file : relative
})

/** A file a command wrote: as a person reads it, as a link a terminal opens, and how big it is. */
export const written = Effect.fnUntraced(function* (output: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const size = yield* fs.stat(output).pipe(
    Effect.map((info) => Number(info.size)),
    Effect.orElseSucceed(() => undefined),
  )
  return { shown: yield* near(output), url: `file://${path.resolve(output)}`, ...(size === undefined ? {} : { size }) }
})

/**
 * How the CLI writes an error: as Effect's CLI writes it, in colour at a terminal, and not again
 * when the command already left it as a card.
 */
export const formatter = Effect.gen(function* () {
  const { mode } = yield* Monitor.detect
  const plain = yield* Config.option(Config.String("NO_COLOR")).pipe(
    Effect.map(Option.exists((value) => value !== "")),
    Effect.orElseSucceed(() => false),
  )
  const base = CliOutput.defaultFormatter({ colors: mode === "live" && !plain })
  const formatted: CliOutput.Formatter = {
    formatHelpDoc: base.formatHelpDoc,
    formatCliError: base.formatCliError,
    formatVersion: base.formatVersion,
    formatError: (error) => (shownErrors.has(error) ? "" : base.formatError(error)),
    formatErrors: base.formatErrors,
  }
  return formatted
})

// Parse errors happen before Effect provides the global flag settings to a command.
export const presenter = Effect.gen(function* () {
  const args = yield* (yield* Stdio.Stdio).args
  const end = args.indexOf("--")
  if (!args.slice(0, end < 0 ? args.length : end).some((arg) => arg === "--json" || arg === "--json=true")) {
    return CliOutput.defaultPresenter
  }
  const plain = CliOutput.defaultFormatter({ colors: false })
  const json: CliOutput.Presenter = {
    present: (event) => {
      if (event._tag === "Version") return Console.log(JSON.stringify({ ok: true, version: event.version }))
      if (event._tag === "Help" && event.reason === "Requested") {
        return Console.log(JSON.stringify({ ok: true, help: plain.formatHelpDoc(event.helpDoc) }))
      }
      const message =
        event._tag === "InvalidInvocation" ? plain.formatErrors(event.errors) : plain.formatHelpDoc(event.helpDoc)
      return Console.log(JSON.stringify({ ok: false, code: "invalid_invocation", message }))
    },
  }
  return json
})
