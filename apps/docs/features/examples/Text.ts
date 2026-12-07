import { Effect } from "effect"
import { Composition, Film, GoogleFonts, Video } from "corte-video"
import { MegaShouts, ink, light, paper } from "../cast.ts"

const Display = GoogleFonts.Limelight()

// #region show
const Shout = Video.view({
  name: "Shout",
  reads: { time: Video.Time },
  view: (h) => {
    const { frame } = h.reads.time
    return h.group
      .overlap({ padding: { left: 60, bottom: 30 } })
      .style({ fill: light })
      .children(
        h.image
          .source(MegaShouts)
          .geometry({ align: { x: "start", y: "end" }, height: 430 }),
        // Out of the megaphone and over the stage; as `offset` moves, it
        // slides along.
        h.label
          .geometry({
            at: { x: 740, y: 520 },
            path: {
              d: "M -420 0 Q 0 -420 420 0",
              offset: 0.35 + frame / 300,
            },
          })
          .style({ font: Display, fontSize: 140, fill: paper })
          .style({ textAlign: "center", stroke: { color: ink, width: 8 } })
          .children("¡Corten!"),
      )
  },
})
// #endregion

export default Composition.entry(
  Film.composition({
    video: { width: 1280, height: 720, fps: 30 },
    assets: { fonts: [Display], images: [MegaShouts] },
    timeline: () => Film.shot(Shout, Effect.void, { length: "2 seconds" }),
  }),
)
