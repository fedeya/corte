import { expect, expectTypeOf, it } from "@effect/vitest"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { ConfigProvider, Context, Effect, FileSystem, Layer } from "effect"
import { stereoPcm16, wavSeconds } from "../../../tests/fixtures/wav.ts"
import { lengths, toneOf } from "../../../tests/fixtures/speech.ts"
import { Film, Speech, Video } from "corte-video"
import { services } from "../../../tests/support.ts"
import * as Chatterbox from "../src/chatterbox.ts"
import * as Qwen from "../src/qwen.ts"
import * as English from "../src/english.ts"
import * as Kokoro from "../src/kokoro.ts"
import { sha256, takeKey } from "../src/takes.ts"
import * as SpeechInstall from "../src/install.ts"
import type { Line } from "../src/line.ts"
import * as Local from "../src/local.ts"
import * as Models from "../src/model.ts"
import { SpeechError } from "../src/error.ts"
import { registry } from "../src/registry.ts"

// A model that says every line as such a tone, and keeps what it was asked. It has no files, so
// it's installed on any machine; it acts an intensity and copies a voice, as Chatterbox does.
const toneModel = (spoken: Array<string>): Models.Model<"intensity" | "speed"> => ({
  name: "tone",
  title: "Tone",
  description: "Says a line as a tone",
  license: "none",
  repository: "corte/tone",
  revision: "0000000000000000000000000000000000000000",
  files: [],
  packages: [],
  voices: ["low", "high"],
  languages: ["en", "es"],
  voice: "low",
  language: "en",
  acts: ["intensity", "speed"],
  copies: true,
  speak: (_directory, takes) =>
    Effect.sync(() =>
      takes.map(({ text, voice, language, speed }) => {
        spoken.push(`${voice} ${language} ${speed} ${text}`)
        return toneOf(text)
      }),
    ),
})

const withCache = <A, E, R>(effect: (directory: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const directory = yield* fs.makeTempDirectoryScoped()
    return yield* effect(directory).pipe(
      Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown({ CORTE_CACHE: directory })),
    )
  })

class Narrator extends Speech.Voice<Narrator>()("speech/Narrator") {}
const Black = Video.view({ name: "Black", view: (h) => h.group() })

it.effect("checks every line's voice, language, pace and acting before loading anything", () =>
  withCache((directory) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const refusal = (model: Speech.Model, line: Line) =>
        Effect.flip(Local.say(registry[model], [{ text: "Hi." }, line])).pipe(Effect.map((error) => error.message))
      expect(yield* refusal("chatterbox", { text: "Hi.", voice: "villain" })).toBe(
        'Chatterbox Multilingual has no voice "villain": use default, or a WAV\'s file URL to copy its voice',
      )
      expect(yield* refusal("kokoro", { text: "Hi.", voice: "file:///villain.wav" })).toContain(
        'Kokoro 82M has no voice "file:///villain.wav"',
      )
      expect(yield* refusal("kokoro", { text: "Hi.", intensity: 2 })).toBe(
        'Kokoro 82M doesn\'t act an intensity, asked of "Hi."; chatterbox does',
      )
      expect(yield* refusal("chatterbox", { text: "Hi.", intensity: 2.5 })).toBe(
        '"Hi." is acted at an intensity of 2.5: an intensity goes from 0 to 2',
      )
      expect(yield* refusal("supertonic-3", { text: "Hi.", voice: "Z9" })).toContain(
        'Supertonic 3 has no voice "Z9": use F1, F2',
      )
      expect(yield* refusal("kokoro", { text: "Hi.", voice: "F1" })).toContain(
        'Kokoro 82M has no voice "F1": use af_alloy',
      )
      expect(yield* refusal("kitten-nano", { text: "Hola.", language: "es" })).toBe(
        'Kitten TTS Nano doesn\'t speak "es"; supertonic-3, chatterbox and qwen3-tts do',
      )
      expect(yield* refusal("supertonic-3", { text: "Hi.", language: "tlh" })).toBe('Supertonic 3 doesn\'t speak "tlh"')
      expect(yield* refusal("kokoro", { text: "Hi.", direction: "whispering" })).toBe(
        'Kokoro 82M doesn\'t take a direction, asked of "Hi."; qwen3-tts does',
      )
      expect(yield* refusal("kokoro", { text: "Hi.", description: "A pirate." })).toBe(
        "Kokoro 82M can't say a designed voice: qwen3-tts says one, and chatterbox copies one. Pick one of its voices instead",
      )
      expect(yield* refusal("qwen3-tts", { text: "Hi.", voice: "M1" })).toBe(
        'Qwen3-TTS VoiceDesign has no voices of its own, and was cast with the voice "M1": describe one, voice: Speech.designed("an old sailor, deep and gravelly")',
      )
      expect(yield* refusal("qwen3-tts", { text: "Hi.", direction: " " })).toBe(
        '"Hi." is directed with an empty direction: say how it\'s said, or leave it out',
      )
      expect(yield* fs.readDirectory(directory)).toEqual([])
    }),
  ).pipe(Effect.provide(services)),
)

