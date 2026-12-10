import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import * as Digest from "effect/crypto/Digest"
import { pcm16 } from "../internal/wav.ts"
import * as Measure from "../internal/measure.ts"
import * as Cache from "./cache.ts"
import type * as Chatterbox from "./chatterbox.ts"
import type * as Kitten from "./kitten.ts"
import type * as Kokoro from "./kokoro.ts"
import * as Models from "./model.ts"
import { registry } from "./registry.ts"
import type * as Supertonic from "./supertonic.ts"
import { type Line, SpeechError, Synthesizer, Transcriber } from "./synthesizer.ts"
import type { Voice } from "./voice.ts"
import type * as Sound from "../sound.ts"
import * as Whisper from "./whisper.ts"

export { Line, type Sound, SpeechError, Synthesizer, Transcriber } from "./synthesizer.ts"
export { Voice } from "./voice.ts"

/**
 * The speech models corte runs on this machine, by the name `corte install speech` gives them.
 *
 * @category speech models
 */
export const Model = Schema.Literals(["supertonic-3", "kokoro", "kitten-nano", "chatterbox"])
export type Model = typeof Model.Type

/**
 * What each model's lines can ask for: its voices, its languages, and how it acts a line, which
 * `Speech.Voice`'s `acts` asks of it. Chatterbox acts an intensity, and copies a voice from a
 * recording: a WAV's file URL, `new URL("./villain.wav", import.meta.url)`.
 *
 * @category speech models
 */
export interface Cast {
  readonly "supertonic-3": {
    readonly voice: Supertonic.Voice
    readonly language: Supertonic.Language
    readonly acts: never
  }
  readonly kokoro: { readonly voice: Kokoro.Voice; readonly language: "en"; readonly acts: never }
  readonly "kitten-nano": { readonly voice: Kitten.Voice; readonly language: "en"; readonly acts: never }
  readonly chatterbox: {
    readonly voice: (typeof Chatterbox.voices)[number] | URL
    readonly language: Chatterbox.Language
    readonly acts: "intensity"
  }
}

const megabytes = (model: Models.Download) => `${Math.round(Models.size(model) / 1e6)} MB`
const failed = (message: string) => new SpeechError({ message })

// The models that do something, as a message names them: "kokoro does", "kokoro and chatterbox do".
const these = (models: ReadonlyArray<Model>) => `${models.join(" and ")} ${models.length === 1 ? "does" : "do"}`

// How a model acts a line, as any of them might.
const actsOf = (name: Model): ReadonlyArray<Voice.Acting> => registry[name].acts ?? []

