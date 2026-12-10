import { expect, it } from "@effect/vitest"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { ConfigProvider, Context, Effect, FileSystem, Layer } from "effect"
import { stereoPcm16, wavSeconds } from "../../../tests/fixtures/wav.ts"
import { inter } from "../../../examples/hello-video/settings.ts"
import { Assets, Composition, Film, Speech, Video } from "corte-video"
import { services } from "../../../tests/support.ts"
import * as Chatterbox from "../src/speech/chatterbox.ts"
import * as SpeechInstall from "../src/speech/install.ts"

const video = { width: 32, height: 16, fps: 10 }

// A synthesizer that says every line as a tone a twentieth of a second per character, and counts.
const toneSynthesizer = (spoken: Array<string>) =>
  Layer.succeed(
    Speech.Synthesizer,
    Speech.Synthesizer.of({
      id: () => "tone",
      speak: (lines) =>
        Effect.sync(() =>
          lines.map((line) => {
            spoken.push(line.text)
            const samples = Math.round((48_000 * line.text.length) / 20) + 48_000
            const tone = stereoPcm16(48_000, samples)
            // Half a second of silence each side, which the takes lose.
            for (let i = 24_000; i < samples - 24_000; i++) tone.write(i, 4000, 4000)
            return tone.bytes
          }),
        ),
    }),
  )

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

it.effect("trims the silence around a model's takes: a line starts when it's said, captioned while it's heard", () =>
  withCache((directory) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const spoken: Array<string> = []
      const film = Film.composition({
        video,
        assets: { fonts: [Assets.font("Inter", inter)] },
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
        Composition.provide(
          Narrator.toLayer(Speech.model("supertonic-3")).pipe(Layer.provide(toneSynthesizer(spoken))),
        ),
      )
      const prepared = yield* Composition.prepare(film, undefined)
      // "Hello there." is 12 characters, 0.6 s of tone, and its take keeps 0.18 s around it of the
      // second of silence it was said with: 0.78 s, heard on 8 frames, and it lingers 3.
      expect(prepared.captions).toEqual([{ text: "Hello there.", startFrame: 0, endFrame: 11 }])
      expect(spoken).toEqual(["Hello there."])
      expect(yield* fs.readDirectory(join(directory, "speech"))).toHaveLength(1)
    }),
  ).pipe(Effect.provide(services)),
)

it.effect("checks every line's model, voice and language before loading anything", () =>
  withCache((directory) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const synthesizer = yield* Speech.Synthesizer.pipe(Effect.provide(Speech.layer()))
      const refusal = (line: Speech.Line) =>
        Effect.flip(synthesizer.speak([{ text: "Hi." }, line])).pipe(Effect.map((error) => error.message))
      expect(yield* refusal({ text: "Hi.", model: "tortoise" })).toBe(
        'There is no speech model "tortoise": use supertonic-3, kokoro, kitten-nano, chatterbox',
      )
      expect(yield* refusal({ text: "Hi.", model: "chatterbox", voice: "villain" })).toBe(
        'Chatterbox Multilingual has no voice "villain": use default, or a WAV\'s file URL to copy its voice',
      )
      expect(yield* refusal({ text: "Hi.", model: "kokoro", voice: "file:///villain.wav" })).toContain(
        'Kokoro 82M has no voice "file:///villain.wav"',
      )
      expect(yield* refusal({ text: "Hi.", model: "kokoro", intensity: 2 })).toBe(
        'Kokoro 82M doesn\'t act an intensity, asked of "Hi."; chatterbox does',
      )
      expect(yield* refusal({ text: "Hi.", model: "chatterbox", intensity: 2.5 })).toBe(
        '"Hi." is acted at an intensity of 2.5: an intensity goes from 0 to 2',
      )
      expect(yield* refusal({ text: "Hi.", voice: "Z9" })).toContain('Supertonic 3 has no voice "Z9": use F1, F2')
      expect(yield* refusal({ text: "Hi.", model: "kokoro", voice: "F1" })).toContain(
        'Kokoro 82M has no voice "F1": use af_alloy',
      )
      expect(yield* refusal({ text: "Hola.", model: "kitten-nano", language: "es" })).toBe(
        'Kitten TTS Nano doesn\'t speak "es"; supertonic-3 and chatterbox do',
      )
      expect(yield* refusal({ text: "Hi.", language: "tlh" })).toBe('Supertonic 3 doesn\'t speak "tlh"')
      expect(yield* fs.readDirectory(directory)).toEqual([])
    }),
  ).pipe(Effect.provide(services)),
)

