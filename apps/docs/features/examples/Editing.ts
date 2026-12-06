import { Effect } from "effect"
import {
  type Assets,
  Composition,
  Film,
  Foley,
  GoogleFonts,
  Sound,
  Video,
} from "corte"
import { ClacAction, MegaDirects, ink, light, mid } from "../cast.ts"

const Display = GoogleFonts.Limelight()

// A shot of one of the cast on the boards, facing their name across the frame.
const Stage = (
  name: "Clac" | "Mega",
  pose: Assets.ImageFile,
  facing: "left" | "right",
  fill: string,
) => {
  const [drawn, named] = facing === "right" ? [140, 880] : [720, 400]
  return Video.view({
    name,
    view: (h) =>
      h.group(
        h.rect
          .geometry({ x: 0, y: 0, width: 1280, height: 720 })
          .style({ fill }),
        h.image
          .source(pose)
          .geometry({ x: drawn, y: 90, width: 440, height: 560 })
          .style({ fit: "contain" }),
        h.label
          .geometry({ x: named, y: 430 })
          .style({ font: Display, fontSize: 170, fill: ink })
          .style({ anchor: "middle" })
          .children(name),
      ),
  })
}
// #region show
const Clac = Stage("Clac", ClacAction, "right", light)
const Mega = Stage("Mega", MegaDirects, "left", mid)

const timeline = Effect.gen(function* () {
  yield* Film.shot(Clac, Effect.sleep("2 seconds"))
  // The whoosh peaks on the cut, however long Clac's shot runs.
  yield* Sound.play(Foley.whoosh(), { sync: "peak" })
  yield* Film.shot(Mega, Effect.sleep("2 seconds"), {
    enter: { kind: "iris", over: "0.8 seconds" },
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
