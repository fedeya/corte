import type * as Composition from "@corte/core/Composition"
import * as Png from "@corte/core/internal/png"
import * as Scene from "@corte/core/Scene"
import type * as Rhythm from "./rhythm.ts"

// The rhythm's picture, drawn by corte as any frame is: the film at a glance, its motion over time
// with the cuts, its loudness with the beats, and its intensity with the hits, all on one time axis
// with the shots named where they start.

/** An image a picture draws, as the rasterizer is given it. */
export type Image =
  Composition.Prepared<never>["assets"]["images"] extends ReadonlyMap<Scene.AssetId, infer Loaded> ? Loaded : never

/** What the picture is drawn from. */
export interface Drawing {
  readonly plan: Rhythm.Plan
  readonly report: Rhythm.Report
  /** Each frame's change, a byte a row, as `Played.picture` reads it, and how many rows a frame has. */
  readonly motiongram: Uint8Array
  readonly rows: number
  /** The film's frames side by side, as `Played.thumbnails` writes them. */
  readonly thumbnails: { readonly png: Uint8Array; readonly width: number; readonly height: number } | undefined
  /** Whether there's a font to name the rows, the shots and the seconds in. */
  readonly labeled: boolean
}

const plotWidth = 1600
const left = 96

/** How tall the film's frames are drawn across the picture's top. */
export const thumbnailHeight = 90

/** How many of a film's frames, at `width` by `height`, fill the picture's width without stretching. */
export const thumbnailCount = (width: number, height: number) =>
  Math.max(1, Math.round(plotWidth / ((thumbnailHeight * width) / height)))
const right = 24
const gap = 6
const ink = "#F4EFFF"
const faint = "#8A8698"
const colors = {
  background: "#161420",
  panel: "#1E1B2A",
  cut: "#4FD1E0",
  beat: "#E0A040",
  momentary: "#8A8698",
  shortTerm: "#6FA8FF",
  intensity: "#FF6B6B",
  hit: "#F4EFFF",
} as const

// Magma-like, from black through purple and orange to pale yellow.
const ramp: ReadonlyArray<readonly [number, number, number]> = [
  [0, 0, 4],
  [59, 15, 112],
  [140, 41, 129],
  [222, 73, 104],
  [254, 159, 109],
  [252, 253, 191],
]
const colorAt = (value: number): readonly [number, number, number] => {
  const at = Math.min(1, Math.max(0, value)) * (ramp.length - 1)
  const below = Math.floor(at)
  const [from, to] = [ramp[below] ?? [0, 0, 0], ramp[Math.min(ramp.length - 1, below + 1)] ?? [0, 0, 0]]
  const t = at - below
  return [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, from[2] + (to[2] - from[2]) * t]
}

/** The motiongram as a PNG: time across, the picture's rows down, how much each changed as color. */
const motionPng = (motiongram: Uint8Array, rows: number) => {
  const frames = Math.max(1, Math.floor(motiongram.length / rows))
  const levels = Float64Array.from(motiongram, (value) => Math.log1p(value))
  const sorted = Float64Array.from(levels).sort()
  const top = sorted[Math.floor(0.995 * (sorted.length - 1))] || 1
  const rgba = new Uint8Array(frames * rows * 4)
  for (let frame = 0; frame < frames; frame++) {
    for (let row = 0; row < rows; row++) {
      const [r, g, b] = colorAt((levels[frame * rows + row] ?? 0) / top)
      const at = (row * frames + frame) * 4
      rgba[at] = Math.round(r)
      rgba[at + 1] = Math.round(g)
      rgba[at + 2] = Math.round(b)
      rgba[at + 3] = 255
    }
  }
  return { png: Png.encode({ width: frames, height: rows, rgba }), width: frames, height: rows }
}

const vertical = (x: number, top: number, height: number, color: string, width = 1, opacity = 1) =>
  Scene.Rect({ at: { x: x - width / 2, y: top }, width, height, fill: color, opacity })

