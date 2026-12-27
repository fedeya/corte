import * as Config from "effect/Config"
import * as Effect from "effect/Effect"
import type * as FileSystem from "effect/FileSystem"
import * as FetchHttpClient from "effect/http/FetchHttpClient"
import * as HttpClient from "effect/http/HttpClient"
import * as HttpClientRequest from "effect/http/HttpClientRequest"
import type * as Path from "effect/Path"
import * as Redacted from "effect/Redacted"
import * as Schedule from "effect/Schedule"
import * as Schema from "effect/Schema"
import type { Voice, Words } from "@corte/core/Speech"
import { SpeechError } from "./error.ts"
import { wav } from "./wav.ts"
import { cached } from "./takes.ts"

// ElevenLabs' text to speech, as its HTTP API takes it: one request a line, raw 16-bit PCM back at
// 24 kHz, which every plan gets. corte keeps each take, as `Speech.cached` does: its `seed` doesn't
// promise the same take twice, and every take costs credits.

const endpoint = "https://api.elevenlabs.io/v1/text-to-speech"
const sampleRate = 24_000

/**
 * ElevenLabs' speech models when this was written; a newer one goes by its name too. v3 and v4 act
 * the most, and take a line's `direction`, which they read as an audio tag before the line:
 * `Villain.say("Run.", { direction: "whispers" })`; `eleven_multilingual_v2`, its default, is the
 * steadiest for long narration; the flash models are faster and cheaper.
 *
 * @category models
 */
export type Model =
  | "eleven_v4"
  | "eleven_v4_turbo"
  | "eleven_v3"
  | "eleven_multilingual_v2"
  | "eleven_flash_v2_5"
  | "eleven_flash_v2"
  | (string & {})

/**
 * The models that read a line's `direction`, as an audio tag before it.
 *
 * @category models
 */
export type Directed = "eleven_v3" | "eleven_v4" | "eleven_v4_turbo"

/**
 * What model `M` acts. All take intensity, v3 and v4 read directions, and v3, Multilingual v2
 * and Flash take speed. A union supports only the controls shared by every member. A model
 * the types can't tell, a `Model` chosen at run time, acts what every model does: an intensity.
 *
 * @category models
 */
export type Acts<M extends Model> =
  | "intensity"
  | ([M] extends [Directed] ? "direction" : never)
  | ([M] extends ["eleven_v3" | "eleven_multilingual_v2" | "eleven_flash_v2_5" | "eleven_flash_v2"] ? "speed" : never)

/**
 * How a cast says its lines: the model, the language they're in, their pace, and how much they're
 * acted, each a line's own winning.
 *
 * @category models
 */
export interface Options<M extends Model = Model> {
  /** `eleven_multilingual_v2` unless set. v3 and v4 take a line's `direction`. */
  readonly model?: M | undefined
  /** A BCP 47 tag, such as `en-GB` or `es`: what `corte listen` hears the lines in. */
  readonly language?: string | undefined
  /** 1 is the voice's own pace; ElevenLabs takes from 0.7 to 1.2. v4 keeps its own, and refuses one. */
  readonly speed?: "speed" extends Acts<M> ? number | undefined : never
  /** From 0, flat, through 1, the voice's own, to 2, the most it gives. */
  readonly intensity?: number | undefined
  /**
   * How this voice says words it would say wrong: a respelling only it needs. It wins over the
   * film's `Speech.lexicon`. ElevenLabs reads a word's alias.
   */
  readonly lexicon?: Words | undefined
}

/**
 * The voice settings an intensity sets, each from 0 to 1, as ElevenLabs names them.
 *
 * @category models
 */
export interface Settings {
  readonly stability: number
  readonly style: number
}

/**
 * corte's intensity as ElevenLabs' voice settings: 1 is its defaults, stability 0.5 and no style;
 * toward 0, steadier, to stability 1; toward 2, looser and more stylized, to stability 0 and style 1.
 *
 * @category models
 */
