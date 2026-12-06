import { Effect } from "effect"
import { Composition, Film, GoogleFonts, Scene, Video } from "corte"
import { ClacPlays, light } from "../cast.ts"

const Mono = GoogleFonts.JetBrains_Mono({ weight: 500 })
const greens = ["#0F380F", "#306230", "#8BAC0F", "#9BBC0F"]

// #region show
const Retro = Video.view({
  name: "Retro",
  reads: { time: Video.Time },
  view: (h) =>
    h.group(
      // Drawn at a quarter of the size, then dithered to four greens.
      h.layer
        .resolution(1 / 4)
        .pixelated()
        .filters(Scene.Filter.Dither({ palette: greens }))
        .children(
          h.rect
            .geometry({ x: 0, y: 0, width: 1280, height: 720 })
            .style({ fill: light }),
          h.image
            .source(ClacPlays)
            .geometry({ x: 440, y: 30, width: 400, height: 600 })
            .style({ fit: "contain" }),
        ),
      // Outside the layer, the caption stays sharp.
      h.label
        .geometry({ x: 640, y: 680 })
        .style({ font: Mono, fontSize: 36, fill: "#0F380F" })
        .style({ anchor: "middle" })
        .children("PLAYER 1: CLAC"),
    ),
})
// #endregion

export default Composition.entry(
  Film.composition({
    video: { width: 1280, height: 720, fps: 30 },
    assets: { fonts: [Mono], images: [ClacPlays] },
    timeline: () => Film.shot(Retro, Effect.void, { length: "2 seconds" }),
  }),
)
