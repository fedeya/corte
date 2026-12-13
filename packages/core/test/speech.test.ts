import { expect, it } from "@effect/vitest"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { ConfigProvider, Context, Effect, FileSystem, Layer } from "effect"
import { stereoPcm16, wavSeconds } from "../../../tests/fixtures/wav.ts"
import { inter } from "../../../examples/hello-video/settings.ts"
import { Assets, Film, Moment, Speech, Video } from "corte-video"
import { services } from "../../../tests/support.ts"
import * as Chatterbox from "../src/speech/chatterbox.ts"
import * as SpeechInstall from "../src/speech/install.ts"
import type { Line } from "../src/speech/line.ts"
import * as Local from "../src/speech/local.ts"
import type * as Models from "../src/speech/model.ts"
import { registry } from "../src/speech/registry.ts"

const video = { width: 32, height: 16, fps: 10 }

// A take of a line: a tone a twentieth of a second per character, between half seconds of silence.
const toneOf = (text: string) => {
  const samples = Math.round((48_000 * text.length) / 20) + 48_000
  const tone = stereoPcm16(48_000, samples)
  for (let i = 24_000; i < samples - 24_000; i++) tone.write(i, 4000, 4000)
  return tone.bytes
}

// A model that says every line as such a tone, and keeps what it was asked. It has no files, so
// it's installed on any machine; it acts an intensity and copies a voice, as Chatterbox does.
const toneModel = (spoken: Array<string>): Models.Model<"intensity"> => ({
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
  acts: ["intensity"],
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

it.effect(
  "trims the silence around a take, whatever says it: a line starts when it's said, captioned while it's heard",
  () =>
    Effect.gen(function* () {
      const film = Film.make({
        video,
        defaultFont: Assets.font("Inter", inter),
        timeline: () =>
          Film.shot(
            Black,
            Effect.gen(function* () {
              yield* Narrator.say("Hello there.")
              yield* Effect.sleep("1 second")
            }),
          ),
        captions: { linger: "0.3 seconds" },
      }).pipe(
        Film.provide(Narrator.toLayer({ speak: (lines) => Effect.succeed(lines.map(({ text }) => toneOf(text))) })),
      )
      const prepared = yield* Film.prepare(film, undefined)
      // "Hello there." is 12 characters, 0.6 s of tone, and its take keeps 0.18 s around it of the
      // second of silence it was said with: 0.78 s, heard on 8 frames, and it lingers 3.
      expect(prepared.captions).toEqual([{ text: "Hello there.", startFrame: 0, endFrame: 11 }])
    }).pipe(Effect.provide(services)),
)

// A second of tone between half seconds of silence, mono, at 8 kHz, in 32-bit float samples.
const floatTone = (amplitude = 0.2) => {
  const frames = 16_000
  const wav = new Uint8Array(44 + frames * 4)
  const view = new DataView(wav.buffer)
  wav.set(new TextEncoder().encode("RIFF"), 0)
  view.setUint32(4, wav.length - 8, true)
  wav.set(new TextEncoder().encode("WAVEfmt "), 8)
  view.setUint32(16, 16, true)
  view.setUint16(20, 3, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, 8000, true)
  view.setUint32(28, 32_000, true)
  view.setUint16(32, 4, true)
  view.setUint16(34, 32, true)
  wav.set(new TextEncoder().encode("data"), 36)
  view.setUint32(40, frames * 4, true)
  for (let frame = 4000; frame < 12_000; frame++) view.setFloat32(44 + frame * 4, amplitude, true)
  return wav
}

// How long each line of a layout lasts, in seconds, to the millisecond.
const lengths = ({ timing }: Pick<Film.Layout, "timing">) =>
  timing.lines.map(({ start, end }) => Math.round((Moment.toSeconds(end) - Moment.toSeconds(start)) * 1000) / 1000)

it.effect("trims above -40 dBFS on either channel, in both sample formats", () =>
  Effect.gen(function* () {
    // Full scale is 32768: 327 is just below the threshold and 328 just above.
    const pcm = stereoPcm16(8000, 16_000)
    for (let frame = 0; frame < 16_000; frame++) {
      pcm.write(frame, 327, frame >= 4000 && frame < 12_000 ? -328 : 0)
    }
    const takes = [pcm.bytes, floatTone(0.01005), floatTone(0.01)]
    const layout = yield* Film.layout(
      Film.shot(
        Black,
        Effect.gen(function* () {
          yield* Narrator.say("Right.")
          yield* Narrator.say("Above.")
          yield* Narrator.say("At the threshold.")
        }),
      ),
    ).pipe(Effect.provide(Narrator.toLayer({ speak: () => Effect.succeed(takes) })))
    expect(lengths(layout)).toEqual([1.18, 1.18, 2])
    expect([...layout.takes.values()].map(wavSeconds)).toEqual([1.18, 1.18, 2])
  }).pipe(Effect.provide(services)),
)

it.effect(
  "plays a voice's takes whole when what says them sets trim: false, the silence around them the line's and its caption's",
  () =>
    Effect.gen(function* () {
      const film = Film.make({
        video,
        defaultFont: Assets.font("Inter", inter),
        timeline: () =>
          Film.shot(
            Black,
            Effect.gen(function* () {
              yield* Narrator.say("Hello there.")
              yield* Effect.sleep("1 second")
            }),
          ),
        captions: { linger: "0.3 seconds" },
      }).pipe(
        Film.provide(
          Narrator.toLayer({ trim: false, speak: (lines) => Effect.succeed(lines.map(({ text }) => toneOf(text))) }),
        ),
      )
      const prepared = yield* Film.prepare(film, undefined)
      // The whole take, 0.6 s of tone and the second of silence it was said with: 1.6 s, heard on
      // 16 frames, and it lingers 3. Trimmed, it ends on frame 11.
      expect(prepared.captions).toEqual([{ text: "Hello there.", startFrame: 0, endFrame: 19 }])
      expect([...prepared.layout.takes.values()]).toEqual([toneOf("Hello there.")])
    }).pipe(Effect.provide(services)),
)

it.effect("plays whole takes of 16-bit PCM and of 32-bit float samples as they were said, byte for byte", () =>
  Effect.gen(function* () {
    const said = [toneOf("Hello."), floatTone()]
    const layout = yield* Film.layout(
      Film.shot(
        Black,
        Effect.gen(function* () {
          yield* Narrator.say("Hello.")
          yield* Narrator.say("Goodbye.")
        }),
      ),
    ).pipe(Effect.provide(Narrator.toLayer({ trim: false, speak: () => Effect.succeed(said) })))
    // "Hello." is 0.3 s of tone in a second of silence; the float take is two seconds long.
    expect(lengths(layout)).toEqual([1.3, 2])
    expect([...layout.takes.values()]).toEqual(said)
  }).pipe(Effect.provide(services)),
)

// A take that starts on a breath: half a second under -40 dBFS, half a second of word, and half a
// second of pause after it.
const breathed = () => {
  const take = stereoPcm16(48_000, 72_000)
  for (let i = 0; i < 24_000; i++) take.write(i, 200, 200)
  for (let i = 24_000; i < 48_000; i++) take.write(i, 4000, 4000)
  return take.bytes
}

it.effect("cuts a quiet breath and a pause off a take unless its voice keeps its takes whole", () =>
  Effect.gen(function* () {
    const timeline = Film.shot(Black, Narrator.say("I was there."))
    const speak = () => Effect.succeed([breathed()])
    // The word, with 30 ms of the breath before it and 150 ms of the pause after.
    const trimmed = yield* Film.layout(timeline).pipe(Effect.provide(Narrator.toLayer({ speak })))
    expect(lengths(trimmed)).toEqual([0.68])
    // The breath, the word and the pause.
    const whole = yield* Film.layout(timeline).pipe(Effect.provide(Narrator.toLayer({ trim: false, speak })))
    expect(lengths(whole)).toEqual([1.5])
    expect([...whole.takes.values()]).toEqual([breathed()])
  }).pipe(Effect.provide(services)),
)

it.effect("keeps a take whole that never gets above -40 dBFS: a whisper isn't silence", () =>
  Effect.gen(function* () {
    // Two seconds, all of it as quiet as a breath.
    const whisper = stereoPcm16(48_000, 96_000)
    for (let i = 0; i < 96_000; i++) whisper.write(i, 200, 200)
    const layout = yield* Film.layout(Film.shot(Black, Narrator.say("Come closer."))).pipe(
      Effect.provide(Narrator.toLayer({ speak: () => Effect.succeed([whisper.bytes]) })),
    )
    expect(lengths(layout)).toEqual([2])
    expect([...layout.takes.values()]).toEqual([whisper.bytes])
  }).pipe(Effect.provide(services)),
)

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
        'Kitten TTS Nano doesn\'t speak "es"; supertonic-3 and chatterbox do',
      )
      expect(yield* refusal("supertonic-3", { text: "Hi.", language: "tlh" })).toBe('Supertonic 3 doesn\'t speak "tlh"')
      expect(yield* fs.readDirectory(directory)).toEqual([])
    }),
  ).pipe(Effect.provide(services)),
)

