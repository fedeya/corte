import { expect, it } from "@effect/vitest"
import { join } from "node:path"
import { ConfigProvider, Effect, FileSystem, Schema } from "effect"
import { wavSeconds } from "../../../tests/fixtures/wav.ts"
import { FetchHttpClient } from "effect/http"
import { ElevenLabs, Film, Speech, Video } from "corte-video"
import { services } from "../../../tests/support.ts"

// ElevenLabs as corte talks to it, faked: what each request asked, and a tenth of a second of tone back.
interface Asked {
  readonly url: URL
  readonly key: string | null
  readonly body: unknown
}
const service = (asked: Array<Asked>, answers: Array<Response> = []) => {
  const fake: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init)
    asked.push({ url: new URL(request.url), key: request.headers.get("xi-api-key"), body: await request.json() })
    const answer = answers.shift()
    if (answer !== undefined) return answer
    const pcm = new Int16Array(2400).fill(4000)
    return new Response(pcm.buffer, { status: 200 })
  }
  return fake
}

const withCache = <A, E, R>(
  effect: (directory: string) => Effect.Effect<A, E, R>,
  key: string | undefined = "sk-test",
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const directory = yield* fs.makeTempDirectoryScoped()
    const settings =
      key === undefined ? { CORTE_CACHE: directory } : { CORTE_CACHE: directory, ELEVENLABS_API_KEY: key }
    return yield* effect(directory).pipe(
      Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown(settings)),
    )
  })

const Black = Video.view({ name: "Black", view: (h) => h.group() })
class Villain extends Speech.Voice<Villain>()("film/Villain", { acts: ["intensity", "speed"] }) {}
const timeline = Film.shot(
  Black,
  Effect.gen(function* () {
    yield* Villain.say("Kneel.", { speed: 0.9 })
    yield* Villain.say("¡Mueran!", { intensity: 2 })
  }),
)
const cast = Villain.toLayer(ElevenLabs.voice("voice-1", { model: "eleven_v3", language: "es" }))
const layout = (fetch: typeof globalThis.fetch) =>
  Film.layout(timeline).pipe(Effect.provide(cast), Effect.provideService(FetchHttpClient.Fetch, fetch))
const reason = (error: Film.LayoutError) =>
  error.reason._tag === "UnsaidError" && Schema.is(Speech.SpeechError)(error.reason.cause)
    ? error.reason.cause.message
    : error.message

it("acts corte's intensity as ElevenLabs' stability and style, its defaults at 1", () => {
  expect([0, 0.5, 1, 1.5, 2, undefined].map(ElevenLabs.settings)).toEqual([
    { stability: 1, style: 0 },
    { stability: 0.75, style: 0 },
    { stability: 0.5, style: 0 },
    { stability: 0.25, style: 0.5 },
    { stability: 0, style: 1 },
    { stability: 0.5, style: 0 },
  ])
})

it.effect("asks ElevenLabs for each line once, as 24 kHz PCM, with the voice, model and how it's acted", () =>
  withCache((directory) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const asked: Array<Asked> = []
      const laid = yield* layout(service(asked))
      expect(asked.map(({ url }) => `${url.origin}${url.pathname}?${url.searchParams}`)).toEqual([
        "https://api.elevenlabs.io/v1/text-to-speech/voice-1?output_format=pcm_24000",
        "https://api.elevenlabs.io/v1/text-to-speech/voice-1?output_format=pcm_24000",
      ])
      expect(asked.map(({ key }) => key)).toEqual(["sk-test", "sk-test"])
      expect(asked.map(({ body }) => body)).toEqual([
        { text: "Kneel.", model_id: "eleven_v3", voice_settings: { stability: 0.5, style: 0, speed: 0.9 } },
        { text: "¡Mueran!", model_id: "eleven_v3", voice_settings: { stability: 0, style: 1 } },
      ])
      // A tenth of a second each, as the PCM it sent back.
      expect([...laid.takes.values()].map(wavSeconds)).toEqual([0.1, 0.1])
      expect(yield* fs.readDirectory(join(directory, "speech"))).toHaveLength(2)
      // Laid out again, it's paid for nothing.
      yield* layout(service(asked))
      expect(asked).toHaveLength(2)
    }),
  ).pipe(Effect.provide(services)),
)

