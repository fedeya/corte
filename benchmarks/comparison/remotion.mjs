import { createElement as h } from "react"
import { Composition, registerRoot, useCurrentFrame } from "remotion"
import { rectangles, video } from "./graphics.ts"

const Graphics = ({ accent }) =>
  h(
    "svg",
    { width: video.width, height: video.height, viewBox: `0 0 ${video.width} ${video.height}` },
    rectangles(useCurrentFrame(), accent).map(([x, y, width, height, fill], key) =>
      h("rect", { key, x, y, width, height, fill }),
    ),
  )

registerRoot(() =>
  h(Composition, {
    id: "Signal",
    component: Graphics,
    defaultProps: { accent: "#EF8354" },
    fps: video.fps,
    width: video.width,
    height: video.height,
    durationInFrames: video.frames,
  }),
)
