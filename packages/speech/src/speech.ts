import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import type * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import type * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import type * as Chatterbox from "./chatterbox.ts"
import type * as Kitten from "./kitten.ts"
import type * as Kokoro from "./kokoro.ts"
import type * as Qwen from "./qwen.ts"
import * as Models from "./model.ts"
import { registry, type Shared } from "./registry.ts"
import type * as Supertonic from "./supertonic.ts"
import type { Sound, Voice, Words } from "@corte/core/Speech"
import type { Designed } from "./designed.ts"
import { SpeechError } from "./error.ts"
import { voiceOf } from "./local.ts"
import * as Whisper from "./whisper.ts"

export { SpeechError } from "./error.ts"
export { Designed, designed } from "./designed.ts"
export { wav } from "./wav.ts"
export { cached } from "./takes.ts"

/**
 * The speech models corte runs on this machine, by the name `corte install speech` gives them.
 *
 * @category speech models
 */
export const Model = Schema.Literals(["supertonic-3", "kokoro", "kitten-nano", "chatterbox", "qwen3-tts"])
export type Model = typeof Model.Type

/**
 * What each model's lines can ask for: its voices, its languages, how it acts a line, which
 * `Speech.Voice`'s `acts` asks of it, and whether it takes a pace. Chatterbox acts an intensity, and
 * copies a voice from a recording: a WAV's file URL, `new URL("./villain.wav", import.meta.url)`, or
 * a voice `Speech.designed` from a description. Qwen3-TTS has no voices of its own: it says each line
 * in a designed voice, as the line's `direction` says.
 *
 * @also available voices
 * @category speech models
 */
export interface Cast {
  readonly "supertonic-3": {
    readonly voice: Supertonic.Voice
    readonly language: Supertonic.Language
    readonly acts: "speed"
    readonly speed: number
  }
  readonly kokoro: {
    readonly voice: Kokoro.Voice
    readonly language: "en"
    readonly acts: "speed"
    readonly speed: number
  }
  readonly "kitten-nano": {
    readonly voice: Kitten.Voice
    readonly language: "en"
    readonly acts: "speed"
    readonly speed: number
  }
  readonly chatterbox: {
    readonly voice: (typeof Chatterbox.voices)[number] | URL | Designed
    readonly language: Chatterbox.Language
    readonly acts: "intensity"
    readonly speed: never
  }
  readonly "qwen3-tts": {
    readonly voice: Designed
    readonly language: Qwen.Language
    readonly acts: "direction"
    readonly speed: never
  }
}

const megabytes = (model: Models.Download) => `${Math.round(Models.size(model) / 1e6)} MB`
const failed = (message: string) => new SpeechError({ message })

/**
 * Hears speech and writes it down: a local model, a cloud service, or a fake in a test.
 * `Speech.transcriber` runs the model `corte install hearing` downloads, on this machine.
 *
 * @category services
 */
export class Transcriber extends Context.Service<
  Transcriber,
  {
    /** One string per sound, in order. An empty string means the model returned no words. */
    readonly transcribe: (sounds: ReadonlyArray<Sound>) => Effect.Effect<ReadonlyArray<string>, SpeechError>
  }
>()("corte/Speech/Transcriber") {}

