import { Effect, Schema } from "effect"
import { Film, Footage, Mix, Sound, Video } from "corte-video"

const size = { width: 160, height: 90 }
const Black = Video.view({ name: "Black", view: (h) => h.group.style({ fill: "#000000" }) })
const White = Video.view({ name: "White", view: (h) => h.group.style({ fill: "#FFFFFF" }) })
const Screen = Video.view({
  name: "Screen",
  props: Schema.Struct({ clip: Footage.Clip }),
  reads: { time: Video.Time },
  view: (h) => h.video.clip(h.props.clip, h.reads.time).geometry(size),
})
const Slide = Video.view({
  name: "Slide",
  props: Schema.Struct({ paint: Schema.String }),
  reads: { time: Video.Time },
  view: (h) =>
    h.group
      .style({ fill: "#ff0000" })
      .children(
        h.rect
          .geometry({ at: { x: 4 * Video.frame(h.reads.time), y: 0 }, width: 40, height: 90 })
          .style({ fill: h.props.paint }),
      ),
})
const tone = (
  name: string,
  gain: number,
  seconds: number,
  frequency: number,
  role: "dialogue" | "effects" = "dialogue",
) => {
  const sampleRate = 48_000
  const samples = Float32Array.from(
    { length: sampleRate * seconds },
    (_, i) => gain * Math.sin((2 * Math.PI * frequency * i) / sampleRate),
  )
  return Sound.fromSamples(name, { role, sampleRate, channels: [samples, samples] })
}

const low = tone("low", 0.1, 1, 400)
const high = tone("high", 0.1, 1, 1000)
const inset = (name: string) =>
  Film.nest(
    name,
    Effect.gen(function* () {
      yield* Film.shot(
        Black,
        Effect.gen(function* () {
          yield* Sound.play(low)
          yield* Effect.sleep("1 second")
        }),
      )
      yield* Film.shot(
        White,
        Effect.gen(function* () {
          yield* Sound.play(high)
          yield* Effect.sleep("1 second")
        }),
      )
    }),
    { size },
  )

const sample = Schema.Literals([
  "gate-dialogue",
  "gate-master",
  "gated-nest",
  "adjacent",
  "overlap",
  "same",
  "distinct",
  "colour",
  "contrast",
  "tail",
])
export const atRate = (fps: number) =>
  Film.entry(
    Film.make({
      video: { ...size, fps },
      props: Schema.Struct({ sample }),
      timeline: ({ sample }) =>
        Effect.gen(function* () {
          if (sample === "gated-nest") {
            const cut = yield* inset("inset")
            yield* Film.shot(
              Black,
              Effect.gen(function* () {
                yield* Mix.insertScoped("master", Mix.gate({ threshold: -10 }))
                yield* Effect.sleep("200 millis")
                yield* Footage.play(cut, { from: "1 second" })
                yield* Effect.sleep("1200 millis")
              }),
            )
            return
          }
          if (sample === "same" || sample === "distinct") {
            const one = yield* inset("inset")
            const two = sample === "same" ? one : yield* inset("copy")
            yield* Film.shot(
              Screen,
              Effect.gen(function* () {
                const clip = yield* Footage.play(one, { to: "1 second" })
                yield* Footage.play(two, { from: "1 second" })
                yield* Film.until(clip.end)
                return { clip }
              }),
            )
            return
          }
          if (sample === "colour" || sample === "contrast") {
            yield* Film.shot(Slide, Effect.succeed({ paint: sample === "colour" ? "#008200" : "#ffffff" }), {
              length: "3 seconds",
            })
            return
          }
          yield* Film.shot(
            Black,
            Effect.gen(function* () {
              if (sample === "gate-master" || sample === "gate-dialogue") {
                yield* Mix.insertScoped(sample === "gate-master" ? "master" : "dialogue", Mix.gate({ threshold: -30 }))
                yield* Effect.sleep("200 millis")
                yield* Sound.play(tone("quiet", 0.01, 0.5, 1000))
                yield* Effect.sleep("800 millis")
                yield* Mix.listen("dialogue")
                yield* Mix.listen("master")
              } else if (sample === "tail") {
                yield* Sound.play(tone("first", 0.2, 0.2, 1000), {
                  filters: [Mix.echo({ delay: "500 millis", decay: 0.6 })],
                })
                yield* Effect.sleep("1 second")
                yield* Sound.play(tone("last", 0.2, 0.2, 400))
                yield* Effect.sleep("1 second")
              } else {
                yield* Sound.play(tone("bed", 0.02, 1, 700, "effects"))
                yield* Sound.play(tone("quiet", 0.002, 0.15, 1000))
                if (sample === "adjacent") yield* Effect.sleep("150 millis")
                yield* Sound.play(tone("loud", 0.3, 0.15, 1200))
                yield* Effect.sleep(sample === "overlap" ? "1 second" : "850 millis")
              }
            }),
          )
        }),
    }),
  )
export default atRate(10)
