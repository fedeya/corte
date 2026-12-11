import { Effect, Schema } from "effect"
import { Animation, Easing, Film, GoogleFonts, Video } from "corte-video"
import { ClacHops, ink, mid, paper } from "../cast.ts"

// Three Clacs cross the stage, one bouncing, one on a spring and one easing out, and
// `corte motion` draws the path each one took (features/stills.sh).

const Mono = GoogleFonts.JetBrains_Mono({ weight: 500 })

// How far across his lane Clac is, from 0 to 1, and how high over it his feet are.
const Place = Schema.Struct({ across: Schema.Finite, lift: Schema.Finite })

// Clac, his feet on his lane: pinned to the point he's at, as he moves.
const clac = (name: "Bounce" | "Spring" | "Ease") =>
  Video.view({
    name,
    props: Place,
    view: (h) => {
      const { across, lift } = h.props
      return h.image
        .source(ClacHops)
        .geometry({
          at: { x: `${100 * across}%`, y: "100%" },
          anchor: { x: "center", y: "end" },
          height: 170,
        })
        .style({ translate: { x: 0, y: -lift } })
    },
  })

const Bounce = clac("Bounce")
const Spring = clac("Spring")
const Ease = clac("Ease")

// A lane: its name, then the boards one Clac crosses.
const Lane = (h: Video.H, name: string, crossing: Video.Content) =>
  h.group
    .row({ align: "end", gap: 120 })
    .geometry({ width: "fill" })
    .children(
      h.label
        .geometry({ width: 160 })
        .style({ font: Mono, fontSize: 30, fill: mid, textAlign: "end" })
        .children(name),
      h.group
        .overlap({ align: { y: "end" } })
        .geometry({ grow: 1, height: 260 })
        .children(
          h.rect
            .geometry({ width: "fill", height: 4 })
            .style({ fill: ink }),
          crossing,
        ),
    )

// #region show
const Easings = Video.view({
  name: "Easings",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    // Across the stage in two seconds.
    const crossing = { length: "2 seconds" } as const
    const t = Animation.progress(now, crossing)
    // Clac dropped on the boards: each bounce lower, and the last ones quicker.
    const bounce = Math.abs(Math.cos(t * Math.PI * 3.5)) * (1 - t) ** 1.6
    // Up on a spring: past his height by 40%, and back, each swing smaller.
    const spring = Animation.progress(
      now,
      { length: "1.2 seconds" },
      { easing: Easing.spring({ overshoot: 0.4 }) },
    )
    const easeOut = Animation.progress(now, crossing, {
      easing: Easing.easeOut,
    })
    const bounced = Bounce(h, { props: { across: t, lift: 220 * bounce } })
    const sprung = Spring(h, { props: { across: t, lift: 120 * spring } })
    const eased = Ease(h, { props: { across: easeOut, lift: 0 } })
    return h.group
      .column({ justify: "end", gap: 20, padding: { x: 160, bottom: 100 } })
      .style({ fill: paper })
      .children(
        Lane(h, "bounce", bounced),
        Lane(h, "spring", sprung),
        Lane(h, "easeOut", eased),
      )
  },
})
// #endregion

export default Film.entry(
  Film.make({
    video: { width: 1920, height: 1080, fps: 30 },
    assets: { fonts: [Mono], images: [ClacHops] },
    timeline: () =>
      Film.shot(Easings, Effect.void, { length: "2.1 seconds" }),
  }),
)
