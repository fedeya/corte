import { Film, Scene, Video } from "corte-video"

// The same pen first crosses a stationary gradient, then takes the gradient around
// the bends with it. Finally a rotating drawing repeats across the whole ribbon.

const video = { width: 1280, height: 720, fps: 30 }
const ribbon = "M180 145H1100A107.5 107.5 0 0 1 1100 360H180A107.5 107.5 0 0 0 180 575H1100"
const stops = ["#FF552E", "#FFBB39", "#FF4284", "#8F4BFF", "#38E1F4"].map((color, i) => ({ color, offset: i / 4 }))
const gradient = Scene.Paint.Linear({ from: { x: 0, y: 0 }, to: { x: "100%", y: 0 }, stops })

const Paints = Video.view({
  name: "Paints",
  reads: { time: Video.Time },
  view: (h) => {
    const t = h.reads.time.age
    const wheel = Scene.Paint.Conic({ center: { x: "50%", y: "50%" }, angle: t * 120, stops })
    const tile = h.pattern
      .geometry({ width: 120, height: 120 })
      .style({ repeat: { width: 120, height: "100%" }, transform: { matrix: [1, 0, 0, 1, -110 * t, 0] } })
      .children(
        h.rect.style({ fill: "#F8E8CA" }),
        h.ellipse.geometry({ width: 96, height: 96, align: "center" }).style({ fill: wheel }),
      )
    return h.group.style({ fill: "#141320" }).children(
      h.path.source(ribbon).style({
        stroke: {
          width: [
            [0, 6],
            [0.22, 152],
            [0.58, 92],
            [0.86, 164],
            [1, 12],
          ],
          paint: t < 4 ? gradient : tile,
          paintSpace: t < 2 ? "box" : "stroke",
          range: { from: 0, to: Math.min(t / 1.5, 1) },
          cap: "round",
        },
      }),
    )
  },
})

export default Film.entry(Film.make({ video, timeline: () => Film.shot(Paints, { length: "8 seconds" }) }))
