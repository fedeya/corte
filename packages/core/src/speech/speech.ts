import * as Effect from "effect/Effect"
import type * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import type * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import { pcm16 } from "../internal/wav.ts"
import type * as Chatterbox from "./chatterbox.ts"
import type * as Kitten from "./kitten.ts"
import type * as Kokoro from "./kokoro.ts"
import * as Models from "./model.ts"
import { registry } from "./registry.ts"
import type * as Supertonic from "./supertonic.ts"
import { SpeechError, Transcriber } from "./line.ts"
import { engineKey, keep } from "./takes.ts"
import { voiceOf } from "./local.ts"
import type { Voice } from "./voice.ts"
import type * as Sound from "../sound.ts"
import * as Whisper from "./whisper.ts"

export { type Sound, SpeechError, Transcriber } from "./line.ts"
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
 * An engine of your own whose takes corte keeps in its cache, as it keeps a model's: a line is said
 * once, and again only when its text, pace or intensity change, or the cast's `id` does. Give a
 * cloud voice one, so a render doesn't pay for lines already said. The `id` names what says the
 * lines, such as `"elevenlabs/eleven_v3/George"`: corte can't see inside an engine, so change the
 * id whenever the engine would say a line differently, with another voice, model or setting.
 * The takes are kept as the engine said them, and its `trim` stays the cast's: whether the film
 * takes the silence around them off isn't part of the id.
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
    const { language, acts, trim } = engine
    const implementation: Voice.Implementation<Acts> = {
      ...(language === undefined ? {} : { language }),
      ...(acts === undefined ? {} : { acts }),
      ...(trim === undefined ? {} : { trim }),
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
 * voice with: its voice, language and pace, each the model's own unless set. The model runs on this
 * machine and loads only when a line needs saying: it needs `onnxruntime-node`, Kokoro and Kitten
 * also `phonemizer`, and Chatterbox `@huggingface/tokenizers`. Each take is kept in corte's cache,
 * so a line is said once until its text or settings change.
 * It's an Effect, built when the cast's Layer is, as `Command.Service`'s `toLayer` takes one;
 * another engine is a `Speech.Voice.Implementation` of your own, given to `toLayer` as it is.
 * Supertonic's license asks you to say the voice is machine-generated.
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
export const model = <const M extends Model>(
  name: M,
  options?: {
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
): Effect.Effect<Voice.Implementation<Cast[M]["acts"]>, never, FileSystem.FileSystem | Path.Path> =>
  voiceOf(registry[name], options)
