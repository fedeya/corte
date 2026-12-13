import { Effect, Schema } from "effect"
import { Film, Footage, Video } from "corte-video"

// Two edits of the same title, at different speeds. The unused cut is visible only at the root.
export const Title = Video.view({
  name: "Title",
  props: Schema.Struct({ color: Schema.String }),
  view: (h) => h.group.style({ fill: h.props.color }),
})
const Screen = Video.view({
  name: "Screen",
  props: Schema.Struct({ clip: Footage.Clip }),
  reads: { time: Video.Time },
  view: (h) => h.video.clip(h.props.clip, h.reads.time).geometry({ width: "fill", height: "fill" }),
})
const size = { width: 48, height: 32 }
const show = (source: Film.Nest<unknown>, rate: number, key = "Screen") =>
  Film.shot(
    Screen,
    Effect.gen(function* () {
      const clip = yield* Footage.play(source, { rate })
      yield* Film.until(clip.end)
      return { clip }
    }),
    { key },
  )

export default Film.entry(
  Film.make({
    video: { ...size, fps: 24 },
    timeline: () =>
      Effect.gen(function* () {
        const title = yield* Film.nest(
          "title",
          Film.shot(Title, Effect.succeed({ color: "#00FF00" }), { length: "1 second" }),
          { size },
        )
        const fast = yield* Film.nest("fast", show(title, 2), { size })
        const slow = yield* Film.nest("slow", show(title, 0.5), { size })
        yield* Film.nest("unused", Film.shot(Title, Effect.succeed({ color: "#FF0000" }), { length: "1 second" }), {
          size,
        })
        yield* show(fast, 1)
        yield* show(slow, 1, "again")
      }),
  }),
)
