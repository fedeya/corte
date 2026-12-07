import { Composition, Film, Video } from "corte"
import { Effect, Schema } from "effect"
import { rectangles, video } from "./graphics.ts"

const Input = Schema.Struct({ accent: Schema.String })
const Variant = Video.view({
  name: "Variant",
  props: Input,
  reads: { time: Video.Time },
  view: (h, { accent }) =>
    h.group.children(
      rectangles(h.reads.time.frame, accent).map(([x, y, width, height, fill]) =>
        h.rect.geometry({ at: { x, y }, width, height }).style({ fill }),
      ),
    ),
})

export default Composition.entry(
  Film.composition({
    video: { width: video.width, height: video.height, fps: video.fps },
    props: Input,
    timeline: (props) => Film.shot(Variant, Effect.succeed(props), { length: "12 seconds" }),
  }),
)