export const settings = (intensity: number | undefined): Settings => {
  const level = intensity ?? 1
  return { stability: 1 - level / 2, style: Math.max(0, level - 1) }
}

// What ElevenLabs says when it refuses: `{ detail: { code, message } }`, or a list of what was wrong.
const Refused = Schema.fromJsonString(
  Schema.Struct({
    detail: Schema.Struct({ code: Schema.optionalKey(Schema.String), message: Schema.optionalKey(Schema.String) }),
  }),
)
const Invalid = Schema.fromJsonString(Schema.Struct({ detail: Schema.Array(Schema.Struct({ msg: Schema.String })) }))
interface Refusal {
  readonly code: string | undefined
  readonly message: string
}
const refusalOf = (body: string): Refusal => {
  const refused = Schema.decodeOption(Refused)(body)
  if (refused._tag === "Some") {
    return { code: refused.value.detail.code, message: refused.value.detail.message ?? body.slice(0, 300) }
  }
  const invalid = Schema.decodeOption(Invalid)(body)
  return invalid._tag === "Some"
    ? { code: undefined, message: invalid.value.detail.map(({ msg }) => msg).join("; ") }
    : { code: undefined, message: body.slice(0, 300) || "no reason given" }
}

// A refusal worth asking again after a while: too many requests at once, or too fast.
class Busy extends Schema.TaggedError<Busy>("corte/ElevenLabs/Busy")("Busy", { message: Schema.String }) {}

const what = (status: number, code: string | undefined, message: string) =>
  status === 401
    ? `ElevenLabs refused the API key in ELEVENLABS_API_KEY: ${message}`
    : status === 402 || code === "insufficient_credits" || code === "quota_exceeded"
      ? `ElevenLabs has no credits left for this line: ${message}`
      : `ElevenLabs refused the line (HTTP ${status}): ${message}`

// 16-bit little-endian samples as floats from -1 to 1.
const floats = (bytes: Uint8Array) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return Float32Array.from(
    { length: Math.floor(bytes.byteLength / 2) },
    (_, index) => view.getInt16(index * 2, true) / 32_768,
  )
}

/**
 * A voice of ElevenLabs, by its id in your ElevenLabs voices, for `toLayer` to cast a film's voice
 * with. It acts an intensity, and with v3 or v4 a line's `direction` too, read as an audio tag before
 * the line, `[whispers] Run.`: a voice whose lines are directed is cast only with those. Each take is kept in corte's cache, by the voice, its settings and
 * the line, so a line is paid for once; a film whose takes are all kept renders without a key. A
 * line that isn't kept yet is said with the API key in `ELEVENLABS_API_KEY`. Its free plan is for
 * non-commercial work that credits elevenlabs.io; its use policy forbids passing a voice off as a
 * person's or copying one without consent.
 *
 * ```ts
 * import { ElevenLabs, Speech } from "corte-video"
 *
 * class Villain extends Speech.Voice<Villain>()("film/Villain", { acts: ["intensity"] }) {}
 *
 * export const cast = Villain.toLayer(ElevenLabs.voice("your-voice-id", { model: "eleven_v3", language: "es" }))
 * ```
 *
 * @category constructors
 */