/** The rhythm's picture, and the images it draws. */
export const draw = ({ plan, report, motiongram, rows, thumbnails, labeled }: Drawing) => {
  const { fps, frames } = plan
  const seconds = frames / fps
  const xOf = (frame: number) => left + (frame / Math.max(1, frames)) * plotWidth
  const xOfSeconds = (time: number) => left + (time / Math.max(1e-9, seconds)) * plotWidth
  const images: Array<Image> = []
  const nodes: Array<Scene.Node> = []
  const label = (text: string, x: number, y: number, size = 15, fill: string = ink) =>
    labeled ? [Scene.Text({ at: { x, y }, anchor: { y: "baseline" }, fontSize: size, fill, text })] : []
  let top = 16

  const lane = (name: string, height: number, children: ReadonlyArray<Scene.Node>) => {
    nodes.push(
      Scene.Rect({ at: { x: left, y: top }, width: plotWidth, height, fill: colors.panel }),
      ...children.map((child) => child),
      ...label(name, 12, top + height / 2 + 5, 15, faint),
    )
    const at = top
    top += height + gap
    return at
  }

  // The film at a glance.
  if (thumbnails !== undefined) {
    const id = Scene.AssetId.make("rhythm-thumbnails")
    images.push({ id, type: "image/png", width: thumbnails.width, height: thumbnails.height, bytes: thumbnails.png })
    lane("frames", thumbnailHeight, [
      Scene.Image({ asset: id, at: { x: left, y: top }, width: plotWidth, height: thumbnailHeight, fit: "fill" }),
    ])
  }

  // Motion over time, the cuts over it.
  {
    const id = Scene.AssetId.make("rhythm-motion")
    const gram = motionPng(motiongram, rows)
    images.push({ id, type: "image/png", width: gram.width, height: gram.height, bytes: gram.png })
    const height = 90
    const y = top
    lane("motion", height, [
      Scene.Image({ asset: id, at: { x: left, y }, width: plotWidth, height, fit: "fill" }),
      ...report.cuts.map((cut) => vertical(xOf(cut), y, height, colors.cut)),
    ])
  }

  // Loudness, momentary and short-term, with the beats.
  const sound = report.sound
  if (sound !== undefined) {
    const height = 120
    const y = top
    const yOf = (lufs: number) => y + ((0 - Math.max(-60, Math.min(0, lufs))) / 60) * height
    const curve = (values: ReadonlyArray<number>) =>
      values
        .map(
          (value, index) =>
            `${index === 0 ? "M" : "L"}${xOfSeconds((index + 1) / 10).toFixed(1)} ${yOf(value).toFixed(1)}`,
        )
        .join(" ")
    lane("LUFS", height, [
      ...plan.beats.map((beat) => vertical(xOf(beat.frame), y, height, colors.beat, 1, beat.downbeat ? 0.55 : 0.22)),
      ...[-14, -23, -40].flatMap((level) => [
        Scene.Rect({ at: { x: left, y: yOf(level) }, width: plotWidth, height: 1, fill: faint, opacity: 0.25 }),
        ...label(String(level), left + 4, yOf(level) - 3, 11, faint),
      ]),
      ...(sound.momentary.length > 1
        ? [Scene.Path({ d: curve(sound.momentary), stroke: { color: colors.momentary, width: 1 } })]
        : []),
      ...(sound.shortTerm.length > 1
        ? [Scene.Path({ d: curve(sound.shortTerm), stroke: { color: colors.shortTerm, width: 2.5, join: "round" } })]
        : []),
    ])
  }

  // Intensity, second by second, with the picture's hits.
  {
    const height = 80
    const y = top
    const values = report.intensity
    const yOf = (digit: number) => y + height - 8 - (digit / 9) * (height - 16)
    const d = values
      .map(
        (digit, second) =>
          `${second === 0 ? "M" : "L"}${xOfSeconds(Math.min(seconds, second + 0.5)).toFixed(1)} ${yOf(Number.isFinite(digit) ? digit : 0).toFixed(1)}`,
      )
      .join(" ")
    lane("intensity", height, [
      ...(values.length > 1
        ? [Scene.Path({ d, stroke: { color: colors.intensity, width: 3, join: "round", cap: "round" } })]
        : []),
      ...report.motion.hits.map((hit) => vertical(xOf(hit), y + height - 10, 10, colors.hit, 2)),
    ])
  }

  // The shots where they start, and the seconds.
  const names = top
  for (const shot of plan.shots) {
    nodes.push(
      vertical(xOf(shot.startFrame), 16, names - 16 - gap, ink, 1, 0.18),
      ...label(shot.name, xOf(shot.startFrame) + 4, names + 14, 13),
    )
  }
  top += 22
  const step = seconds > 120 ? 10 : seconds > 20 ? 5 : 1
  for (let time = 0; time <= seconds + 1e-9; time += step) {
    nodes.push(
      Scene.Rect({ at: { x: xOfSeconds(time), y: top }, width: 1, height: 6, fill: faint }),
      ...label(`${time}s`, xOfSeconds(time) + 3, top + 18, 12, faint),
    )
  }
  top += 30

  const frame = Scene.Frame({
    width: left + plotWidth + right,
    height: top,
    root: Scene.Group({ children: [Scene.Rect({ width: "fill", height: "fill", fill: colors.background }), ...nodes] }),
  })
  return { frame, images }
}