it.effect("says how to install a model that isn't there", () =>
  withCache(() =>
    Effect.gen(function* () {
      // What says a line keys its take: the model, its files, and the voice and language.
      expect(Local.sayer(registry["kitten-nano"], { text: "Hi." })).toBe("kitten-nano@84781d7.2/Leo/en")
      expect(Local.sayer(registry.kokoro, { text: "Hi.", voice: "bm_george" })).toBe("kokoro@1939ad2.2/bm_george/en")
      const voice = yield* Speech.model("kitten-nano")
      const error = yield* Effect.flip(voice.speak([{ text: "Hi." }]))
      expect(error.message).toBe(
        "Kitten TTS Nano is not installed. Run `corte install speech kitten-nano` to download it once (28 MB)",
      )
      expect(yield* SpeechInstall.installed("kitten-nano")).toBe(false)
    }),
  ).pipe(Effect.provide(services)),
)

it.effect("refuses saved speed before loading a fixed-pace voice or preparing its reference", () =>
  Effect.gen(function* () {
    for (const name of ["qwen3-tts", "chatterbox"] as const) {
      const options = { speed: 1, voice: Speech.designed("A calm reader.") }
      // @ts-expect-error neither engine accepts a synthesis speed
      const engine = yield* Speech.model(name, options)
      const error = yield* Effect.flip(engine.speak([{ text: "Hello." }]))
      expect(error.message).toContain("keeps its own pace")
    }
  }).pipe(Effect.provide(services)),
)

it.effect("keeps a model's takes: each said once, with the cast's voice and pace and the line's own", () =>
  withCache((directory) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const spoken: Array<string> = []
      class Paced extends Speech.Voice<Paced>()("speech/Paced", { acts: ["speed"] }) {}
      const cast = Paced.toLayer(Local.voiceOf(toneModel(spoken), { voice: "high", speed: 0.9 }))
      const timeline = Film.shot(
        Black,
        Effect.gen(function* () {
          yield* Paced.say("This is Spot.")
          yield* Paced.say("Mostly.", { speed: 0.8 })
        }),
      )
      const layout = Film.layout(timeline).pipe(Effect.provide(cast))
      const { timing } = yield* layout
      expect(spoken).toEqual(["high en 0.9 This is Spot.", "high en 0.8 Mostly."])
      expect(timing.lines.map(({ language }) => language)).toEqual(["en", "en"])
      expect(yield* fs.readDirectory(join(directory, "speech"))).toHaveLength(2)
      // Laid out again, every take is in the cache.
      yield* layout
      expect(spoken).toHaveLength(2)
      // They're kept as the model said them: cast to play whole, the same takes last a second more
      // each, the silence they were said with, and nothing is said again.
      const whole = Paced.toLayer(
        Effect.map(Local.voiceOf(toneModel(spoken), { voice: "high", speed: 0.9 }), (voice) => ({
          ...voice,
          trim: false,
        })),
      )
      const kept = yield* Film.layout(timeline).pipe(Effect.provide(whole))
      expect(spoken).toHaveLength(2)
      expect(lengths(kept)).toEqual([1.65, 1.35])
      expect(lengths({ timing })).toEqual([0.83, 0.53])
    }),
  ).pipe(Effect.provide(services)),
)

it.effect("needs neither a voice recording nor a cache directory for an empty batch", () =>
  withCache((directory) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const voice = yield* Speech.model("chatterbox", { voice: pathToFileURL(join(directory, "missing.wav")) })
      const cached = yield* Speech.cached("test/empty", voice)
      expect(yield* voice.speak([])).toEqual([])
      expect(yield* cached.speak([])).toEqual([])
      expect(yield* fs.readDirectory(directory)).toEqual([])
    }),
  ).pipe(Effect.provide(services)),
)

