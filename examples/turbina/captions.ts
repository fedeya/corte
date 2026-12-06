import { Animation, Captions, Cut, Video } from "corte"
import { Option, Schema } from "effect"
import { Fractal } from "./fractal.ts"
import { cream, filmTime, ink } from "./look.ts"
import { Turbina } from "./peak.ts"
import { Tele } from "./tele.ts"
import { Bit, Efecto, Manada, Muuu } from "./trip.ts"
import { CrimsonItalic } from "./fonts.ts"

// Subtitles as a documentary sets them: plain, low, and quiet. While Spot is tripping they shake
// and shimmer with her; the fox's line comes with its translation.

/** Whether a shot is one of the trip's: from the texture taking effect to the comedown. */
const trip = Cut.isAnyOf([Efecto, Bit, Manada, Muuu, Tele, Fractal, Turbina])

export const Caption = Video.view({
  name: "Caption",
  props: Schema.Struct({ caption: Captions.Active }),
  reads: { time: Video.Time, cut: Cut.Cut },
  view: (h, { caption }) => {
    const now = h.reads.time
    const time = filmTime(now)
    const enter = Animation.progress(caption.age, 0, 6, "easeOut")
    const leave = Animation.progress(caption.remaining, 0, 6, "easeOut")
    const [line = caption.text, translation] = caption.text.split("\n")
    const wild = Option.exists(Cut.at(h.reads.cut, now.at), trip)
    const wobble = wild ? 3 * Math.sin(time * 10) : 0
    const glow = wild ? `hsl(${time * 270} 100% 55%)` : ink
    return h.group
      .geometry({ at: { x: 0, y: 8 * (1 - enter) } })
      .style({ opacity: Math.min(enter, leave) })
      .children(
        h.group
          .style({
            shadow: { x: wild ? 4 : 0, y: wild ? 4 : 2, blur: wild ? 0 : 12, color: glow, opacity: wild ? 1 : 0.85 },
            transform: { rotation: wobble * 0.3, origin: { x: 960, y: 990 } },
          })
          .children(
            translation === undefined
              ? h.label
                  .geometry({ at: { x: 960, y: 1010 }, anchor: { x: "center", y: "lastBaseline" }, maxWidth: 1500 })
                  .style({ fontSize: 46, fill: cream, textAlign: "center" })
                  .children(line)
              : h.group(
                  h.label
                    .geometry({ at: { x: 960, y: 958 }, anchor: { x: "center", y: "baseline" } })
                    .style({ fontSize: 52, fill: cream, textAlign: "center" })
                    .children(line),
                  h.label
                    .geometry({ at: { x: 960, y: 1012 }, anchor: { x: "center", y: "baseline" } })
                    .style({ fontSize: 38, fill: "#E9DCC8", font: CrimsonItalic, textAlign: "center" })
                    .children(translation),
                ),
          ),
      )
  },
})
