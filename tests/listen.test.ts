import { BunServices } from "@effect/platform-bun"
import { expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { assets } from "../examples/hello-video/settings.ts"
import { Audio, Composition, Film, Movie, Scene, Sound, Speech, Video } from "corte"
import { prepare } from "corte/Composition"

// Listening to a mix: its loudness as BS.1770 measures it, how far each voice stands over what
// plays under it, and what a model that hears makes of the lines.

const format = { width: 32, height: 16, fps: 10 }
const tone = (hertz: number, amplitude: number, seconds: number) =>
  Float32Array.from(
    { length: Math.round(48_000 * seconds) },
    (_, index) => amplitude * Math.sin((2 * Math.PI * hertz * index) / 48_000),
  )
const stereo = (samples: Float32Array) => Audio.wav({ channels: [samples, samples] })

const movie = (clips: ReadonlyArray<typeof Audio.Clip.Encoded>, duckMusic = false) =>
  Composition.make({
    video: { ...format, durationInFrames: 40 },
    assets,
    audio: { duckMusic, clips },
    prepare: () => Effect.succeed(() => Effect.succeed(Scene.frame(format, Scene.group([])))),
  })

it.effect("measures a mix as BS.1770 does: a 1 kHz sine at -20 dBFS in both channels is -20 LUFS", () =>
  Effect.gen(function* () {
    const prepared = yield* prepare(
      movie([{ source: { kind: "wav", bytes: stereo(tone(1000, 0.1, 4)) }, role: "music" }]),
      undefined,
    )
    const heard = yield* Movie.listen({ prepared })
    expect(heard.loudness).toBeCloseTo(-20, 0)
    expect(heard.peak).toBeCloseTo(-20, 0)
    expect(heard.lines).toEqual([])
    // Far from what platforms play at.
    expect(heard.warnings.map(({ message }) => message)).toEqual([
      "The mix is -20.0 LUFS; platforms play videos at about -14, so it will sound quiet next to others",
    ])
  }).pipe(Effect.provide(BunServices.layer)),
)

it.effect("says how far each voice stands over the music, and warns when it's buried", () =>
  Effect.gen(function* () {
    const music = { source: { kind: "wav" as const, bytes: stereo(tone(1000, 0.1, 4)) }, role: "music" as const }
    // Twelve decibels over the music, then two under it.
    const clear = {
      source: { kind: "wav" as const, bytes: stereo(tone(1000, 0.4, 1)) },
      role: "voice" as const,
      startFrame: 5,
      caption: "Clear.",
      speaker: "A",
    }
    const buried = {
      source: { kind: "wav" as const, bytes: stereo(tone(1000, 0.08, 1)) },
      role: "voice" as const,
      startFrame: 25,
      caption: "Buried.",
    }
    const prepared = yield* prepare(movie([music, clear, buried]), undefined)
    const heard = yield* Movie.listen({ prepared })
    const [first, second] = heard.lines
    expect(first?.startFrame).toBe(5)
    expect(first?.endFrame).toBe(15)
    expect(first?.margin).toBeCloseTo(12, 0)
    expect(second?.margin).toBeCloseTo(-1.9, 0)
    expect(heard.warnings.map(({ frame, message }) => `${frame} ${message}`)).toContain(
      '25 ("Buried.") stands only -1.9 dB over what plays under it: it may be hard to make out',
    )
    // Within a scene, its own frames.
    const late = yield* Movie.listen({ prepared, span: { startFrame: 20, durationInFrames: 20 } })
    expect(late.lines.map(({ startFrame, text }) => `${startFrame} ${text}`)).toEqual(["5 Buried."])
  }).pipe(Effect.provide(BunServices.layer)),
)

// A transcriber that writes down the same three things, and keeps what it was handed.
const heardBy: Array<{ readonly seconds: number; readonly language: string | undefined }> = []
const ears = Layer.succeed(
  Speech.Transcriber,
  Speech.Transcriber.of({
    transcribe: (sounds) =>
      Effect.sync(() => {
        for (const sound of sounds) {
          heardBy.push({ seconds: sound.samples.length / sound.sampleRate, language: sound.language })
        }
        return ["The herd has noticed, five thousand.", "The hood has no taste.", "Todo bien vaca"]
      }),
  }),
)

it.effect("hands each line, from the finished mix, to whatever hears, and compares what it wrote down", () =>
  Effect.gen(function* () {
    const line = (
      startFrame: number,
      caption: string,
      script?: { readonly text: string; readonly language: string },
    ) => ({
      source: { kind: "wav" as const, bytes: stereo(tone(300, 0.3, 1)) },
      role: "voice" as const,
      startFrame,
      caption,
      ...(script === undefined ? {} : { script }),
    })
    const prepared = yield* prepare(
      movie([
        line(0, "The herd has noticed."),
        line(12, "The herd has noticed."),
        // A caption that translates: the script is what was said.
        line(26, "¿Todo bien, vaca?\nYou good, cow?", { text: "¿Todo bien, vaca?", language: "es" }),
      ]),
      undefined,
    )
    const transcriber = yield* Speech.Transcriber
    const heard = yield* Movie.listen({ prepared, transcribe: transcriber.transcribe })
    expect(heard.lines.map(({ understood }) => understood)).toEqual([1, 0.5, 1])
    expect(heard.warnings.map(({ message }) => message)).toEqual([
      '("The herd has noticed.") is heard as "The hood has no taste.", over a clear mix: the voice itself may say it unclearly',
    ])
    // A second each, a quarter before it and a third after, but none before the start.
    expect(heardBy.map(({ seconds }) => Math.round(seconds * 10) / 10)).toEqual([1.4, 1.6, 1.6])
    expect(heardBy.map(({ language }) => language)).toEqual([undefined, undefined, "es"])
  }).pipe(Effect.provide([BunServices.layer, ears])),
)

// Whisper is 250 MB: this runs where `corte install hearing` put it, with Kokoro to say a line. corte
// tells where that is from its own config, `CORTE_CACHE` first, as it does when it renders.
const ready = await Effect.runPromise(
  Effect.all([Speech.hearingInstalled, Speech.installed("kokoro")]).pipe(
    Effect.map(([hearing, kokoro]) => hearing && kokoro),
    Effect.provide(BunServices.layer),
  ),
)

class Narrator extends Speech.Voice<Narrator>()("listen/Narrator") {}
const Black = Video.view({ name: "Black", view: (h) => h.group() })

it.effect.skipIf(!ready)(
  "hears a line said by Kokoro over quiet music",
  () =>
    Effect.gen(function* () {
      const music = Sound.fromSamples("music", { sampleRate: 48_000, channels: [tone(220, 0.02, 4)], role: "music" })
      const said = Film.composition({
        video: format,
        assets,
        timeline: () =>
          Film.shot(
            Black,
            Effect.gen(function* () {
              yield* Sound.play(music)
              yield* Effect.sleep("0.5 seconds")
              yield* Narrator.say("The herd has noticed.")
              yield* Effect.sleep("1 second")
            }),
          ),
      }).pipe(Composition.provide(Narrator.toLayer(Speech.model("kokoro", { voice: "bm_george" }))))
      const transcriber = yield* Speech.Transcriber
      const quiet = yield* Movie.listen({
        prepared: yield* prepare(said, undefined),
        transcribe: transcriber.transcribe,
      })
      expect(quiet.lines[0]?.understood).toBe(1)
      expect(quiet.lines[0]?.margin).toBeGreaterThan(10)
    }).pipe(Effect.provide([Speech.layer(), Speech.transcriber]), Effect.provide(BunServices.layer)),
  120_000,
)
