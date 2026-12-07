import { Composition, Film, Speech, Video } from "corte-video"
import { MegaShouts, light } from "../../cast.ts"

// #region show
class Mega extends Speech.Voice<Mega>()("film/Mega", { speaker: "MEGA" }) {}

const Stage = Video.view({
  name: "Stage",
  view: (h) =>
    h.group
      .style({ fill: light })
      .children(h.image.source(MegaShouts).geometry({ height: 520 })),
})

export default Composition.entry(
  Film.composition({
    video: { width: 1280, height: 720, fps: 30 },
    assets: { images: [MegaShouts] },
    timeline: () =>
      Film.shot(Stage, Mega.say("¡Corten! ¿Qué es este quilombo?")),
  }),
)
// #endregion
