import { Effect, Schema } from "effect"
import { Animation, Composition, Film, GoogleFonts, Video } from "corte"
import { ClacHops, ink, mid, paper } from "../cast.ts"

// Three Clacs cross the stage, one bouncing, one on a spring and one easing out, and
// `corte motion` draws the path each one took (features/stills.sh).

const width = 1920
const height = 1080
const fps = 30
const frames = 60
const from = 260
const to = 1760
const Mono = GoogleFonts.JetBrains_Mono({ weight: 500 })

const Position = Schema.Struct({ x: Schema.Finite, y: Schema.Finite })

// Clac, his feet on (x, y).
const clac = (name: "Bounce" | "Spring" | "Ease") =>
  Video.view({
    name,
    props: Position,
    view: (h, { x, y }) =>
      h.image
        .source(ClacHops)
        .geometry({ x: x - 75, y: y - 170, width: 150, height: 170 })
        .style({ fit: "contain" }),
  })

const Bounce = clac("Bounce")
const Spring = clac("Spring")
const Ease = clac("Ease")

const Lane = (h: Video.H, y: number, label: string) =>
  h.group(
    h.rect
      .geometry({ x: from, y, width: to - from, height: 4 })
      .style({ fill: ink }),
    h.label
      .geometry({ x: from - 110, y: y - 14 })
      .style({ font: Mono, fontSize: 30, fill: mid, anchor: "end" })
      .children(label),
  )

// #region show
const Easings = Video.view({
  name: "Easings",
  reads: { time: Video.Time },
  view: (h) => {
    const { frame } = h.reads.time
    const t = Math.min(frame / frames, 1)
    // Clac dropped on the boards: each bounce lower, and the last ones quicker.
    const bounce = Math.abs(Math.cos(t * Math.PI * 3.5)) * (1 - t) ** 1.6
    const spring = Animation.spring({ frame, fps, damping: 7 })
    return h.group(
      h.rect.geometry({ x: 0, y: 0, width, height }).style({ fill: paper }),
      Lane(h, 420, "bounce"),
      Lane(h, 720, "spring"),
      Lane(h, 960, "easeOut"),
      Bounce(h, {
        props: { x: from + (to - from) * t, y: 420 - 220 * bounce },
      }),
      Spring(h, {
        props: { x: from + (to - from) * t, y: 720 - 120 * spring },
      }),
      Ease(h, {
        props: {
          x:
            from +
            (to - from) * Animation.progress(frame, 0, frames, "easeOut"),
          y: 960,
        },
      }),
    )
  },
})
// #endregion

export default Composition.entry(
  Film.composition({
    video: { width, height, fps },
    assets: { fonts: [Mono], images: [ClacHops] },
    timeline: () =>
      Film.shot(Easings, Effect.void, { length: "2.1 seconds" }),
  }),
)
