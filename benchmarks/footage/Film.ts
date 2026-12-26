import { Effect, Schema } from "effect"
import { Assets, Film, Footage, Video } from "corte-video"
import { defaultFont } from "../../examples/hello-video/settings.ts"

const regular = Assets.video("Regular", new URL("regular.mp4", import.meta.url))
const variable = Assets.video("Variable", new URL("variable.mp4", import.meta.url))
const Playback = Video.view({
  name: "Playback",
  props: Schema.Struct({ regular: Footage.Clip, slow: Footage.Clip, fast: Footage.Clip }),
  reads: { time: Video.Time },
  view: (h) => {
    const row = (clip: Footage.Clip, y: number, label: string) =>
      h.group
        .key(label)
        .geometry({ at: { x: 20, y }, width: 480, height: 284 })
        .children(
          h.label
            .geometry({ at: { x: 0, y: 26 }, anchor: { y: "baseline" } })
            .style({ fontSize: 18, fill: "#94E9D4" })
            .children(label),
          h.video.clip(clip, h.reads.time).geometry({ at: { x: 0, y: 38 }, width: 480, height: 240 }),
        )
    return h.group
      .style({ fill: "#0B151B" })
      .children(
        row(h.props.regular, 0, "120 fps    /    ¼×     ·     Clic en 062"),
        row(h.props.slow, 290, "Variable    /    ¼×"),
        row(h.props.fast, 580, "Variable    /    ½×     ·     Bucle"),
      )
  },
})
export default Film.make({
  video: { width: 520, height: 880, fps: 30 },
  defaultFont,
  timeline: () =>
    Film.shot(
      Playback,
      Effect.gen(function* () {
        const clip = yield* Footage.play(regular, { to: "1 second", rate: 0.25 })
        const slow = yield* Footage.play(variable, { rate: 0.25 })
        const fast = yield* Footage.loop(variable, { rate: 0.5, to: "1 second" })
        yield* Film.until(clip.end)
        return { regular: clip, slow, fast }
      }),
    ),
}).pipe(Film.entry)
