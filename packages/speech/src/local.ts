import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import * as Measure from "@corte/runtime/Measure"
import * as Models from "./model.ts"
import { registry } from "./registry.ts"
import type { Line } from "./line.ts"
import type { Voice, Words } from "@corte/core/Speech"
import { SpeechError } from "./error.ts"
import { keep, sha256, takeFile, takeKey } from "./takes.ts"
import { Designed } from "./designed.ts"
import * as Qwen from "./qwen.ts"

// A voice of a model that runs on this machine, as `Speech.model` casts one: it says its lines with
// the model's files in corte's cache, and keeps each take as `Speech.cached` keeps an engine's.

const megabytes = (model: Models.Download) => `${Math.round(Models.size(model) / 1e6)} MB`
const failed = (message: string) => new SpeechError({ message })

// The models corte installs that do something, as a message names them: "kokoro does", "kokoro and
// chatterbox do".
const these = (does: (model: Models.Model<Voice.Acting>) => boolean) => {
  const names = Object.values(registry)
    .filter(does)
    .map(({ name }) => name)
  const listed = names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`
  return names.length === 0 ? undefined : `${listed} ${names.length === 1 ? "does" : "do"}`
}

/** What a voice of a model is cast with: each the model's own unless set. */
export interface Options {
  /**
   * One of the model's voices, a recording's file URL for a model that copies one, or a voice
   * designed from a description for a model that makes one or copies one.
   */
  readonly voice?: string | URL | Designed | undefined
  readonly language?: string | undefined
  readonly speed?: number | undefined
  readonly intensity?: number | undefined
  /** How it says words it would say wrong: a respelling only this model needs. */
  readonly lexicon?: Words | undefined
}

const fixedPace = (engine: Models.Model<Voice.Acting>) =>
  failed(
    `${engine.title} keeps its own pace: leave speed out of its lines and its cast, or adjust playback with take.speed`,
  )

// A line with its voice and language settled and checked against the model, before it loads.
const settle = (engine: Models.Model<Voice.Acting>, line: Line) => {
  if (engine.describes !== undefined && line.voice !== undefined) {
    return Effect.fail(
      failed(
        `${engine.title} has no voices of its own, and was cast with the voice "${line.voice}": describe one, voice: Speech.designed("an old sailor, deep and gravelly")`,
      ),
    )
  }
  if (engine.describes === undefined && line.description !== undefined) {
    return Effect.fail(
      failed(
        `${engine.title} can't say a designed voice: qwen3-tts says one, and chatterbox copies one. Pick one of its voices instead`,
      ),
    )
  }
  const voice = line.voice ?? engine.voice
  const recorded = engine.copies === true && voice.startsWith("file:")
  if (engine.describes === undefined && !engine.voices.includes(voice) && !recorded) {
    return Effect.fail(
      failed(
        `${engine.title} has no voice "${voice}": use ${engine.voices.join(", ")}${engine.copies === true ? ", or a WAV's file URL to copy its voice" : ""}`,
      ),
    )
  }
  const language = line.language ?? engine.language
  if (!engine.languages.includes(language)) {
    const speakers = these(({ languages }) => languages.includes(language))
    return Effect.fail(
      failed(`${engine.title} doesn't speak "${language}"${speakers === undefined ? "" : `; ${speakers}`}`),
    )
  }
  if (line.speed !== undefined && !(Number.isFinite(line.speed) && line.speed > 0)) {
    return Effect.fail(failed(`"${line.text}" is said at a speed of ${line.speed}: a speed is a number above 0`))
  }
  if (line.speed !== undefined && !engine.acts?.includes("speed")) {
    return Effect.fail(fixedPace(engine))
  }
  if (line.intensity !== undefined && !(engine.acts ?? []).includes("intensity")) {
    const actors = these(({ acts }) => (acts ?? []).includes("intensity"))
    return Effect.fail(
      failed(
        `${engine.title} doesn't act an intensity, asked of "${line.text}"; ${actors ?? "no model corte installs does yet"}`,
      ),
    )
  }
  if (
    line.intensity !== undefined &&
    !(Number.isFinite(line.intensity) && line.intensity >= 0 && line.intensity <= 2)
  ) {
    return Effect.fail(
      failed(`"${line.text}" is acted at an intensity of ${line.intensity}: an intensity goes from 0 to 2`),
    )
  }
  if (line.direction !== undefined && !(engine.acts ?? []).includes("direction")) {
    const actors = these(({ acts }) => (acts ?? []).includes("direction"))
    return Effect.fail(
      failed(
        `${engine.title} doesn't take a direction, asked of "${line.text}"; ${actors ?? "no model corte installs does yet"}`,
      ),
    )
  }
  if (line.direction !== undefined && line.direction.trim() === "") {
    return Effect.fail(failed(`"${line.text}" is directed with an empty direction: say how it's said, or leave it out`))
  }
  const heard = (line.parts ?? []).find(
    (part) => typeof part !== "string" && part.alias === undefined && !(engine.reads ?? []).includes("ipa"),
  )
  if (heard !== undefined && typeof heard !== "string") {
    return Effect.fail(
      failed(`${engine.title} reads text, and "${heard.written}" has only an IPA: give it an alias too`),
    )
  }
  const take: Models.Take = {
    text: line.text,
    parts: line.parts,
    voice,
    language,
    speed: line.speed,
    intensity: line.intensity,
    direction: line.direction,
    description: engine.describes === undefined ? undefined : (line.description ?? engine.describes),
    audition: engine.describes === undefined ? undefined : (line.audition ?? 1),
  }
  return Effect.succeed(take)
}

