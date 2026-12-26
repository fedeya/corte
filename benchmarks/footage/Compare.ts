import { Effect, Schema } from "effect"
import { Assets, Film, Footage, Video } from "corte-video"
import { defaultFont } from "../../examples/hello-video/settings.ts"

const original = Assets.video("Antes", new URL("before.mp4", import.meta.url))
const revised = Assets.video("Ahora", new URL("after.mp4", import.meta.url))
const Comparison = Video.view({
  name: "Comparison",
  props: Schema.Struct({ before: Footage.Clip, after: Footage.Clip }),
  reads: { time: Video.Time },
  view: (h) => {
    const side = (clip: Footage.Clip, x: number, title: string, fill: string) =>
      h.group
        .key(title)
        .geometry({ at: { x, y: 0 }, width: 520, height: 960 })
        .children(
          h.label
            .geometry({ at: { x: 20, y: 43 }, anchor: { y: "baseline" } })
            .style({ fontSize: 28, fill })
            .children(title),
          h.rect.geometry({ at: { x: 20, y: 60 }, width: 480, height: 2 }).style({ fill }),
          h.video.clip(clip, h.reads.time).geometry({ at: { x: 0, y: 70 }, width: 520, height: 880 }),
        )
    return h.group
      .style({ fill: "#0B151B" })
      .children(
        side(h.props.before, 0, "Antes    /    30 fps", "#A8B4C1"),
        side(h.props.after, 520, "Ahora    /    30 fps", "#FFC85A"),
      )
  },
})
export default Film.make({
  video: { width: 1040, height: 960, fps: 30 },
  defaultFont,
  timeline: () =>
    Film.shot(
      Comparison,
      Effect.gen(function* () {
        const before = yield* Footage.play(original, { length: "4 seconds", gain: 0 })
        const after = yield* Footage.play(revised, { length: "4 seconds" })
        yield* Film.until(after.end)
        return { before, after }
      }),
    ),
}).pipe(Film.entry)
