import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Path from "effect/Path"
import * as Measure from "@corte/runtime/Measure"
import * as Models from "./model.ts"
import { registry } from "./registry.ts"
import type { Line } from "./line.ts"
import type { Voice } from "@corte/core/Speech"
import { SpeechError } from "./error.ts"
import { keep, sha256, takeKey } from "./takes.ts"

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
  return names.length === 0 ? undefined : `${names.join(" and ")} ${names.length === 1 ? "does" : "do"}`
}

/** What a voice of a model is cast with: each the model's own unless set. */
export interface Options {
  /** One of the model's voices, or a recording's file URL for a model that copies one. */
  readonly voice?: string | URL | undefined
  readonly language?: string | undefined
  readonly speed?: number | undefined
  readonly intensity?: number | undefined
}

// A line with its voice and language settled and checked against the model, before it loads.
const settle = (engine: Models.Model<Voice.Acting>, line: Line) => {
  const voice = line.voice ?? engine.voice
  const recorded = engine.copies === true && voice.startsWith("file:")
  if (!engine.voices.includes(voice) && !recorded) {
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
  const take: Models.Take = { text: line.text, voice, language, speed: line.speed, intensity: line.intensity }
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
  const settings = {
    model: engine.name,
    // A recording's voice goes by its file URL.
    ...(options.voice === undefined
      ? {}
      : { voice: typeof options.voice === "string" ? options.voice : options.voice.href }),
    ...(options.language === undefined ? {} : { language: options.language }),
  }
  const unreadable = (message: string) => (cause: unknown) => new SpeechError({ message, cause })
  // A voice copied from a recording is the recording's bytes: recorded again, its lines are said again.
  const recording =
    settings.voice?.startsWith("file:") === true
      ? Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem
          const path = yield* Path.Path
          const voice = settings.voice ?? ""
          const file = yield* Effect.try({
            try: () => new URL(voice),
            catch: unreadable(`"${voice}" isn't a file URL`),
          }).pipe(
            Effect.flatMap((url) =>
              path.fromFileUrl(url).pipe(Effect.mapError(unreadable(`"${voice}" isn't a file URL`))),
            ),
          )
          const bytes = yield* fs.readFile(file).pipe(Effect.mapError(unreadable(`Cannot read the voice ${file}`)))
          return yield* sha256(bytes)
        })
      : Effect.undefined
  const implementation: Voice.Implementation<Acts, SpeechError> = {
    language: options.language ?? engine.language,
    acts: engine.acts ?? [],
    speak: (lines) =>
      Effect.gen(function* () {
        if (lines.length === 0) return []
        const recorded = yield* recording
        const wanted = yield* Effect.forEach(lines, (asked) => {
          // A line's own pace and intensity win over the cast's.
          const acted: Voice.Line<Voice.Acting> = asked
          const speed = acted.speed ?? options.speed
          const intensity = acted.intensity ?? options.intensity
          const line: Line = {
            text: acted.text,
            ...settings,
            ...(speed === undefined ? {} : { speed }),
            ...(intensity === undefined ? {} : { intensity }),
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
