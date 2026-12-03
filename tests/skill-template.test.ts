import { BunServices } from "@effect/platform-bun"
import { expect, it } from "@effect/vitest"
import { fileURLToPath, pathToFileURL } from "node:url"
import { ConfigProvider, Effect, FileSystem, Layer, Path, Predicate } from "effect"
import { Composition, Pixels, Speech } from "corte"
import { stereoPcm16 } from "../examples/launch/wav.ts"
import { inter } from "../examples/hello-video/settings.ts"
import { beatAt, beats, shots, startOf, total } from "../skills/corte/templates/film/timeline.ts"
import { mono, resvgOver } from "./support.ts"

// The skill's film template is what agents copy to start a film, so it has to run on the API as it
// is: every shot drawn, every cue found, every cut on a bar line.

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
  yield* fs.makeDirectory(path.join(directory, "assets", "fonts"), { recursive: true })
  yield* fs.copyFile(fileURLToPath(inter), path.join(directory, "assets", "fonts", "Display.ttf"))
  yield* fs.copyFile(fileURLToPath(mono.path), path.join(directory, "assets", "fonts", "Body.ttf"))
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
  "draws every shot of the skill's film template, with its cues, on the beat",
  () =>
    withCache(
      Effect.gen(function* () {
        const prepared = yield* Composition.prepare(yield* copied)
        expect(prepared.video.durationInFrames).toBe(total)
        expect(prepared.scenes.map(({ name, startFrame }) => ({ name, startFrame }))).toEqual(
          shots.map(({ name }) => ({ name, startFrame: startOf(name) })),
        )
        // Every shot starts on a downbeat, through the tempo change.
        for (const { startFrame } of prepared.scenes) expect(beatAt(startFrame).downbeat).toBe(true)
        expect(beats().length).toBe(shots.reduce((sum, shot) => sum + shot.bars * 4, 0))

        const cues = yield* prepared.cues
        expect(Object.keys(cues).sort()).toEqual(["change", "hook", "pause", "payoff", "punch", "setup"])

        const { look } = resvgOver(prepared.assets)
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
        const captions = yield* prepared.captions
        expect(captions.map(({ text }) => text)).toEqual([
          "This is the hook.",
          "This shot says one thing,",
          "and then it changes.",
          "Then a pause.",
          "And the payoff.",
        ])
        expect(new Set(captions.map(({ speaker }) => speaker))).toEqual(new Set(["NARRATOR"]))
      }),
    ).pipe(Effect.provide([tones, Pixels.Gpu.layer]), Effect.scoped, Effect.provide(BunServices.layer)),
  60_000,
)
