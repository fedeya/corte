import { createHash } from "node:crypto"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import type * as Audio from "../audio.ts"
import * as Cache from "./cache.ts"
import * as Kitten from "./kitten.ts"
import * as Kokoro from "./kokoro.ts"
import * as Models from "./model.ts"
import * as Supertonic from "./supertonic.ts"
import { type Line, SpeechError, Synthesizer, Transcriber } from "./synthesizer.ts"
import type { Voice } from "./voice.ts"
import * as Whisper from "./whisper.ts"

export { Line, type Sound, SpeechError, Synthesizer, Transcriber } from "./synthesizer.ts"
export { Voice } from "./voice.ts"

/**
 * The speech models corte runs on this machine, by the name `corte install speech` gives them.
 *
 * @category speech models
 */
export const Model = Schema.Literals(["supertonic-3", "kokoro", "kitten-nano"])
export type Model = typeof Model.Type

const registry = { "supertonic-3": Supertonic.model, kokoro: Kokoro.model, "kitten-nano": Kitten.model } satisfies {
  readonly [M in Model]: Models.Model
}

/**
 * What each model's lines can ask for.
 *
 * @category speech models
 */
export interface Cast {
  readonly "supertonic-3": { readonly voice: Supertonic.Voice; readonly language: Supertonic.Language }
  readonly kokoro: { readonly voice: Kokoro.Voice; readonly language: "en" }
  readonly "kitten-nano": { readonly voice: Kitten.Voice; readonly language: "en" }
}

/**
 * A speech model, as `corte install speech` lists it.
 *
 * @category speech models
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
 * English.
 *
 * @category speech models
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
 *
 * @category speech models
 */
export const install = (name: Model) => Models.install(registry[name])

/**
 * Whether a speech model is installed.
 *
 * @category speech models
 */
export const installed = (name: Model) => Models.installed(registry[name])

const megabytes = (model: Models.Download) => `${Math.round(Models.size(model) / 1e6)} MB`
const failed = (message: string) => new SpeechError({ message })

// A line, its model found and its voice and language checked, before anything loads.
const settle = (line: Line, fallback: Model) => {
  const name = line.model ?? fallback
  const model = Option.getOrUndefined(Schema.decodeUnknownOption(Model)(name))
  if (model === undefined) {
    return Effect.fail(failed(`There is no speech model "${name}": use ${Model.literals.join(", ")}`))
  }
  const engine = registry[model]
  const voice = line.voice ?? engine.voice
  if (!engine.voices.includes(voice)) {
    return Effect.fail(failed(`${engine.title} has no voice "${voice}": use ${engine.voices.join(", ")}`))
  }
  const language = line.language ?? engine.language
  if (!engine.languages.includes(language)) {
    const speakers = Model.literals.filter((other) => registry[other].languages.includes(language))
    return Effect.fail(
      failed(
        `${engine.title} doesn't speak "${language}"${speakers.length === 0 ? "" : `; ${speakers.join(" and ")} does`}`,
      ),
    )
  }
  if (line.speed !== undefined && !(Number.isFinite(line.speed) && line.speed > 0)) {
    return Effect.fail(failed(`"${line.text}" is said at a speed of ${line.speed}: a speed is a number above 0`))
  }
  return Effect.succeed({ model, take: { text: line.text, voice, language, speed: line.speed } })
}

const speakAll = Effect.fnUntraced(function* (lines: ReadonlyArray<Line>, fallback: Model) {
  const settled = yield* Effect.forEach(lines, (line) => settle(line, fallback))
  const said = new Map<number, Uint8Array>()
  for (const name of Model.literals) {
    const mine = settled.flatMap(({ model, take }, index) => (model === name ? [{ index, take }] : []))
    if (mine.length === 0) continue
    const model = registry[name]
    const directory = yield* Models.directory(model)
    // Like a browser for Playwright, a model is installed on purpose, never in the middle of a render.
    if (!(yield* Models.installed(model))) {
      return yield* failed(
        `${model.title} is not installed. Run \`corte install speech ${name}\` to download it once (${megabytes(model)})`,
      )
    }
    const wavs = yield* model.speak(
      directory,
      mine.map(({ take }) => take),
    )
    mine.forEach(({ index }, position) => {
      const wav = wavs[position]
      if (wav !== undefined) said.set(index, wav)
    })
  }
  return yield* Effect.forEach(lines, (line, index) => {
    const wav = said.get(index)
    return wav === undefined ? Effect.fail(failed(`Nothing was said for "${line.text}"`)) : Effect.succeed(wav)
  })
})