export function voice<const M extends Model = "eleven_multilingual_v2">(
  id: string,
  options?: Options<M>,
): Effect.Effect<Voice.Implementation<Acts<M>, SpeechError>, never, FileSystem.FileSystem | Path.Path>
export function voice(
  id: string,
  options: Omit<Options, "speed"> & { readonly speed?: number | undefined } = {},
): Effect.Effect<Readonly<Voice.Implementation<Voice.Acting, SpeechError>>, never, FileSystem.FileSystem | Path.Path> {
  const model: Model = options.model ?? "eleven_multilingual_v2"
  const directed = model === "eleven_v3" || model === "eleven_v4" || model === "eleven_v4_turbo"
  const acts: Array<Voice.Acting> = ["intensity"]
  if (directed) acts.push("direction")
  if (!model.startsWith("eleven_v4")) acts.push("speed")
  const say = Effect.fnUntraced(function* (line: Voice.Line<Voice.Acting>) {
    // One the types let through, from a model named at run time, is refused before it's paid for.
    if (line.direction !== undefined && !directed) {
      return yield* new SpeechError({
        message: `${model} doesn't read a direction, asked of "${line.text}": use eleven_v3 or eleven_v4, which read it as an audio tag, or leave direction out`,
      })
    }
    const text = line.direction === undefined ? line.text : `[${line.direction}] ${line.text}`
    const speed = line.speed ?? options.speed
    const key = yield* Config.Redacted("ELEVENLABS_API_KEY").pipe(
      Effect.mapError(
        (cause) =>
          new SpeechError({
            message: `ElevenLabs needs an API key to say "${line.text}": set ELEVENLABS_API_KEY to one from elevenlabs.io`,
            cause,
          }),
      ),
    )
    const request = HttpClientRequest.post(`${endpoint}/${encodeURIComponent(id)}`).pipe(
      HttpClientRequest.setUrlParam("output_format", `pcm_${sampleRate}`),
      HttpClientRequest.setHeader("xi-api-key", Redacted.value(key)),
      HttpClientRequest.bodyJsonUnsafe({
        text,
        model_id: model,
        voice_settings: { ...settings(line.intensity ?? options.intensity), ...(speed === undefined ? {} : { speed }) },
      }),
    )
    const response = yield* HttpClient.execute(request).pipe(
      Effect.mapError((cause) => new SpeechError({ message: `Cannot reach ElevenLabs: ${cause.message}`, cause })),
    )
    if (response.status !== 200) {
      const body = yield* response.text.pipe(Effect.orElseSucceed(() => ""))
      const { code, message } = refusalOf(body)
      if (response.status === 429 && code !== "daily_generation_limit_reached") return yield* new Busy({ message })
      return yield* new SpeechError({ message: what(response.status, code, message) })
    }
    const pcm = yield* response.arrayBuffer.pipe(
      Effect.mapError((cause) => new SpeechError({ message: `ElevenLabs cut off "${line.text}"`, cause })),
    )
    return wav({ sampleRate, channels: [floats(new Uint8Array(pcm))] })
  })
  const engine: Voice.Implementation<Voice.Acting, SpeechError> = {
    ...(options.language === undefined ? {} : { language: options.language }),
    ...(options.lexicon === undefined ? {} : { lexicon: options.lexicon }),
    acts,
    speak: (lines) =>
      Effect.forEach(
        lines,
        (line) =>
          say(line).pipe(
            // Asked again, a second and then longer apart, while it's busy.
            Effect.retry({
              while: (error) => error._tag === "Busy",
              schedule: Schedule.exponential("1 second"),
              times: 5,
            }),
            Effect.catchTag("Busy", ({ message }) =>
              Effect.fail(new SpeechError({ message: `ElevenLabs stayed too busy to say "${line.text}": ${message}` })),
            ),
          ),
        { concurrency: 2 },
      ).pipe(Effect.provide(FetchHttpClient.layer)),
  }
  // Every setting that changes a take names the cast in corte's cache; the language is in its key already.
  const kept = cached(
    `elevenlabs/${JSON.stringify([id, model, options.speed ?? null, options.intensity ?? null])}`,
    engine,
  )
  if (acts.includes("speed")) return kept
  // Reject the whole batch before reading older cached takes or paying for any line.
  return Effect.map(kept, (voice) => ({
    ...voice,
    speak: (lines: ReadonlyArray<Voice.Line<Voice.Acting>>) => {
      const line = lines.find((item) => (item.speed ?? options.speed) !== undefined)
      if (line === undefined) return voice.speak(lines)
      return Effect.fail(
        new SpeechError({
          message: `${model} keeps its own pace, and "${line.text}" is said at a speed of ${line.speed ?? options.speed}: use eleven_multilingual_v2 or eleven_flash_v2_5, which apply one, or leave speed out`,
        }),
      )
    },
  }))
}
