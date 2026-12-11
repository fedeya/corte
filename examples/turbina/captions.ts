import { Easing, Animation, Captions, Cut, Video } from "corte-video"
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
  view: (h) => {
    const { caption } = h.props
    const now = h.reads.time
    const time = filmTime(now)
    const enter = Animation.progress(caption.age, { from: 0, to: 6 }, { easing: Easing.easeOut })
    const leave = Animation.progress(caption.remaining, { from: 0, to: 6 }, { easing: Easing.easeOut })
    const [line = caption.text, translation] = caption.text.split("\n")
    const wild = Option.exists(Cut.at(h.reads.cut, now.at), trip)
    const wobble = wild ? 3 * Math.sin(time * 10) : 0
    const glow = wild ? `hsl(${time * 270} 100% 55%)` : ink
    // The line stands at the foot of the frame and rises into place; on the trip it wobbles.
    return h.group
      .overlap({ padding: { bottom: 58 }, align: { x: "center", y: "end" } })
      .style({ opacity: Math.min(enter, leave), translate: { x: 0, y: 8 * (1 - enter) } })
      .children(
        h.group
          .style({
            shadow: { x: wild ? 4 : 0, y: wild ? 4 : 2, blur: wild ? 0 : 12, color: glow, opacity: wild ? 1 : 0.85 },
            transform: { rotation: wobble * 0.3 },
          })
          .children(
            translation === undefined
              ? h.label
                  .geometry({ maxWidth: 1500 })
                  .style({ fontSize: 46, fill: cream, textAlign: "center" })
                  .children(line)
              : h.group
                  .column({ align: "center", gap: 0 })
                  .children(
                    h.label.style({ fontSize: 52, fill: cream }).children(line),
                    h.label.style({ fontSize: 38, fill: "#E9DCC8", font: CrimsonItalic }).children(translation),
                  ),
          ),
      )
  },
})
