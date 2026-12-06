import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as Reading from "@corte/core/internal/reading"
import * as SpeechInstall from "@corte/core/internal/speech-install"
import * as Find from "./find.ts"
import * as Media from "./media.ts"

// Reading the text on a recording's frames, for `corte find --text`, with a PP-OCRv6 reader that
// `corte install reading` downloads: the same on every machine. Each line read comes with its box in
// the picture's pixels, and the box of the words looked for when it holds them, from where each of
// its characters was read.

const megabytes = (name: Reading.Name) =>
  Math.round((SpeechInstall.readers.find((reader) => reader.name === name)?.size ?? 0) / 1e6)

/** No reader is installed, or not the one asked for. */
export class ReaderMissingError extends Schema.TaggedError<ReaderMissingError>("corte/cli/ReaderMissingError")(
  "ReaderMissingError",
  { reader: Schema.optional(Reading.Name) },
) {
  override get message(): string {
    return this.reader === undefined
      ? `corte find --text reads with a model that isn't installed: corte install reading, which asks which, ${SpeechInstall.readers
          .map((reader) => `${reader.name} (${megabytes(reader.name)} MB${reader.recommended ? ", recommended" : ""})`)
          .join(" or ")}`
      : `The reader ${this.reader} (${megabytes(this.reader)} MB) isn't installed: corte install reading ${this.reader}`
  }

  get next(): string {
    return this.reader === undefined ? "corte install reading" : `corte install reading ${this.reader}`
  }
}

/** The reader failed on a picture. */
export class ReadingError extends Schema.TaggedError<ReadingError>("corte/cli/ReadingError")("ReadingError", {
  reader: Reading.Name,
  reason: Schema.String,
}) {
  override get message(): string {
    return `${this.reader} couldn't read the frames: ${this.reason}`
  }
}

/**
 * The reader to read with: the one asked for, when it's installed; else the first installed, the
 * recommended one first.
 */
export const chosen = Effect.fn("Ocr.chosen")(function* (asked: Reading.Name | undefined) {
  if (asked !== undefined) {
    return (yield* SpeechInstall.readerInstalled(asked)) ? asked : yield* new ReaderMissingError({ reader: asked })
  }
  for (const reader of SpeechInstall.readers) {
    if (yield* SpeechInstall.readerInstalled(reader.name)) return reader.name
  }
  return yield* new ReaderMissingError({})
})

/**
 * A line as `corte find` keeps it: moved by `offset`, where the picture was cut from a bigger one,
 * with the box of each place it says `wanted`, from the first of those characters to the last.
 */
export const lineOf = (
  line: Reading.Line,
  wanted: string,
  offset: { readonly left: number; readonly top: number },
): Find.Line => {
  // In whole pixels of the picture: the reader's are no finer than that.
  const moved = (box: Find.Box): Find.Box => ({
    left: Math.round(box.left + offset.left),
    top: Math.round(box.top + offset.top),
    right: Math.round(box.right + offset.left),
    bottom: Math.round(box.bottom + offset.top),
  })
  // Compared as `corte find` compares, accents aside, character by character: each character with
  // where it starts in the text.
  const texts = line.characters.map((character) => Find.folded(character.text))
  const starts = texts.map((_, index) => texts.slice(0, index).join("").length)
  const matched: Array<Find.Box> = []
  for (const found of texts.join("").matchAll(new RegExp(Find.patternOf(wanted), "giu"))) {
    const covered = line.characters.filter((_, index) => {
      const start = starts[index] ?? 0
      return start < found.index + found[0].length && start + (texts[index]?.length ?? 0) > found.index
    })
    const first = covered[0]
    const last = covered.at(-1)
    if (first === undefined || last === undefined) continue
    // A character is read past its left edge: a match from the line's start starts where the line
    // does, and one to its end ends there.
    const left = first === line.characters[0] ? line.box.left : first.left
    const right = last === line.characters.at(-1) ? line.box.right : last.right
    matched.push(moved({ left, top: line.box.top, right, bottom: line.box.bottom }))
  }
  return {
    text: line.text,
    box: moved(line.box),
    confidence: line.confidence,
    ...(matched.length === 0 ? {} : { matched }),
  }
}

/**
 * The lines read, one for each row of words: the detector may cut a line in two, at a wide space or
 * where something covers part of its letters, and words looked for across the cut are on neither
 * piece. Pieces side by side, overlapping by half their height, with no more than a letter's height
 * between them, are one line, in reading order; words further apart, as columns are, stay apart.
 */
export const rowsOf = (lines: ReadonlyArray<Reading.Line>): ReadonlyArray<Reading.Line> => {
  const rows: Array<Reading.Line> = []
  for (const piece of [...lines].sort((one, other) => one.box.left - other.box.left)) {
    const height = piece.box.bottom - piece.box.top
    const at = rows.findIndex((row) => {
      const tall = Math.max(height, row.box.bottom - row.box.top)
      const overlap = Math.min(row.box.bottom, piece.box.bottom) - Math.max(row.box.top, piece.box.top)
      const gap = piece.box.left - row.box.right
      return overlap >= Math.min(height, row.box.bottom - row.box.top) / 2 && gap >= -tall / 4 && gap <= tall
    })
    const row = rows[at]
    if (row === undefined) {
      rows.push(piece)
      continue
    }
    rows[at] = {
      text: `${row.text} ${piece.text}`,
      confidence: Math.min(row.confidence, piece.confidence),
      box: {
        left: Math.min(row.box.left, piece.box.left),
        top: Math.min(row.box.top, piece.box.top),
        right: Math.max(row.box.right, piece.box.right),
        bottom: Math.max(row.box.bottom, piece.box.bottom),
      },
      characters: [...row.characters, ...piece.characters],
    }
  }
  return rows
}

/**
 * A reader of the lines on a picture, with the box of `wanted` on a line that holds it, read by
 * `reader`, installed: `offset` is where the picture was cut from a bigger one.
 */
export const reading = Effect.fn("Ocr.reading")(function* (reader: Reading.Name, wanted: string) {
  const where = yield* SpeechInstall.readerDirectories(reader)
  const lines = yield* Reading.reader(where.detector, where.recognizer).pipe(
    Effect.mapError((error) => new ReadingError({ reader, reason: error.message })),
  )
  return (picture: Media.Picture, offset: { readonly left: number; readonly top: number }) =>
    lines(picture).pipe(
      Effect.map((read) => rowsOf(read).map((line) => lineOf(line, wanted, offset))),
      Effect.mapError((error) => new ReadingError({ reader, reason: error.message })),
    )
})

/**
 * The lines on the frames at `indices` of the file, cut to `region`, in the order asked for, with
 * the box of `wanted` on a line that holds it, read by `reader`, installed.
 */
export const read = Effect.fn("Ocr.read")(function* (
  media: Media.Media,
  region: Find.Box,
  frames: { readonly indices: ReadonlyArray<number>; readonly times: ReadonlyArray<number> },
  wanted: string,
  reader: Reading.Name,
) {
  const lines = yield* reading(reader, wanted)
  const offset = { left: Math.round(region.left), top: Math.round(region.top) }
  return yield* Media.pictures(media, region, frames, (picture) => lines(picture, offset))
}, Effect.scoped)
