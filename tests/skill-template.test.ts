import { expect, it } from "@effect/vitest"
import { fileURLToPath, pathToFileURL } from "node:url"
import { ConfigProvider, Effect, FileSystem, Layer, Path, Predicate } from "effect"
import { Composition, Pixels, Speech } from "corte-video"
import { stereoPcm16 } from "./fixtures/wav.ts"
import { inter } from "../examples/hello-video/settings.ts"

// The template's placeholder faces, Google's Inter at 600 and 700, served from files here.
const fonts = google({
  "Inter 600": inter,
  "Inter 700": new URL("../examples/cuadro/assets/fonts/Inter-Bold.otf", import.meta.url),
})
import * as Grid from "../packages/core/src/internal/grid.ts"
import { fps, shots, startOf, total } from "../skills/corte/templates/film/timeline.ts"
import { BunServices } from "@effect/platform-bun"
import { google, skiaOver } from "./support.ts"
import { clipsOf } from "./fixtures/mix.ts"

// The skill's film template is what agents copy to start a film, so it has to run on the API as it
// is: every shot drawn, every cut on a bar line, every hit where its script plays it.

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

// The template's fonts are placeholders for the faces a film picks. As an agent does, the test
// copies the template and gives it fonts, Inter and JetBrains Mono, in a folder git ignores.
const copied = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = fileURLToPath(new URL("..", import.meta.url))
  yield* fs.makeDirectory(path.join(root, "out"), { recursive: true })
  const directory = yield* fs.makeTempDirectoryScoped({ directory: path.join(root, "out"), prefix: "template-" })
  yield* fs.copy(fileURLToPath(new URL("../skills/corte/templates/film", import.meta.url)), directory, {
    overwrite: true,
  })
  const module: unknown = yield* Effect.promise(() => import(pathToFileURL(path.join(directory, "Film.ts")).href))
  const film = Predicate.hasProperty(module, "default") ? module.default : undefined
  // A module loaded at run time has no types left: `Composition.entry` checked them, as the command trusts.
  return Composition.isEntry(film) ? film : yield* Effect.die(new Error("The template's Film.ts exports no entry"))
})

// Takes go to a cache of the test's own, never the machine's.
const withCache = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const directory = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()
    return yield* effect.pipe(
      Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown({ CORTE_CACHE: directory })),
    )
  })

it.effect(
  "draws every shot of the skill's film template on the beat, with its hits and lines",
  () =>
    withCache(
      Effect.gen(function* () {
        const prepared = yield* Composition.prepare(yield* copied)
        // Every script fits its bars, so each shot starts on its bar line, through the tempo change.
        expect(prepared.video.durationInFrames).toBe(Math.round(total * fps))
        expect(prepared.scenes.map(({ name, startFrame }) => ({ name, startFrame }))).toEqual(
          shots.map(({ name }) => ({ name, startFrame: Math.round(startOf(name) * fps) })),
        )
        // The grid the film keeps, as corte rhythm reads it, has every beat of every shot's bars.
        const timing = prepared.layout?.timing
        expect(timing === undefined ? 0 : Grid.linesOf(timing.tempo, timing.end.flicks).length).toBe(
          shots.reduce((sum, shot) => sum + shot.bars * 4, 0),
        )

        // The score from the start, and a hit two frames after the title punches in and the payoff starts.
        const captions = prepared.captions
        const payoff = captions.find(({ text }) => text === "And the payoff.")
        const clips = clipsOf(prepared)
        const placed = (name: string) => clips.flatMap((clip) => (clip.name === name ? [clip.startFrame] : []))
        expect(placed("film/score")).toEqual([0])
        expect(placed("corte/impact")).toEqual([2, (payoff?.startFrame ?? 0) + 2])

        const { look } = yield* skiaOver(prepared.assets)
        const frames = prepared.scenes.flatMap(({ startFrame, durationInFrames }) => [
          startFrame,
          startFrame + Math.floor(durationInFrames / 2),
          startFrame + durationInFrames - 1,
        ])
        for (const frame of frames) {
          const scene = yield* prepared.sceneAt(Composition.FrameIndex.make(frame))
          yield* look(scene)
        }
        // Every line is captioned, with its speaker: the words on screen are keywords, not the lines.
        expect(captions.map(({ text }) => text)).toEqual([
          "This is the hook.",
          "This shot says one thing,",
          "and then it changes.",
          "Then a pause.",
          "And the payoff.",
        ])
        expect(new Set(captions.map(({ speaker }) => speaker))).toEqual(new Set(["NARRATOR"]))
      }),
    ).pipe(Effect.provide([tones, Pixels.Gpu.layer]), Effect.scoped, Effect.provide([BunServices.layer, fonts])),
  60_000,
)