/**
 * Says lines with the models `corte install speech` downloads, each with the model it names, or
 * `model` (Supertonic 3 unless set) when it names none. A model loads only when a line needs it,
 * and needs `onnxruntime-node`; Kokoro and Kitten also need `phonemizer`. Supertonic's license asks
 * you to say the voice is machine-generated.
 *
 * @category layers
 */
export const layer = (
  options: { readonly model?: Model } = {},
): Layer.Layer<Synthesizer, never, FileSystem.FileSystem | Path.Path> =>
  Layer.effect(
    Synthesizer,
    Effect.gen(function* () {
      const platform = yield* Effect.context<FileSystem.FileSystem | Path.Path>()
      const fallback = options.model ?? "supertonic-3"
      return Synthesizer.of({
        // Lines that name no model, voice or language take the defaults, which key the cache too.
        id: (line) => {
          const name = line.model ?? fallback
          const model = Option.getOrUndefined(Schema.decodeUnknownOption(Model)(name))
          if (model === undefined) return `unknown/${name}`
          const engine = registry[model]
          const takes = engine.takes === undefined ? "" : `.${engine.takes}`
          return `${engine.name}@${engine.revision.slice(0, 7)}${takes}/${line.voice ?? engine.voice}/${line.language ?? engine.language}`
        },
        speak: (lines) =>
          lines.length === 0
            ? Effect.succeed([])
            : speakAll(lines, fallback).pipe(Effect.scoped, Effect.provideContext(platform)),
      })
    }),
  )

/**
 * A model that hears, as `corte install hearing` lists it.
 *
 * @category hearing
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
 *
 * @category hearing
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
 *
 * @category hearing
 */
export const installHearing = Effect.suspend(() => Models.install(Whisper.model))

/**
 * Whether the model that hears is installed.
 *
 * @category hearing
 */
export const hearingInstalled = Effect.suspend(() => Models.installed(Whisper.model))

/**
 * Writes down what sounds say with Whisper small, on this machine, from the files `corte install
 * hearing` downloads; it needs `onnxruntime-node`. The model loads each time it's asked, for all
 * the sounds it's given, so hand it every line at once.
 *
 * @category hearing
 */
export const transcriber: Layer.Layer<Transcriber, never, FileSystem.FileSystem | Path.Path> = Layer.effect(
  Transcriber,
  Effect.gen(function* () {
    const platform = yield* Effect.context<FileSystem.FileSystem | Path.Path>()
    return Transcriber.of({
      transcribe: (sounds) =>
        sounds.length === 0
          ? Effect.succeed([])
          : Effect.gen(function* () {
              if (!(yield* Models.installed(Whisper.model))) {
                return yield* failed(
                  `${Whisper.model.title} is not installed. Run \`corte install hearing\` to download it once (${megabytes(Whisper.model)})`,
                )
              }
              return yield* Whisper.hear(yield* Models.directory(Whisper.model), sounds)
            }).pipe(Effect.scoped, Effect.provideContext(platform)),
    })
  }),
)

type Clip = typeof Audio.Clip.Encoded

/**
 * A voice clip of a line said by the synthesizer, placed like any other clip. Its caption is the
 * line itself unless `caption` gives another, such as a translation, or `false` for none.
 *
 * ```ts
 * import { Audio, Speech } from "corte"
 *
 * // The director's line in Spanish, captioned in English, and the answer through a megaphone.
 * const audio: Audio.TimelineInput = {
 *   clips: [
 *     Speech.say("¡Corten!", { id: "cut", startFrame: 150, language: "es", voice: "F2", caption: "Cut!", speaker: "DIRECTORA" }),
 *     Speech.say("That's a wrap.", { after: "cut", gap: 8, model: "kokoro", voice: "bm_george", filters: Audio.megaphone }),
 *   ],
 * }
 * ```
 *
 * @category lines
 */
