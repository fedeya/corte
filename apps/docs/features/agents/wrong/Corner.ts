import { Effect } from "effect"
import { Composition, Film, Video } from "corte-video"
import { MegaShouts, light } from "../../cast.ts"

// #region show
const Shout = Video.view({
  name: "Shout",
  view: (h) =>
    h.group
      .style({ fill: light })
      .children(
        h.image.source(MegaShouts).geometry({ x: 60, y: 260, height: 430 }),
      ),
})
// #endregion

export default Composition.entry(
  Film.composition({
    video: { width: 1280, height: 720, fps: 30 },
    assets: { images: [MegaShouts] },
    timeline: () => Film.shot(Shout, Effect.void, { length: "2 seconds" }),
  }),
)
