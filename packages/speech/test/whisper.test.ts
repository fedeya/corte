import { expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { defaultFont } from "../../../examples/hello-video/settings.ts"
import { Film, Movie, Sound, Speech, Video } from "corte-video"
import { prepare } from "corte-video/Film"
import { services } from "../../../tests/support.ts"
import { resample } from "../src/whisper.ts"
import * as SpeechInstall from "../src/install.ts"

const format = { width: 32, height: 16, fps: 10 }
const tone = (hertz: number, amplitude: number, seconds: number) =>
  Float32Array.from(
    { length: Math.round(48_000 * seconds) },
    (_, index) => amplitude * Math.sin((2 * Math.PI * hertz * index) / 48_000),
  )

it("keeps Whisper in time at 16 kHz and rejects frequencies above its Nyquist limit", () => {
  const original = tone(440, 0.5, 1).subarray(0, 16_000)
  expect(resample(original, 16_000)).toBe(original)
  const down = resample(tone(12_000, 1, 1), 48_000)
  expect(down.length).toBe(16_000)
  expect(down.subarray(100, -100).every((sample) => Math.abs(sample) < 0.001)).toBe(true)
  const up = resample(Float32Array.of(0, 0.5, 1, 0.5, 0), 8000)
  expect(up.length).toBe(10)
  expect(up[4]).toBeCloseTo(1, 4)
  expect(resample(new Float32Array(44_102), 44_100).length).toBe(16_001)
})

const Black = Video.view({ name: "Black", view: (h) => h.group() })

// Whisper is 250 MB: this runs where `corte install hearing` put it, with Kokoro to say a line. corte
// tells where that is from its own config, `CORTE_CACHE` first, as it does when it renders.
const [hearing, kokoro] = await Effect.runPromise(
  Effect.all([SpeechInstall.hearingInstalled, SpeechInstall.installed("kokoro")]).pipe(Effect.provide(services)),
)

class Narrator extends Speech.Voice<Narrator>()("listen/Narrator") {}

it.effect.skipIf(!hearing || !kokoro)(
  "hears a line said by Kokoro over quiet music",
  () =>
    Effect.gen(function* () {
      const music = Sound.fromSamples("music", { sampleRate: 48_000, channels: [tone(220, 0.02, 4)], role: "music" })
      const said = Film.make({
        video: format,
        defaultFont,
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
      }).pipe(Film.provide(Narrator.toLayer(Speech.model("kokoro", { voice: "bm_george" }))))
      const transcriber = yield* Speech.Transcriber
      const quiet = yield* Movie.listen(yield* prepare(said, undefined), { transcribe: transcriber.transcribe })
      expect(quiet.lines[0]).toMatchObject({ _tag: "Line", understood: 1 })
      expect(quiet.lines[0]?.dialogue.margin).toBeGreaterThan(10)
    }).pipe(Effect.provide(Speech.transcriber.pipe(Layer.provideMerge(services)))),
  120_000,
)

it.effect.skipIf(!hearing)(
  "lets Whisper return no words for silence and tones, even with a language supplied",
  () =>
    Effect.gen(function* () {
      const transcriber = yield* Speech.Transcriber
      const samples = tone(1000, 0.1, 1)
      expect(
        yield* transcriber.transcribe([
          { samples: new Float32Array(48_000), sampleRate: 48_000 },
          { samples, sampleRate: 48_000, language: "en" },
        ]),
      ).toEqual(["", ""])
    }).pipe(Effect.provide(Speech.transcriber.pipe(Layer.provideMerge(services)))),
  120_000,
)