export const say = <const M extends Model = Model>(
  text: string,
  options: {
    readonly startFrame?: number
    /** The model that says it; without one, `Speech.layer`'s. */
    readonly model?: M
    /** Supertonic's are `F1`–`F5` and `M1`–`M5`; Kokoro's, `af_heart` and 27 more; Kitten's, `Leo` and 7 more. */
    readonly voice?: Cast[M]["voice"] | (string & {})
    /** An ISO 639-1 code, such as `en` or `es`. */
    readonly language?: Cast[M]["language"] | (string & {})
    /** 1 is the model's own pace; above is faster. */
    readonly speed?: number
    readonly gain?: number
    readonly caption?: string | false
    /** Who says it: subtitles name them, and WebVTT tags their voice. */
    readonly speaker?: string
    /** Sound effects on the take, such as `Audio.megaphone`. */
    readonly filters?: ReadonlyArray<Audio.Filter>
    /**
     * The line's name as a cue: other lines and sounds can start `at` or `after` it, and a
     * sequence's shots read when it really starts and ends.
     */
    readonly id?: string
    /** Say it when a cue ends, a line's `id` or a scene's moment: it takes the place of `startFrame`. */
    readonly after?: string | { readonly cue: string; readonly gap?: number }
    /** Frames between the end of the cue it comes `after` and this line; negative overlaps them. */
    readonly gap?: number
    /** Say it when a cue starts: it takes the place of `startFrame`. */
    readonly at?: string
    /** Frames after the start of the cue it comes `at`; negative is before. */
    readonly offset?: number
  } = {},
): Clip => ({
  source: {
    kind: "speech",
    text,
    ...(options.model === undefined ? {} : { model: options.model }),
    ...(options.voice === undefined ? {} : { voice: options.voice }),
    ...(options.language === undefined ? {} : { language: options.language }),
    ...(options.speed === undefined ? {} : { speed: options.speed }),
  },
  role: "voice",
  ...(options.startFrame === undefined ? {} : { startFrame: options.startFrame }),
  ...(options.gain === undefined ? {} : { gain: options.gain }),
  ...(options.caption === false ? {} : { caption: options.caption ?? text }),
  ...(options.speaker === undefined ? {} : { speaker: options.speaker }),
  ...(options.filters === undefined ? {} : { filters: options.filters }),
  ...(options.id === undefined ? {} : { id: options.id }),
  ...(options.after === undefined
    ? {}
    : {
        after:
          typeof options.after === "string"
            ? { cue: options.after, ...(options.gap === undefined ? {} : { gap: options.gap }) }
            : options.after,
      }),
  ...(options.at === undefined
    ? {}
    : { at: { cue: options.at, ...(options.offset === undefined ? {} : { offset: options.offset }) } }),
})

type SpeechSource = Extract<Clip["source"], { readonly kind: "speech" }>

const lineOf = (source: SpeechSource): Line => ({
  text: source.text,
  ...(source.model === undefined ? {} : { model: source.model }),
  ...(source.voice === undefined ? {} : { voice: source.voice }),
  ...(source.language === undefined ? {} : { language: source.language }),
  ...(source.speed === undefined ? {} : { speed: source.speed }),
})

/**
 * A take without the silence around the voice, so a line starts on its `startFrame` and its
 * caption lasts as long as it is heard. Keeps 30 ms before the first sound and 150 ms after the last.
 * Anything but 16-bit PCM WAV is left as it is.
 *
 * @category lines
 */
