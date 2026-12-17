import { Effect, Schema } from "effect"
import { Film, Footage, Mix, Moment, Sound, Speech, Video } from "corte-video"
import { defaultFont } from "../../examples/hello-video/settings.ts"

// Same dimensions and frame rate throughout. Each pair changes one fact.
const card = Schema.Literals(["edge", "broken", "digits", "inset"])
const probe = Schema.Union([card, Schema.Literals(["nest", "echo", "above", "below", "shared", "separate"])])
const Card = Video.view({
  name: "Card",
  props: Schema.Struct({ sample: card }),
  view: (h) => {
    const { sample } = h.props
    if (sample === "broken") throw new Error("Broken revision")
    const at = sample === "edge" ? { x: -10, y: 80 } : { x: 30, y: sample === "digits" ? 20 : 60 }
    return h.label
      .geometry({ at, anchor: { y: "baseline" } })
      .style({ fontSize: 24, fill: "#ffffff" })
      .children(sample === "edge" ? "Caption" : "8888")
  },
})
const Dark = Video.view({ name: "Dark", view: (h) => h.group.style({ fill: "#000000" }) })
const Plays = Video.view({
  name: "Plays",
  props: Schema.Struct({ clip: Footage.Clip }),
  reads: { time: Video.Time },
  view: (h) => h.video.clip(h.props.clip, h.reads.time).geometry({ width: 20, height: 20 }),
})

const repeated = Effect.gen(function* () {
  const cut = yield* Film.nest(
    "test",
    Film.shot(
      Dark,
      Effect.gen(function* () {
        yield* Effect.sleep("1 second")
        // A caught error leaves a warning at local frame 10.
        yield* Effect.ignore(Mix.fadeScoped("music", { to: -1 }))
        yield* Effect.sleep("1 second")
      }),
    ),
    { size: { width: 20, height: 20 } },
  )
  yield* Film.shot(Dark, Effect.sleep("1 second"))
  for (const key of ["trimmed", "full"]) {
    yield* Film.shot(
      Plays,
      Effect.gen(function* () {
        const clip = yield* Footage.play(cut, key === "trimmed" ? { from: "1.5 seconds" } : {})
        yield* Film.until(clip.end)
        return { clip }
      }),
      { key },
    )
  }
})

const sampleRate = 48_000
const tone = (gain: number, seconds: number) =>
  Float32Array.from({ length: seconds * sampleRate }, (_, i) => gain * Math.sin((2 * Math.PI * 1000 * i) / sampleRate))
const hit = (name: string, gain: number) => Sound.fromSamples(name, { sampleRate, channels: [tone(gain, 0.1)] })
class Guide extends Speech.Voice<Guide>()("diagnostics/Guide") {}

// A synthetic voice keeps the level and timing independent of installed models.
const film = Film.make({
  video: { width: 240, height: 120, fps: 10 },
  props: Schema.Struct({ sample: probe }),
  defaultFont,
  timeline: ({ sample }) =>
    Effect.gen(function* () {
      if (Schema.is(card)(sample)) {
        yield* Film.shot(Card, Effect.succeed({ sample }), { length: "1 second" })
        yield* Film.shot(Dark, { length: "1 second" })
      } else if (sample === "nest") {
        yield* repeated
      } else {
        yield* Film.shot(
          Dark,
          Effect.gen(function* () {
            if (sample === "shared" || sample === "separate") {
              const tap = hit("tap", 0.6)
              yield* Sound.play(sample === "shared" ? tap : hit("second", 0.6))
              yield* Sound.play(tap)
              yield* Sound.play(hit("bell", 0.95))
              yield* Effect.sleep("1 second")
              return
            }
            if (sample === "echo") {
              yield* Sound.play(hit("bell", 0.25), { filters: [Mix.echo({ delay: "1.3 seconds", decay: 0.5 })] })
              yield* Guide.say("First.")
              yield* Film.until(Moment.makeUnsafe("2 seconds"))
              yield* Guide.say("Again.")
            } else {
              const gain = 10 ** ((sample === "above" ? -66.9 : -67.1) / 20)
              yield* Sound.play(Sound.fromSamples("bed", { sampleRate, channels: [tone(gain, 4)] }))
              yield* Guide.say("Quiet.")
            }
            yield* Film.until(Moment.makeUnsafe("4 seconds"))
          }),
        )
      }
    }),
})

export default film.pipe(
  Film.provide(
    Guide.toLayer({
      trim: false,
      speak: (lines) =>
        Effect.succeed(
          lines.map(({ text }) => Speech.wav({ sampleRate, channels: [tone(text === "Quiet." ? 0.00056 : 0.08, 1)] })),
        ),
    }),
  ),
  Film.entry,
)
