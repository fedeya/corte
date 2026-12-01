import { Animation, Space } from "corte"
import type { Video } from "corte"
import { circle, clamp01, cursorOn } from "./look.ts"
import { coral, cream, lime } from "./model.ts"
import { height, width } from "./timeline.ts"

// The terminal the film starts and ends in: a header with an icon of Cubo, what was typed, what's
// running, and the line being typed now.

export const background = "#0E0C14"
const rule = "#2A2635"
const dim = "#8E86A3"
const mono = 52
const lineHeight = 84

export interface Line {
  readonly kind: "typed" | "status" | "note"
  readonly text: string
  /** A status line's color; a spinner turns beside it while it runs. */
  readonly color?: string
  readonly running?: boolean
}

export interface Screen {
  /** What fills the icon's square, 280 pixels a side, at the top left. */
  readonly icon: (
    h: Video.H,
    box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  ) => Video.Content
  readonly lines: ReadonlyArray<Line>
  /** The line being typed, and whether its cursor shows. */
  readonly input: string
  readonly cursor: boolean
  readonly frame: number
}

/** A small square turning on its corner: something is running. */
const Spinner = (h: Video.H, x: number, y: number, frame: number, color: string) => {
  const angle = (frame * 9) % 360
  const pulse = 0.75 + 0.25 * Math.sin(frame * 0.3)
  return h.group
    .translateBy({ x, y })
    .transform({ rotation: angle, scale: pulse })
    .children(h.rect.geometry({ x: -11, y: -11, width: 22, height: 22, radius: 4 }).style({ fill: color }))
}

/** A heart, `size` across, its middle at x, y. */
export const Heart = (h: Video.H, x: number, y: number, size: number, color: string, opacity = 1) => {
  const s = size / 2
  return h.path
    .geometry({
      d: `M ${x} ${y + s * 0.9} C ${x - s * 1.6} ${y - s * 0.1} ${x - s * 0.9} ${y - s * 1.3} ${x} ${y - s * 0.45} C ${x + s * 0.9} ${y - s * 1.3} ${x + s * 1.6} ${y - s * 0.1} ${x} ${y + s * 0.9} Z`,
    })
    .style({ fill: color, opacity })
}

export const Terminal = (h: Video.H, screen: Screen) => {
  const left = 150
  const top = 400
  // Only the last five lines fit: older ones scroll away.
  const lines = screen.lines.slice(-5)
  const history = lines.map((line, index) => {
    const y = top + 120 + index * lineHeight
    if (line.kind === "typed") {
      return h.label
        .geometry({ x: left, y })
        .style({ fontSize: mono, family: "Mono", fill: dim })
        .children(`› ${line.text}`)
    }
    const color = line.color ?? coral
    return h.group.children(
      line.running === true
        ? Spinner(h, left + 18, y - 18, screen.frame, color)
        : h.rect.geometry({ x: left + 5, y: y - 31, width: 26, height: 26, radius: 5 }).style({ fill: color }),
      h.label
        .geometry({ x: left + 64, y })
        .style({ fontSize: mono, family: "Mono", fill: line.kind === "note" ? dim : color })
        .children(line.text),
    )
  })
  const inputY = top + 120 + lines.length * lineHeight + 90
  const typedWidth = screen.input.length * mono * 0.6
  return h.group.children(
    h.rect.geometry({ x: 0, y: 0, width, height }).style({ fill: background }),
    screen.icon(h, { x: left - 20, y: 80, width: 280, height: 280 }),
    h.label
      .geometry({ x: left + 300, y: 205 })
      .style({ fontSize: 68, family: "Bold", fill: cream })
      .children("corte"),
    h.label
      .geometry({ x: left + 300, y: 275 })
      .style({ fontSize: 46, family: "Mono", fill: dim })
      .children("~/cubo"),
    h.rect.geometry({ x: left, y: top, width: width - left * 2, height: 2 }).style({ fill: rule }),
    ...history,
    h.rect.geometry({ x: left, y: inputY - 78, width: width - left * 2, height: 2 }).style({ fill: rule }),
    h.label
      .geometry({ x: left, y: inputY })
      .style({ fontSize: mono, family: "Mono", fill: cream })
      .children(h.span.style({ fill: lime }).children("› "), screen.input),
    ...(screen.cursor
      ? [
          h.rect
            .geometry({ x: left + mono * 1.2 + typedWidth, y: inputY - 44, width: mono * 0.6, height: 58 })
            .style({ fill: cream }),
        ]
      : []),
    h.rect.geometry({ x: left, y: inputY + 40, width: width - left * 2, height: 2 }).style({ fill: rule }),
  )
}

// The default cube as it first was: twelve edges, turning, drawn as lines from 3D points.

const corners: ReadonlyArray<readonly [number, number, number]> = [
  [-1, -1, -1],
  [1, -1, -1],
  [1, 1, -1],
  [-1, 1, -1],
  [-1, -1, 1],
  [1, -1, 1],
  [1, 1, 1],
  [-1, 1, 1],
]
const edges: ReadonlyArray<readonly [number, number]> = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 0],
  [4, 5],
  [5, 6],
  [6, 7],
  [7, 4],
  [0, 4],
  [1, 5],
  [2, 6],
  [3, 7],
]

/** A wireframe cube turning, in a box: `Space.project` places its corners. */
export const Wireframe = (
  h: Video.H,
  box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  frame: number,
  options: { readonly color?: string; readonly stroke?: number; readonly size?: number; readonly glow?: boolean } = {},
) => {
  const angle = frame * 0.035
  const distance = 7
  const camera: Space.Camera = {
    position: [Math.sin(angle) * distance, 3.2, Math.cos(angle) * distance],
    projection: { kind: "perspective", fov: 32 },
  }
  const size = options.size ?? 1
  const at = corners.map(([x, y, z]) => Space.project(camera, box, [x * size, y * size, z * size]))
  const d = edges
    .flatMap(([a, b]) => {
      const [p, q] = [at[a], at[b]]
      return p === undefined || q === undefined
        ? []
        : [`M ${p.x.toFixed(1)} ${p.y.toFixed(1)} L ${q.x.toFixed(1)} ${q.y.toFixed(1)}`]
    })
    .join(" ")
  const color = options.color ?? cream
  const lines = h.path
    .geometry({ d })
    .style({ stroke: { color, width: options.stroke ?? 4, cap: "round", join: "round" } })
  const dots = at.flatMap((point) =>
    point === undefined
      ? []
      : [h.path.geometry({ d: circle(point.x, point.y, (options.stroke ?? 4) * 1.3) }).style({ fill: color })],
  )
  return options.glow === true
    ? h.group.shadow({ x: 0, y: 0, blur: 18, color, opacity: 0.8 }).children(lines, ...dots)
    : h.group.children(lines, ...dots)
}

/** How far into typing `text` at `rate` characters a frame we are, from `start`. */
export const typing = (text: string, frame: number, start: number, rate = 0.6) =>
  Animation.typewriter(text, frame, { start, perFrame: rate })

/** The frame typing `text` from `start` ends at. */
export const typedBy = (text: string, start: number, rate = 0.6) =>
  start + Math.ceil(Animation.graphemes(text).length / rate)

export const blink = (frame: number, typingUntil: number) => frame < typingUntil || cursorOn(frame)

export const fadeIn = (frame: number, over = 10) => clamp01(frame / over)
