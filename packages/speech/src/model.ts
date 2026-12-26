import * as Effect from "effect/Effect"
import type * as FileSystem from "effect/FileSystem"
import type * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import { mono16 } from "@corte/runtime/Wav"
import * as Runtime from "@corte/runtime/Model"
import type { Voice, Word } from "@corte/core/Speech"
import { SpeechError } from "./error.ts"

export { type Download, type Outputs, type Session, type Tensor, Float32Data, size } from "@corte/runtime/Model"

/** A line to say, with its voice and language settled and checked against the model. */
export interface Take {
  readonly text: string
  readonly voice: string
  readonly language: string
  readonly speed: number | undefined
  /** How much it acts, from 0 to 2; only for a model that `acts` it. */
  readonly intensity: number | undefined
  /** How it's said, in words; only for a model that `acts` it. */
  readonly direction: string | undefined
  /** Who says it, in words, and which audition of it; only for a model that `describes` voices. */
  readonly description: string | undefined
  readonly audition: number | undefined
  /** The line in parts, when a word in it is pronounced: its `text` reads each word's alias. */
  readonly parts: ReadonlyArray<string | Word> | undefined
}

/** A speech model that corte installs into its cache and runs on this machine. */
export interface Model<Acts extends Voice.Acting = never> extends Runtime.Download {
  readonly voices: ReadonlyArray<string>
  readonly languages: ReadonlyArray<string>
  /** The voice and language of a line that names none. */
  readonly voice: string
  readonly language: string
  /** How it can act a line, as its `Speech.Cast` entry types it: none unless set. */
  readonly acts?: ReadonlyArray<Acts>
  /** Whether it copies a voice from a recording, named by its file URL, besides its own voices. */
  readonly copies?: boolean
  /**
   * The voice it says a line in when the cast describes none, for a model that makes its voice from
   * a description in words instead of having voices of its own.
   */
  readonly describes?: string
  /** What it reads of a pronounced word besides its alias: `["ipa"]` for a model that reads phonemes. */
  readonly reads?: ReadonlyArray<"ipa">
  /**
   * Raised when corte changes how the model says a line, as a fix does: it keys the cache, so
   * takes said the old way are said again.
   */
  readonly takes?: number
  /** Says the takes, in order, with the model's files in `directory`. */
  readonly speak: (
    directory: string,
    takes: ReadonlyArray<Take>,
  ) => Effect.Effect<ReadonlyArray<Uint8Array>, SpeechError, FileSystem.FileSystem | Path.Path | Scope.Scope>
}

export const failed = (message: string) => (cause: unknown) => new SpeechError({ message, cause })

const speechError = (cause: Runtime.ModelError) => new SpeechError({ message: cause.message, cause })

export const directory = (model: Runtime.Download) => Runtime.directory(model).pipe(Effect.mapError(speechError))
export const installed = (model: Runtime.Download) => Runtime.installed(model).pipe(Effect.mapError(speechError))
export const runtime: Effect.Effect<Runtime.Ort, SpeechError> = Runtime.runtime("Speech").pipe(
  Effect.mapError(speechError),
)
export const session = (ort: Runtime.Ort, file: string): Effect.Effect<Runtime.Session, SpeechError, Scope.Scope> =>
  Runtime.session(ort, file).pipe(Effect.mapError(speechError))

/** Runs a session and takes one float output. */
export const run = (title: string, session: Runtime.Session, feeds: Record<string, Runtime.Tensor>, output: string) =>
  Effect.tryPromise({ try: () => session.run(feeds), catch: failed(`${title} failed to say a line`) }).pipe(
    Effect.flatMap((result) => {
      const data = result[output]?.data
      return Schema.is(Runtime.Float32Data)(data)
        ? Effect.succeed(data)
        : Effect.fail(new SpeechError({ message: `${title} returned no ${output}` }))
    }),
  )

/**
 * Reads bytes of a model as little-endian float32s, into an array of their own. Bun reads files
 * into Buffers, whose `slice` shares memory instead of copying, so the bytes are read one by one.
 */
export const floats = (bytes: Uint8Array) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return Float32Array.from({ length: Math.floor(bytes.length / 4) }, (_, index) => view.getFloat32(index * 4, true))
}

/**
 * The longest a model may take to say `text` before it's taken to have run away, in seconds: a
 * second for every four characters and four more, twice a slow reader's pace, at most `cap`. A
 * model that loops on a part said in a few seconds stops there, instead of at its own limit, minutes
 * of work later.
 */
export const longestFor = (text: string, cap: number) => Math.min(cap, 4 + Array.from(text).length / 4)

/** Long text is said a few sentences at a time: parts of at most `limit` characters where sentences allow. */
export const chunks = (text: string, limit: number): ReadonlyArray<string> => {
  const result: Array<string> = []
  for (const paragraph of text
    .trim()
    .split(/\n\s*\n+/)
    .map((part) => part.trim())
    .filter((part) => part !== "")) {
    let current = ""
    for (const sentence of paragraph.split(/(?<=[.!?])\s+/)) {
      if (current.length + sentence.length + 1 <= limit) current += (current === "" ? "" : " ") + sentence
      else {
        if (current !== "") result.push(current)
        current = sentence
      }
    }
    if (current !== "") result.push(current)
  }
  return result.length === 0 ? [text] : result
}

/** The parts of a line one after another, `breath` seconds apart. */
export const join = (parts: ReadonlyArray<Float32Array>, sampleRate: number, breath: number) => {
  if (parts.length === 1 && parts[0] !== undefined) return parts[0]
  const gap = Math.floor(breath * sampleRate)
  const joined = new Float32Array(
    parts.reduce((total, part) => total + part.length, 0) + gap * Math.max(0, parts.length - 1),
  )
  let offset = 0
  for (const part of parts) {
    joined.set(part, offset)
    offset += part.length + gap
  }
  return joined
}

/** Say each take in order, leaving each engine its own phrasing and reading. */
export const speak = (
  takes: ReadonlyArray<Take>,
  {
    sampleRate,
    breath,
    parts,
    say,
  }: {
    readonly sampleRate: number
    readonly breath: number
    readonly parts: (take: Take) => ReadonlyArray<string>
    readonly say: (part: string, take: Take) => Effect.Effect<Float32Array, SpeechError>
  },
) =>
  Effect.forEach(takes, (take) =>
    Effect.map(
      Effect.forEach(parts(take), (part) => say(part, take)),
      (samples) => mono16(join(samples, sampleRate, breath), sampleRate),
    ),
  )
