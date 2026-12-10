import { Easing, Animation, type Video } from "corte-video"
import { cream, full, ink } from "./look.ts"
import { CrimsonBold, CrimsonItalic } from "./fonts.ts"

// Type for the documentary: a lower third that names what's on screen, as nature films do.

/** A lower third: a rule, a name in spaced capitals and a line in italics under it, in and out. */
export const LowerThird = (
  h: Video.H,
  frame: number,
  {
    title,
    subtitle,
    from,
    to,
  }: { readonly title: string; readonly subtitle: string; readonly from: number; readonly to: number },
) => {
  const enter = Animation.progress(frame, { from, to: from + 24, easing: Easing.easeOut })
  const leave = 1 - Animation.progress(frame, { from: to - 18, to, easing: Easing.easeIn })
  const show = Math.min(enter, leave)
  if (show <= 0) return h.group()
  const rule = 420 * Animation.progress(frame, { from, to: from + 30, easing: Easing.easeInOut })
  return h.group
    .geometry(full)
    .overlap({ padding: { left: 120, bottom: 166 }, align: { x: "start", y: "end" } })
    .style({ opacity: show, shadow: { x: 0, y: 2, blur: 10, color: ink, opacity: 0.55 } })
    .children(
      h.group.column({ gap: 4 }).children(
        h.rect.geometry({ width: rule, height: 2 }).style({ fill: cream }),
        h.group
          .column({ gap: 0 })
          .style({ translate: { x: 24 * (1 - enter), y: 0 } })
          .children(
            h.label.style({ fontSize: 52, fill: cream, font: CrimsonBold, letterSpacing: 9 }).children(title),
            h.label.style({ fontSize: 34, fill: "#E9DCC8", font: CrimsonItalic }).children(subtitle),
          ),
      ),
    )
}
