import * as Effect from "effect/Effect"
import * as Models from "@corte/speech/internal/model"
import * as Reading from "./reader.ts"

/**
 * A reader of text, as `corte install reading` lists it: PP-OCRv6's tiny detector, and the
 * recognizer it's named by.
 */
export interface ReaderInfo {
  readonly name: Reading.Name
  readonly title: string
  readonly description: string
  readonly license: string
  /** What installing it downloads, in bytes, the detector it shares included. */
  readonly size: number
  readonly packages: ReadonlyArray<string>
  /** The one to install without a reason not to, and the one `corte find` reads with when it's there. */
  readonly recommended: boolean
}

/**
 * The readers `corte find --text` can read with, the recommended one first: PP-OCRv6 medium, the
 * most accurate, and PP-OCRv6 tiny, the fastest.
 */
export const readers: ReadonlyArray<ReaderInfo> = Reading.readers.map((reader) => ({
  name: reader.name,
  title: reader.title,
  description: reader.description,
  license: reader.recognizer.license,
  size: Models.size(Reading.detector) + Models.size(reader.recognizer),
  packages: reader.recognizer.packages,
  recommended: reader.recommended,
}))

/**
 * Where a reader's models are, installed or not: the detector's directory and its recognizer's.
 */
export const readerDirectories = (name: Reading.Name) =>
  Effect.suspend(() =>
    Effect.all({
      detector: Models.directory(Reading.detector),
      recognizer: Models.directory(Reading.byName[name].recognizer),
    }),
  )

/**
 * Downloads a reader's models into corte's cache, checked file by file, as `corte install reading`
 * does: the detector's directory and its recognizer's.
 */
export const installReader = (name: Reading.Name) =>
  Effect.suspend(() =>
    Effect.all({
      detector: Models.install(Reading.detector),
      recognizer: Models.install(Reading.byName[name].recognizer),
    }),
  )

/**
 * Whether a reader's models are installed.
 */
export const readerInstalled = (name: Reading.Name) =>
  Effect.suspend(() =>
    Effect.all([Models.installed(Reading.detector), Models.installed(Reading.byName[name].recognizer)]),
  ).pipe(Effect.map((both) => both.every(Boolean)))
