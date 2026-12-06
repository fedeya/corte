import { Effect } from "effect"
import { Animation, Composition, Film, GoogleFonts, Video } from "corte"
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
    const { frame, fps } = h.reads.time
    const pop = Animation.spring({ frame, fps, damping: 9 })
    const rise = Animation.spring({ frame, fps, delay: 8, damping: 14 })
    return h.group(
      h.rect
        .geometry({ x: 0, y: 0, width: 1080, height: 1080 })
        .style({ fill: light }),
      // A spotlight on the boards, and Clac springing into it: ta-da.
      h.ellipse
        .geometry({ cx: 540, cy: 690, rx: 260 * pop, ry: 50 * pop })
        .style({ fill: paper }),
      h.group
        .translateBy({ x: 540, y: 700 })
        .transform({ scaleX: pop, scaleY: pop })
        .children(
          h.image
            .source(ClacTaDa)
            .geometry({ x: -250, y: -560, width: 500, height: 560 })
            .style({ fit: "contain" }),
        ),
      h.label
        .geometry({ x: 540, y: 860 - 60 * (1 - rise) })
        .style({ font: Display, fontSize: 120, fill: ink })
        .style({ anchor: "middle", opacity: rise })
        .children("Hello, film."),
      h.label
        .geometry({ x: 540, y: 970 })
        .style({ font: Mono, fontSize: 28, fill: mid })
        .style({ anchor: "middle" })
        .children(`frame ${frame} · ${(frame / fps).toFixed(2)} s`),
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