// A line, its model found and its voice and language checked, before anything loads.
const settle = (line: Line, fallback: Model) => {
  const name = line.model ?? fallback
  const model = Option.getOrUndefined(Schema.decodeUnknownOption(Model)(name))
  if (model === undefined) {
    return Effect.fail(failed(`There is no speech model "${name}": use ${Model.literals.join(", ")}`))
  }
  const engine = registry[model]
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
    const speakers = Model.literals.filter((other) => registry[other].languages.includes(language))
    return Effect.fail(
      failed(`${engine.title} doesn't speak "${language}"${speakers.length === 0 ? "" : `; ${these(speakers)}`}`),
    )
  }
  if (line.speed !== undefined && !(Number.isFinite(line.speed) && line.speed > 0)) {
    return Effect.fail(failed(`"${line.text}" is said at a speed of ${line.speed}: a speed is a number above 0`))
  }
  if (line.intensity !== undefined && !actsOf(model).includes("intensity")) {
    const actors = Model.literals.filter((other) => actsOf(other).includes("intensity"))
    return Effect.fail(
      failed(
        `${engine.title} doesn't act an intensity, asked of "${line.text}"; ${actors.length === 0 ? "no model corte installs does yet" : these(actors)}`,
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
  return Effect.succeed({
    model,
    take: { text: line.text, voice, language, speed: line.speed, intensity: line.intensity },
  })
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
    const wavs = yield* model
      .speak(
        directory,
        mine.map(({ take }) => take),
      )
      .pipe(Effect.withSpan(Measure.preparing.voices, { attributes: { [Measure.name]: name } }))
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
 * and needs `onnxruntime-node`; Kokoro and Kitten also need `phonemizer`, Chatterbox
 * `@huggingface/tokenizers`. Supertonic's license asks you to say the voice is machine-generated.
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

/**
 * A take made in TypeScript, as a voice's `speak` returns one: a 16-bit WAV of one channel, or a left
 * and a right, from samples from -1 to 1 at `sampleRate` a second, clipped past them, as
 * `Sound.fromSamples` takes them for a sound. A shorter channel is padded with silence.
 *
 * ```ts
 * import { Speech } from "corte-video"
 * import { Effect } from "effect"
 *
 * // A voice that hums a second of A for whatever it's given to say.
 * class Hum extends Speech.Voice<Hum>()("film/Hum") {}
 *
 * const a = Float32Array.from({ length: 48_000 }, (_, sample) => 0.2 * Math.sin((2 * Math.PI * 440 * sample) / 48_000))
 *
 * export const cast = Hum.toLayer({ speak: (lines) => Effect.succeed(lines.map(() => Speech.wav({ sampleRate: 48_000, channels: [a] }))) })
 * ```
 *
 * @category lines
 */
export const wav = ({
  sampleRate,
  channels,
}: {
  readonly sampleRate: number
  readonly channels: Sound.Channels
}): Uint8Array => pcm16(channels, sampleRate)

/**
 * A take without the silence around the voice, so a line starts when it's said and its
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

// With WebCrypto's SHA-256, which every runtime corte runs on has: a take's settings, not a secret.
const sha256 = (bytes: Uint8Array) =>
  Digest.Digest.use((digest) => digest.digestHex(Digest.sha256, bytes)).pipe(Effect.provide(Digest.layerWebCrypto))

const encoder = new TextEncoder()

// A take's key: the first half of its description's SHA-256, in hex.
const keyOf = (described: string) => Effect.map(sha256(encoder.encode(described)), (hex) => hex.slice(0, 32))

// A take is the line, its settings, what said it, and how corte trims it.
const takeKey = (engine: string, line: Line, recording: string | undefined) =>
  keyOf(
    JSON.stringify([
      "trimmed",
      engine,
      line.model ?? null,
      line.text,
      line.voice ?? null,
      line.language ?? null,
      line.speed ?? null,
      // Only when set, so a take said before intensities or recorded voices keeps its key.
      ...(line.intensity === undefined ? [] : [line.intensity]),
      ...(recording === undefined ? [] : [recording]),
    ]),
  )

// A take an engine of any kind said, by the cast's id: the line, its pace and how it's acted.
const engineKey = (id: string, language: string | undefined, line: Voice.Line<Voice.Acting>) =>
  keyOf(JSON.stringify(["engine", id, language ?? null, line.text, line.speed ?? null, line.intensity ?? null]))

/**
 * Takes kept in corte's cache, a file each by its key: those missing are said, all at once, and
 * written aside and moved into place, so a cut-short run never leaves half a take; then every one is
 * read back, in order.
 */
const keep = Effect.fnUntraced(function* <L extends { readonly text: string }>(
  wanted: ReadonlyArray<{ readonly key: string; readonly line: L }>,
  say: (lines: ReadonlyArray<L>) => Effect.Effect<ReadonlyArray<Uint8Array>, SpeechError>,
) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const failed = (message: string) => (cause: unknown) => new SpeechError({ message, cause })
  const directory = path.join(yield* Cache.directory, "speech")
  yield* fs.makeDirectory(directory, { recursive: true }).pipe(Effect.mapError(failed(`Cannot create ${directory}`)))
  const files = wanted.map(({ key, line }) => ({ line, file: path.join(directory, `${key}.wav`) }))
  const missing = yield* Effect.filter(files, ({ file }) =>
    fs.exists(file).pipe(
      Effect.map((exists) => !exists),
      Effect.orElseSucceed(() => true),
    ),
  )
  if (missing.length > 0) {
    yield* Effect.logInfo(`Saying ${missing.length} ${missing.length === 1 ? "line" : "lines"}`)
    const said = yield* say(missing.map(({ line }) => line))
    yield* Effect.forEach(
      missing,
      Effect.fnUntraced(function* ({ file, line }, index) {
        const bytes = said[index]
        if (bytes === undefined) return yield* new SpeechError({ message: `Nothing was said for "${line.text}"` })
        yield* fs.writeFile(`${file}.partial`, bytes).pipe(Effect.mapError(failed(`Cannot write ${file}`)))
        yield* fs.rename(`${file}.partial`, file).pipe(Effect.mapError(failed(`Cannot write ${file}`)))
      }),
      { discard: true },
    )
  }
  return yield* Effect.forEach(files, ({ file }) =>
    fs.readFile(file).pipe(Effect.mapError(failed(`Cannot read ${file}`))),
  )
})

/**
 * Says lines with a synthesizer, each once: a take is kept in corte's cache, trimmed, and said
 * again only when its text, voice or settings change.
 */
const takes = Effect.fnUntraced(function* (synthesizer: Synthesizer["Service"], lines: ReadonlyArray<Line>) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const failed = (message: string) => (cause: unknown) => new SpeechError({ message, cause })
  // A voice copied from a recording is the recording's bytes: recorded again, its lines are said again.
  const recordings = new Map<string, string>()
  for (const voice of new Set(lines.flatMap(({ voice }) => (voice?.startsWith("file:") === true ? [voice] : [])))) {
    const file = yield* Effect.try({ try: () => new URL(voice), catch: failed(`"${voice}" isn't a file URL`) }).pipe(
      Effect.flatMap((url) => path.fromFileUrl(url).pipe(Effect.mapError(failed(`"${voice}" isn't a file URL`)))),
    )
    const bytes = yield* fs.readFile(file).pipe(Effect.mapError(failed(`Cannot read the voice ${file}`)))
    recordings.set(voice, yield* sha256(bytes))
  }
  const wanted = yield* Effect.forEach(lines, (line) =>
    Effect.map(
      takeKey(synthesizer.id(line), line, line.voice === undefined ? undefined : recordings.get(line.voice)),
      (key) => ({ line, key }),
    ),
  )
  return yield* keep(wanted, (missing) => Effect.map(synthesizer.speak(missing), (said) => said.map(trimSilence)))
})

/**
 * An engine of your own whose takes corte keeps in its cache, as it keeps a model's: a line is said
 * once, and again only when its text, pace or intensity change, or the cast's `id` does. Give a
 * cloud voice one, so a render doesn't pay for lines already said. The `id` names what says the
 * lines, such as `"elevenlabs/eleven_v3/George"`: corte can't see inside an engine, so change the
 * id whenever the engine would say a line differently, with another voice, model or setting.
 *
 * ```ts
 * import { Effect } from "effect"
 * import { Speech } from "corte-video"
 *
 * class Narrator extends Speech.Voice<Narrator>()("film/Narrator") {}
 *
 * declare const say: (text: string) => Effect.Effect<Uint8Array, Speech.SpeechError>
 *
 * export const cast = Narrator.toLayer(
 *   Speech.cached("my-voice-service/v2/narrator", {
 *     language: "en",
 *     speak: (lines) => Effect.forEach(lines, ({ text }) => say(text)),
 *   }),
 * )
 * ```
 *
 * @category voices
 */
export const cached = <const Acts extends Voice.Acting = never, E = never, R = never>(
  id: string,
  build: Voice.Implementation<Acts> | Effect.Effect<Voice.Implementation<Acts>, E, R>,
): Effect.Effect<Voice.Implementation<Acts>, E, R | FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const engine = Effect.isEffect(build) ? yield* build : build
    const platform = yield* Effect.context<FileSystem.FileSystem | Path.Path>()
    // Read off the engine and called on it, so one written as a class, with getters and methods
    // that use `this`, is cached as it is.
    const { language, acts } = engine
    const implementation: Voice.Implementation<Acts> = {
      ...(language === undefined ? {} : { language }),
      ...(acts === undefined ? {} : { acts }),
      speak: (lines) =>
        Effect.forEach(lines, (line) => Effect.map(engineKey(id, language, line), (key) => ({ line, key }))).pipe(
          Effect.flatMap((wanted) => keep(wanted, (missing) => engine.speak(missing))),
          Effect.provideContext(platform),
        ),
    }
    return implementation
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
 * import { Speech } from "corte-video"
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
  given?: {
    /**
     * Supertonic's are `F1`–`F5` and `M1`–`M5`; Kokoro's, `af_heart` and 27 more; Kitten's, `Leo`
     * and 7 more; Chatterbox's, `default`, or a WAV's file URL, whose voice it copies.
     */
    readonly voice?: Cast[M]["voice"] | undefined
    /** An ISO 639-1 code, such as `en` or `es`. */
    readonly language?: Cast[M]["language"] | undefined
    /** 1 is the model's own pace; above is faster. A line's own speed wins. Chatterbox keeps its own. */
    readonly speed?: number | undefined
  } & Pick<Voice.Acted, Cast[M]["acts"]>,
): Effect.fn.Return<Voice.Implementation<Cast[M]["acts"]>, never, Synthesizer | FileSystem.FileSystem | Path.Path> {
  // Read as any model's: what the types allowed this one is checked again when a line is said.
  const options: {
    readonly voice?: string | URL | undefined
    readonly language?: string | undefined
    readonly speed?: number | undefined
    readonly intensity?: number | undefined
  } = given ?? {}
  const synthesizer = yield* Synthesizer
  const platform = yield* Effect.context<FileSystem.FileSystem | Path.Path>()
  const engine = registry[name]
  const settings = {
    model: name,
    // A recording's voice goes by its file URL.
    ...(options.voice === undefined
      ? {}
      : { voice: typeof options.voice === "string" ? options.voice : options.voice.href }),
    ...(options.language === undefined ? {} : { language: options.language }),
  }
  // How the cast acts every line that doesn't say: a line's own wins, as its speed does.
  const castIntensity = options.intensity
  const implementation: Voice.Implementation<Cast[M]["acts"]> = {
    language: options.language ?? engine.language,
    acts: engine.acts ?? [],
    speak: (lines) =>
      takes(
        synthesizer,
        lines.map((line): Line => {
          const acted: Voice.Line<Voice.Acting> = line
          const speed = acted.speed ?? options.speed
          const intensity = acted.intensity ?? castIntensity
          return {
            text: acted.text,
            ...settings,
            ...(speed === undefined ? {} : { speed }),
            ...(intensity === undefined ? {} : { intensity }),
          }
        }),
      ).pipe(Effect.provideContext(platform)),
  }
  return implementation
})
