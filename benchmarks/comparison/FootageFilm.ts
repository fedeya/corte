import { Assets, Composition, Film, Footage, Video } from "corte"
import { Effect, Schema } from "effect"

const video = { width: 640, height: 360, fps: 30 }
const bounds = { width: video.width, height: video.height }
const demo = Assets.video("Demo", new URL("./assets/demo.mp4", import.meta.url))
const Plate = Video.view({
  name: "Plate",
  props: Schema.Struct({ fill: Schema.String }),
  view: (h, { fill }) => h.rect.geometry(bounds).style({ fill }),
})
const Recording = Video.view({
  name: "Recording",
  props: Schema.Struct({ clip: Footage.Clip }),
  reads: { time: Video.Time },
  view: (h, { clip }) => h.video.clip(clip, h.reads.time).geometry(bounds).style({ fit: "cover" }),
})

export default Composition.entry(
  Film.composition({
    video,
    assets: { videos: [demo] },
    timeline: () =>
      Effect.gen(function* () {
        yield* Film.shot(Plate, Effect.succeed({ fill: "#FF0000" }), { length: "1 second", key: "red" })
        yield* Film.shot(
          Recording,
          Effect.gen(function* () {
            const clip = yield* Footage.play(demo, { from: "2 seconds", to: "6 seconds" })
            yield* Film.until(clip.end)
            return { clip }
          }),
        )
        yield* Film.shot(Plate, Effect.succeed({ fill: "#0000FF" }), { length: "1 second", key: "blue" })
      }),
  }),
)
