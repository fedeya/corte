import { Effect } from "effect"
import {
  type Assets,
  Composition,
  Film,
  Foley,
  GoogleFonts,
  Sound,
  Transition,
  Video,
} from "corte-video"
import { ClacAction, MegaDirects, ink, light, mid } from "../cast.ts"

const Display = GoogleFonts.Limelight()

// A shot of one of the cast on the boards, facing their name across the frame.
const Stage = (
  name: "Clac" | "Mega",
  pose: Assets.ImageFile,
  facing: "left" | "right",
  fill: string,
) =>
  Video.view({
    name,
    view: (h) => {
      const drawn = h.image.source(pose).geometry({ height: 560 })
      const named = h.label
        .style({ font: Display, fontSize: 170, fill: ink })
        .children(name)
      return h.group
        .row({ align: "center", justify: "center", gap: 120 })
        .style({ fill })
        .children(...(facing === "right" ? [drawn, named] : [named, drawn]))
    },
  })
// #region show
const Clac = Stage("Clac", ClacAction, "right", light)
const Mega = Stage("Mega", MegaDirects, "left", mid)

const timeline = Effect.gen(function* () {
  yield* Film.shot(Clac, Effect.sleep("2 seconds"))
  // The whoosh peaks on the cut, however long Clac's shot runs.
  yield* Sound.play(Foley.whoosh(), { sync: "peak" })
  yield* Film.shot(Mega, Effect.sleep("2 seconds"), {
    transition: Transition.iris("0.8 seconds"),
  })
})
// #endregion

export default Composition.entry(
  Film.composition({
    video: { width: 1280, height: 720, fps: 30 },
    assets: { fonts: [Display], images: [ClacAction, MegaDirects] },
    timeline: () => timeline,
  }),
)