it("lists every model with what it speaks and needs", () => {
  expect(SpeechInstall.models.map((model) => model.name)).toEqual([...Speech.Model.literals])
  for (const model of SpeechInstall.models) {
    // A model that makes its voice from a description has none of its own.
    if (model.voices.length > 0) expect(model.voices).toContain(model.voice)
    expect(model.languages).toContain(model.language)
    expect(model.packages).toContain("onnxruntime-node")
    expect(model.revision).toMatch(/^[0-9a-f]{40}$/)
  }
  expect(SpeechInstall.models.find((model) => model.name === "supertonic-3")?.languages).toContain("es")
})

// The models are hundreds of MB: these run where `corte install speech` put them, which corte tells
// from its own config, and skip elsewhere.
const installed = await Effect.runPromise(
  Effect.forEach(SpeechInstall.models, ({ name }) =>
    Effect.map(SpeechInstall.installed(name), (present) => (present ? [name] : [])),
  ).pipe(
    Effect.map((names) => new Set(names.flat())),
    Effect.provide(services),
  ),
)
const present = (name: Speech.Model) => installed.has(name)
/** How much of a mono 16-bit take has a pitch between 80 and 400 Hz, among its loud 30 ms frames. */
const voiced = (wav: Uint8Array | undefined) => {
  if (wav === undefined) return 0
  const rate = new DataView(wav.buffer, wav.byteOffset, wav.byteLength).getUint32(24, true)
  const view = new DataView(wav.buffer, wav.byteOffset + 44, wav.byteLength - 44)
  const samples = Float32Array.from(
    { length: Math.floor(view.byteLength / 2) },
    (_, index) => view.getInt16(index * 2, true) / 32_768,
  )
  const size = Math.round(0.03 * rate)
  const [shortest, longest] = [Math.round(rate / 400), Math.round(rate / 80)]
  let loud = 0
  let pitched = 0
  for (let start = 0; start + size + longest < samples.length; start += Math.round(size / 2)) {
    let energy = 0
    for (let index = 0; index < size; index++) energy += (samples[start + index] ?? 0) ** 2
    if (energy / size < 1e-4) continue
    loud++
    let best = 0
    for (let lag = shortest; lag < longest; lag += 2) {
      let product = 0
      let other = 0
      for (let index = 0; index < size; index++) {
        const later = samples[start + lag + index] ?? 0
        product += (samples[start + index] ?? 0) * later
        other += later * later
      }
      best = Math.max(best, product / (Math.sqrt(energy * other) || 1))
    }
    if (best > 0.6) pitched++
  }
  return loud === 0 ? 0 : pitched / loud
}

const lines: ReadonlyArray<readonly [Speech.Model, Line, Line]> = [
  ["supertonic-3", { text: "Hello." }, { text: "¡Corten!", language: "es", voice: "M1" }],
  [
    "qwen3-tts",
    { text: "Hello.", description: "A calm old man." },
    { text: "¡Corten! Esa es la buena.", language: "es", direction: "Shouting, delighted." },
  ],
  ["kokoro", { text: "Hello." }, { text: "Cut! That's the one.", voice: "bm_george" }],
  ["kitten-nano", { text: "Hello." }, { text: "Cut! That's the one.", voice: "Bella" }],
]

it("acts corte's intensity as Chatterbox's exaggeration: flat, its own, and the most", () => {
  expect([undefined, 0, 0.5, 1, 1.5, 2].map(Chatterbox.exaggeration)).toEqual([0.5, 0.25, 0.375, 0.5, 1.25, 2])
})

it("says a long line in parts Chatterbox finishes: sentences, then clauses, then words", () => {
  const sentences = Chatterbox.parts("the night falls.  The city sleeps")
  expect(sentences).toEqual(["The night falls. The city sleeps."])
  // One sentence of 8,700 characters, without a stop or a comma, said whole in parts of 250 at most.
  const words = Array.from({ length: 1450 }, (_, index) => `word${index % 10}`).join(" ")
  const unbroken = Chatterbox.parts(words)
  expect(unbroken.every((part) => part.length <= 250)).toBe(true)
  expect(unbroken.join(" ")).toBe(`W${words.slice(1)}.`)
  // A long sentence breaks at its commas first.
  const clause = Array.from({ length: 15 }, () => "one two three").join(" ")
  expect(Chatterbox.parts(`${clause}, ${clause}, ${clause}`)).toEqual([
    `O${clause.slice(1)},`,
    `${clause},`,
    `${clause}.`,
  ])
})

