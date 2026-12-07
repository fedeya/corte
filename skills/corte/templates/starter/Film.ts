import { Animation, Composition, Film, Video } from "corte-video"

const Roll = Video.view({
  name: "Roll",
  reads: { time: Video.Time },
  view: (h) => {
    const { frame, fps } = h.reads.time
    const slide = Animation.spring({ frame, fps, damping: 14 })
    return h.group
      .overlap({ align: "center" })
      .style({ fill: "#20354D" })
      .children(
        h.rect.geometry({ width: 596, height: 8 }).style({ fill: "#688399" }),
        h.ellipse
          .geometry({ width: 144, height: 144 })
          .style({ fill: "#F5B85F", translate: { x: 210 * (2 * slide - 1), y: 0 } }),
      )
  },
})

export default Composition.entry(
  Film.composition({
    video: { width: 1280, height: 720, fps: 30 },
    timeline: () => Film.shot(Roll, { length: "3 seconds" }),
  }),
)
