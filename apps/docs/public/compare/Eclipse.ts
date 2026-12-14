import { Film, Video } from "corte-video"

const Eclipse = Video.view({
  name: "Eclipse",
  reads: { time: Video.Time },
  view: (h) => {
    const t = h.reads.time.age
    const x = 480 - 280 * Math.cos((Math.PI * t) / 4)
    const disk = (cx: number, r: number, fill: string) =>
      h.ellipse.geometry({ at: { x: cx - r, y: 210 - r }, width: 2 * r, height: 2 * r }).style({ fill })

    return h.group(
      h.rect.geometry({ width: 960, height: 540 }).style({ fill: "#102637" }),
      ...Array.from({ length: 68 }, (_, i) =>
        h.rect
          .geometry({ at: { x: (i * 571) % 960, y: (i * i * 83) % 378 }, width: 3, height: 3 })
          .style({ fill: "#fff4b8" }),
      ),
      disk(480, 162, "#d84a36"),
      disk(480, 150, "#ff973e"),
      disk(480, 136, "#fff4b8"),
      disk(x, 130, "#071627"),
      h.rect.geometry({ at: { x: 0, y: 384 }, width: 960, height: 156 }).style({ fill: "#071627" }),
      ...Array.from({ length: 12 }, (_, i) => {
        const y = 384 + i * i * 1.18
        const width = 300 - i * 23
        return h.group(
          h.rect.geometry({ at: { x: 0, y }, width: 960, height: 2 + i / 2 }).style({ fill: "#215266" }),
          h.rect.geometry({ at: { x: 480 - width / 2, y }, width, height: 2 + i / 2 }).style({ fill: "#ff973e" }),
        )
      }),
    )
  },
})

export default Film.entry(
  Film.make({
    video: { width: 960, height: 540, fps: 30 },
    timeline: () => Film.shot(Eclipse, { length: "4 seconds" }),
  }),
)