export const trimSilence = (wav: Uint8Array): Uint8Array => {
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
  const ascii = (at: number) => String.fromCharCode(wav[at] ?? 0, wav[at + 1] ?? 0, wav[at + 2] ?? 0, wav[at + 3] ?? 0)
  if (wav.length < 44 || ascii(0) !== "RIFF" || ascii(8) !== "WAVE") return wav
  let channels = 0
  let sampleRate = 0
  let bits = 0
  for (let at = 12; at + 8 <= wav.length;) {
    const id = ascii(at)
    const size = view.getUint32(at + 4, true)
    if (id === "fmt " && at + 24 <= wav.length) {
      channels = view.getUint16(at + 10, true)
      sampleRate = view.getUint32(at + 12, true)
      bits = view.getUint16(at + 22, true)
    }
    if (id === "data") {
      if (bits !== 16 || channels === 0 || sampleRate === 0) return wav
      const frameBytes = channels * 2
      const frames = Math.floor(Math.min(size, wav.length - at - 8) / frameBytes)
      const loud = (frame: number) => {
        for (let channel = 0; channel < channels; channel++) {
          if (Math.abs(view.getInt16(at + 8 + frame * frameBytes + channel * 2, true)) > 330) return true
        }
        return false
      }
      let first = 0
      while (first < frames && !loud(first)) first++
      if (first === frames) return wav
      let last = frames - 1
      while (last > first && !loud(last)) last--
      const from = Math.max(0, first - Math.round(0.03 * sampleRate))
      const to = Math.min(frames, last + 1 + Math.round(0.15 * sampleRate))
      const body = wav.subarray(at + 8 + from * frameBytes, at + 8 + to * frameBytes)
      const trimmed = new Uint8Array(44 + body.length)
      const out = new DataView(trimmed.buffer)
      trimmed.set(wav.subarray(0, 12), 0)
      trimmed.set([0x66, 0x6d, 0x74, 0x20], 12)
      out.setUint32(16, 16, true)
      out.setUint16(20, 1, true)
      out.setUint16(22, channels, true)
      out.setUint32(24, sampleRate, true)
      out.setUint32(28, sampleRate * frameBytes, true)
      out.setUint16(32, frameBytes, true)
      out.setUint16(34, 16, true)
      trimmed.set([0x64, 0x61, 0x74, 0x61], 36)
      out.setUint32(40, body.length, true)
      out.setUint32(4, trimmed.length - 8, true)
      trimmed.set(body, 44)
      return trimmed
    }
    at += 8 + size + (size % 2)
  }
  return wav
}

// A take is the line, its settings, what said it, and how corte trims it.
const takeKey = (engine: string, line: Line) =>
  createHash("sha256")
    .update(
      JSON.stringify([
        "trimmed",
        engine,
        line.model ?? null,
        line.text,
        line.voice ?? null,
        line.language ?? null,
        line.speed ?? null,
      ]),
    )
    .digest("hex")
    .slice(0, 32)

/**
 * Says lines with a synthesizer, each once: a take is kept in corte's cache, trimmed, and said
 * again only when its text, voice or settings change.
 */
const takes = Effect.fnUntraced(function* (synthesizer: Synthesizer["Service"], lines: ReadonlyArray<Line>) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const failed = (message: string) => (cause: unknown) => new SpeechError({ message, cause })
  const directory = path.join(yield* Cache.directory, "speech")
  yield* fs.makeDirectory(directory, { recursive: true }).pipe(Effect.mapError(failed(`Cannot create ${directory}`)))
  const files = lines.map((line) => ({
    line,
    file: path.join(directory, `${takeKey(synthesizer.id(line), line)}.wav`),
  }))
  const missing = yield* Effect.filter(files, ({ file }) =>
    fs.exists(file).pipe(
      Effect.map((exists) => !exists),
      Effect.orElseSucceed(() => true),
    ),
  )
  if (missing.length > 0) {
    yield* Effect.logInfo(`Saying ${missing.length} ${missing.length === 1 ? "line" : "lines"}`)
    const said = yield* synthesizer.speak(missing.map(({ line }) => line))
    yield* Effect.forEach(
      missing,
      Effect.fnUntraced(function* ({ file, line }, index) {
        const bytes = said[index]
        if (bytes === undefined) {
          return yield* new SpeechError({ message: `The synthesizer said nothing for "${line.text}"` })
        }
        // Written aside and moved into place, so a cut-short run never leaves half a take.
        yield* fs.writeFile(`${file}.partial`, trimSilence(bytes)).pipe(Effect.mapError(failed(`Cannot write ${file}`)))
        yield* fs.rename(`${file}.partial`, file).pipe(Effect.mapError(failed(`Cannot write ${file}`)))
      }),
      { discard: true },
    )
  }
  return files
})