it.effect("keeps take order, per-engine pauses and exact PCM when joining phrases", () =>
  Effect.gen(function* () {
    const sampleRate = 24_000
    const takes = ["One. Two.", "Three."].map((text) => ({
      text,
      voice: "low",
      language: "en",
      speed: undefined,
      intensity: undefined,
      direction: undefined,
      description: undefined,
      audition: undefined,
      parts: undefined,
    }))
    for (const breath of [0, 0.2, 0.3]) {
      const audio = yield* Models.speak(takes, {
        sampleRate,
        breath,
        parts: (take) => Models.chunks(take.text, 6),
        say: (part) => Effect.succeed(Float32Array.of(part === "One." ? 1 : part === "Two." ? -1 : 0.5)),
      })
      const first = new Float32Array(2 + sampleRate * breath)
      first[0] = 1
      first[first.length - 1] = -1
      expect(audio).toEqual([
        Speech.wav({ sampleRate, channels: [first] }),
        Speech.wav({ sampleRate, channels: [Float32Array.of(0.5)] }),
      ])
    }
  }),
)

it.effect("stops at a failed phrase and returns the model's error", () =>
  Effect.gen(function* () {
    const failure = new SpeechError({ message: "Failed to say the second phrase" })
    const said: Array<string> = []
    const result = yield* Effect.flip(
      Models.speak(
        [
          {
            text: "One. Two. Three.",
            voice: "low",
            language: "en",
            speed: undefined,
            intensity: undefined,
            direction: undefined,
            description: undefined,
            audition: undefined,
            parts: undefined,
          },
        ],
        {
          sampleRate: 24_000,
          breath: 0.2,
          parts: (take) => Models.chunks(take.text, 6),
          say: (part) => {
            said.push(part)
            return part === "Two." ? Effect.fail(failure) : Effect.succeed(Float32Array.of(0))
          },
        },
      ),
    )
    expect(result).toBe(failure)
    expect(said).toEqual(["One.", "Two."])
  }),
)

// An engine of your own that says each line as a short tone, and counts what it was asked.
const counting = (asked: Array<string>): Speech.Voice.Implementation<"intensity"> => ({
  language: "en",
  acts: ["intensity"],
  speak: (lines) =>
    Effect.sync(() =>
      lines.map(({ text, intensity }) => {
        asked.push(intensity === undefined ? text : `${text}@${intensity}`)
        const tone = stereoPcm16(48_000, 4800)
        for (let i = 0; i < 4800; i++) tone.write(i, 4000, 4000)
        return tone.bytes
      }),
    ),
})

it.effect("keeps an engine's takes by its id: said once, and again when the line or the id change", () =>
  withCache((directory) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const asked: Array<string> = []
      class Villain extends Speech.Voice<Villain>()("film/Villain", { acts: ["intensity"] }) {}
      const timeline = Film.shot(
        Black,
        Effect.gen(function* () {
          yield* Villain.say("Kneel.")
          yield* Villain.say("Die.", { intensity: 2 })
        }),
      )
      const layout = (id: string) =>
        Film.layout(timeline).pipe(Effect.provide(Villain.toLayer(Speech.cached(id, counting(asked)))))
      const first = yield* layout("counting/v1")
      yield* layout("counting/v1")
      expect(asked).toEqual(["Kneel.", "Die.@2"])
      expect(yield* fs.readDirectory(join(directory, "speech"))).toHaveLength(2)
      // The takes it kept are the ones it said, and last as long.
      const again = yield* layout("counting/v1")
      expect(again.timing.lines.map(({ end }) => end)).toEqual(first.timing.lines.map(({ end }) => end))
      // Another id is another engine, as far as corte can tell: its lines are said again.
      yield* layout("counting/v2")
      expect(asked).toEqual(["Kneel.", "Die.@2", "Kneel.", "Die.@2"])
    }),
  ).pipe(Effect.provide(services)),
)

it.effect("keeps an engine's takes as it said them: whether they play whole is the cast's, not the id's", () =>
  withCache(() =>
    Effect.gen(function* () {
      const asked: Array<string> = []
      const engine = (trim: boolean): Speech.Voice.Implementation => ({
        trim,
        speak: (lines) =>
          Effect.sync(() =>
            lines.map(({ text }) => {
              asked.push(text)
              return toneOf(text)
            }),
          ),
      })
      const layout = (trim: boolean) =>
        Film.layout(Film.shot(Black, Narrator.say("Hello there."))).pipe(
          Effect.provide(Narrator.toLayer(Speech.cached("tones/v1", engine(trim)))),
        )
      // Whole, the 0.6 s of tone and the second of silence around it; trimmed, 0.18 s of it.
      expect(lengths(yield* layout(false))).toEqual([1.6])
      expect(lengths(yield* layout(true))).toEqual([0.78])
      expect(asked).toEqual(["Hello there."])
    }),
  ).pipe(Effect.provide(services)),
)

