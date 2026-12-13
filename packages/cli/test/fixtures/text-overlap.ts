import { Effect } from "effect"
import { Assets, Film, Video } from "corte-video"

const Title = Video.view({
  name: "Title",
  reads: { time: Video.Time },
  view: (h) => {
    const frame = Video.frame(h.reads.time)
    const scale = frame >= 4 && frame < 8 ? 1.8 : 1
    const word = h.label.style({ fontSize: 50, fill: "#ffffff" })
    return h.group(
      word.geometry({ at: { x: 135, y: 90 } }).children("corte"),
      word
        .geometry({ at: { x: 295, y: 90 } })
        .style({ transform: { scale, origin: "center" } })
        .children("video"),
    )
  },
})

export default Film.entry(
  Film.make({
    defaultFont: Assets.font("Mono", new URL("../../../../tests/fixtures/JetBrainsMono-Medium.ttf", import.meta.url)),
    video: { width: 640, height: 240, fps: 24 },
    timeline: () => Film.shot(Title, Effect.sleep("1 second")),
  }),
)
