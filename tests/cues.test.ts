import { BunServices } from "@effect/platform-bun"
import { expect, it } from "@effect/vitest"
import { ConfigProvider, Effect, FileSystem, Layer } from "effect"
import { inter } from "../examples/hello-video/settings.ts"
import { stereoPcm16 } from "./fixtures/wav.ts"
import { Audio, Scene, Sequence, Sound, Speech } from "corte"
import { FrameIndex, prepare } from "corte/Composition"

const format = { width: 32, height: 16, fps: 10 }
const assets = { fonts: { Inter: inter } }
const blank = Scene.frame({ ...format }, Scene.group([]))

// Says every line as a tone, a twentieth of a second a character, between half seconds of silence.
const tones = Layer.succeed(
  Speech.Synthesizer,
  Speech.Synthesizer.of({
    id: () => "tone",
    speak: (lines) =>
      Effect.sync(() =>
        lines.map((line) => {
          const samples = Math.round((48_000 * line.text.length) / 20) + 48_000
          const tone = stereoPcm16(48_000, samples)
          for (let index = 24_000; index < samples - 24_000; index++) tone.write(index, 4000, 4000)
          return tone.bytes
        }),
      ),
  }),
)

const withCache = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const directory = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
    return yield* effect.pipe(
      Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown({ CORTE_CACHE: directory })),
    )
  })

it.effect("gives every shot the sequence's cues in its own frames: declared moments and lines as said", () =>
  withCache(
    Effect.gen(function* () {
      const seen: Array<{ readonly scene: string; readonly cues: Audio.Cues }> = []
      const sequence = Sequence.make({
        format,
        assets,
        scenes: [
          {
            name: "first",
            durationInFrames: 40,
            cues: { clap: 10 },
            clips: [
              Speech.say("One.", { id: "one", startFrame: 2 }),
              Speech.say("And two.", { id: "two", after: "one", gap: 3 }),
              Sound.clip(Sound.click, { at: "clap", offset: 1 }),
            ],
            render: (_, at) =>
              Effect.sync(() => {
                seen.push({ scene: at.scene.name, cues: at.cues })
                return blank
              }),
          },
          {
            name: "second",
            durationInFrames: 30,
            clips: [Speech.say("Three.", { id: "three", startFrame: 5 })],
            render: (_, at) =>
              Effect.sync(() => {
                seen.push({ scene: at.scene.name, cues: at.cues })
                return blank
              }),
          },
        ],
      })
      const prepared = yield* prepare(sequence, undefined).pipe(Effect.provide(tones))
      // Each take is its tone plus 0.18 s kept around it: "One." lasts 4 frames, "And two." 6, "Three." 5.
      expect(yield* prepared.cues).toEqual({
        clap: { start: 10, end: 10 },
        one: { start: 2, end: 6 },
        two: { start: 9, end: 15 },
        three: { start: 45, end: 50 },
      })
      yield* prepared.sceneAt(FrameIndex.make(0))
      yield* prepared.sceneAt(FrameIndex.make(45))
      expect(seen).toEqual([
        {
          scene: "first",
          cues: {
            clap: { start: 10, end: 10 },
            one: { start: 2, end: 6 },
            two: { start: 9, end: 15 },
            three: { start: 45, end: 50 },
          },
        },
        {
          scene: "second",
          cues: {
            clap: { start: -30, end: -30 },
            one: { start: -38, end: -34 },
            two: { start: -31, end: -25 },
            three: { start: 5, end: 10 },
          },
        },
      ])
      // The click plays a frame after the clap.
      const timeline = yield* prepared.audio
      expect(timeline?.clips.find((clip) => clip.source.kind === "wav")?.startFrame).toBe(11)
    }),
  ).pipe(Effect.provide(BunServices.layer)),
)

it.effect("stops a frame that asks for a cue nobody gives, naming the ones there are", () =>
  withCache(
    Effect.gen(function* () {
      const sequence = Sequence.make({
        format,
        assets,
        scenes: [
          {
            name: "only",
            durationInFrames: 20,
            cues: { clap: 4 },
            render: (_, at) => Effect.succeed(at.cue("clatter").start > 0 ? blank : blank),
          },
        ],
      })
      const prepared = yield* prepare(sequence, undefined)
      const error = yield* Effect.flip(prepared.sceneAt(FrameIndex.make(0)))
      expect(error.message).toBe('Scene "only" at frame 0: No cue is named "clatter": there are clap')
    }),
  ).pipe(Effect.provide(BunServices.layer)),
)

it.effect("refuses a cue two scenes declare, and one past its scene", () =>
  Effect.gen(function* () {
    const shot = (name: string, cues: Record<string, number>) => ({
      name,
      durationInFrames: 10,
      cues,
      render: () => Effect.succeed(blank),
    })
    const twice = yield* Effect.flip(
      prepare(Sequence.make({ format, assets, scenes: [shot("a", { go: 1 }), shot("b", { go: 2 })] }), undefined),
    )
    expect(twice.message).toBe('Two scenes declare the cue "go"')
    const late = yield* Effect.flip(
      prepare(Sequence.make({ format, assets, scenes: [shot("a", { go: 12 })] }), undefined),
    )
    expect(late.message).toBe('Cue at frame 12 is outside scene "a"')
  }).pipe(Effect.provide(BunServices.layer)),
)

it.effect("warns of voices that talk over each other, and of voices cut short", () =>
  Effect.gen(function* () {
    // A tone of a whole number of frames at 10 fps.
    const tone = (frames: number) => {
      const wav = stereoPcm16(48_000, frames * 4800)
      for (let index = 0; index < frames * 4800; index++) wav.write(index, 4000, 4000)
      return wav.bytes
    }
    const voice = (
      speaker: string,
      startFrame: number,
      frames: number,
      caption: string,
      durationInFrames?: number,
    ) => ({
      source: { kind: "wav" as const, bytes: tone(frames) },
      role: "voice" as const,
      speaker,
      startFrame,
      caption,
      ...(durationInFrames === undefined ? {} : { durationInFrames }),
    })
    const problems = yield* Audio.problems(
      {
        clips: [
          voice("ANA", 0, 20, "Hello."),
          voice("BEA", 15, 15, "Hi!"),
          // The same speaker over herself is meant.
          voice("ANA", 40, 10, "One"),
          voice("ANA", 45, 10, "two"),
          voice("BEA", 70, 10, "Cut off", 5),
        ],
      },
      10,
    )
    expect(problems).toEqual([
      { frame: 15, message: 'ANA ("Hello.") and BEA ("Hi!") talk over each other for 5 frames' },
      { frame: 75, message: 'BEA ("Cut off") is cut short: it runs 5 frames past the end of its scene' },
    ])
  }).pipe(Effect.provide(BunServices.layer)),
)