/**
 * Writes down what sounds say with Whisper small, on this machine, from the files `corte install
 * hearing` downloads; it needs `onnxruntime-node`. The model loads each time it's asked, for all
 * the sounds it's given, so hand it every line at once.
 *
 * @also speech to text, transcription, asr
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
 * A voice of one of the models `corte install speech` downloads, for `toLayer` to cast a film's
 * voice with: its voice, language and pace, each the model's own unless set. The model runs on this
 * machine and loads only when a line needs saying: it needs `onnxruntime-node`, Kokoro and Kitten
 * also `phonemizer`, and Chatterbox and Qwen3-TTS `@huggingface/tokenizers`. Each take is kept in
 * corte's cache, so a line is said once until its text or settings change.
 * It's an Effect, built when the cast's Layer is, as `Command.Service`'s `toLayer` takes one;
 * another engine is a `Speech.Voice.Implementation` of your own, given to `toLayer` as it is.
 * Supertonic's license asks you to say the voice is machine-generated.
 *
 * | Model | Speaks | Voices |
 * |---|---|---|
 * | `supertonic-3` | 31 languages, `language: "es"`, `"fr"`, `"ja"`, … | `F1`–`F5`, `M1`–`M5` |
 * | `kokoro` | English, American (`af_*`, `am_*`) and British (`bf_*`, `bm_*`) | `af_heart`, `am_michael`, `bm_george`, … |
 * | `kitten-nano` | English, the lightest | `Bella`, `Luna`, `Rosie`, `Kiki`, `Jasper`, `Bruno`, `Hugo`, `Leo` |
 * | `chatterbox` | 19 languages; acts `intensity`; keeps its own pace, no `speed` | `default`, a WAV's file URL to copy, of a voice you may use, or a `Speech.designed` voice to copy |
 * | `qwen3-tts` | 10 languages; acts each line's `direction`; keeps its own pace, no `speed`; the largest | a `Speech.designed` voice, made anew for each line |
 *
 * Install one with `corte install speech kokoro`, and its packages with
 * `bun add onnxruntime-node phonemizer`.
 *
 * ```ts
 * import { Speech } from "corte-video"
 *
 * class Narrator extends Speech.Voice<Narrator>()("film/Narrator") {}
 *
 * export const cast = Narrator.toLayer(Speech.model("kokoro", { voice: "bm_george", speed: 0.92 }))
 * ```
 *
 * A voice designed from a description says each line in it with Qwen3-TTS, which takes a line's
 * `direction`; Chatterbox copies it instead, from a recording Qwen3-TTS makes of it once, so its
 * lines are one voice that acts only an `intensity`, and both models are installed:
 *
 * ```ts
 * import { Speech } from "corte-video"
 * import { Effect } from "effect"
 *
 * const pirate = Speech.designed("An old pirate captain with a deep, gravelly voice, slightly drunk.")
 *
 * class Captain extends Speech.Voice<Captain>()("film/Captain", { acts: ["direction"] }) {}
 * class Echo extends Speech.Voice<Echo>()("film/Echo", { acts: ["intensity"] }) {}
 *
 * export const scene = Effect.gen(function* () {
 *   yield* Captain.say("No hagas ruido.", { direction: "Whispering, terrified." })
 *   yield* Echo.say("¡Todos a cubierta!", { intensity: 2 })
 * })
 *
 * export const cast = [
 *   Captain.toLayer(Speech.model("qwen3-tts", { voice: pirate, language: "es" })),
 *   Echo.toLayer(Speech.model("chatterbox", { voice: pirate, language: "es" })),
 * ] as const
 * ```
 *
 * @also tts, voiceover
 * @category voices
 */
export const model = <const M extends Model>(
  name: M,
  options?: {
    /**
     * Supertonic's are `F1`–`F5` and `M1`–`M5`; Kokoro's, `af_heart` and 27 more; Kitten's, `Leo`
     * and 7 more; Chatterbox's, `default`, a WAV's file URL, whose voice it copies, or a
     * `Speech.designed` voice, which it copies too; Qwen3-TTS's, a `Speech.designed` voice, a clear,
     * warm adult voice unless set.
     */
    readonly voice?: Shared<M, "voice"> | undefined
    /** An ISO 639-1 code, such as `en` or `es`. */
    readonly language?: Shared<M, "language"> | undefined
    /**
     * 1 is the model's own pace; above is faster. A line's own speed wins. Chatterbox and Qwen3-TTS
     * keep their own: ask Qwen3-TTS for a pace in a line's `direction`.
     */
    readonly speed?: Shared<M, "speed"> | undefined
    /**
     * How this model says words it would say wrong, in the cast's language: a respelling only it
     * needs, `{ shadow: { alias: "chádou" } }` for Supertonic reading a Spanish line. It wins over the
     * film's `Speech.lexicon`. Kokoro and Kitten read a word's `ipa` too.
     */
    readonly lexicon?: Words | undefined
  } & Pick<Voice.Acted, Extract<Shared<M, "acts">, "intensity">>,
): Effect.Effect<Voice.Implementation<Shared<M, "acts">, SpeechError>, never, FileSystem.FileSystem | Path.Path> =>
  voiceOf(registry[name], options)
