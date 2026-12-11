import { Effect, Schema } from "effect"
import { Composition, Film, Video } from "corte-video"

// A film for `corte motion`, at 10 fps: a ball rolls right 10 px a frame and skips 80 px at frame
// 12, a post stands still, a bird flies in at frame 5 and goes at frame 15, a kite flies off the
// frame's right edge, and a moon, inside a group scaled twice, drifts. Then a cut to a second shot
// where the ball starts again from the left.

const Ball = Video.view({
  name: "Ball",
  props: Schema.Struct({ x: Schema.Finite }),
  view: (h) => {
    const { x } = h.props
    return h.ellipse.geometry({ at: { x, y: 140 }, anchor: "center", width: 20, height: 20 }).style({ fill: "#E8543A" })
  },
})

const Post = Video.view({
  name: "Post",
  view: (h) => h.rect.geometry({ at: { x: 150, y: 60 }, width: 10, height: 100 }).style({ fill: "#808080" }),
})

const Bird = Video.view({
  name: "Bird",
  props: Schema.Struct({ x: Schema.Finite }),
  view: (h) => {
    const { x } = h.props
    return h.rect.geometry({ at: { x, y: 20 }, width: 12, height: 6 }).style({ fill: "#202020" })
  },
})

const Kite = Video.view({
  name: "Kite",
  props: Schema.Struct({ x: Schema.Finite }),
  view: (h) => {
    const { x } = h.props
    return h.rect.geometry({ at: { x, y: 40 }, width: 20, height: 20 }).style({ fill: "#30A0E0" })
  },
})

const Moon = Video.view({
  name: "Moon",
  props: Schema.Struct({ x: Schema.Finite }),
  view: (h) => {
    const { x } = h.props
    return h.ellipse.geometry({ at: { x, y: 20 }, anchor: "center", width: 10, height: 10 }).style({ fill: "#F0E8C0" })
  },
})

const Field = Video.view({
  name: "Field",
  reads: { time: Video.Time },
  view: (h) => {
    const frame = Video.frame(h.reads.time)
    return h.group(
      h.rect.geometry({ width: "fill", height: "fill" }).style({ fill: "#101018" }),
      Post(h, {}),
      Ball(h, { props: { x: 20 + 10 * frame + (frame >= 12 ? 80 : 0) } }),
      frame >= 5 && frame < 15 ? Bird(h, { props: { x: 10 * frame } }) : null,
      Kite(h, { props: { x: 250 + 10 * frame } }),
      h.group.style({ transform: { matrix: [2, 0, 0, 2, 0, 0] } }).children(Moon(h, { props: { x: 20 + frame } })),
    )
  },
})

const Again = Video.view({
  name: "Again",
  reads: { time: Video.Time },
  view: (h) =>
    h.group(
      h.rect.geometry({ width: "fill", height: "fill" }).style({ fill: "#181010" }),
      Ball(h, { props: { x: 20 + 10 * Video.frame(h.reads.time) } }),
    ),
})

export default Composition.entry(
  Film.composition({
    video: { width: 320, height: 180, fps: 10 },
    timeline: () =>
      Effect.gen(function* () {
        yield* Film.shot(Field, Effect.sleep("2 seconds"))
        yield* Film.shot(Again, Effect.sleep("1 second"))
      }),
  }),
)