/**
 * A voice of one of the models `corte install speech` downloads, for `toLayer` to cast a film's
 * voice with: its voice, language and pace, each the model's own unless set. It says lines with the
 * film's `Synthesizer`, which `corte` provides, and keeps each take in corte's cache, so a line is
 * said once until its text or settings change. It's an Effect, built when the cast's Layer is, as
 * `Command.Service`'s `toLayer` takes one; another engine is a `Speech.Voice.Implementation` of
 * your own, given to `toLayer` as it is.
 *
 * ```ts
 * import { Speech } from "corte"
 *
 * class Narrator extends Speech.Voice<Narrator>()("film/Narrator") {}
 *
 * export const cast = Narrator.toLayer(Speech.model("kokoro", { voice: "bm_george", speed: 0.92 }))
 * ```
 *
 * @category voices
 */
export const model = Effect.fnUntraced(function* <const M extends Model>(
  name: M,
  options: {
    /** Supertonic's are `F1`–`F5` and `M1`–`M5`; Kokoro's, `af_heart` and 27 more; Kitten's, `Leo` and 7 more. */
    readonly voice?: Cast[M]["voice"] | undefined
    /** An ISO 639-1 code, such as `en` or `es`. */
    readonly language?: Cast[M]["language"] | undefined
    /** 1 is the model's own pace; above is faster. A line's own speed wins. */
    readonly speed?: number | undefined
  } = {},
): Effect.fn.Return<Voice.Implementation, never, Synthesizer | FileSystem.FileSystem | Path.Path> {
  const synthesizer = yield* Synthesizer
  const platform = yield* Effect.context<FileSystem.FileSystem | Path.Path>()
  const settings = {
    model: name,
    ...(options.voice === undefined ? {} : { voice: options.voice }),
    ...(options.language === undefined ? {} : { language: options.language }),
  }
  const implementation: Voice.Implementation = {
    language: options.language ?? registry[name].language,
    speak: (lines) =>
      takes(
        synthesizer,
        lines.map((line): Line => {
          const speed = line.speed ?? options.speed
          return { text: line.text, ...settings, ...(speed === undefined ? {} : { speed }) }
        }),
      ).pipe(
        Effect.flatMap((files) =>
          Effect.forEach(files, ({ file }) =>
            Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFile(file)).pipe(
              Effect.mapError((cause) => new SpeechError({ message: `Cannot read ${file}`, cause })),
            ),
          ),
        ),
        Effect.provideContext(platform),
      ),
  }
  return implementation
})

/**
 * Says every speech clip of a timeline and plays the WAVs instead. Takes are cached by line, so
 * a line is synthesized once, until its text, voice or settings change.
 *
 * @category lines
 */
export const resolve = Effect.fn("Speech.resolve")(function* (
  timeline: Audio.TimelineInput,
  synthesizer: Option.Option<Synthesizer["Service"]>,
) {
  const speech = timeline.clips.flatMap((clip, index) =>
    clip.source.kind === "speech" ? [{ index, source: clip.source }] : [],
  )
  if (speech.length === 0) return timeline
  if (Option.isNone(synthesizer)) {
    return yield* new SpeechError({
      message: "This composition says lines with Speech.say: provide a Speech.Synthesizer, such as Speech.layer()",
    })
  }
  const said = yield* takes(
    synthesizer.value,
    speech.map(({ source }) => lineOf(source)),
  )
  const files = new Map(speech.map(({ index }, position) => [index, said[position]?.file]))
  return {
    ...timeline,
    clips: timeline.clips.map((clip, index) => {
      const file = files.get(index)
      if (file === undefined || clip.source.kind !== "speech") return clip
      // What was said stays with the take, for whatever listens to the mix.
      const { text, language } = clip.source
      return {
        script: { text, ...(language === undefined ? {} : { language }) },
        ...clip,
        source: { kind: "file" as const, path: file },
      }
    }),
  }
})
