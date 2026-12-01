import { BunServices } from "@effect/platform-bun"
import { expect, it } from "@effect/vitest"
import { join } from "node:path"
import { ConfigProvider, Effect, FileSystem, Layer } from "effect"
import { stereoPcm16 } from "../examples/launch/wav.ts"
import { inter } from "../examples/hello-video/settings.ts"
import { Audio, Captions, Composition, Scene, Speech } from "corte"

const video = { width: 32, height: 16, fps: 10, durationInFrames: 60 }
const blank = () => Effect.succeed(() => Effect.succeed(Scene.frame(video, Scene.group([]))))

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

it.effect("says lines once, captions them with their text, and plays the takes", () =>
  withCache((directory) =>
    Effect.gen(function* () {
      const spoken: Array<string> = []
      const composition = Composition.make({
        video,
        assets: { fonts: { Inter: inter } },
        prepare: blank,
        audio: {
          clips: [
            Speech.say("Hello there.", { startFrame: 0 }),
            Speech.say("¡Corten!", { startFrame: 30, language: "es", voice: "F2", caption: "Cut!" }),
            Speech.say("Off the record.", { startFrame: 45, caption: false }),
          ],
        },
      })
      const synthesizer = toneSynthesizer(spoken)
      const prepared = yield* Composition.prepare(composition, undefined).pipe(Effect.provide(synthesizer))
      const timeline = yield* prepared.audio
      expect(timeline?.clips.map((clip) => clip.source.kind)).toEqual(["file", "file", "file"])
      expect(timeline?.clips.map((clip) => clip.role)).toEqual(["voice", "voice", "voice"])
      const files =
        timeline?.clips.flatMap((clip) => (clip.source.kind === "file" ? [String(clip.source.path)] : [])) ?? []
      expect(files.every((file) => file.startsWith(join(directory, "speech")))).toBe(true)
      // Captions time from the trimmed takes: "Hello there." is 12 characters, 0.6 s of tone plus the
      // 0.18 s kept around it, so 8 frames, and it lingers 3.
      expect(yield* prepared.captions).toEqual([
        { text: "Hello there.", startFrame: 0, endFrame: 11 },
        { text: "Cut!", startFrame: 30, endFrame: 39 },
      ])
      expect(spoken).toEqual(["Hello there.", "¡Corten!", "Off the record."])

      // A second preparation finds every take in the cache.
      const again = yield* Composition.prepare(composition, undefined).pipe(Effect.provide(synthesizer))
      yield* again.audio
      expect(spoken).toHaveLength(3)
      // A new setting or model is a new take.
      const other = Composition.make({
        ...composition.definition,
        audio: { clips: [Speech.say("Hello there.", { speed: 1.3 }), Speech.say("Hello there.", { model: "kokoro" })] },
      })
      yield* (yield* Composition.prepare(other, undefined).pipe(Effect.provide(synthesizer))).audio
      expect(spoken).toEqual(["Hello there.", "¡Corten!", "Off the record.", "Hello there.", "Hello there."])
    }),
  ).pipe(Effect.provide(BunServices.layer)),
)

