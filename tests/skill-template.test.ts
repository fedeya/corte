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
import { shots } from "../skills/corte/templates/film/timeline.ts"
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
        // Every script fits its bars, so each shot starts on its bar line, through the tempo change:
        // at 30 fps a bar is 60 frames at 120 BPM, and 72 at Landing's 100.
        expect(prepared.video.durationInFrames).toBe(684)
        expect(prepared.scenes.map(({ name, startFrame }) => ({ name, startFrame }))).toEqual([
          { name: "Hook", startFrame: 0 },
          { name: "Turn", startFrame: 120 },
          { name: "Button", startFrame: 360 },
          { name: "Landing", startFrame: 540 },
        ])
        // The grid the film keeps, as corte rhythm reads it, has every beat of every shot's bars.
        const timing = prepared.layout?.timing
        expect(timing === undefined ? 0 : Grid.linesOf(timing.tempo, timing.end.flicks).length).toBe(
          shots.reduce((sum, shot) => sum + shot.bars * 4, 0),
        )

        // The score plays each shot's section on the film's own lines: the pad on every bar, through
        // the tempo change, and the kick on every beat of the shot that has drums.
        const captions = prepared.captions
        const clips = clipsOf(prepared)
        const placed = (kind: string) =>
          clips.flatMap((clip) => (clip.name.startsWith(kind) ? [clip.startFrame] : [])).sort((a, b) => a - b)
        expect(placed("film/pad")).toEqual([0, 60, 120, 180, 240, 300, 360, 420, 480, 540, 612])
        expect(placed("film/kick")).toEqual(Array.from({ length: 16 }, (_, beat) => 120 + beat * 15))
        // A hit two frames after the title punches in, and two after the button's hit: on the first
        // beat at least half a second after "Then a pause.", 15 frames a beat from Button's start.
        // The payoff waits for it.
        const [punch, hit = 0] = placed("corte/impact")
        expect(punch).toBe(2)
        // Where the line ends: its caption lingers 0.4 seconds, 12 frames, after it.
        const said = (captions.find(({ text }) => text === "Then a pause.")?.endFrame ?? 0) - 12
        expect((hit - 2 - 360) % 15).toBe(0)
        expect(hit - 2 - said).toBeGreaterThanOrEqual(15)
        expect(hit - 2 - said).toBeLessThanOrEqual(30)
        const payoff = captions.find(({ text }) => text === "And the payoff.")
        expect(payoff?.startFrame).toBeGreaterThan(hit)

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
