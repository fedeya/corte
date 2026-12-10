import type { Video } from "corte-video"
import { Key } from "./keys.ts"
import { color, type Format, per, Picture } from "./look.ts"
import { ramp, seams, shakeOf, typeFont } from "./stage.ts"

// The new director: a typewriter with no face and no eyes, and what it types. Every line of its
// one TypeScript file comes out on a sheet above it, a key at a time, a cursor waiting at the end.

export interface Line {
  readonly text: string
  /** When it starts being typed, in seconds of the shot. */
  readonly at: number
}

/** Keys a second. */
const pace = 16

/** The seconds each key of `lines` is struck at: for the clicks. */
export const strokes = (lines: ReadonlyArray<Line>) =>
  lines.flatMap((line) => Array.from({ length: line.text.length }, (_, index) => line.at + index / pace))

/** Whether a key is being struck at `t`. */
const typing = (lines: ReadonlyArray<Line>, t: number) =>
  lines.some((line) => t >= line.at && t < line.at + line.text.length / pace)

/** The typewriter at (`x`, `ground`), `tall` high, hammering while it types. */
export const Typewriter = (
  h: Video.H,
  x: number,
  ground: number,
  t: number,
  frame: number,
  lines: ReadonlyArray<Line>,
  tall = 420,
) =>
  Key(h, "typewriter", x, ground, tall).style({
    translate: { x: typing(lines, t) ? shakeOf(frame, 2) : 0, y: typing(lines, t) ? -Math.abs(shakeOf(frame, 3)) : 0 },
  })

/**
 * The sheet rising out of the carriage at (`x`, `top`), as wide as `sheet`, with what has been typed
 * by `t` and the cursor blinking after it.
 */
export const Sheet = (
  h: Video.H,
  x: number,
  bottom: number,
  t: number,
  lines: ReadonlyArray<Line>,
  sheet = 520,
  size = 40,
) => {
  const shown = lines.filter((line) => t >= line.at)
  const rows = Math.max(1, shown.length)
  const rise = ramp(t, (lines[0]?.at ?? 0) - 0.4, lines[0]?.at ?? 0)
  const rowHeight = size * 1.35
  const height = (rows + 1) * rowHeight + 30
  const top = bottom - height * rise
  const last = shown.at(-1)
  const blink = Math.floor(t * 4) % 2 === 0
  // The sheet stands on the carriage, as tall as it has risen; its lines run down from its top.
  return h.group
    .geometry({ at: { x, y: bottom }, anchor: { x: "center", y: "end" }, width: sheet, height: bottom - top })
    .style({ fill: color.paper, stroke: { color: color.ink, width: 4 } })
    .children(
      // What hasn't risen out of the carriage yet doesn't show.
      h.group
        .geometry({ width: "fill", height: "fill" })
        .column({ gap: rowHeight - size * 1.2, padding: { x: 30, top: 30 } })
        .style({ clip: "box" })
        .children(
          ...shown.map((line) => {
            const count = Math.min(line.text.length, Math.floor((t - line.at) * pace))
            const typed = line.text.slice(0, count)
            const cursor = line === last && blink ? "_" : ""
            return h.label
              .key(line.text)
              .style({ font: typeFont, fontSize: size, fill: color.ink })
              .children(typed + cursor)
          }),
        ),
    )
}

/**
 * The theatre's curtains, dropping in from above by `drop` (0 up and out, 1 hanging), and their
 * valance. On a tall stage the drapes hang longer, stretched down their folds, and further off.
 */
export const Curtains = (h: Video.H, f: Format, drop: number, bob: number) => {
  const { width, floor } = f
  const y = -(f.height + 50) * (1 - drop) + bob
  const count = per(f, { wide: 12, tall: 8 })
  // The valance's scallops, right to left along its hem.
  const scallops = Array.from({ length: count }, (_, index) => {
    const x0 = ((count - index) * width) / count
    const x1 = ((count - 1 - index) * width) / count
    return `Q ${(x0 + x1) / 2} 160 ${x1} 96`
  }).join(" ")
  const hang = (floor + 140) / 1040
  const off = per(f, { wide: 150, tall: 60 })
  const narrow = per(f, { wide: 1, tall: 0.72 })
  const drape = (x: number, flip: boolean) =>
    h.group
      .geometry({ at: { x, y: floor + 40 } })
      .style({ transform: { origin: { x: 0, y: 0 }, scaleX: narrow, scaleY: hang } })
      .children(Key(h, "curtain", 0, 0, 1040, flip))
  return h.group
    .geometry({ at: { x: 0, y } })
    .children(
      drape(off, false),
      drape(width - off, true),
      h.path
        .source(`M 0 -10 L ${width} -10 L ${width} 96 ${scallops} Z`)
        .style({ fill: color.dark, stroke: { color: color.ink, width: 5 } }),
    )
}

/** The boards, unrolled from the left by `reveal`. */
export const Boards = (h: Video.H, f: Format, reveal: number) => {
  const { width, height, floor } = f
  return Picture(h).children(
    h.rect
      .geometry({ at: { x: 0, y: floor }, width: width * reveal, height: height - floor })
      .style({ fill: color.mid }),
    h.path.source(`M 0 ${floor} L ${width * reveal} ${floor}`).style({ stroke: { color: color.ink, width: 4 } }),
    ...seams(f).map((below) =>
      h.path
        .source(`M 0 ${floor + below} L ${width * reveal} ${floor + below}`)
        .style({ stroke: { color: color.dark, width: 2, opacity: 0.5 } }),
    ),
  )
}

/** The spotlight on (`x`, `floor`), `on` from 0 to 1: the rest of the stage goes dim. */
export const Spotlight = (h: Video.H, f: Format, x: number, on: number, spread = 230, floor = f.floor) =>
  // The beam comes from over the frame, and spreads past its sides on a deep stage.
  Picture(h)
    .style({ clip: "box" })
    .children(
      h.rect.geometry({ width: "fill", height: "fill" }).style({ fill: color.ink, opacity: 0.3 * on }),
      h.path
        .source(`M ${x - 60} -20 L ${x + 60} -20 L ${x + spread} ${floor + 30} L ${x - spread} ${floor + 30} Z`)
        .style({ fill: color.paper, opacity: 0.32 * on }),
      h.ellipse
        .geometry({ at: { x: x, y: floor + 22 }, anchor: "center", width: 2 * spread, height: 68 })
        .style({ fill: color.paper, opacity: 0.35 * on }),
    )
