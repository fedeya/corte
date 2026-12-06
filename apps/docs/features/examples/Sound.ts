import { Effect } from "effect"
import { Composition, Film, Speech, Video } from "corte"
import { ClacFlinches, MegaShouts, light } from "../cast.ts"

// #region show
class Mega extends Speech.Voice<Mega>()("film/Mega", { speaker: "MEGA" }) {}
class Clac extends Speech.Voice<Clac>()("film/Clac", { speaker: "CLAC" }) {}

const Stage = Video.view({
  name: "Stage",
  view: (h) =>
    h.group(
      h.rect
        .geometry({ x: 0, y: 0, width: 1280, height: 720 })
        .style({ fill: light }),
      h.image
        .source(MegaShouts)
        .geometry({ x: 160, y: 140, width: 420, height: 520 })
        .style({ fit: "contain" }),
      h.image
        .source(ClacFlinches)
        .geometry({ x: 720, y: 160, width: 380, height: 500 })
        .style({ fit: "contain" }),
    ),
})

export default Film.composition({
  video: { width: 1280, height: 720, fps: 30 },
  assets: { images: [MegaShouts, ClacFlinches] },
  timeline: () =>
    Film.shot(
      Stage,
      Effect.gen(function* () {
        // Each line waits until it's said: the shot lasts as its lines do.
        yield* Mega.say("¡Corten! ¿Qué es este quilombo?", {
          caption: "Cut! What is this mess?",
        })
        yield* Effect.sleep("0.3 seconds")
        yield* Clac.say("That's a wrap.")
      }),
    ),
})
  // #endregion
  .pipe(
    Composition.provide([
      Mega.toLayer(
        Speech.model("supertonic-3", { voice: "F2", language: "es" }),
      ),
      Clac.toLayer(Speech.model("kokoro", { voice: "bm_george" })),
    ]),
    Composition.entry,
  )
