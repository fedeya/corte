import { Animation, type Video } from "corte"
import { cream, ink } from "./look.ts"
import { CrimsonBold, CrimsonItalic, Mono } from "./fonts.ts"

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
    x = 120,
    y = 860,
  }: {
    readonly title: string
    readonly subtitle: string
    readonly from: number
    readonly to: number
    readonly x?: number
    readonly y?: number
  },
) => {
  const enter = Animation.progress(frame, from, 24, "easeOut")
  const leave = 1 - Animation.progress(frame, to - 18, 18, "easeIn")
  const show = Math.min(enter, leave)
  if (show <= 0) return h.group()
  const rule = 420 * Animation.progress(frame, from, 30, "easeInOut")
  return h.group.style({ opacity: show, shadow: { x: 0, y: 2, blur: 10, color: ink, opacity: 0.55 } }).children(
    h.rect.geometry({ at: { x: x, y: y - 64 }, width: rule, height: 2 }).style({ fill: cream }),
    h.group.geometry({ at: { x: 24 * (1 - enter), y: 0 } }).children(
      h.label
        .geometry({ at: { x: x, y: y - 10 }, anchor: { y: "baseline" } })
        .style({ fontSize: 52, fill: cream, font: CrimsonBold, letterSpacing: 9 })
        .children(title),
      h.label
        .geometry({ at: { x: x, y: y + 42 }, anchor: { y: "baseline" } })
        .style({ fontSize: 34, fill: "#E9DCC8", font: CrimsonItalic })
        .children(subtitle),
    ),
  )
}

/** A clock in the corner, as wildlife cameras stamp their footage. */
export const Stamp = (
  h: Video.H,
  frame: number,
  start: { readonly hour: number; readonly minute: number; readonly second: number },
  opacity = 0.75,
) => {
  const seconds = start.hour * 3600 + start.minute * 60 + start.second + Math.floor(frame / 30)
  const pad = (value: number) => String(value).padStart(2, "0")
  const text = `${pad(Math.floor(seconds / 3600) % 24)}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`
  return h.group.style({ opacity: opacity }).children(
    h.ellipse
      .geometry({ at: { x: 1722, y: 82 }, anchor: "center", width: 18, height: 18 })
      .style({ fill: frame % 30 < 18 ? "#E5322D" : "#5A1A18" }),
    h.label
      .geometry({ at: { x: 1744, y: 92 }, anchor: { y: "baseline" } })
      .style({ fontSize: 30, fill: cream, font: Mono })
      .children(`REC ${text}`),
  )
}