it.effect("keeps the takes of an engine built as an Effect, with what it needs", () =>
  withCache(() =>
    Effect.gen(function* () {
      const asked: Array<string> = []
      class Narrator extends Speech.Voice<Narrator>()("film/Narrator") {}
      class Service extends Context.Service<Service, { readonly asked: Array<string> }>()("test/Service") {}
      const engine = Effect.map(Service, ({ asked: list }) => counting(list))
      const layout = Film.layout(Film.shot(Black, Narrator.say("Hello."))).pipe(
        Effect.provide(
          Narrator.toLayer(Speech.cached("service/v1", engine)).pipe(Layer.provide(Layer.succeed(Service, { asked }))),
        ),
      )
      yield* layout
      yield* layout
      expect(asked).toEqual(["Hello."])
    }),
  ).pipe(Effect.provide(services)),
)

it.effect("keeps the takes of an engine written as a class, its methods called on it", () =>
  withCache(() =>
    Effect.gen(function* () {
      class Engine implements Speech.Voice.Implementation {
        readonly asked: Array<string> = []
        get language() {
          return "en"
        }
        speak(lines: ReadonlyArray<Speech.Voice.Line>) {
          return Effect.sync(() => lines.map(({ text }) => this.say(text)))
        }
        say(text: string) {
          this.asked.push(text)
          const tone = stereoPcm16(48_000, 4800)
          for (let i = 0; i < 4800; i++) tone.write(i, 4000, 4000)
          return tone.bytes
        }
      }
      const engine = new Engine()
      class Narrator extends Speech.Voice<Narrator>()("film/Narrator") {}
      const cast = Narrator.toLayer(Speech.cached("class/v1", engine))
      const layout = Film.layout(Film.shot(Black, Narrator.say("Hello."))).pipe(Effect.provide(cast))
      yield* layout
      yield* layout
      expect(engine.asked).toEqual(["Hello."])
      const implementation = yield* Speech.cached("class/v1", engine)
      expect(implementation.language).toBe("en")
    }),
  ).pipe(Effect.provide(services)),
)

it.effect("keeps cache failures and the engine's own failures distinct", () =>
  withCache(() =>
    Effect.gen(function* () {
      const tone = yield* Speech.cached("tone", counting([]))
      expectTypeOf<Effect.Error<ReturnType<typeof tone.speak>>>().toEqualTypeOf<Speech.SpeechError>()
      const busy = { _tag: "Busy", retryAfter: 5 }
      const engine = yield* Speech.cached("busy", { speak: () => Effect.fail(busy) })
      const take = engine.speak([{ text: "Hello." }])
      expectTypeOf<Effect.Error<typeof take>>().toEqualTypeOf<typeof busy | Speech.SpeechError>()
      expect(yield* Effect.flip(take)).toBe(busy)
    }),
  ).pipe(Effect.provide(services)),
)

// A cached engine still acts only what it acts.
class Shouter extends Speech.Voice<Shouter>()("film/Shouter", { acts: ["intensity"] }) {}
export const chooseCast = (name: "chatterbox" | "kokoro") => [
  Speech.model(name, { language: "en" }),
  // @ts-expect-error Kokoro cannot act an intensity
  Shouter.toLayer(Speech.model(name)),
  // @ts-expect-error Chatterbox does not have this Kokoro voice
  Speech.model(name, { voice: "af_heart" }),
  // @ts-expect-error Kokoro does not speak Spanish
  Speech.model(name, { language: "es" }),
  // @ts-expect-error intensity is only available on Chatterbox
  Speech.model(name, { intensity: 1.5 }),
]
export const actingCast = Shouter.toLayer(Speech.cached("counting/v1", counting([])))
export const flatCast = Shouter.toLayer(
  // @ts-expect-error an engine that doesn't act an intensity doesn't play a voice that asks for one
  Speech.cached("flat/v1", { speak: (lines) => Effect.succeed(lines.map(() => new Uint8Array())) }),
)

