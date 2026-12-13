import * as Effect from "effect/Effect"
import * as Models from "@corte/runtime/Model"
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
