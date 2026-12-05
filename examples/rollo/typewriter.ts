import type { Video } from "corte"
import { Key } from "./keys.ts"
import { color, width } from "./look.ts"
import { floor, ramp, shakeOf, typeFont } from "./stage.ts"

// The new director: a typewriter with no face and no eyes, and what it types. Every line of its
// one TypeScript file comes out on a sheet above it, a key at a time, a cursor waiting at the end.

export interface Line {
  readonly text: string
  /** When it starts being typed, in seconds of the shot. */
  readonly at: number
}

/** Keys a second. */
export const pace = 16

/** The seconds each key of `lines` is struck at: for the clicks. */
export const strokes = (lines: ReadonlyArray<Line>) =>
  lines.flatMap((line) => Array.from({ length: line.text.length }, (_, index) => line.at + index / pace))

/** Whether a key is being struck at `t`. */
export const typing = (lines: ReadonlyArray<Line>, t: number) =>
  lines.some((line) => t >= line.at && t < line.at + line.text.length / pace)

/** The typewriter at (`x`, the floor), `tall` high, hammering while it types. */
export const Typewriter = (
  h: Video.H,
  x: number,
  t: number,
  frame: number,
  lines: ReadonlyArray<Line>,
  tall = 420,
  ground = floor,
) =>
  h.group
    .translateBy({
      x: typing(lines, t) ? shakeOf(frame, 2) : 0,
      y: typing(lines, t) ? -Math.abs(shakeOf(frame, 3)) : 0,
    })
    .children(Key(h, "typewriter", x, ground, tall))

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
  return h.group(
    h.rect
      .geometry({ x: x - sheet / 2, y: top, width: sheet, height: bottom - top })
      .style({ fill: color.paper, stroke: { color: color.ink, width: 4 } }),
    ...shown.map((line, index) => {
      const count = Math.min(line.text.length, Math.floor((t - line.at) * pace))
      const typed = line.text.slice(0, count)
      const cursor = line === last && blink ? "_" : ""
      return h.label
        .geometry({ x: x - sheet / 2 + 30, y: top + 30 + (index + 0.8) * rowHeight })
        .style({ font: typeFont, fontSize: size, fill: color.ink })
        .children(typed + cursor)
    }),
  )
}

/** The theatre's curtains, dropping in from above by `drop` (0 up and out, 1 hanging), and their valance. */
export const Curtains = (h: Video.H, drop: number, bob: number) => {
  const y = -1100 * (1 - drop) + bob
  // The valance's scallops, right to left along its hem.
  const scallops = Array.from({ length: 12 }, (_, index) => {
    const x0 = ((12 - index) * width) / 12
    const x1 = ((11 - index) * width) / 12
    return `Q ${(x0 + x1) / 2} 160 ${x1} 96`
  }).join(" ")
  return h.group
    .translateBy({ x: 0, y })
    .children(
      Key(h, "curtain", 150, floor + 40, 1040),
      Key(h, "curtain", width - 150, floor + 40, 1040, true),
      h.path
        .geometry({ d: `M 0 -10 L ${width} -10 L ${width} 96 ${scallops} Z` })
        .style({ fill: color.dark, stroke: { color: color.ink, width: 5 } }),
    )
}

/** The boards, unrolled from the left by `reveal`. */
export const Boards = (h: Video.H, reveal: number) =>
  h.group(
    h.rect.geometry({ x: 0, y: floor, width: width * reveal, height: 200 }).style({ fill: color.mid }),
    h.path
      .geometry({ d: `M 0 ${floor} L ${width * reveal} ${floor}` })
      .style({ stroke: { color: color.ink, width: 4 } }),
    ...[960, 1010].map((y) =>
      h.path
        .geometry({ d: `M 0 ${y} L ${width * reveal} ${y}` })
        .style({ stroke: { color: color.dark, width: 2, opacity: 0.5 } }),
    ),
  )

/** The spotlight on (`x`, the floor), `on` from 0 to 1: the rest of the stage goes dim. */
export const Spotlight = (h: Video.H, x: number, on: number, spread = 230) =>
  h.group(
    h.rect.geometry({ x: 0, y: 0, width, height: 1100 }).style({ fill: color.ink, opacity: 0.3 * on }),
    h.path
      .geometry({ d: `M ${x - 60} -20 L ${x + 60} -20 L ${x + spread} ${floor + 30} L ${x - spread} ${floor + 30} Z` })
      .style({ fill: color.paper, opacity: 0.32 * on }),
    h.ellipse.geometry({ cx: x, cy: floor + 22, rx: spread, ry: 34 }).style({ fill: color.paper, opacity: 0.35 * on }),
  )