it.effect("says a recorded voice's lines again when the recording changes", () =>
  withCache((directory) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const recording = join(directory, "villain.wav")
      const tone = (level: number) => {
        const wav = stereoPcm16(24_000, 24_000)
        for (let i = 0; i < 24_000; i++) wav.write(i, level, level)
        return wav.bytes
      }
      yield* fs.writeFile(recording, tone(4000))
      const spoken: Array<string> = []
      class Villain extends Speech.Voice<Villain>()("film/Villain", { acts: ["intensity"] }) {}
      const cast = Villain.toLayer(Local.voiceOf(toneModel(spoken), { voice: pathToFileURL(recording) }))
      const layout = Film.layout(Film.shot(Black, Villain.say("Die.", { intensity: 2 }))).pipe(Effect.provide(cast))
      yield* layout
      yield* layout
      expect(spoken).toHaveLength(1)
      // Recorded again, it's another voice.
      yield* fs.writeFile(recording, tone(8000))
      yield* layout
      expect(spoken).toHaveLength(2)
    }),
  ).pipe(Effect.provide(services)),
)

it.effect("discards cached runaway Chatterbox takes made before the per-line limit", () =>
  withCache((directory) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const old = JSON.stringify([
        "as said",
        "chatterbox@452d3f4/default/en",
        "chatterbox",
        "Okay.",
        null,
        null,
        null,
        1,
      ])
      const key = (yield* sha256(new TextEncoder().encode(old))).slice(0, 32)
      yield* fs.makeDirectory(join(directory, "speech"))
      yield* fs.writeFile(join(directory, "speech", key + ".wav"), stereoPcm16(24_000, 12 * 24_000).bytes)
      const voice = yield* Speech.model("chatterbox")
      // With only the old take in this cache, a fresh synthesis needs the missing model.
      const failure = yield* Effect.flip(voice.speak([{ text: "Okay.", intensity: 1 }]))
      expect(failure.message).toContain("Chatterbox Multilingual is not installed")
    }),
  ).pipe(Effect.provide(services)),
)

it.effect.skipIf(!present("chatterbox"))(
  "says lines with chatterbox, acted and the same every time, and keeps its own pace",
  () =>
    Effect.gen(function* () {
      const say = (said: ReadonlyArray<Line>) => Local.say(registry.chatterbox, said).pipe(Effect.scoped)
      const calm = { text: "Hello there." }
      const shout = { text: "¡Corten!", language: "es", intensity: 2 }
      const [one, two] = yield* say([calm, shout])
      const [again] = yield* say([calm])
      const seconds = (wav: Uint8Array | undefined) => (wav === undefined ? 0 : (wavSeconds(wav) ?? 0))
      expect(voiced(two)).toBeLessThan(0.95)
      expect(seconds(one)).toBeGreaterThan(0.5)
      expect(seconds(two)).toBeGreaterThan(0.3)
      expect(one?.every((byte, index) => byte === again?.[index])).toBe(true)
      const paced = yield* Effect.flip(say([{ text: "Slowly.", speed: 0.8 }]))
      expect(paced.message).toContain("Chatterbox Multilingual keeps its own pace")
    }).pipe(Effect.provide(services)),
  600_000,
)

for (const [name, first, second] of lines) {
  it.effect.skipIf(!present(name))(
    `says lines with ${name}, the same every time`,
    () =>
      Effect.gen(function* () {
        const say = (said: ReadonlyArray<Line>) => Local.say(registry[name], said).pipe(Effect.scoped)
        const [one, two] = yield* say([first, second])
        const [again] = yield* say([first])
        const seconds = (wav: Uint8Array | undefined) => (wav === undefined ? 0 : (wavSeconds(wav) ?? 0))
        // Speech has unvoiced sounds and pauses; a voice pitched all the way through is a drone.
        expect(voiced(two)).toBeLessThan(0.95)
        expect(seconds(one)).toBeGreaterThan(0.3)
        expect(seconds(two)).toBeGreaterThan(0.5)
        expect(one?.length).toBe(again?.length)
        expect(one?.every((byte, index) => byte === again?.[index])).toBe(true)
      }).pipe(Effect.provide(services)),
    120_000,
  )
}

// A model that makes its voice from a description, as Qwen3-TTS does, and keeps what it was asked.
const describingModel = (spoken: Array<string>): Models.Model<"direction"> => ({
  ...toneModel([]),
  name: "described-tone",
  title: "Described tone",
  voices: [],
  voice: "described",
  acts: ["direction"],
  copies: false,
  describes: "A clear voice.",
  speak: (_directory, takes) =>
    Effect.sync(() =>
      takes.map(({ text, description, audition, direction }) => {
        spoken.push(`${description} #${audition} ${direction ?? "-"}: ${text}`)
        return toneOf(text)
      }),
    ),
})

class Pirate extends Speech.Voice<Pirate>()("speech/Pirate", { acts: ["direction"] }) {}

