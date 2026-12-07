import * as Effect from "effect/Effect"
import * as Models from "./model.ts"
import * as Reading from "./reading.ts"
import { registry } from "./registry.ts"
import { Model } from "./speech.ts"
import * as Whisper from "./whisper.ts"

// The models `corte install` lists and downloads, and `corte doctor` checks: the speech models and the
// one that hears. A film never needs them: `Speech.model` and `Speech.transcriber` name the command to
// run when one is missing.

/**
 * A speech model, as `corte install speech` lists it.
 */
export interface Info {
  readonly name: Model
  readonly title: string
  readonly description: string
  /** The license of its weights, and what it asks of the videos made with them. */
  readonly license: string
  /** What installing it downloads, in bytes. */
  readonly size: number
  readonly voices: ReadonlyArray<string>
  readonly languages: ReadonlyArray<string>
  /** The voice and language of a line that names none. */
  readonly voice: string
  readonly language: string
  /** The npm packages it runs on, which a project that speaks installs next to corte. */
  readonly packages: ReadonlyArray<string>
  readonly repository: string
  readonly revision: string
}

/**
 * Every model corte can install: Supertonic 3, the default, speaks 31 languages; Kokoro and Kitten,
 * English; Chatterbox, 19, and acts them.
 */
export const models: ReadonlyArray<Info> = Model.literals.map((name) => {
  const model = registry[name]
  return {
    name,
    title: model.title,
    description: model.description,
    license: model.license,
    size: Models.size(model),
    voices: model.voices,
    languages: model.languages,
    voice: model.voice,
    language: model.language,
    packages: model.packages,
    repository: model.repository,
    revision: model.revision,
  }
})

/**
 * Downloads a speech model into corte's cache, checked file by file, as `corte install speech`
 * does.
 */
export const install = (name: Model) => Models.install(registry[name])

/**
 * Whether a speech model is installed.
 */
export const installed = (name: Model) => Models.installed(registry[name])

/**
 * A model that hears, as `corte install hearing` lists it.
 */
export interface Ears {
  readonly name: string
  readonly title: string
  readonly description: string
  readonly license: string
  /** What installing it downloads, in bytes. */
  readonly size: number
  readonly packages: ReadonlyArray<string>
  readonly repository: string
  readonly revision: string
}

/**
 * The model `corte listen` hears with, and `corte install hearing` downloads: Whisper small.
 */
export const hearing: Ears = {
  name: Whisper.model.name,
  title: Whisper.model.title,
  description: Whisper.model.description,
  license: Whisper.model.license,
  size: Models.size(Whisper.model),
  packages: Whisper.model.packages,
  repository: Whisper.model.repository,
  revision: Whisper.model.revision,
}

/**
 * Downloads the model that hears into corte's cache, checked file by file, as `corte install
 * hearing` does.
 */
export const installHearing = Effect.suspend(() => Models.install(Whisper.model))

/**
 * Whether the model that hears is installed.
 */
export const hearingInstalled = Effect.suspend(() => Models.installed(Whisper.model))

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
