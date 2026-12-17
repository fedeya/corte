import { Effect, Schema } from "effect"
import { Film, Video } from "corte-video"
import { defaultFont } from "../../examples/hello-video/settings.ts"

const Change = Schema.Literals(["still", "order", "position", "both"])
const Tile = Video.view({
  name: "Tile",
  props: Schema.Struct({ x: Schema.Finite, color: Schema.String }),
  view: (h) => h.rect.geometry({ at: { x: h.props.x, y: 30 }, width: 20, height: 20 }).style({ fill: h.props.color }),
})

const Stage = Video.view({
  name: "Stage",
  props: Schema.Struct({ change: Change }),
  reads: { time: Video.Time },
  view: (h) => {
    const { change } = h.props
    const late = Video.frame(h.reads.time) >= 5
    const moved = late && (change === "position" || change === "both")
    const reversed = late && (change === "order" || change === "both")
    const red = Tile(h, { key: "red", props: { x: moved ? 120 : 20, color: "#ff0000" } })
    const blue = Tile(h, { key: "blue", props: { x: moved ? 20 : 120, color: "#0000ff" } })
    return h.group.style({ fill: "#222222" }).children(reversed ? blue : red, reversed ? red : blue)
  },
})

export default Film.entry(
  Film.make({
    defaultFont,
    video: { width: 160, height: 90, fps: 10 },
    props: Schema.Struct({ change: Change }),
    timeline: (props) => Film.shot(Stage, Effect.succeed(props), { length: "1 second" }),
  }),
)
