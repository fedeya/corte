import { Effect } from "effect"
import { Composition, Film, Video } from "corte-video"
import { ClacTaDa } from "../../cast.ts"

// #region show
const TaDa = Video.view({
  name: "TaDa",
  view: (h) =>
    h.group
      .style({ fill: "#14131180" })
      .children(h.image.source(ClacTaDa).geometry({ height: 560 })),
})
// #endregion

export default Composition.entry(
  Film.composition({
    video: { width: 1280, height: 720, fps: 30 },
    assets: { images: [ClacTaDa] },
    timeline: () => Film.shot(TaDa, Effect.void, { length: "2 seconds" }),
  }),
)