it.effect("says how to install a model that isn't there", () =>
  withCache(() =>
    Effect.gen(function* () {
      const synthesizer = yield* Speech.Synthesizer.pipe(Effect.provide(Speech.layer({ model: "kitten-nano" })))
      expect(synthesizer.id({ text: "Hi." })).toBe("kitten-nano@84781d7.2/Leo/en")
      expect(synthesizer.id({ text: "Hi.", model: "kokoro", voice: "bm_george" })).toBe("kokoro@1939ad2/bm_george/en")
      const error = yield* Effect.flip(synthesizer.speak([{ text: "Hi." }]))
      expect(error.message).toBe(
        "Kitten TTS Nano is not installed. Run `corte install speech kitten-nano` to download it once (28 MB)",
      )
      expect(yield* SpeechInstall.installed("kitten-nano")).toBe(false)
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

const lines: ReadonlyArray<readonly [Speech.Model, Speech.Line, Speech.Line]> = [
  ["supertonic-3", { text: "Hello." }, { text: "¡Corten!", language: "es", voice: "M1" }],
  [
    "kokoro",
    { text: "Hello.", model: "kokoro" },
    { text: "Cut! That's the one.", model: "kokoro", voice: "bm_george" },
  ],
  [
    "kitten-nano",
    { text: "Hello.", model: "kitten-nano" },
    { text: "Cut! That's the one.", model: "kitten-nano", voice: "Bella" },
  ],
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
      const cast = Villain.toLayer(Speech.model("chatterbox", { voice: pathToFileURL(recording) })).pipe(
        Layer.provide(toneSynthesizer(spoken)),
      )
      const layout = Film.layout(Film.shot(Black, Villain.say("Die.", { intensity: 2 }))).pipe(Effect.provide(cast))
      yield* layout
      yield* layout
      expect(spoken).toEqual(["Die."])
      // Recorded again, it's another voice.
      yield* fs.writeFile(recording, tone(8000))
      yield* layout
      expect(spoken).toEqual(["Die.", "Die."])
    }),
  ).pipe(Effect.provide(services)),
)

it.effect.skipIf(!present("chatterbox"))(
  "says lines with chatterbox, acted and the same every time, and keeps its own pace",
  () =>
    Effect.gen(function* () {
      const synthesizer = yield* Speech.Synthesizer.pipe(Effect.provide(Speech.layer({ model: "chatterbox" })))
      const calm = { text: "Hello there." }
      const shout = { text: "¡Corten!", language: "es", intensity: 2 }
      const [one, two] = yield* synthesizer.speak([calm, shout])
      const [again] = yield* synthesizer.speak([calm])
      const seconds = (wav: Uint8Array | undefined) => (wav === undefined ? 0 : (wavSeconds(wav) ?? 0))
      expect(voiced(two)).toBeLessThan(0.95)
      expect(seconds(one)).toBeGreaterThan(0.5)
      expect(seconds(two)).toBeGreaterThan(0.3)
      expect(one?.every((byte, index) => byte === again?.[index])).toBe(true)
      const paced = yield* Effect.flip(synthesizer.speak([{ text: "Slowly.", speed: 0.8 }]))
      expect(paced.message).toContain("Chatterbox keeps its own pace")
    }).pipe(Effect.provide(services)),
  600_000,
)

for (const [name, first, second] of lines) {
  it.effect.skipIf(!present(name))(
    `says lines with ${name}, the same every time`,
    () =>
      Effect.gen(function* () {
        const synthesizer = yield* Speech.Synthesizer.pipe(Effect.provide(Speech.layer()))
        const [one, two] = yield* synthesizer.speak([first, second])
        const [again] = yield* synthesizer.speak([first])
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