it.effect("renders takes it kept without a key, and asks for one only for a line it hasn't said", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const directory = yield* fs.makeTempDirectoryScoped()
    const provider = (settings: Record<string, string>) =>
      Effect.provideService(
        ConfigProvider.ConfigProvider,
        ConfigProvider.fromUnknown({ CORTE_CACHE: directory, ...settings }),
      )
    const asked: Array<Asked> = []
    const missing = yield* Effect.flip(layout(service(asked)).pipe(provider({})))
    expect(reason(missing)).toContain("set ELEVENLABS_API_KEY")
    expect(asked).toHaveLength(0)
    yield* layout(service(asked)).pipe(provider({ ELEVENLABS_API_KEY: "sk-test" }))
    yield* layout(service(asked)).pipe(provider({}))
    expect(asked).toHaveLength(2)
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.effect("says why ElevenLabs refused a line, in its own words", () =>
  withCache(() =>
    Effect.gen(function* () {
      const refused = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
      const bad = yield* Effect.flip(
        layout(service([], [refused(401, { detail: { code: "invalid_api_key", message: "Invalid API key" } })])),
      )
      expect(reason(bad)).toBe("ElevenLabs refused the API key in ELEVENLABS_API_KEY: Invalid API key")
      const broke = yield* Effect.flip(
        layout(
          service([], [refused(402, { detail: { code: "insufficient_credits", message: "Not enough credits" } })]),
        ),
      )
      expect(reason(broke)).toBe("ElevenLabs has no credits left for this line: Not enough credits")
      const invalid = yield* Effect.flip(
        layout(service([], [refused(422, { detail: [{ msg: "speed must be at least 0.7" }] })])),
      )
      expect(reason(invalid)).toBe("ElevenLabs refused the line (HTTP 422): speed must be at least 0.7")
    }),
  ).pipe(Effect.provide(services)),
)

it.effect("refuses a speed v4 wouldn't apply, before asking for it", () =>
  withCache(() =>
    Effect.gen(function* () {
      const asked: Array<Asked> = []
      // @ts-expect-error exercise a cast from untyped JavaScript
      const paced = Villain.toLayer(ElevenLabs.voice("voice-1", { model: "eleven_v4" }))
      const error = yield* Effect.flip(
        Film.layout(timeline).pipe(Effect.provide(paced), Effect.provideService(FetchHttpClient.Fetch, service(asked))),
      )
      expect(reason(error)).toBe(
        'eleven_v4 keeps its own pace, and "Kneel." is said at a speed of 0.9: use eleven_multilingual_v2 or eleven_flash_v2_5, which apply one, or leave speed out',
      )
      expect(asked).toHaveLength(0)
    }),
  ).pipe(Effect.provide(services)),
)

it.effect("rejects saved v4 model speed, even 1, before any request", () =>
  withCache(() =>
    Effect.gen(function* () {
      const asked: Array<Asked> = []
      for (const model of ["eleven_v4", "eleven_v4_turbo"] as const) {
        const options = { model, speed: 1 }
        // @ts-expect-error saved settings are checked, even when the speed equals the default
        const engine = yield* ElevenLabs.voice("voice-1", options)
        const failure = yield* Effect.flip(
          engine.speak([{ text: "One." }]).pipe(Effect.provideService(FetchHttpClient.Fetch, service(asked))),
        )
        expect(failure.message).toContain(`${model} keeps its own pace`)
      }
      expect(asked).toEqual([])
    }),
  ).pipe(Effect.provide(services)),
)

it.live("asks again, a second later, when ElevenLabs is busy", () =>
  withCache(() =>
    Effect.gen(function* () {
      const asked: Array<Asked> = []
      const busy = new Response(JSON.stringify({ detail: { code: "concurrent_limit_exceeded", message: "Busy" } }), {
        status: 429,
      })
      yield* layout(service(asked, [busy]))
      // Two lines, one of them asked twice.
      expect(asked).toHaveLength(3)
    }),
  ).pipe(Effect.scoped, Effect.provide(services)),
)

// It acts an intensity, so it casts a voice whose lines ask for one; and it's an Effect `toLayer` takes.
export const acting = Villain.toLayer(ElevenLabs.voice("voice-1", { intensity: 1.4 }))

class Whisperer extends Speech.Voice<Whisperer>()("film/Whisperer", { acts: ["direction"] }) {}

it.effect("sends a line's direction to v3 and v4 as an audio tag before it, and keeps a take for each", () =>
  withCache(() =>
    Effect.gen(function* () {
      const asked: Array<Asked> = []
      const directed = Film.shot(
        Black,
        Effect.gen(function* () {
          yield* Whisperer.say("Run.", { direction: "whispers" })
          yield* Whisperer.say("Run.")
        }),
      )
      const laid = yield* Film.layout(directed).pipe(
        Effect.provide(Whisperer.toLayer(ElevenLabs.voice("voice-1", { model: "eleven_v4_turbo" }))),
        Effect.provideService(FetchHttpClient.Fetch, service(asked)),
      )
      expect(asked.map(({ body }) => body)).toEqual([
        { text: "[whispers] Run.", model_id: "eleven_v4_turbo", voice_settings: { stability: 0.5, style: 0 } },
        { text: "Run.", model_id: "eleven_v4_turbo", voice_settings: { stability: 0.5, style: 0 } },
      ])
      // Its caption is the line, without the tag.
      expect(laid.timing.lines.map(({ caption }) => caption)).toEqual(["Run.", "Run."])
    }),
  ).pipe(Effect.provide(services)),
)

it.effect("refuses a direction a model named at run time doesn't read, before asking for it", () =>
  withCache(() =>
    Effect.gen(function* () {
      const asked: Array<Asked> = []
      const named = (name: string): ElevenLabs.Model => name
      const engine = yield* ElevenLabs.voice("voice-1", { model: named("eleven_multilingual_v2") })
      // Its type says it acts an intensity only; one built aside still refuses a direction.
      const lines: ReadonlyArray<Speech.Voice.Line<"intensity" | "direction">> = [
        { text: "Run.", direction: "whispers" },
      ]
      const loose: Speech.Voice.Implementation<"intensity" | "direction", Speech.SpeechError> = {
        ...engine,
        speak: (said) => engine.speak(said),
      }
      const error = yield* Effect.flip(
        loose.speak(lines).pipe(Effect.provideService(FetchHttpClient.Fetch, service(asked))),
      )
      expect(error.message).toBe(
        'eleven_multilingual_v2 doesn\'t read a direction, asked of "Run.": use eleven_v3 or eleven_v4, which read it as an audio tag, or leave direction out',
      )
      expect(asked).toHaveLength(0)
    }),
  ).pipe(Effect.provide(services)),
)

// A voice whose lines are directed is cast only with a model that reads a direction.
export const directed = Whisperer.toLayer(ElevenLabs.voice("voice-1", { model: "eleven_v3" }))
// @ts-expect-error eleven_multilingual_v2, the default, doesn't read a direction
export const undirected = Whisperer.toLayer(ElevenLabs.voice("voice-1"))
// @ts-expect-error the flash models don't read one either
export const flash = Whisperer.toLayer(ElevenLabs.voice("voice-1", { model: "eleven_flash_v2_5" }))
// @ts-expect-error nor does a model the types can't tell
export const chosen = (model: ElevenLabs.Model) => Whisperer.toLayer(ElevenLabs.voice("voice-1", { model }))

class Paced extends Speech.Voice<Paced>()("film/Paced", { acts: ["speed"] }) {}
const third = ElevenLabs.voice("a", { model: "eleven_v3" })
const fourth = ElevenLabs.voice("b", { model: "eleven_v4" })
export const paceTypes = (
  fixed: "eleven_v4" | "eleven_v4_turbo",
  mixed: "eleven_v3" | "eleven_v4",
  dynamic: ElevenLabs.Model,
) => [
  Paced.toLayer(ElevenLabs.voice("id", { speed: 1.1 })),
  Paced.toLayer(ElevenLabs.voice("id", { model: "eleven_v3" })),
  // @ts-expect-error v4 ignores synthesis speed
  ElevenLabs.voice("id", { model: "eleven_v4", speed: 1 }),
  // @ts-expect-error v4 turbo ignores synthesis speed
  ElevenLabs.voice("id", { model: "eleven_v4_turbo", speed: 0.9 }),
  // @ts-expect-error v4 cannot cast a paced voice
  Paced.toLayer(ElevenLabs.voice("id", { model: fixed })),
  // @ts-expect-error v4 remains possible
  Paced.toLayer(ElevenLabs.voice("id", { model: mixed })),
  Paced.toLayer(mixed === "eleven_v3" ? third : ElevenLabs.voice("id")),
  Whisperer.toLayer(mixed === "eleven_v3" ? third : fourth),
  // @ts-expect-error only one possible cast has speed
  Paced.toLayer(mixed === "eleven_v3" ? ElevenLabs.voice("id") : ElevenLabs.voice("id", { model: "eleven_v4" })),
  // @ts-expect-error v4 cannot be widened to v3 even though both act direction and intensity
  Paced.toLayer(mixed === "eleven_v3" ? third : fourth),
  // @ts-expect-error the runtime model may not accept speed
  Paced.toLayer(ElevenLabs.voice("id", { model: dynamic })),
]