it.effect("says a designed voice's lines in its description, each as directed, a take for each", () =>
  withCache(() =>
    Effect.gen(function* () {
      const spoken: Array<string> = []
      const timeline = Film.shot(
        Black,
        Effect.gen(function* () {
          yield* Pirate.say("Ahoy.")
          yield* Pirate.say("Ahoy.", { direction: "Whispering." })
        }),
      )
      const layout = (voice: Speech.Designed | undefined) =>
        Film.layout(timeline).pipe(
          Effect.provide(Pirate.toLayer(Local.voiceOf(describingModel(spoken), voice === undefined ? {} : { voice }))),
        )
      yield* layout(Speech.designed("An old pirate."))
      expect(spoken).toEqual(["An old pirate. #1 -: Ahoy.", "An old pirate. #1 Whispering.: Ahoy."])
      // Kept: the same description says nothing again; another audition, or none, is another voice.
      yield* layout(Speech.designed("An old pirate."))
      expect(spoken).toHaveLength(2)
      yield* layout(Speech.designed("An old pirate.", { audition: 2 }))
      yield* layout(undefined)
      expect(spoken.slice(2)).toEqual([
        "An old pirate. #2 -: Ahoy.",
        "An old pirate. #2 Whispering.: Ahoy.",
        "A clear voice. #1 -: Ahoy.",
        "A clear voice. #1 Whispering.: Ahoy.",
      ])
    }),
  ).pipe(Effect.provide(services)),
)

it.effect("refuses a designed voice with no description, or an audition that isn't a whole number from 1", () =>
  withCache(() =>
    Effect.gen(function* () {
      const refusal = (voice: Speech.Designed) =>
        Local.voiceOf(describingModel([]), { voice }).pipe(
          Effect.flatMap((engine) => Effect.flip(engine.speak([{ text: "Ahoy." }]))),
          Effect.map((error) => error.message),
        )
      expect(yield* refusal(Speech.designed(" "))).toBe(
        "Described tone was cast with a voice designed from an empty description: say who speaks",
      )
      expect(yield* refusal(Speech.designed("A pirate.", { audition: 1.5 }))).toBe(
        'Described tone was cast with audition 1.5 of "A pirate.": an audition is a whole number from 1',
      )
    }),
  ).pipe(Effect.provide(services)),
)

it.effect("copies a designed voice from a recording Qwen3-TTS makes of it, and says how to install it", () =>
  withCache(() =>
    Effect.gen(function* () {
      const engine = yield* Local.voiceOf(toneModel([]), { voice: Speech.designed("An old pirate.") })
      const error = yield* Effect.flip(engine.speak([{ text: "Ahoy." }]))
      expect(error.message).toBe(
        `Tone copies the voice designed as "An old pirate." from a recording Qwen3-TTS makes of it once: Qwen3-TTS VoiceDesign is not installed. Run \`corte install speech qwen3-tts\` to download it once (${Math.round(Models.size(registry["qwen3-tts"]) / 1e6)} MB)`,
      )
    }),
  ).pipe(Effect.provide(services)),
)

it.effect("keys a take by its direction and its designed voice, and keeps the keys of takes said before them", () =>
  Effect.gen(function* () {
    const line: Line = { text: "Ahoy.", model: "qwen3-tts", language: "es" }
    const keys = yield* Effect.forEach(
      [
        line,
        { ...line, direction: "Whispering." },
        { ...line, description: "A pirate." },
        { ...line, description: "A pirate.", audition: 2 },
        { ...line, description: "A pirate.", direction: "Whispering." },
      ],
      (asked) => takeKey("qwen3-tts@f7d919a/described/es", asked, undefined),
    )
    expect(new Set(keys).size).toBe(5)
    // A line with neither is keyed as before them: its text and settings, nothing more.
    const before = JSON.stringify(["as said", "qwen3-tts@f7d919a/described/es", "qwen3-tts", "Ahoy.", null, "es", null])
    expect(keys[0]).toBe((yield* sha256(new TextEncoder().encode(before))).slice(0, 32))
  }),
)

it("tells Qwen3-TTS who speaks, then how", () => {
  expect(Qwen.instruction("An old pirate", undefined)).toBe("An old pirate.")
  expect(Qwen.instruction("An old pirate.", "Whispering, terrified.")).toBe("An old pirate. Whispering, terrified.")
  expect(Qwen.instruction(" An old pirate! ", " ")).toBe("An old pirate!")
})

