import { Effect } from "effect"
import { Composition, Film, GoogleFonts, Video } from "corte-video"
import { MegaDirects, ink, light, paper } from "../cast.ts"

// Mega's name in lights, on a marquee the width it is: the For agents page's loop, a check that
// finds the name doesn't fit and the line that makes it. features/agents/agents.sh runs both.

const Display = GoogleFonts.Limelight()

// #region show
const Marquee = Video.view({
  name: "Marquee",
  view: (h) =>
    h.group
      .row({ align: "center", justify: "center", gap: 60 })
      .style({ fill: light })
      .children(
        h.image.source(MegaDirects).geometry({ height: 520 }),
        h.group
          .overlap({ align: "center", padding: 40 })
          .geometry({ width: 620, height: 300 })
          .style({ fill: ink, radius: 24 })
          .children(
            h.label
              .style({ font: Display, fontSize: 110, fill: paper })
              .style({ textAlign: "center", minFontSize: 40 })
              .children("Mega, the Megaphone"),
          ),
      ),
})
// #endregion

export default Composition.entry(
  Film.composition({
    video: { width: 1280, height: 720, fps: 30 },
    assets: { fonts: [Display], images: [MegaDirects] },
    timeline: () => Film.shot(Marquee, Effect.void, { length: "1 second" }),
  }),
)
