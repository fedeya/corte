import { BunServices } from "@effect/platform-bun"
import { expect, it } from "@effect/vitest"
import { existsSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { ConfigProvider, Effect, FileSystem, Layer } from "effect"
import { stereoPcm16 } from "../examples/launch/wav.ts"
import { inter } from "../examples/hello-video/settings.ts"
import { Captions, Composition, Scene, Speech } from "corte"

const video = { width: 32, height: 16, fps: 10, durationInFrames: 60 }
const blank = () => Effect.succeed(() => Effect.succeed(Scene.frame(video, Scene.group([]))))

// A synthesizer that says every line as a tone a twentieth of a second per character, and counts.
const toneSynthesizer = (spoken: Array<string>) => Layer.succeed(Speech.Synthesizer, Speech.Synthesizer.of({
  id: "tone",
  speak: (lines) => Effect.sync(() => lines.map((line) => {
    spoken.push(line.text)
    const samples = Math.round(48_000 * line.text.length / 20) + 48_000
    const tone = stereoPcm16(48_000, samples)
    // Half a second of silence each side, which the takes lose.
    for (let i = 24_000; i < samples - 24_000; i++) tone.write(i, 4000, 4000)
    return tone.bytes
  })),
}))

const withCache = <A, E, R>(effect: (directory: string) => Effect.Effect<A, E, R>) => Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const directory = yield* fs.makeTempDirectoryScoped()
  return yield* effect(directory).pipe(
    Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown({ CORTE_CACHE: directory })),
  )
})

it.effect("says lines once, captions them with their text, and plays the takes", () =>
  withCache((directory) => Effect.gen(function* () {
    const spoken: Array<string> = []
    const composition = Composition.make({
      video, assets: { fonts: { Inter: inter } }, prepare: blank,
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
    const files = timeline?.clips.flatMap((clip) => clip.source.kind === "file" ? [String(clip.source.path)] : []) ?? []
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
    // A new setting is a new take.
    const faster = Composition.make({ ...composition.definition, audio: { clips: [Speech.say("Hello there.", { speed: 1.3 })] } })
    yield* (yield* Composition.prepare(faster, undefined).pipe(Effect.provide(synthesizer))).audio
    expect(spoken).toEqual(["Hello there.", "¡Corten!", "Off the record.", "Hello there."])
  })).pipe(Effect.provide(BunServices.layer)))

it.effect("asks for a synthesizer only when there is something to say", () =>
  withCache(() => Effect.gen(function* () {
    const silent = yield* Composition.prepare(Composition.make({ video, assets: { fonts: { Inter: inter } }, prepare: blank }), undefined)
    expect(yield* silent.audio).toBeUndefined()
    const speaking = yield* Composition.prepare(Composition.make({
      video, assets: { fonts: { Inter: inter } }, prepare: blank,
      audio: { clips: [Speech.say("Is anyone there?")] },
    }), undefined)
    const error = yield* Effect.flip(speaking.audio)
    expect(error._tag).toBe("SpeechError")
    expect(error.message).toContain("provide a Speech.Synthesizer")
  })).pipe(Effect.provide(BunServices.layer)))

it.effect("refuses voices and languages Supertonic doesn't have before downloading anything", () =>
  withCache((directory) => Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const synthesizer = yield* Speech.Synthesizer.pipe(Effect.provide(Speech.layer()))
    const voice = yield* Effect.flip(synthesizer.speak([{ text: "Hi.", voice: "Z9" }]))
    expect(voice.message).toContain('Supertonic has no voice "Z9"')
    const language = yield* Effect.flip(synthesizer.speak([{ text: "Hi.", language: "tlh" }]))
    expect(language.message).toContain("Supertonic doesn't speak \"tlh\"")
    expect(yield* fs.readDirectory(directory)).toEqual([])
  })).pipe(Effect.provide(BunServices.layer)))

// The model is 400 MB: this runs where it is already in the default cache, and skips elsewhere.
const model = join(process.env["CORTE_CACHE"] ?? join(homedir(), ".cache", "corte"), "models", "supertonic-3-3cadd1e", "onnx", "vocoder.onnx")

it.effect.skipIf(!existsSync(model))("says a line with Supertonic 3, the same every time", () =>
  Effect.gen(function* () {
    const synthesizer = yield* Speech.Synthesizer.pipe(Effect.provide(Speech.layer({ steps: 4 })))
    const [english, spanish] = yield* synthesizer.speak([{ text: "Hello." }, { text: "¡Corten!", language: "es", voice: "M1" }])
    const [again] = yield* synthesizer.speak([{ text: "Hello." }])
    const seconds = (wav: Uint8Array | undefined) => wav === undefined ? 0 : Captions.audioSeconds(wav) ?? 0
    expect(seconds(english)).toBeGreaterThan(0.3)
    expect(seconds(spanish)).toBeGreaterThan(0.3)
    expect(english?.length).toBe(again?.length)
    expect(english?.every((byte, index) => byte === again?.[index])).toBe(true)
  }).pipe(Effect.provide(BunServices.layer)), 60_000)