it.effect("says how to install a model that isn't there", () =>
  withCache(() =>
    Effect.gen(function* () {
      // What says a line keys its take: the model, its files, and the voice and language.
      expect(Local.sayer(registry["kitten-nano"], { text: "Hi." })).toBe("kitten-nano@84781d7.2/Leo/en")
      expect(Local.sayer(registry.kokoro, { text: "Hi.", voice: "bm_george" })).toBe("kokoro@1939ad2/bm_george/en")
      const voice = yield* Speech.model("kitten-nano")
      const error = yield* Effect.flip(voice.speak([{ text: "Hi." }]))
      expect(error.message).toBe(
        "Kitten TTS Nano is not installed. Run `corte install speech kitten-nano` to download it once (28 MB)",
      )
      expect(yield* SpeechInstall.installed("kitten-nano")).toBe(false)
    }),
  ).pipe(Effect.provide(services)),
)

it.effect("keeps a model's takes: each said once, with the cast's voice and pace and the line's own", () =>
  withCache((directory) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const spoken: Array<string> = []
      const cast = Narrator.toLayer(Local.voiceOf(toneModel(spoken), { voice: "high", speed: 0.9 }))
      const timeline = Film.shot(
        Black,
        Effect.gen(function* () {
          yield* Narrator.say("This is Spot.")
          yield* Narrator.say("Mostly.", { speed: 0.8 })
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
      const whole = Narrator.toLayer(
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
    expect(model.voices).toContain(model.voice)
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

// A cached engine still acts only what it acts.
class Shouter extends Speech.Voice<Shouter>()("film/Shouter", { acts: ["intensity"] }) {}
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
      expect(paced.message).toContain("Chatterbox keeps its own pace")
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