/** Says lines with the model, all checked before it loads: what the cache doesn't have. */
export const say = Effect.fnUntraced(function* (engine: Models.Model<Voice.Acting>, lines: ReadonlyArray<Line>) {
  const takes = yield* Effect.forEach(lines, (line) => settle(engine, line))
  // Like a browser for Playwright, a model is installed on purpose, never in the middle of a render.
  if (!(yield* Models.installed(engine))) {
    return yield* failed(
      `${engine.title} is not installed. Run \`corte install speech ${engine.name}\` to download it once (${megabytes(engine)})`,
    )
  }
  const wavs = yield* engine
    .speak(yield* Models.directory(engine), takes)
    .pipe(Effect.withSpan(Measure.preparing.voices, { attributes: { [Measure.name]: engine.name } }))
  return yield* Effect.forEach(lines, (line, index) => {
    const wav = wavs[index]
    return wav === undefined ? Effect.fail(failed(`Nothing was said for "${line.text}"`)) : Effect.succeed(wav)
  })
})

/**
 * What says a line: the model, its files' revision, and the voice and language it's said in, the
 * model's own when the cast names none. It keys the take, so a new model or setting is a new take.
 */
export const sayer = (engine: Models.Model<Voice.Acting>, line: Line) => {
  const takes = engine.takes === undefined ? "" : `.${engine.takes}`
  return `${engine.name}@${engine.revision.slice(0, 7)}${takes}/${line.voice ?? engine.voice}/${line.language ?? engine.language}`
}

// A designed voice is said or copied only once it is described, by a whole audition from 1.
const checkDesigned = (title: string, designed: Designed) =>
  designed.description.trim() === ""
    ? Effect.fail(failed(`${title} was cast with a voice designed from an empty description: say who speaks`))
    : !(Number.isInteger(designed.audition) && designed.audition >= 1)
      ? Effect.fail(
          failed(
            `${title} was cast with audition ${designed.audition} of "${designed.description}": an audition is a whole number from 1`,
          ),
        )
      : Effect.void

/**
 * A designed voice as a recording a model can copy: Qwen3-TTS says a sentence in it once, the first
 * of "The North Wind and the Sun", in the cast's language when it speaks it and in English when it
 * doesn't, and corte keeps the take as it keeps a line's. Returns the take's file URL and its bytes'
 * hash, which keys the lines copied from it.
 */
const recordingOf = Effect.fnUntraced(function* (designed: Designed, language: string) {
  const designer = registry["qwen3-tts"]
  const spoken = Schema.is(Qwen.Language)(language) ? language : "en"
  const line: Line = {
    text: Qwen.casting[spoken],
    model: designer.name,
    language: spoken,
    description: designed.description,
    audition: designed.audition,
  }
  const key = yield* takeKey(sayer(designer, line), line, undefined)
  const platform = yield* Effect.context<FileSystem.FileSystem | Path.Path>()
  const [bytes] = yield* keep([{ key, line }], (missing) =>
    say(designer, missing).pipe(Effect.scoped, Effect.provideContext(platform)),
  )
  const path = yield* Path.Path
  const url = yield* path
    .toFileUrl(yield* takeFile(key))
    .pipe(Effect.mapError((cause) => new SpeechError({ message: "Cannot name the designed voice's recording", cause })))
  return { voice: url.href, recorded: yield* sha256(bytes ?? new Uint8Array(0)) }
})