it.effect("says lines one after another, however long each one turns out", () =>
  withCache(() =>
    Effect.gen(function* () {
      const synthesizer = toneSynthesizer([])
      const prepare = (clips: ReadonlyArray<ReturnType<typeof Speech.say>>) =>
        Composition.prepare(
          Composition.make({ video, assets: { fonts: { Inter: inter } }, prepare: blank, audio: { clips } }),
          undefined,
        ).pipe(Effect.provide(synthesizer))
      const prepared = yield* prepare([
        Speech.say("Three.", { after: { cue: "two", gap: -2 } }),
        Speech.say("One.", { id: "one", startFrame: 2, speaker: "ANA" }),
        Speech.say("And two.", { id: "two", after: "one", gap: 3, speaker: "BEA", filters: Audio.radio }),
      ])
      // Each take is its tone plus 0.18 s kept around it: "One." 0.38 s, 4 frames; "And two." 0.58 s, 6.
      const timeline = yield* prepared.audio
      expect(timeline?.clips.map((clip) => clip.startFrame)).toEqual([13, 2, 9])
      expect(timeline?.clips[2]?.filters).toEqual(Audio.radio)
      expect(
        (yield* prepared.captions).map(({ text, startFrame, speaker }) => ({ text, startFrame, speaker })),
      ).toEqual([
        { text: "One.", startFrame: 2, speaker: "ANA" },
        { text: "And two.", startFrame: 9, speaker: "BEA" },
        { text: "Three.", startFrame: 13, speaker: undefined },
      ])
      const missing = yield* Effect.flip((yield* prepare([Speech.say("Hi.", { after: "nobody" })])).audio)
      expect(missing.message).toContain('No cue is named "nobody"')
      const circle = yield* Effect.flip(
        (yield* prepare([Speech.say("Hi.", { id: "a", after: "b" }), Speech.say("Hey.", { id: "b", after: "a" })]))
          .audio,
      )
      expect(circle.message).toContain("go round in a circle")
    }),
  ).pipe(Effect.provide(BunServices.layer)),
)

it.effect("asks for a synthesizer only when there is something to say", () =>
  withCache(() =>
    Effect.gen(function* () {
      const silent = yield* Composition.prepare(
        Composition.make({ video, assets: { fonts: { Inter: inter } }, prepare: blank }),
        undefined,
      )
      expect(yield* silent.audio).toBeUndefined()
      const speaking = yield* Composition.prepare(
        Composition.make({
          video,
          assets: { fonts: { Inter: inter } },
          prepare: blank,
          audio: { clips: [Speech.say("Is anyone there?")] },
        }),
        undefined,
      )
      const error = yield* Effect.flip(speaking.audio)
      expect(error._tag).toBe("SpeechError")
      expect(error.message).toContain("provide a Speech.Synthesizer")
    }),
  ).pipe(Effect.provide(BunServices.layer)),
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
  ).pipe(Effect.provide(BunServices.layer)),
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
      expect(yield* Speech.installed("kitten-nano")).toBe(false)
    }),
  ).pipe(Effect.provide(BunServices.layer)),
)

it("lists every model with what it speaks and needs", () => {
  expect(Speech.models.map((model) => model.name)).toEqual([...Speech.Model.literals])
  for (const model of Speech.models) {
    expect(model.voices).toContain(model.voice)
    expect(model.languages).toContain(model.language)
    expect(model.packages).toContain("onnxruntime-node")
    expect(model.revision).toMatch(/^[0-9a-f]{40}$/)
  }
  expect(Speech.models.find((model) => model.name === "supertonic-3")?.languages).toContain("es")
})

// The models are hundreds of MB: these run where `corte install speech` put them, which corte tells
// from its own config, and skip elsewhere.
const installed = await Effect.runPromise(
  Effect.forEach(Speech.models, ({ name }) =>
    Effect.map(Speech.installed(name), (present) => (present ? [name] : [])),
  ).pipe(
    Effect.map((names) => new Set(names.flat())),
    Effect.provide(BunServices.layer),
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
        const seconds = (wav: Uint8Array | undefined) => (wav === undefined ? 0 : (Captions.audioSeconds(wav) ?? 0))
        // Speech has unvoiced sounds and pauses; a voice pitched all the way through is a drone.
        expect(voiced(two)).toBeLessThan(0.95)
        expect(seconds(one)).toBeGreaterThan(0.3)
        expect(seconds(two)).toBeGreaterThan(0.5)
        expect(one?.length).toBe(again?.length)
        expect(one?.every((byte, index) => byte === again?.[index])).toBe(true)
      }).pipe(Effect.provide(BunServices.layer)),
    120_000,
  )
}
