import { Effect } from "effect"
import { Composition, Film, GoogleFonts, Scene, Video } from "corte-video"
import { ClacPlays, light } from "../cast.ts"

const Mono = GoogleFonts.JetBrains_Mono({ weight: 500 })
const greens = ["#0F380F", "#306230", "#8BAC0F", "#9BBC0F"]

// #region show
const Retro = Video.view({
  name: "Retro",
  view: (h) =>
    h.group.column().children(
      // Drawn at a quarter of the size, then dithered to four greens.
      h.layer
        .overlap({ align: "center" })
        .geometry({ width: "fill", grow: 1 })
        .style({ fill: light, resolution: 1 / 4, sampling: "pixelated" })
        .style({ filters: [Scene.Filter.Dither({ palette: greens })] })
        .children(h.image.source(ClacPlays).geometry({ height: 540 })),
      // Outside the layer, the status bar stays sharp.
      h.group
        .overlap({ align: "center", padding: 20 })
        .geometry({ width: "fill" })
        .style({ fill: greens[0] })
        .children(
          h.label
            .style({ font: Mono, fontSize: 36, fill: greens[3] })
            .children("PLAYER 1: CLAC"),
        ),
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