/**
 * A voice of `engine`, for a cast: it says each line once, and keeps the take in corte's cache
 * until its text or settings change.
 */
export const voiceOf = Effect.fnUntraced(function* <Acts extends Voice.Acting>(
  engine: Models.Model<Acts>,
  options: Options = {},
): Effect.fn.Return<Voice.Implementation<Acts, SpeechError>, never, FileSystem.FileSystem | Path.Path> {
  const platform = yield* Effect.context<FileSystem.FileSystem | Path.Path>()
  // Read as any model's: what the types allowed this one is checked again when a line is said.
  const model: Models.Model<Voice.Acting> = engine
  const language = options.language ?? engine.language
  const designed = Schema.is(Designed)(options.voice) ? options.voice : undefined
  const unreadable = (message: string) => (cause: unknown) => new SpeechError({ message, cause })
  // A voice copied from a recording is the recording's bytes: recorded again, its lines are said again.
  const recordingAt = Effect.fnUntraced(function* (voice: string) {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const file = yield* Effect.try({
      try: () => new URL(voice),
      catch: unreadable(`"${voice}" isn't a file URL`),
    }).pipe(
      Effect.flatMap((url) => path.fromFileUrl(url).pipe(Effect.mapError(unreadable(`"${voice}" isn't a file URL`)))),
    )
    const bytes = yield* fs.readFile(file).pipe(Effect.mapError(unreadable(`Cannot read the voice ${file}`)))
    return { voice, recorded: yield* sha256(bytes) }
  })
  // Who says the lines, settled when the first lines are asked for: a model's own voice, a
  // recording, a designed voice the model says, or one it copies from the recording Qwen3-TTS makes.
  const who: Effect.Effect<
    Pick<Line, "voice" | "description" | "audition"> & { readonly recorded?: string | undefined },
    SpeechError,
    FileSystem.FileSystem | Path.Path
  > = Effect.gen(function* () {
    if (designed !== undefined) {
      yield* checkDesigned(engine.title, designed)
      if (engine.describes !== undefined) return { description: designed.description, audition: designed.audition }
      if (engine.copies === true) {
        return yield* recordingOf(designed, language).pipe(
          Effect.mapError(
            (cause) =>
              new SpeechError({
                message: `${engine.title} copies the voice designed as "${designed.description}" from a recording Qwen3-TTS makes of it once: ${cause.message}`,
                cause,
              }),
          ),
        )
      }
      return { description: designed.description, audition: designed.audition }
    }
    if (options.voice === undefined || Schema.is(Designed)(options.voice)) return {}
    const voice = typeof options.voice === "string" ? options.voice : options.voice.href
    return voice.startsWith("file:") ? yield* recordingAt(voice) : { voice }
  })
  const implementation: Voice.Implementation<Acts, SpeechError> = {
    language,
    acts: engine.acts ?? [],
    ...(engine.reads === undefined ? {} : { reads: engine.reads }),
    ...(options.lexicon === undefined ? {} : { lexicon: options.lexicon }),
    speak: (lines) =>
      Effect.gen(function* () {
        if (lines.length === 0) return []
        if (
          !model.acts?.includes("speed") &&
          (options.speed !== undefined || lines.some((line: Voice.Line<Voice.Acting>) => line.speed !== undefined))
        ) {
          return yield* fixedPace(model)
        }
        const { recorded, ...speaker } = yield* who
        const wanted = yield* Effect.forEach(lines, (asked) => {
          // A line's own pace and intensity win over the cast's.
          const acted: Voice.Line<Voice.Acting> = asked
          const speed = acted.speed ?? options.speed
          const intensity = acted.intensity ?? options.intensity
          const line: Line = {
            text: acted.text,
            model: engine.name,
            ...speaker,
            ...(options.language === undefined ? {} : { language: options.language }),
            ...(speed === undefined ? {} : { speed }),
            ...(intensity === undefined ? {} : { intensity }),
            ...(acted.direction === undefined ? {} : { direction: acted.direction }),
            ...(acted.parts === undefined ? {} : { parts: acted.parts }),
          }
          return Effect.map(takeKey(sayer(model, line), line, recorded), (key) => ({ line, key }))
        })
        return yield* keep(wanted, (missing) =>
          say(model, missing).pipe(Effect.scoped, Effect.provideContext(platform)),
        )
      }).pipe(Effect.provideContext(platform)),
  }
  return implementation
})
