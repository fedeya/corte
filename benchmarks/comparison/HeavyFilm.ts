import { Assets, Composition, Film, Footage, Space, Video } from "corte"
import { Effect, Schema } from "effect"
import { orbit, pose } from "./orbit.ts"

const video = { width: 1920, height: 1080, fps: 30 }
const bounds = { width: video.width, height: video.height }
const demo = Assets.video("Demo", new URL("./assets/demo.mp4", import.meta.url))
const mono = Assets.font("Mono", new URL("./assets/JetBrainsMono-Medium.ttf", import.meta.url))
const Product = Space.source("Dense orbit", { meshes: { box: Space.box() } })
const closing = "#EF8354"
const chapters = 4

const Card = Video.view({
  name: "Solid card",
  props: Schema.Struct({ fill: Schema.String }),
  view: (h, { fill }) => h.rect.geometry(bounds).style({ fill }),
})

const plates = ["#3BAE99", "#5196CC", "#EDA84C", "#BA78AE"]
const blocks = Array.from({ length: 24 }, (_, index) => ({
  mesh: "box" as const,
  position: [((index % 6) - 2.5) * 0.34, (Math.floor(index / 6) - 1.5) * 0.27, 0] as const,
  scale: [0.27, 0.2, 0.18] as const,
  color: plates[index % plates.length] ?? "#3BAE99",
}))

const Shot = Video.view({
  name: "Recording, 3D and captions",
  props: Schema.Struct({ clip: Footage.Clip, chapter: Schema.Int }),
  reads: { time: Video.Time },
  view: (h, { clip, chapter }) => {
    const frame = h.reads.time.frame
    const angle = ((frame + 11 * chapter) % 120) / 119
    const { eye, slider } = pose(angle * (orbit.frames - 1))
    const title = frame < 60 ? "SOURCE AUDIO" : "EDITABLE ORBIT"
    return h.group.children(
      h.video.clip(clip, h.reads.time).geometry(bounds).style({ fit: "cover" }),
      h.pixels
        .source(
          Product.with({
            camera: { position: eye, target: [0, 0, 0], projection: { kind: "perspective", fov: orbit.fov } },
            light: { direction: [3, 4, 5], ambient: 0.25 },
            things: [
              ...blocks,
              {
                mesh: "box",
                position: [slider, 0, 0.5],
                scale: [0.28, 0.87, 0.21],
                color: "#F2AC45",
                material: { unlit: true },
              },
            ],
          }),
        )
        .geometry({ at: { x: 480, y: 90 }, width: 960, height: 540 }),
      h.rect.geometry({ at: { x: 372, y: 960 }, width: 1176, height: 96 }).style({ fill: "#151922" }),
      h.label
        .geometry({ at: { x: 960, y: 1029 }, anchor: { x: "center", y: "baseline" } })
        .style({ font: mono, fontSize: 60, fill: "#FFFFFF" })
        .children(`${chapter + 1} · ${title}`),
    )
  },
})

export default Composition.entry(
  Film.composition({
    video,
    assets: { videos: [demo], fonts: [mono], sources: [Product] },
    timeline: () =>
      Effect.gen(function* () {
        for (let chapter = 0; chapter < chapters; chapter++) {
          yield* Film.shot(Card, Effect.succeed({ fill: "#FF0000" }), { length: "1 second", key: `opening-${chapter}` })
          yield* Film.shot(
            Shot,
            Effect.gen(function* () {
              const clip = yield* Footage.play(demo, { from: "2 seconds", to: "6 seconds" })
              yield* Film.until(clip.end)
              return { clip, chapter }
            }),
            { key: `recording-${chapter}` },
          )
          yield* Film.shot(Card, Effect.succeed({ fill: "#0000FF" }), { length: "1 second", key: `closing-${chapter}` })
        }
        yield* Film.shot(Card, Effect.succeed({ fill: closing }), { length: "2 seconds", key: "end-card" })
      }),
  }),
)
