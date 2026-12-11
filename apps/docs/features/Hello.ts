import { Effect } from "effect"
import {
  Animation,
  Composition,
  Easing,
  Film,
  GoogleFonts,
  Video,
} from "corte-video"
import { ClacTaDa, ink, light, mid, paper } from "./cast.ts"

// The film the Features page opens on: its code beside it, between the region's marks, and the
// film itself, which features/stills.sh renders. Square, so the code fits beside it.

const Display = GoogleFonts.Limelight()
const Mono = GoogleFonts.JetBrains_Mono({ weight: 500 })

// #region show
const Hello = Video.view({
  name: "Hello",
  reads: { time: Video.Time },
  view: (h) => {
    const now = h.reads.time
    const pop = Animation.progress(
      now,
      { length: "0.6 seconds" },
      { easing: Easing.backOut },
    )
    const rise = Animation.progress(
      now,
      { start: "0.25 seconds", length: "0.35 seconds" },
      { easing: Easing.easeOut },
    )
    return h.group
      .column({ align: "center", justify: "center", gap: 40 })
      .style({ fill: light })
      .children(
        // A spotlight on the boards, and Clac popping up into it: ta-da.
        h.group.overlap({ align: { x: "center", y: "end" } }).children(
          h.ellipse
            .geometry({ width: 520 * pop, height: 100 * pop })
            .style({ fill: paper, translate: { x: 0, y: 40 } }),
          h.image
            .source(ClacTaDa)
            .geometry({ height: 560 })
            .style({
              transform: { scale: pop, origin: { x: "center", y: "end" } },
            }),
        ),
        h.label
          .style({ font: Display, fontSize: 120, fill: ink })
          .style({ opacity: rise, translate: { x: 0, y: 60 * (1 - rise) } })
          .children("Hello, film."),
        h.label
          .style({ font: Mono, fontSize: 28, fill: mid })
          .children(`frame ${Video.frame(now)} · ${now.age.toFixed(2)} s`),
      )
  },
})
// #endregion

export default Composition.entry(
  Film.composition({
    video: { width: 1080, height: 1080, fps: 30 },
    assets: { fonts: [Display, Mono], images: [ClacTaDa] },
    timeline: () => Film.shot(Hello, Effect.void, { length: "3 seconds" }),
  }),
)