// A designed voice is a voice of the models that say or copy one, and a direction a line's.
export const designedCast = [
  Pirate.toLayer(Speech.model("qwen3-tts", { voice: Speech.designed("An old pirate."), language: "es" })),
  Shouter.toLayer(Speech.model("chatterbox", { voice: Speech.designed("An old pirate."), intensity: 1.2 })),
  // @ts-expect-error Qwen3-TTS has no voices of its own
  Speech.model("qwen3-tts", { voice: "M1" }),
  // @ts-expect-error Kokoro can't say a designed voice
  Speech.model("kokoro", { voice: Speech.designed("An old pirate.") }),
  // @ts-expect-error Chatterbox always uses its own synthesis pace, even at the former default
  Speech.model("chatterbox", { speed: 1 }),
  // @ts-expect-error Qwen3-TTS keeps its own pace
  Speech.model("qwen3-tts", { speed: 0.9 }),
  // @ts-expect-error a direction is a line's, not a cast's
  Speech.model("qwen3-tts", { direction: "Whispering." }),
  // @ts-expect-error Chatterbox doesn't take a direction
  Pirate.toLayer(Speech.model("chatterbox", { voice: Speech.designed("An old pirate.") })),
]

it("holds a word given an IPA in its place for a model that reads phonemes, and names symbols it can't read", () => {
  const parts = [
    "Welcome to ",
    Speech.word("Portcullis", { ipa: "pɔːtˈkʌlɪs" }),
    ", in ",
    Speech.word("AWS", { alias: "A W S" }),
    ".",
  ]
  const held = English.hold({ text: "Welcome to Portcullis, in A W S.", parts })
  expect(held).toEqual({ text: "Welcome to \uE000, in A W S.", ipa: ["pɔːtˈkʌlɪs"] })
  expect(English.hold({ text: "Hello." })).toEqual({ text: "Hello.", ipa: [] })
  expect(English.unread(["pɔːtˈkʌlɪs", "ʘa"], (symbol) => symbol !== "ʘ")).toEqual(["ʘ"])
})

it.effect("refuses a word by IPA only for a model that reads text, before loading it", () =>
  withCache(() =>
    Effect.gen(function* () {
      const line: Line = {
        text: "Hola Portcullis.",
        parts: ["Hola ", Speech.word("Portcullis", { ipa: "pɔːtˈkʌlɪs" }), "."],
      }
      const error = yield* Effect.flip(Local.say(registry["supertonic-3"], [line]))
      expect(error.message).toBe('Supertonic 3 reads text, and "Portcullis" has only an IPA: give it an alias too')
    }),
  ).pipe(Effect.provide(services)),
)

it("splits expanded Kokoro input at the token budget without dropping a word or an oversized run", () => {
  const phrase = "pˈɔːɹtkʌlɪs."
  const vocab = new Map(Array.from(new Set(phrase + " ")).map((symbol, index) => [symbol, index + 1]))
  for (const line of [Array(50).fill(phrase).join(" "), "p".repeat(1021), "p".repeat(510)]) {
    const groups = Kokoro.tokenGroups(line, vocab)
    expect(groups.every((group) => group.length > 0 && group.length <= 510)).toBe(true)
    expect(groups.flat()).toEqual(Array.from(line, (symbol) => vocab.get(symbol)))
    expect(groups.length).toBe(Math.ceil(line.length / 510))
  }
})

it.effect.skipIf(!present("kokoro"))(
  "says a word by the IPA it's given with kokoro, and refuses a symbol it has no phoneme for",
  () =>
    Effect.gen(function* () {
      const say = (said: ReadonlyArray<Line>) => Local.say(registry.kokoro, said).pipe(Effect.scoped)
      const plain = { text: "Welcome to Portcullis." }
      const held = {
        text: "Welcome to Portcullis.",
        parts: ["Welcome to ", Speech.word("Portcullis", { ipa: "pˈɔːɹtkʌlɪs" }), "."],
      }
      const [one, two] = yield* say([plain, held])
      expect(one?.length).not.toBe(two?.length)
      const odd = { text: "Hi.", parts: [Speech.word("Hi", { ipa: "ʘaɪ" }), "."] }
      expect((yield* Effect.flip(say([odd]))).message).toContain('Kokoro has no phoneme for "ʘ"')
    }).pipe(Effect.provide(services)),
  120_000,
)

it("gives up on a part that runs on after a time in proportion to it, within the model's own limit", () => {
  expect(Models.longestFor("But wait! There's more!", 40)).toBe(9.75)
  expect(Models.longestFor("x".repeat(400), 40)).toBe(40)
})
