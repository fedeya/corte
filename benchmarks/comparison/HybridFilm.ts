import { Assets, Composition, Film, Footage, Space, Video } from "corte"
import { Effect, Schema } from "effect"
import { caption, captionBox, inset, orbitFrame } from "./hybrid.ts"
import { amber, body, orbit, pose } from "./orbit.ts"

const video = { width: 640, height: 360, fps: 30 }
const bounds = { width: video.width, height: video.height }
const demo = Assets.video("Demo", new URL("./assets/demo.mp4", import.meta.url))
const font = Assets.font("Mono", new URL("./assets/JetBrainsMono-Medium.ttf", import.meta.url))
const Product = Space.source("Product", { meshes: { box: Space.box() } })

const Plate = Video.view({
  name: "Plate",
  props: Schema.Struct({ fill: Schema.String }),
  view: (h, { fill }) => h.rect.geometry(bounds).style({ fill }),
})
const Recording = Video.view({
  name: "Recording",
  props: Schema.Struct({ clip: Footage.Clip }),
  reads: { time: Video.Time },
  view: (h, { clip }) => {
    const { frame } = h.reads.time
    const { eye, slider } = pose(orbitFrame(frame))
    const text = caption(frame)
    return h.group.children(
      h.video.clip(clip, h.reads.time).geometry(bounds).style({ fit: "cover" }),
      h.pixels
        .source(
          Product.with({
            camera: { position: eye, target: [0, 0, 0], projection: { kind: "perspective", fov: orbit.fov } },
            light: { direction: [3, 4, 5], ambient: 0.25 },
            things: [
              { mesh: "box", scale: [1.7, 1, 0.9], color: body },
              {
                mesh: "box",
                position: [slider, 0, 1.1],
                scale: [0.32, 0.92, 0.24],
                color: amber,
                material: { unlit: true },
              },
            ],
          }),
        )
        .geometry({ at: { x: inset.x, y: inset.y }, width: inset.width, height: inset.height }),
      text === undefined
        ? null
        : h.rect
            .geometry({ at: { x: captionBox.x, y: captionBox.y }, width: captionBox.width, height: captionBox.height })
            .style({ fill: "#151922" }),
      text === undefined
        ? null
        : h.label
            .geometry({ at: { x: 320, y: 343 }, anchor: { x: "center", y: "baseline" } })
            .style({ font, fontSize: 20, fill: "#FFFFFF" })
            .children(text),
    )
  },
})

export default Composition.entry(
  Film.composition({
    video,
    assets: { videos: [demo], sources: [Product], fonts: [font] },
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
