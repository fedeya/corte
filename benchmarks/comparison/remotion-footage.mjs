import { createElement as h } from "react"
import { AbsoluteFill, Composition, OffthreadVideo, registerRoot, Series, staticFile } from "remotion"

const fps = 30
const from = 2 * fps
const to = 6 * fps
const clipFrames = to - from

const Footage = () =>
  h(
    Series,
    null,
    h(Series.Sequence, { durationInFrames: fps }, h(AbsoluteFill, { style: { backgroundColor: "#FF0000" } })),
    h(
      Series.Sequence,
      { durationInFrames: clipFrames },
      h(OffthreadVideo, {
        src: staticFile("demo.mp4"),
        trimBefore: from,
        style: { width: "100%", height: "100%", objectFit: "cover" },
      }),
    ),
    h(Series.Sequence, { durationInFrames: fps }, h(AbsoluteFill, { style: { backgroundColor: "#0000FF" } })),
  )

registerRoot(() =>
  h(Composition, {
    id: "Footage",
    component: Footage,
    fps,
    width: 640,
    height: 360,
    durationInFrames: clipFrames + 2 * fps,
  }),
)
