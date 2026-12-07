import { expect, it } from "@effect/vitest"
import { join } from "node:path"
import { ConfigProvider, Effect, FileSystem, Layer } from "effect"
import { stereoPcm16, wavSeconds } from "./fixtures/wav.ts"
import { inter } from "../examples/hello-video/settings.ts"
import { Assets, Composition, Film, Speech, Video } from "corte-video"
import { services } from "./support.ts"
import * as SpeechInstall from "../packages/core/src/speech/install.ts"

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
        'There is no speech model "tortoise": use supertonic-3, kokoro, kitten-nano',
      )
      expect(yield* refusal({ text: "Hi.", voice: "Z9" })).toContain('Supertonic 3 has no voice "Z9": use F1, F2')
      expect(yield* refusal({ text: "Hi.", model: "kokoro", voice: "F1" })).toContain(
        'Kokoro 82M has no voice "F1": use af_alloy',
      )
      expect(yield* refusal({ text: "Hola.", model: "kitten-nano", language: "es" })).toBe(
        'Kitten TTS Nano doesn\'t speak "es"; supertonic-3 does',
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
