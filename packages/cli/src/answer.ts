import * as Console from "effect/Console"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as CliOutput from "effect/cli/CliOutput"
import * as Cards from "./cards.ts"
import * as Monitor from "./monitor.ts"
import { Json, say } from "./report.ts"
import type * as Screen from "./screen.ts"
import type * as Terminal from "./terminal.ts"
import * as Thumbnail from "./thumbnail.ts"

// How a command answers a person at a terminal: what it drew, a card in colour, in place of the
// lines a program reads. With --json, or without a terminal, the answer is as it always was.

/**
 * Answers with `result` under --json; at a terminal, with the lines `card` draws for its width and
 * height; else with `lines`.
 */
export const answer = Effect.fnUntraced(function* <Answer extends object, R>(
  result: Answer,
  lines: ReadonlyArray<string>,
  card: (ink: Screen.Ink, terminal: Shows) => Effect.Effect<ReadonlyArray<string>, never, R>,
) {
  if (yield* Json) return yield* say(result, lines)
  const { answer: ink, pictures } = yield* Monitor.detect
  if (!ink.color) return yield* say(result, lines)
  for (const line of yield* card(ink, { ...(yield* Monitor.answerSize), pictures })) yield* Console.log(line)
})

/** What the terminal an answer goes to shows: its size in cells, and how it draws a picture. */
export interface Shows {
  readonly columns: number
  readonly rows: number
  readonly pictures: Terminal.Pictures
}

/**
 * A PNG in `columns × rows` cells, as this terminal draws it best: itself, at its resolution, or
 * in half blocks. Nothing if it can't be read.
 */
export const shown = Effect.fnUntraced(function* (
  png: Uint8Array,
  fits: { readonly columns: number; readonly rows: number },
  pictures: Terminal.Pictures,
) {
  if (pictures === "blocks") {
    const picture = yield* Thumbnail.fromPng(png, fits.columns * 4)
    return Option.map(picture, (each): Cards.Shown => ({ _tag: "Blocks", picture: each, ...fits }))
  }
  // Pixels enough for a dense screen, about 20 to a cell across.
  const image = yield* Thumbnail.atMost(png, fits.columns * 20)
  return Option.map(image, (each): Cards.Shown => ({ _tag: "Image", protocol: pictures, png: each, ...fits }))
})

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

// A message as text and nothing else: a terminal would act on a control character in it.
const printable = (text: string) =>
  Array.from(text)
    .filter((character) => character === "\n" || (character >= " " && character !== "\u007f"))
    .join("")

/** What went wrong, read back from the message `answering` writes: the problem, what to do next, what to ask first. */
export const parseProblem = (message: string) => {
  const lines = printable(message).split("\n")
  const after = (prefix: string) => lines.find((line) => line.startsWith(prefix))?.slice(prefix.length)
  return {
    message: lines.filter((line) => !line.startsWith("Next: ") && !line.startsWith("Ask first: ")).join("\n"),
    next: after("Next: "),
    ask: after("Ask first: "),
  }
}

/** How the CLI writes an error: as a card at a terminal, as Effect's CLI writes it elsewhere. */
export const formatter = Effect.gen(function* () {
  const { ink } = yield* Monitor.detect
  const base = CliOutput.defaultFormatter({ colors: ink.color })
  if (!ink.color) return base
  const { columns } = yield* Monitor.size
  const formatted: CliOutput.Formatter = {
    formatHelpDoc: base.formatHelpDoc,
    formatCliError: base.formatCliError,
    formatVersion: base.formatVersion,
    formatError: (error) => Cards.problem(ink, columns, parseProblem(error.message)).join("\n"),
    formatErrors: (errors) =>
      errors.flatMap((error) => Cards.problem(ink, columns, parseProblem(error.message))).join("\n"),
  }
  return formatted
})
