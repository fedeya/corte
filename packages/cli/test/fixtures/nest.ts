import { Effect, Schema } from "effect"
import { Composition, Film, Footage, Video } from "corte-video"
import { assets } from "../../../../examples/hello-video/settings.ts"

// A film for the CLI's tests that lays out a nest of two shots, 20 by 20, and plays it at half speed.

const Red = Video.view({
  name: "Red",
  view: (h) => h.rect.geometry({ at: { x: 0, y: 0 }, width: 20, height: 20 }).style({ fill: "#E05050" }),
})
const Blue = Video.view({
  name: "Blue",
  view: (h) => h.rect.geometry({ at: { x: 0, y: 0 }, width: 20, height: 20 }).style({ fill: "#3070E0" }),
})
const Screen = Video.view({
  name: "Screen",
  props: Schema.Struct({ playing: Footage.Clip }),
  reads: { time: Video.Time },
  view: (h) => {
    const { playing } = h.props
    return h.video.clip(playing, h.reads.time).geometry({ at: { x: 0, y: 0 }, width: 40, height: 20 })
  },
})

const film = Film.composition({
  video: { width: 40, height: 20, fps: 10 },
  assets,
  timeline: () =>
    Effect.gen(function* () {
      const inset = yield* Film.nest(
        "inset",
        Effect.gen(function* () {
          yield* Film.shot(Red, Effect.sleep("1 second"))
          yield* Film.shot(Blue, Effect.sleep("0.5 seconds"))
        }),
        { size: { width: 20, height: 20 } },
      )
      yield* Film.shot(
        Screen,
        Effect.gen(function* () {
          const playing = yield* Footage.play(inset, { rate: 0.5 })
          yield* Film.until(playing.end)
          return { playing }
        }),
      )
    }),
})

export default Composition.entry(film)
