import { Effect, Schema } from "effect"
import { Composition, Film, Video } from "corte-video"

// A film for the CLI's tests whose views sit inside one another: an arm that moves, holding two
// hands, instances of one view, on a stage.

const Hand = Video.view({
  name: "Hand",
  props: Schema.Struct({ x: Schema.Finite }),
  view: (h) => {
    const { x } = h.props
    return h.rect.geometry({ at: { x: x, y: 40 }, width: 20, height: 20 }).style({ fill: "#E0B000" })
  },
})

const Arm = Video.view({
  name: "Arm",
  reads: { time: Video.Time },
  view: (h) =>
    h.group
      .geometry({ at: { x: Video.frame(h.reads.time) * 2, y: 10 } })
      .children(
        h.rect.geometry({ at: { x: 0, y: 45 }, width: 100, height: 10 }).style({ fill: "#3070E0" }),
        Hand(h, { key: "left", props: { x: 100 } }),
        Hand(h, { key: "right", props: { x: 140 } }),
      ),
})

const Stage = Video.view({
  name: "Stage",
  view: (h) =>
    h.group(h.rect.geometry({ at: { x: 0, y: 0 }, width: 320, height: 180 }).style({ fill: "#202020" }), Arm(h, {})),
})

export default Composition.entry(
  Film.composition({
    video: { width: 320, height: 180, fps: 10 },
    timeline: () => Film.shot(Stage, Effect.sleep("1 second")),
  }),
)
